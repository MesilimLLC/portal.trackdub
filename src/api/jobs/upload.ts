import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { dataClient } from "./client";
import { unwrap } from "./hooks";

export type UploadHandle = { abort: () => void };

const HASH_CHUNK = 8 * 1024 * 1024;

/** Streaming SHA-256 so a 1 GiB file is never held in memory at once. */
export async function sha256Hex(
  file: Blob,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const hash = sha256.create();
  for (let offset = 0; offset < file.size; offset += HASH_CHUNK) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    hash.update(new Uint8Array(await file.slice(offset, offset + HASH_CHUNK).arrayBuffer()));
    onProgress?.(Math.min(1, (offset + HASH_CHUNK) / file.size));
  }
  return bytesToHex(hash.digest());
}

export type ReservedUpload = { uploadId: string; url: string; headers: Record<string, string> };

/** Asks the backend for a presigned PUT bound to this file's length and checksum. */
export async function reserveUpload(file: Blob, sha256: string): Promise<ReservedUpload> {
  const res = unwrap(
    await dataClient().mutations.reserveUpload({
      contentType: "video/mp4",
      sizeBytes: file.size,
      sha256,
    }),
  );
  const headers = typeof res.headers === "string" ? JSON.parse(res.headers) : (res.headers ?? {});
  return { uploadId: res.uploadId, url: res.url, headers: headers as Record<string, string> };
}

/** PUT to the presigned URL with progress and abort. */
export function putFile(
  reserved: ReservedUpload,
  file: Blob,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", reserved.url);
    for (const [k, v] of Object.entries(reserved.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Upload failed (${xhr.status}).`));
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection and retry."));
    xhr.onabort = () => reject(new DOMException("Upload aborted", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    if (signal?.aborted) return xhr.abort();
    xhr.send(file);
  });
}
