import {
  AttributeValue,
  ConditionalCheckFailedException,
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  QueryCommand,
  ScanCommand,
  UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { HeadObjectCommand, NotFound, S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import type { LanguagePair } from '../../shared/catalog';
import type { JobStatus } from '../../shared/jobState';
import { systemClock } from '../../shared/ports/clock';
import type { IdempotencyPort } from '../../shared/ports/idempotency';
import { SqsJobQueue } from '../../shared/ports/jobQueue';
import type {
  JobArtifact,
  JobPatch,
  JobRow,
  JobStorePort,
  UpdateResult,
} from '../../shared/ports/jobStore';
import type { UploadStorePort } from '../../shared/ports/uploadStore';
import { dynamoUsagePort } from '../../shared/usageDynamo';
import { loadRuntimeConfig } from '../../shared/runtime-config';
import { createHash } from 'node:crypto';
import { createJob, type CreateJobConfigPort } from './handler-core';

/** Name of the Job GSI on ownerSub; declared in amplify/data/resource.ts. */
const JOB_OWNER_INDEX = 'byOwnerSub';

const CONFIG_NAMES = [
  'JOB_TABLE',
  'IDEMPOTENCY_TABLE',
  'LANGUAGEPAIR_TABLE',
  'APPCONFIG_TABLE',
  'APPCONFIG_ID',
  'ENTITLEMENT_TABLE',
  'UPLOAD_BUCKET',
  'USAGE_TABLE',
] as const;

const ddb = new DynamoDBClient({});
const s3 = new S3Client({});
const usagePort = dynamoUsagePort(async () => (await cfg()).USAGE_TABLE, ddb);

type Item = Record<string, AttributeValue>;

async function cfg(): Promise<Record<(typeof CONFIG_NAMES)[number], string>> {
  const prefix = process.env.CONFIG_SSM_PREFIX;
  if (!prefix) throw new Error('missing_env:CONFIG_SSM_PREFIX');
  return (await loadRuntimeConfig(prefix, CONFIG_NAMES)) as Record<
    (typeof CONFIG_NAMES)[number],
    string
  >;
}

// ---- Job store (create / get / conditional update / by owner) ----

const iso = (d: Date) => d.toISOString();

function rowToItem(j: JobRow): Item {
  const item: Item = {
    id: { S: j.id },
    ownerSub: { S: j.ownerSub },
    source: { S: j.source },
    target: { S: j.target },
    preset: { S: j.preset },
    status: { S: j.status },
    failedByTimeout: { BOOL: j.failedByTimeout },
    uploadKey: { S: j.uploadKey },
    queuedAt: { S: iso(j.queuedAt) },
    createdAt: { S: iso(j.createdAt) },
    updatedAt: { S: iso(j.updatedAt ?? j.createdAt) },
    artifacts: {
      L: j.artifacts.map((a) => ({
        M: { name: { S: a.name }, key: { S: a.key }, sizeBytes: { N: String(a.sizeBytes) } },
      })),
    },
    __typename: { S: 'Job' },
  };
  if (j.failureReason !== undefined) item.failureReason = { S: j.failureReason };
  if (j.projectName !== undefined) item.projectName = { S: j.projectName };
  if (j.enqueuedAt) item.enqueuedAt = { S: iso(j.enqueuedAt) };
  if (j.startedAt) item.startedAt = { S: iso(j.startedAt) };
  if (j.finishedAt) item.finishedAt = { S: iso(j.finishedAt) };
  return item;
}

const optDate = (v?: AttributeValue) => (v?.S ? new Date(v.S) : undefined);

function itemToRow(i: Item): JobRow {
  const row: JobRow = {
    id: i.id!.S!,
    ownerSub: i.ownerSub!.S!,
    source: i.source!.S!,
    target: i.target!.S!,
    preset: i.preset!.S!,
    status: i.status!.S as JobStatus,
    failedByTimeout: i.failedByTimeout?.BOOL ?? false,
    uploadKey: i.uploadKey!.S!,
    queuedAt: new Date(i.queuedAt!.S!),
    createdAt: new Date(i.createdAt!.S!),
    artifacts: (i.artifacts?.L ?? []).map((a) => ({
      name: a.M!.name!.S!,
      key: a.M!.key!.S!,
      sizeBytes: Number(a.M!.sizeBytes!.N!),
    })),
    updatedAt: optDate(i.updatedAt) ?? new Date(i.createdAt!.S!),
  };
  if (i.failureReason?.S !== undefined) row.failureReason = i.failureReason.S;
  if (i.projectName?.S !== undefined) row.projectName = i.projectName.S;
  const enq = optDate(i.enqueuedAt);
  if (enq) row.enqueuedAt = enq;
  const st = optDate(i.startedAt);
  if (st) row.startedAt = st;
  const fin = optDate(i.finishedAt);
  if (fin) row.finishedAt = fin;
  return row;
}

function patchToValue(key: string, v: unknown): AttributeValue | undefined {
  if (v === undefined) return undefined;
  if (v instanceof Date) return { S: v.toISOString() };
  if (typeof v === 'boolean') return { BOOL: v };
  if (typeof v === 'string') return { S: v };
  if (Array.isArray(v)) {
    // JobPatch carries `artifacts: JobArtifact[]`; DynamoDB stores it as a list
    // of maps. Without this branch every worker_succeeded write threw.
    return {
      L: v.map((a: JobArtifact) => ({
        M: {
          name: { S: a.name },
          key: { S: a.key },
          sizeBytes: { N: String(a.sizeBytes) },
        },
      })),
    };
  }
  throw new Error(`unsupported_patch_field:${key}`);
}

const jobStore: JobStorePort = {
  async create(job) {
    await ddb.send(
      new PutItemCommand({
        TableName: (await cfg()).JOB_TABLE,
        Item: rowToItem(job),
        ConditionExpression: 'attribute_not_exists(id)',
      }),
    );
  },
  async get(id) {
    const out = await ddb.send(
      new GetItemCommand({ TableName: (await cfg()).JOB_TABLE, Key: { id: { S: id } } }),
    );
    return out.Item ? itemToRow(out.Item) : undefined;
  },
  async update(id, expectedStatus, patch: JobPatch): Promise<UpdateResult> {
    const names: Record<string, string> = { '#st': 'status', '#ua': 'updatedAt' };
    const values: Record<string, AttributeValue> = {
      ':expected': { S: expectedStatus },
      ':ua': { S: new Date().toISOString() },
    };
    const sets = ['#ua = :ua'];
    let n = 0;
    for (const [k, v] of Object.entries(patch)) {
      const av = patchToValue(k, v);
      if (!av) continue;
      n += 1;
      names[`#f${n}`] = k;
      values[`:v${n}`] = av;
      sets.push(`#f${n} = :v${n}`);
    }
    try {
      const out = await ddb.send(
        new UpdateItemCommand({
          TableName: (await cfg()).JOB_TABLE,
          Key: { id: { S: id } },
          UpdateExpression: `SET ${sets.join(', ')}`,
          ConditionExpression: 'attribute_exists(id) AND #st = :expected',
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          ReturnValues: 'ALL_NEW',
        }),
      );
      return { ok: true, job: itemToRow(out.Attributes!) };
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) {
        return { ok: false, reason: (await this.get(id)) ? 'conflict' : 'not_found' };
      }
      throw e;
    }
  },
  async queryByOwner(ownerSub) {
    const table = (await cfg()).JOB_TABLE;
    const rows: JobRow[] = [];
    let start: Item | undefined;
    do {
      const out = await ddb.send(
        new QueryCommand({
          TableName: table,
          IndexName: JOB_OWNER_INDEX,
          KeyConditionExpression: 'ownerSub = :o',
          ExpressionAttributeValues: { ':o': { S: ownerSub } },
          ExclusiveStartKey: start,
        }),
      );
      for (const i of out.Items ?? []) rows.push(itemToRow(i));
      start = out.LastEvaluatedKey;
    } while (start);
    return rows;
  },
  async listActive() {
    // Not used by create-job; kept for port completeness.
    const table = (await cfg()).JOB_TABLE;
    const out = await ddb.send(
      new ScanCommand({
        TableName: table,
        FilterExpression: '#s IN (:u, :q, :r, :c)',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: {
          ':u': { S: 'uploading' },
          ':q': { S: 'queued' },
          ':r': { S: 'running' },
          ':c': { S: 'cancel_requested' },
        },
      }),
    );
    return (out.Items ?? []).map(itemToRow);
  },
};

// ---- Idempotency (conditional create; id = hash(ownerSub + key)) ----

const idempotency: IdempotencyPort = {
  async createIfAbsent(ownerSub, key, jobId) {
    const table = (await cfg()).IDEMPOTENCY_TABLE;
    const id = createHash('sha256').update(`${ownerSub}\u0000${key}`).digest('hex');
    for (let attempt = 0; attempt < 3; attempt++) {
      const now = new Date().toISOString();
      try {
        await ddb.send(
          new PutItemCommand({
            TableName: table,
            Item: {
              id: { S: id },
              jobId: { S: jobId },
              createdAt: { S: now },
              updatedAt: { S: now },
              __typename: { S: 'Idempotency' },
            },
            ConditionExpression: 'attribute_not_exists(id)',
          }),
        );
        return { created: true, jobId };
      } catch (e) {
        if (!(e instanceof ConditionalCheckFailedException)) throw e;
        const out = await ddb.send(
          new GetItemCommand({ TableName: table, Key: { id: { S: id } }, ConsistentRead: true }),
        );
        const existing = out.Item?.jobId?.S;
        // An SDK retry after our own PutItem committed returns our own claim;
        // that is success for this request, not another request's claim.
        if (existing === jobId) return { created: true, jobId };
        if (existing !== undefined) return { created: false, jobId: existing };
        // The claim was released between the failed put and this read; retry.
      }
    }
    throw new Error('idempotency_claim_contended');
  },
  async release(ownerSub, key, jobId) {
    const table = (await cfg()).IDEMPOTENCY_TABLE;
    const id = createHash('sha256').update(`${ownerSub}\u0000${key}`).digest('hex');
    try {
      await ddb.send(
        new DeleteItemCommand({
          TableName: table,
          Key: { id: { S: id } },
          // Only remove this request's claim; a delayed release must not delete
          // a newer claim written by another attempt.
          ConditionExpression: 'jobId = :jobId',
          ExpressionAttributeValues: { ':jobId': { S: jobId } },
        }),
      );
    } catch (e) {
      if (!(e instanceof ConditionalCheckFailedException)) throw e;
    }
  },
};

// ---- Upload existence check (HeadObject on uploads/* only) ----

const uploads: UploadStorePort = {
  async headObject(key) {
    try {
      const out = await s3.send(
        new HeadObjectCommand({ Bucket: (await cfg()).UPLOAD_BUCKET, Key: key }),
      );
      return { exists: true, ...(out.ContentLength !== undefined ? { sizeBytes: out.ContentLength } : {}) };
    } catch (e) {
      // Without s3:ListBucket (not granted, least privilege) S3 answers a
      // missing key with 403 instead of 404; both mean "not usable".
      const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (e instanceof NotFound || status === 404 || status === 403) {
        return { exists: false };
      }
      throw e;
    }
  },
  async presignPut() {
    throw new Error('not_supported');
  },
  async presignGet() {
    throw new Error('not_supported');
  },
};

// ---- Catalog / AppConfig / Entitlement ----

const config: CreateJobConfigPort = {
  async listLanguagePairs() {
    const table = (await cfg()).LANGUAGEPAIR_TABLE;
    const rows: LanguagePair[] = [];
    let start: Item | undefined;
    do {
      const out = await ddb.send(new ScanCommand({ TableName: table, ExclusiveStartKey: start }));
      for (const i of out.Items ?? []) {
        rows.push({
          source: i.source!.S!,
          target: i.target!.S!,
          preset: i.preset!.S!,
          readiness: i.readiness!.S as LanguagePair['readiness'],
        });
      }
      start = out.LastEvaluatedKey;
    } while (start);
    return rows;
  },
  async getAppConfig() {
    const c = await cfg();
    const out = await ddb.send(
      new GetItemCommand({
        TableName: c.APPCONFIG_TABLE,
        Key: { id: { S: c.APPCONFIG_ID } },
        ConsistentRead: true,
      }),
    );
    const i = out.Item;
    if (!i) throw new Error('missing_app_config');
    return {
      billingEnabled: i.billingEnabled?.BOOL ?? false,
      limits: {
        maxActive: Number(i.limits!.M!.maxActive!.N!),
        maxPerDay: Number(i.limits!.M!.maxPerDay!.N!),
      },
    };
  },
  async getEntitlement(ownerSub) {
    const out = await ddb.send(
      new GetItemCommand({
        TableName: (await cfg()).ENTITLEMENT_TABLE,
        Key: { id: { S: ownerSub } },
      }),
    );
    const i = out.Item;
    if (!i) return undefined;
    return { allowsJobs: i.allowsJobs?.BOOL ?? false, plan: i.plan?.S ?? '' };
  },
};

type AppSyncEvent = {
  arguments: unknown;
  identity?: { sub?: string; claims?: Record<string, unknown> } | null;
};

function toGraphQlJob(j: JobRow) {
  const d = (x?: Date) => (x ? x.toISOString() : null);
  return {
    id: j.id,
    ownerSub: j.ownerSub,
    source: j.source,
    target: j.target,
    preset: j.preset,
    projectName: j.projectName ?? null,
    status: j.status,
    failureReason: j.failureReason ?? null,
    failedByTimeout: j.failedByTimeout,
    uploadKey: j.uploadKey,
    queuedAt: d(j.queuedAt),
    enqueuedAt: d(j.enqueuedAt),
    startedAt: d(j.startedAt),
    finishedAt: d(j.finishedAt),
    artifacts: j.artifacts,
    createdAt: d(j.createdAt),
    updatedAt: d(j.updatedAt ?? j.createdAt),
  };
}

export const handler = async (event: AppSyncEvent) => {
  const sub = event.identity?.sub;
  if (!sub) throw new Error('unauthorized');
  // Cognito access tokens (what AppSync user-pool auth forwards) do not carry
  // `email_verified`; it lives on the ID token. The pool only issues a session
  // after a native user confirms, and pre-sign-up rejects unverified federated
  // identities, so an authenticated caller counts as verified when the claim is
  // absent. A pre-token-generation trigger may still supply it explicitly.
  const ev = event.identity?.claims?.email_verified;
  const emailVerified = ev === undefined ? true : ev === true || ev === 'true';

  const result = await createJob(
    event.arguments,
    { sub, emailVerified },
    {
      jobs: jobStore,
      idempotency,
      uploads,
      queue: new SqsJobQueue(),
      config,
      clock: systemClock,
      newId: () => randomUUID(),
      usage: usagePort,
      log: (line) => console.warn(line),
    },
  );
  if (!result.ok) {
    // Typed, user-safe error mapped by the Portal (message carries the code).
    const e = result.error;
    const extra = e.code === 'admission' ? `:${e.reason}${e.plan ? `:${e.plan}` : ''}` : '';
    throw new Error(`${e.code}${extra}: ${e.message}`);
  }
  return toGraphQlJob(result.job);
};
