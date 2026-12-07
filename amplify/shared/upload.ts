export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GiB
export const MP4_CONTENT_TYPE = 'video/mp4';

export type UploadValidation =
  | { ok: true }
  | { ok: false; reason: 'type' | 'size' | 'empty' };

export function validateUpload(f: {
  contentType: string;
  sizeBytes: number;
}): UploadValidation {
  if (f.contentType.trim().toLowerCase() !== MP4_CONTENT_TYPE) {
    return { ok: false, reason: 'type' };
  }
  if (!Number.isFinite(f.sizeBytes) || f.sizeBytes <= 0) {
    return { ok: false, reason: 'empty' };
  }
  if (f.sizeBytes > MAX_UPLOAD_BYTES) return { ok: false, reason: 'size' };
  return { ok: true };
}

/** uploads/{sub}/{id}/input.mp4 */
export function uploadKey(ownerSub: string, uploadId: string): string {
  return `uploads/${ownerSub}/${uploadId}/input.mp4`;
}

/** True only if key is exactly the server-chosen key shape under the owner's prefix. */
export function ownsUploadKey(ownerSub: string, key: string): boolean {
  if (ownerSub === '' || ownerSub.includes('/')) return false;
  const prefix = `uploads/${ownerSub}/`;
  if (!key.startsWith(prefix)) return false;
  const rest = key.slice(prefix.length).split('/');
  return (
    rest.length === 2 && rest[0] !== '' && rest[0] !== '.' && rest[0] !== '..' && rest[1] === 'input.mp4'
  );
}
