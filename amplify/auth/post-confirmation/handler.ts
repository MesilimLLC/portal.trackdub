import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  PutItemCommand,
  QueryCommand,
  UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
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
    const out = await ddb.send(
      new QueryCommand({
        TableName: c.INVITATION_TABLE,
        IndexName: c.INVITATION_EMAIL_INDEX,
        KeyConditionExpression: 'emailNormalized = :e',
        ExpressionAttributeValues: { ':e': { S: emailNormalized } },
      }),
    );
    const pending = (out.Items ?? []).find(
      (it) => it.id?.S && !it.usedAt && !it.revokedAt,
    );
    if (!pending?.id?.S) return;
    try {
      await ddb.send(
        new UpdateItemCommand({
          TableName: c.INVITATION_TABLE,
          Key: { id: { S: pending.id.S } },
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
