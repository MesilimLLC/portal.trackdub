import { randomUUID } from 'node:crypto';
import {
  DynamoDBClient,
  GetItemCommand,
  QueryCommand,
  type AttributeValue,
} from '@aws-sdk/client-dynamodb';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { JobRow, JobStorePort, UploadStorePort } from '../../shared/ports';
import { systemClock } from '../../shared/ports';
import { loadRuntimeConfig } from '../../shared/runtime-config';
import { reserveUpload, type ReserveUploadError, type ReserveUploadInput } from './handler-core';

/** Name of the Job GSI on ownerSub (declared in data/resource.ts). */
const JOB_OWNER_INDEX = 'byOwnerSub';

const ddb = new DynamoDBClient({});
const s3 = new S3Client({});

type Item = Record<string, AttributeValue>;
const str = (i: Item, k: string): string => i[k]?.S ?? '';
const bool = (i: Item, k: string): boolean => i[k]?.BOOL === true;
const num = (i: Item, k: string): number => Number(i[k]?.N ?? 0);

const CONFIG_NAMES = [
  'APPCONFIG_TABLE',
  'APPCONFIG_ID',
  'JOB_TABLE',
  'ENTITLEMENT_TABLE',
  'UPLOAD_BUCKET',
] as const;

function config() {
  const prefix = process.env.CONFIG_SSM_PREFIX;
  if (!prefix) throw new Error('missing_env:CONFIG_SSM_PREFIX');
  return loadRuntimeConfig(prefix, CONFIG_NAMES);
}

const uploads: Pick<UploadStorePort, 'presignPut'> = {
  async presignPut(i) {
    const { UPLOAD_BUCKET } = await config();
    const cmd = new PutObjectCommand({
      Bucket: UPLOAD_BUCKET,
      Key: i.key,
      ContentType: i.contentType,
      ContentLength: i.sizeBytes,
      ChecksumSHA256: i.sha256,
    });
    // Keep the checksum as a signed request header (not hoisted to the query
    // string) so S3 rejects bodies that do not match it.
    return getSignedUrl(s3, cmd, {
      expiresIn: i.expiresInSec,
      signableHeaders: new Set(['content-type', 'content-length']),
      unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
    });
  },
};

const jobs: Pick<JobStorePort, 'queryByOwner'> = {
  async queryByOwner(ownerSub) {
    const { JOB_TABLE } = await config();
    const rows: JobRow[] = [];
    let startKey: Item | undefined;
    do {
      const out = await ddb.send(
        new QueryCommand({
          TableName: JOB_TABLE,
          IndexName: JOB_OWNER_INDEX,
          KeyConditionExpression: 'ownerSub = :o',
          ExpressionAttributeValues: { ':o': { S: ownerSub } },
          ExclusiveStartKey: startKey,
        }),
      );
      for (const item of out.Items ?? []) {
        rows.push({
          id: str(item, 'id'),
          ownerSub: str(item, 'ownerSub'),
          source: str(item, 'source'),
          target: str(item, 'target'),
          preset: str(item, 'preset'),
          status: str(item, 'status') as JobRow['status'],
          failedByTimeout: bool(item, 'failedByTimeout'),
          uploadKey: str(item, 'uploadKey'),
          queuedAt: new Date(str(item, 'queuedAt')),
          artifacts: [],
          createdAt: new Date(str(item, 'createdAt')),
        });
      }
      startKey = out.LastEvaluatedKey;
    } while (startKey);
    return rows;
  },
};

async function loadPolicy(sub: string): Promise<Pick<ReserveUploadInput, 'limits' | 'billing'>> {
  const c = await config();
  const cfg = await ddb.send(
    new GetItemCommand({ TableName: c.APPCONFIG_TABLE, Key: { id: { S: c.APPCONFIG_ID } } }),
  );
  const limits = cfg.Item?.limits?.M;
  if (!cfg.Item || !limits) throw new Error('missing_config:appconfig');
  const enabled = bool(cfg.Item, 'billingEnabled');
  let entitlement: { allowsJobs: boolean; plan: string } | undefined;
  if (enabled) {
    const ent = await ddb.send(
      new GetItemCommand({ TableName: c.ENTITLEMENT_TABLE, Key: { id: { S: sub } } }),
    );
    if (ent.Item) {
      entitlement = { allowsJobs: bool(ent.Item, 'allowsJobs'), plan: str(ent.Item, 'plan') };
    }
  }
  return {
    limits: { maxActive: num(limits, 'maxActive'), maxPerDay: num(limits, 'maxPerDay') },
    billing: { enabled, ...(entitlement ? { entitlement } : {}) },
  };
}

type AppSyncEvent = {
  arguments: { contentType: string; sizeBytes: number; sha256: string };
  identity?: { sub?: string; claims?: Record<string, unknown> } | null;
};

function describe(e: ReserveUploadError): string {
  switch (e.code) {
    case 'invalid_upload':
      return `invalid_upload:${e.reason}`;
    case 'invalid_checksum':
      return 'invalid_checksum';
    case 'not_admitted':
      return `not_admitted:${e.reason}${e.plan ? `:${e.plan}` : ''}`;
  }
}

export const handler = async (event: AppSyncEvent) => {
  const sub = event.identity?.sub;
  if (!sub) throw new Error('unauthorized');
  // Cognito access tokens (forwarded by AppSync user-pool auth) do not carry
  // `email_verified`; the pool only issues a session after confirmation and
  // pre-sign-up rejects unverified federated identities. Treat an authenticated
  // caller as verified when the claim is absent.
  const claim = event.identity?.claims?.email_verified;
  const emailVerified = claim === undefined ? true : claim === true || claim === 'true';

  const policy = await loadPolicy(sub);
  const result = await reserveUpload(
    { ownerSub: sub, emailVerified, ...event.arguments, ...policy },
    { uploads, jobs, clock: systemClock, newId: randomUUID },
  );
  if (!result.ok) throw new Error(describe(result.error));
  return {
    uploadId: result.uploadId,
    uploadKey: result.uploadKey,
    url: result.url,
    expiresAt: result.expiresAt,
    headers: JSON.stringify(result.headers),
  };
};
