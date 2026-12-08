export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GiB
export const MP4_CONTENT_TYPE = "video/mp4";

export type UploadRejection = "type" | "size" | "empty";

export function validateUpload(f: {
  contentType: string;
  sizeBytes: number;
}): { ok: true } | { ok: false; reason: UploadRejection } {
  if (f.contentType.trim().toLowerCase() !== MP4_CONTENT_TYPE) return { ok: false, reason: "type" };
  if (!Number.isFinite(f.sizeBytes) || f.sizeBytes <= 0) return { ok: false, reason: "empty" };
  if (f.sizeBytes > MAX_UPLOAD_BYTES) return { ok: false, reason: "size" };
  return { ok: true };
}

export function uploadKey(ownerSub: string, uploadId: string): string {
  return `uploads/${ownerSub}/${uploadId}/input.mp4`;
}

/** True only for keys of the exact form uploads/{ownerSub}/{id}/input.mp4. */
export function ownsUploadKey(ownerSub: string, key: string): boolean {
  if (!ownerSub || ownerSub.includes("/")) return false;
  const parts = key.split("/");
  return (
    parts.length === 4 &&
    parts[0] === "uploads" &&
    parts[1] === ownerSub &&
    parts[2].length > 0 &&
    parts[2] !== "." &&
    parts[2] !== ".." &&
    parts[3] === "input.mp4"
  );
}
