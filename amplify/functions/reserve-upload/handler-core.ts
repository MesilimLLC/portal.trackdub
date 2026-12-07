import { admit, type AdmissionReason } from '../../shared/admission';
import { isTerminal } from '../../shared/jobState';
import type { ClockPort, JobStorePort, UploadStorePort } from '../../shared/ports';
import { uploadKey, validateUpload } from '../../shared/upload';

/** Presigned PUT lifetime: 15 minutes. */
export const UPLOAD_URL_TTL_SEC = 15 * 60;

export type ReserveUploadInput = {
  /** Cognito sub of the caller. */
  ownerSub: string;
  /** email_verified claim of the caller's token. */
  emailVerified: boolean;
  contentType: string;
  sizeBytes: number;
  /** SHA-256 of the file, hex (64 chars) or base64 (44 chars). */
  sha256: string;
  /** From the AppConfig row. */
  limits: { maxActive: number; maxPerDay: number };
  billing: {
    enabled: boolean;
    entitlement?: { allowsJobs: boolean; plan: string };
  };
};

export type ReserveUploadDeps = {
  uploads: Pick<UploadStorePort, 'presignPut'>;
  jobs: Pick<JobStorePort, 'queryByOwner'>;
  clock: ClockPort;
  newId: () => string;
};

export type ReserveUploadError =
  | { code: 'invalid_upload'; reason: 'type' | 'size' | 'empty' }
  | { code: 'invalid_checksum' }
  | { code: 'not_admitted'; reason: AdmissionReason; plan?: string };

export type ReserveUploadResult =
  | {
      ok: true;
      uploadId: string;
      uploadKey: string;
      url: string;
      expiresAt: string;
      /** Headers the browser must send with the PUT. */
      headers: Record<string, string>;
    }
  | { ok: false; error: ReserveUploadError };

const HEX64 = /^[0-9a-fA-F]{64}$/;
const B64_32 = /^[A-Za-z0-9+/]{43}=$/;

/** Normalizes a SHA-256 digest to the base64 form S3 expects, or undefined. */
export function normalizeSha256(v: string): string | undefined {
  const s = v.trim();
  if (HEX64.test(s)) return Buffer.from(s, 'hex').toString('base64');
  if (B64_32.test(s)) return s;
  return undefined;
}

function startOfUtcDay(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export async function reserveUpload(
  input: ReserveUploadInput,
  deps: ReserveUploadDeps,
): Promise<ReserveUploadResult> {
  const valid = validateUpload({ contentType: input.contentType, sizeBytes: input.sizeBytes });
  if (!valid.ok) return { ok: false, error: { code: 'invalid_upload', reason: valid.reason } };

  const checksum = normalizeSha256(input.sha256);
  if (!checksum) return { ok: false, error: { code: 'invalid_checksum' } };

  const now = deps.clock.now();
  const dayStart = startOfUtcDay(now);
  const mine = await deps.jobs.queryByOwner(input.ownerSub);
  const decision = admit({
    emailVerified: input.emailVerified,
    active: mine.filter((j) => !isTerminal(j.status)).length,
    createdToday: mine.filter((j) => j.createdAt.getTime() >= dayStart).length,
    limits: input.limits,
    billing: input.billing,
  });
  if (!decision.allow) {
    return {
      ok: false,
      error: {
        code: 'not_admitted',
        reason: decision.reason,
        ...(decision.plan !== undefined ? { plan: decision.plan } : {}),
      },
    };
  }

  const uploadId = deps.newId();
  const key = uploadKey(input.ownerSub, uploadId);
  const contentType = 'video/mp4';
  const url = await deps.uploads.presignPut({
    key,
    contentType,
    sizeBytes: input.sizeBytes,
    sha256: checksum,
    expiresInSec: UPLOAD_URL_TTL_SEC,
  });

  return {
    ok: true,
    uploadId,
    uploadKey: key,
    url,
    expiresAt: new Date(now.getTime() + UPLOAD_URL_TTL_SEC * 1000).toISOString(),
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(input.sizeBytes),
      'x-amz-checksum-sha256': checksum,
    },
  };
}
