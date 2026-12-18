import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  GetItemCommand,
  UpdateItemCommand,
  type AttributeValue,
} from '@aws-sdk/client-dynamodb';
import { loadRuntimeConfig } from '../../shared/runtime-config';
import { dynamoUsagePort } from '../../shared/usageDynamo';
import type { JobStatus } from '../../shared/jobState';
import { systemClock } from '../../shared/ports/clock';
import type {
  JobArtifact,
  JobPatch,
  JobRow,
  JobStorePort,
  UpdateResult,
} from '../../shared/ports/jobStore';
import {
  handleStatusBatch,
  type BatchResponse,
  type SqsRecordLike,
  type UsagePort,
} from './handler-core';

const ddb = new DynamoDBClient({});

const CONFIG_NAMES = ['STATUS_INGEST_JOB_TABLE', 'STATUS_INGEST_USAGE_TABLE', 'STATUS_INGEST_QUEUE_ARN'] as const;

function config() {
  const prefix = process.env.CONFIG_SSM_PREFIX;
  if (!prefix) throw new Error('missing_env:CONFIG_SSM_PREFIX');
  return loadRuntimeConfig(prefix, CONFIG_NAMES);
}

const S = (s: string): AttributeValue => ({ S: s });
const iso = (d: Date) => d.toISOString();

function str(item: Record<string, AttributeValue>, k: string): string | undefined {
  return item[k]?.S;
}
function date(item: Record<string, AttributeValue>, k: string): Date | undefined {
  const v = str(item, k);
  return v ? new Date(v) : undefined;
}

function fromItem(item: Record<string, AttributeValue>): JobRow {
  const artifacts: JobArtifact[] = (item.artifacts?.L ?? []).map((a) => ({
    name: a.M?.name?.S ?? '',
    key: a.M?.key?.S ?? '',
    sizeBytes: Number(a.M?.sizeBytes?.N ?? 0),
  }));
  return {
    id: str(item, 'id')!,
    ownerSub: str(item, 'ownerSub')!,
    source: str(item, 'source')!,
    target: str(item, 'target')!,
    preset: str(item, 'preset')!,
    status: str(item, 'status') as JobStatus,
    failedByTimeout: item.failedByTimeout?.BOOL ?? false,
    failureReason: str(item, 'failureReason'),
    uploadKey: str(item, 'uploadKey')!,
    queuedAt: date(item, 'queuedAt')!,
    enqueuedAt: date(item, 'enqueuedAt'),
    startedAt: date(item, 'startedAt'),
    finishedAt: date(item, 'finishedAt'),
    artifacts,
    createdAt: date(item, 'createdAt')!,
  };
}

function toAttr(v: unknown): AttributeValue {
  if (typeof v === 'boolean') return { BOOL: v };
  if (v instanceof Date) return S(iso(v));
  if (Array.isArray(v)) {
    return {
      L: v.map((a: JobArtifact) => ({
        M: { name: S(a.name), key: S(a.key), sizeBytes: { N: String(a.sizeBytes) } },
      })),
    };
  }
  return S(String(v));
}

const jobStore: JobStorePort = {
  async create() {
    throw new Error('not_supported');
  },
  async get(id) {
    const { JobTable } = await tables();
    const out = await ddb.send(new GetItemCommand({ TableName: JobTable, Key: { id: S(id) } }));
    return out.Item ? fromItem(out.Item) : undefined;
  },
  async update(id, expectedStatus, patch: JobPatch): Promise<UpdateResult> {
    const { JobTable } = await tables();
    const names: Record<string, string> = { '#status': 'status', '#updatedAt': 'updatedAt' };
    const values: Record<string, AttributeValue> = {
      ':expected': S(expectedStatus),
      ':now': S(iso(new Date())),
    };
    const sets: string[] = ['#updatedAt = :now'];
    const removes: string[] = [];
    let i = 0;
    for (const [k, v] of Object.entries(patch)) {
      const n = `#k${i}`;
      names[n] = k;
      if (v === undefined) {
        removes.push(n);
      } else {
        const p = `:v${i}`;
        values[p] = toAttr(v);
        sets.push(`${n} = ${p}`);
      }
      i++;
    }
    const expr = `SET ${sets.join(', ')}${removes.length ? ` REMOVE ${removes.join(', ')}` : ''}`;
    try {
      const out = await ddb.send(
        new UpdateItemCommand({
          TableName: JobTable,
          Key: { id: S(id) },
          UpdateExpression: expr,
          ConditionExpression: 'attribute_exists(id) AND #status = :expected',
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          ReturnValues: 'ALL_NEW',
        }),
      );
      return { ok: true, job: fromItem(out.Attributes!) };
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) {
        // Distinguish a missing row from a status mismatch.
        const cur = await jobStore.get(id);
        return { ok: false, reason: cur ? 'conflict' : 'not_found' };
      }
      throw e;
    }
  },
  async queryByOwner() {
    throw new Error('not_supported');
  },
  async listActive() {
    throw new Error('not_supported');
  },
};

const usagePort: UsagePort = dynamoUsagePort(async () => (await tables()).UsageTable, ddb);

async function tables() {
  const c = await config();
  return { JobTable: c.STATUS_INGEST_JOB_TABLE, UsageTable: c.STATUS_INGEST_USAGE_TABLE };
}

export const handler = async (event: { Records: SqsRecordLike[] }): Promise<BatchResponse> => {
  const c = await config();
  return handleStatusBatch(event.Records, {
    store: jobStore,
    usage: usagePort,
    clock: systemClock,
    allowedQueueArns: [c.STATUS_INGEST_QUEUE_ARN],
    artifactPrefix: process.env.ARTIFACT_PREFIX ?? 'runs/',
    log: (line) => console.log(line),
  });
};
