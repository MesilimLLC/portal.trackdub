import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { loadRuntimeConfig } from '../../shared/runtime-config';
import type { JobStatus } from '../../shared/jobState';
import type { JobRow } from '../../shared/ports/jobStore';
import { getArtifactUrl } from './handler-core';

const ddb = new DynamoDBClient({});
const s3 = new S3Client({});

async function config() {
  const prefix = process.env.CONFIG_SSM_PREFIX;
  if (!prefix) throw new Error('missing_env:CONFIG_SSM_PREFIX');
  return loadRuntimeConfig(prefix, ['JOB_TABLE', 'ARTIFACT_BUCKET']);
}

const jobs = {
  async get(id: string): Promise<JobRow | undefined> {
    const { JOB_TABLE } = await config();
    const out = await ddb.send(new GetItemCommand({ TableName: JOB_TABLE, Key: { id: { S: id } } }));
    const i = out.Item;
    if (!i) return undefined;
    // Only the fields the core reads are populated.
    return {
      id: i.id.S!,
      ownerSub: i.ownerSub?.S ?? '',
      status: i.status?.S as JobStatus,
      artifacts: (i.artifacts?.L ?? []).map((a) => ({
        name: a.M?.name?.S ?? '',
        key: a.M?.key?.S ?? '',
        sizeBytes: Number(a.M?.sizeBytes?.N ?? 0),
      })),
    } as JobRow;
  },
};

const store = {
  async presignGet(key: string, expiresInSec: number): Promise<string> {
    const { ARTIFACT_BUCKET } = await config();
    return getSignedUrl(s3, new GetObjectCommand({ Bucket: ARTIFACT_BUCKET, Key: key }), {
      expiresIn: expiresInSec,
    });
  },
};

type AppSyncEvent = {
  arguments: { jobId: string; name: string };
  identity?: { sub?: string };
};

/** Returns a short-lived download URL. Errors surface as the code in the message. */
export const handler = async (event: AppSyncEvent): Promise<string> => {
  const sub = event.identity?.sub;
  if (!sub) throw new Error('unauthorized');
  const res = await getArtifactUrl({ jobs, store }, sub, event.arguments.jobId, event.arguments.name);
  if (!res.ok) throw new Error(res.error);
  return res.url;
};
