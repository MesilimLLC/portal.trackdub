import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  PutItemCommand,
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
async function userProfileTable(): Promise<string> {
  const prefix = process.env.CONFIG_SSM_PREFIX;
  if (!prefix) throw new Error('missing_env:CONFIG_SSM_PREFIX');
  return (await loadRuntimeConfig(prefix, ['USERPROFILE_TABLE'])).USERPROFILE_TABLE;
}

const profilePort: ProfilePort = {
  async createIfAbsent(p) {
    try {
      await ddb.send(
        new PutItemCommand({
          TableName: await userProfileTable(),
          Item: {
            id: { S: p.id },
            ownerSub: { S: p.ownerSub },
            email: { S: p.email },
            createdAt: { S: p.createdAt },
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
};

export const handler = async (event: PostConfirmationEvent): Promise<PostConfirmationEvent> =>
  handlePostConfirmation(event, profilePort);
