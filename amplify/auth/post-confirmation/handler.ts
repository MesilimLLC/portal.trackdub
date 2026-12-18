import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  PutItemCommand,
  QueryCommand,
  UpdateItemCommand,
  type AttributeValue,
} from '@aws-sdk/client-dynamodb';
import { invitationState, type InvitationView } from '../../shared/invitation';
import { loadRuntimeConfig } from '../../shared/runtime-config';
import {
  handlePostConfirmation,
  type PostConfirmationEvent,
  type ProfilePort,
} from './handler-core';

const ddb = new DynamoDBClient({});

// Table name comes from SSM (see shared/runtime-config.ts); CONFIG_SSM_PREFIX
// is set in backend.ts.
const NAMES = ['USERPROFILE_TABLE', 'INVITATION_TABLE', 'INVITATION_EMAIL_INDEX'] as const;

async function cfg() {
  const prefix = process.env.CONFIG_SSM_PREFIX;
  if (!prefix) throw new Error('missing_env:CONFIG_SSM_PREFIX');
  return loadRuntimeConfig(prefix, NAMES);
}

const profilePort: ProfilePort = {
  async createIfAbsent(p) {
    try {
      await ddb.send(
        new PutItemCommand({
          TableName: (await cfg()).USERPROFILE_TABLE,
          Item: {
            id: { S: p.id },
            ownerSub: { S: p.ownerSub },
            email: { S: p.email },
            createdAt: { S: p.createdAt },
            // Amplify Data declares updatedAt: AWSDateTime! on every model;
            // a raw PutItem must supply it or owner reads fail non-null checks.
            updatedAt: { S: p.createdAt },
            __typename: { S: 'UserProfile' },
          },
          ConditionExpression: 'attribute_not_exists(id)',
        }),
      );
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  },
  async consumeInvitation(emailNormalized, usedAt) {
    const c = await cfg();
    const views: InvitationView[] = [];
    let start: Record<string, AttributeValue> | undefined;
    do {
      const out = await ddb.send(
        new QueryCommand({
          TableName: c.INVITATION_TABLE,
          IndexName: c.INVITATION_EMAIL_INDEX,
          KeyConditionExpression: 'emailNormalized = :e',
          ExpressionAttributeValues: { ':e': { S: emailNormalized } },
          ExclusiveStartKey: start,
        }),
      );
      for (const it of out.Items ?? []) {
        const id = it.id?.S;
        const createdAt = it.createdAt?.S ? new Date(it.createdAt.S) : undefined;
        if (!id || !createdAt || Number.isNaN(createdAt.getTime())) continue;
        views.push({
          id,
          emailNormalized,
          createdAt,
          ...(it.usedAt?.S ? { usedAt: new Date(it.usedAt.S) } : {}),
          ...(it.revokedAt?.S ? { revokedAt: new Date(it.revokedAt.S) } : {}),
        });
      }
      start = out.LastEvaluatedKey;
    } while (start);

    // Match pre-sign-up's selection: the newest still-pending invitation for
    // this address (expired/used/revoked excluded, across all pages).
    const pending = views
      .filter((v) => invitationState(v, usedAt) === 'pending')
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (!pending) return;
    try {
      await ddb.send(
        new UpdateItemCommand({
          TableName: c.INVITATION_TABLE,
          Key: { id: { S: pending.id } },
          UpdateExpression: 'SET usedAt = :u',
          ConditionExpression:
            'attribute_exists(id) AND attribute_not_exists(usedAt) AND attribute_not_exists(revokedAt)',
          ExpressionAttributeValues: { ':u': { S: usedAt.toISOString() } },
        }),
      );
    } catch (e) {
      if (!(e instanceof ConditionalCheckFailedException)) throw e;
    }
  },
};

export const handler = async (event: PostConfirmationEvent): Promise<PostConfirmationEvent> =>
  handlePostConfirmation(event, profilePort);
