import { authorizeJobAccess } from '../../shared/authz';
import { isJobScopedArtifactKey } from '../../shared/artifact';
import type { JobStorePort } from '../../shared/ports/jobStore';
import type { UploadStorePort } from '../../shared/ports/uploadStore';

/** Presigned download links live five minutes (Requirement 9.2). */
export const ARTIFACT_URL_TTL_SEC = 300;

export type ArtifactUrlDeps = {
  jobs: Pick<JobStorePort, 'get'>;
  store: Pick<UploadStorePort, 'presignGet'>;
};

export type ArtifactUrlResult =
  | { ok: true; url: string; expiresInSec: number }
  | { ok: false; error: 'not_found' | 'not_succeeded' | 'artifact_not_found' };

export async function getArtifactUrl(
  deps: ArtifactUrlDeps,
  callerSub: string,
  jobId: string,
  name: string,
  artifactPrefix?: string,
): Promise<ArtifactUrlResult> {
  const job = await deps.jobs.get(jobId);
  if (!job || authorizeJobAccess(callerSub, job) !== 'allow') {
    return { ok: false, error: 'not_found' };
  }
  if (job.status !== 'succeeded') return { ok: false, error: 'not_succeeded' };
  const artifact = job.artifacts.find((a) => a.name === name);
  if (!artifact) return { ok: false, error: 'artifact_not_found' };
  if (!isJobScopedArtifactKey(job.id, artifact.key, artifactPrefix)) {
    return { ok: false, error: 'artifact_not_found' };
  }
  const url = await deps.store.presignGet(artifact.key, ARTIFACT_URL_TTL_SEC, artifact.name);
  return { ok: true, url, expiresInSec: ARTIFACT_URL_TTL_SEC };
}
