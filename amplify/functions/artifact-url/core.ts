import { authorizeJobAccess } from "../../shared/authz";
import { downloadActionsVisible } from "../../shared/ui-rules";
import { ServiceError } from "../_lib/errors";
import type { Caller, JobStore, UploadStore } from "../_lib/types";

export const ARTIFACT_URL_TTL_SEC = 5 * 60;

export async function getArtifactUrl(
  deps: { jobs: JobStore; storage: UploadStore },
  caller: Caller,
  jobId: string,
  name: string,
): Promise<{ url: string; expiresInSec: number }> {
  const job = await deps.jobs.get(jobId);
  if (!job || authorizeJobAccess(caller.sub, job) !== "allow") throw new ServiceError("not_found");
  if (!downloadActionsVisible(job.status)) throw new ServiceError("not_found", "not_ready");

  const artifact = job.artifacts?.find((a) => a.name === name);
  if (!artifact) throw new ServiceError("not_found");

  const url = await deps.storage.presignGet({
    key: artifact.key,
    expiresInSec: ARTIFACT_URL_TTL_SEC,
    fileName: artifact.name,
  });
  return { url, expiresInSec: ARTIFACT_URL_TTL_SEC };
}
