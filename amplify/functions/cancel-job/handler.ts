import { DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { loadRuntimeConfig } from '../../shared/runtime-config';
import type { JobStatus } from '../../shared/jobState';
import type { JobPatch, JobRow, JobStorePort, UpdateResult } from '../../shared/ports/jobStore';
import { SqsWorkerSignal } from '../../shared/ports/workerSignal';
import { systemClock } from '../../shared/ports/clock';
import { dynamoUsagePort } from '../../shared/usageDynamo';
import { cancelJob } from './handler-core';

const ddb = new DynamoDBClient({});

async function cfg() {
  const prefix = process.env.CONFIG_SSM_PREFIX;
  if (!prefix) throw new Error('missing_env:CONFIG_SSM_PREFIX');
  return loadRuntimeConfig(prefix, ['JOB_TABLE', 'USAGE_TABLE']);
}

const usagePort = dynamoUsagePort(async () => (await cfg()).USAGE_TABLE, ddb);

const s = (v?: AttributeValue) => v?.S;
const d = (v?: AttributeValue) => (v?.S ? new Date(v.S) : undefined);

function toJob(item: Record<string, AttributeValue>): JobRow {
  return {
    id: s(item.id)!,
    ownerSub: s(item.ownerSub)!,
    source: s(item.source)!,
    target: s(item.target)!,
    preset: s(item.preset)!,
    status: s(item.status) as JobStatus,
    failedByTimeout: item.failedByTimeout?.BOOL ?? false,
    failureReason: s(item.failureReason),
    uploadKey: s(item.uploadKey)!,
    queuedAt: d(item.queuedAt)!,
    enqueuedAt: d(item.enqueuedAt),
    startedAt: d(item.startedAt),
    finishedAt: d(item.finishedAt),
    artifacts: (item.artifacts?.L ?? []).map((a) => ({
      name: s(a.M?.name)!,
      key: s(a.M?.key)!,
      sizeBytes: Number(a.M?.sizeBytes?.N ?? 0),
    })),
    createdAt: d(item.createdAt)!,
  };
}

// Only the fields cancel can change are serialized here.
const jobs: Pick<JobStorePort, 'get' | 'update'> = {
  async get(id) {
    const out = await ddb.send(
      new GetItemCommand({ TableName: (await cfg()).JOB_TABLE, Key: { id: { S: id } } }),
    );
    return out.Item ? toJob(out.Item) : undefined;
  },
  async update(id: string, expected: JobStatus, patch: JobPatch): Promise<UpdateResult> {
    const names: Record<string, string> = { '#status': 'status', '#updatedAt': 'updatedAt' };
    const values: Record<string, AttributeValue> = {
      ':expected': { S: expected },
      ':status': { S: patch.status ?? expected },
      ':updatedAt': { S: new Date().toISOString() },
    };
    const sets = ['#status = :status', '#updatedAt = :updatedAt'];
    if (patch.finishedAt) {
      names['#finishedAt'] = 'finishedAt';
      values[':finishedAt'] = { S: patch.finishedAt.toISOString() };
      sets.push('#finishedAt = :finishedAt');
    }
    try {
      const out = await ddb.send(
        new UpdateItemCommand({
          TableName: (await cfg()).JOB_TABLE,
          Key: { id: { S: id } },
          ConditionExpression: 'attribute_exists(id) AND #status = :expected',
          UpdateExpression: `SET ${sets.join(', ')}`,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          ReturnValues: 'ALL_NEW',
        }),
      );
      return { ok: true, job: toJob(out.Attributes!) };
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) {
        const cur = await this.get(id);
        return { ok: false, reason: cur ? 'conflict' : 'not_found' };
      }
      throw e;
    }
  },
};

const signal = new SqsWorkerSignal();

type AppSyncEvent = {
  arguments: { jobId: string };
  identity?: { sub?: string };
};

/** Returns the new job status. Errors surface as the code in the message. */
export const handler = async (event: AppSyncEvent): Promise<string> => {
  const sub = event.identity?.sub;
  if (!sub) throw new Error('unauthorized');
  const res = await cancelJob(
    { jobs, signal, clock: systemClock, usage: usagePort, log: (line) => console.warn(line) },
    sub,
    event.arguments.jobId,
  );
  if (!res.ok) throw new Error(res.error);
  return res.status;
};
