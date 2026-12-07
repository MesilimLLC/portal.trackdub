import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  GetItemCommand,
  ScanCommand,
  UpdateItemCommand,
  type AttributeValue,
} from '@aws-sdk/client-dynamodb';
import type { LanguagePair } from '../../shared/catalog';
import type { Deadlines, JobStatus } from '../../shared/jobState';
import type {
  JobArtifact,
  JobPatch,
  JobRow,
  JobStorePort,
  UpdateResult,
} from '../../shared/ports/jobStore';

type Item = Record<string, AttributeValue>;
type DdbLike = Pick<DynamoDBClient, 'send'>;

const ACTIVE_STATUSES: JobStatus[] = ['uploading', 'queued', 'running', 'cancel_requested'];

const str = (i: Item, k: string): string | undefined => i[k]?.S;
const date = (i: Item, k: string): Date | undefined => {
  const s = str(i, k);
  return s ? new Date(s) : undefined;
};

export function jobFromItem(i: Item): JobRow {
  return {
    id: str(i, 'id') ?? '',
    ownerSub: str(i, 'ownerSub') ?? '',
    source: str(i, 'source') ?? '',
    target: str(i, 'target') ?? '',
    preset: str(i, 'preset') ?? '',
    status: (str(i, 'status') ?? 'failed') as JobStatus,
    failedByTimeout: i.failedByTimeout?.BOOL ?? false,
    failureReason: str(i, 'failureReason'),
    uploadKey: str(i, 'uploadKey') ?? '',
    queuedAt: date(i, 'queuedAt') ?? new Date(0),
    enqueuedAt: date(i, 'enqueuedAt'),
    startedAt: date(i, 'startedAt'),
    finishedAt: date(i, 'finishedAt'),
    artifacts: (i.artifacts?.L ?? []).map((a) => ({
      name: a.M?.name?.S ?? '',
      key: a.M?.key?.S ?? '',
      sizeBytes: Number(a.M?.sizeBytes?.N ?? 0),
    })),
    createdAt: date(i, 'createdAt') ?? new Date(0),
  };
}

function toAttr(v: unknown): AttributeValue {
  if (v instanceof Date) return { S: v.toISOString() };
  if (typeof v === 'string') return { S: v };
  if (typeof v === 'boolean') return { BOOL: v };
  if (Array.isArray(v)) {
    return {
      L: (v as JobArtifact[]).map((a) => ({
        M: { name: { S: a.name }, key: { S: a.key }, sizeBytes: { N: String(a.sizeBytes) } },
      })),
    };
  }
  throw new Error('unsupported_patch_value');
}

/** DynamoDB-backed JobStorePort. Only the methods reconcile needs are implemented. */
export class DynamoJobStore implements JobStorePort {
  constructor(
    private readonly table: string,
    private readonly client: DdbLike = new DynamoDBClient({}),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(): Promise<void> {
    throw new Error('not_supported');
  }

  async get(): Promise<JobRow | undefined> {
    throw new Error('not_supported');
  }

  async queryByOwner(): Promise<JobRow[]> {
    throw new Error('not_supported');
  }

  async listActive(): Promise<JobRow[]> {
    const rows: JobRow[] = [];
    let start: Item | undefined;
    do {
      const out = await this.client.send(
        new ScanCommand({
          TableName: this.table,
          FilterExpression: `#s IN (${ACTIVE_STATUSES.map((_, n) => `:s${n}`).join(',')})`,
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: Object.fromEntries(
            ACTIVE_STATUSES.map((s, n) => [`:s${n}`, { S: s }]),
          ),
          ExclusiveStartKey: start,
        }),
      );
      for (const it of out.Items ?? []) rows.push(jobFromItem(it));
      start = out.LastEvaluatedKey;
    } while (start);
    return rows;
  }

  async update(id: string, expectedStatus: JobStatus, patch: JobPatch): Promise<UpdateResult> {
    const names: Record<string, string> = { '#cur': 'status' };
    const values: Record<string, AttributeValue> = { ':expected': { S: expectedStatus } };
    const sets: string[] = ['#updatedAt = :updatedAt'];
    names['#updatedAt'] = 'updatedAt';
    values[':updatedAt'] = { S: this.now().toISOString() };
    Object.entries(patch).forEach(([k, v], n) => {
      if (v === undefined) return;
      names[`#k${n}`] = k;
      values[`:v${n}`] = toAttr(v);
      sets.push(`#k${n} = :v${n}`);
    });
    try {
      const out = await this.client.send(
        new UpdateItemCommand({
          TableName: this.table,
          Key: { id: { S: id } },
          UpdateExpression: `SET ${sets.join(', ')}`,
          ConditionExpression: 'attribute_exists(id) AND #cur = :expected',
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          ReturnValues: 'ALL_NEW',
        }),
      );
      return { ok: true, job: jobFromItem(out.Attributes ?? {}) };
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return { ok: false, reason: 'conflict' };
      throw e;
    }
  }
}

export async function scanCatalog(
  table: string,
  client: DdbLike = new DynamoDBClient({}),
): Promise<LanguagePair[]> {
  const rows: LanguagePair[] = [];
  let start: Item | undefined;
  do {
    const out = await client.send(new ScanCommand({ TableName: table, ExclusiveStartKey: start }));
    for (const i of out.Items ?? []) {
      rows.push({
        source: str(i, 'source') ?? '',
        target: str(i, 'target') ?? '',
        preset: str(i, 'preset') ?? '',
        readiness: str(i, 'readiness') === 'experimental' ? 'experimental' : 'qualified',
      });
    }
    start = out.LastEvaluatedKey;
  } while (start);
  return rows;
}

export async function readDeadlines(
  table: string,
  id: string,
  client: DdbLike = new DynamoDBClient({}),
): Promise<Deadlines> {
  const out = await client.send(new GetItemCommand({ TableName: table, Key: { id: { S: id } } }));
  const d = out.Item?.deadlines?.M;
  const queued = Number(d?.queuedMaxMs?.N);
  const running = Number(d?.runningMaxMs?.N);
  if (!Number.isFinite(queued) || !Number.isFinite(running)) throw new Error('missing_deadlines');
  return { queuedMaxMs: queued, runningMaxMs: running };
}
