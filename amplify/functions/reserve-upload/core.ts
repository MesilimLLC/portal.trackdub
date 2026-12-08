import { randomUUID } from "node:crypto";
import { uploadKey, validateUpload } from "../../shared/upload";
import { enforceAdmission } from "../_lib/admission";
import { ServiceError } from "../_lib/errors";
import type { Caller, Clock, ConfigStore, JobStore, UploadStore } from "../_lib/types";

export const UPLOAD_URL_TTL_SEC = 15 * 60;

export type ReserveUploadArgs = { contentType: string; sizeBytes: number; sha256: string };
export type ReserveUploadResult = {
  uploadId: string;
  url: string;
  headers: Record<string, string>;
  expiresInSec: number;
};

export async function reserveUpload(
  deps: {
    jobs: JobStore;
    config: ConfigStore;
    uploads: UploadStore;
    clock: Clock;
    newId?: () => string;
  },
  caller: Caller,
  args: ReserveUploadArgs,
): Promise<ReserveUploadResult> {
  if (!/^[0-9a-f]{64}$/i.test(args.sha256)) throw new ServiceError("invalid_request", "sha256");
  const v = validateUpload({ contentType: args.contentType, sizeBytes: args.sizeBytes });
  if (!v.ok) throw new ServiceError("invalid_request", `upload_${v.reason}`);

  await enforceAdmission(deps, caller);

  const uploadId = (deps.newId ?? randomUUID)();
  const signed = await deps.uploads.presignPut({
    key: uploadKey(caller.sub, uploadId),
    contentType: "video/mp4",
    sizeBytes: args.sizeBytes,
    sha256Hex: args.sha256.toLowerCase(),
    expiresInSec: UPLOAD_URL_TTL_SEC,
  });
  return { uploadId, url: signed.url, headers: signed.headers, expiresInSec: UPLOAD_URL_TTL_SEC };
}
