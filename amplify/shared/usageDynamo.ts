import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  PutItemCommand,
  UpdateItemCommand,
  type AttributeValue,
} from '@aws-sdk/client-dynamodb';
import type { UsagePort, UsageRecord } from './ports/usage';

/** DynamoDB UsagePort: one conditional PutItem per job, so a record is written at most once. */
export function dynamoUsagePort(
  tableName: () => Promise<string>,
  client: Pick<DynamoDBClient, 'send'> = new DynamoDBClient({}),
  now: () => Date = () => new Date(),
): UsagePort {
  return {
    async createIfAbsent(r: UsageRecord) {
      const ts = now().toISOString();
      const item: Record<string, AttributeValue> = {
        id: { S: r.id },
        ownerSub: { S: r.ownerSub },
        source: { S: r.source },
        target: { S: r.target },
        finalStatus: { S: r.finalStatus },
        createdAt: { S: ts },
        updatedAt: { S: ts },
        __typename: { S: 'UsageRecord' },
      };
      if (r.inputSeconds !== undefined) item.inputSeconds = { N: String(r.inputSeconds) };
      try {
        await client.send(
          new PutItemCommand({
            TableName: await tableName(),
            Item: item,
            ConditionExpression: 'attribute_not_exists(id)',
          }),
        );
        return true;
      } catch (e) {
        if (e instanceof ConditionalCheckFailedException) return false;
        throw e;
      }
    },
    async setFinalStatus(id, finalStatus) {
      try {
        await client.send(
          new UpdateItemCommand({
            TableName: await tableName(),
            Key: { id: { S: id } },
            UpdateExpression: 'SET finalStatus = :s, updatedAt = :now',
            ConditionExpression: 'attribute_exists(id)',
            ExpressionAttributeValues: {
              ':s': { S: finalStatus },
              ':now': { S: now().toISOString() },
            },
          }),
        );
      } catch (e) {
        if (!(e instanceof ConditionalCheckFailedException)) throw e;
      }
    },
  };
}
