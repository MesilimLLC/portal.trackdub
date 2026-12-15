import { getDataClient, unwrap, type ReserveUploadRecord } from "@/api/amplify-client";

export interface UploadedMedia {
  uploadId: string;
  uploadKey: string;
  fileName: string;
  fileSize: number;
}

/** S3 expects the checksum header as base64, but reserveUpload accepts hex too. */
async function sha256Hex(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function parseHeaders(raw: unknown): Record<string, string> {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" ? (raw as Record<string, string>) : {};
}

/**
 * Uploads directly to S3 with the presigned PUT from `reserveUpload`.
 * `Content-Length` is a forbidden browser header; the browser sets it from the
 * body, and the presigned signature still matches.
 */
function putWithProgress(
  url: string,
  file: File,
  headers: Record<string, string>,
  onProgress: (percent: number) => void,
  setRequest: (xhr: XMLHttpRequest | null) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    setRequest(xhr);
    xhr.open("PUT", url);
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === "content-length") continue;
      xhr.setRequestHeader(key, value);
    }
    xhr.timeout = 15 * 60 * 1000;
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    });
    xhr.addEventListener("load", () => {
      setRequest(null);
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Upload failed (${xhr.status}). Retry.`));
    });
    xhr.addEventListener("error", () => {
      setRequest(null);
      reject(new Error("Network error during upload."));
    });
    xhr.addEventListener("timeout", () => {
      setRequest(null);
      reject(new Error("Upload timed out. Retry."));
    });
    xhr.addEventListener("abort", () => {
      setRequest(null);
      reject(new DOMException("Upload aborted", "AbortError"));
    });
    xhr.send(file);
  });
}

/** Reserves an upload slot, PUTs the file to S3, and returns the upload id. */
export async function uploadMedia(
  file: File,
  onProgress: (percent: number) => void,
  setRequest: (xhr: XMLHttpRequest | null) => void,
): Promise<UploadedMedia> {
  const sha256 = await sha256Hex(file);
  const reserved = await getDataClient().mutations.reserveUpload({
    contentType: "video/mp4",
    sizeBytes: file.size,
    sha256,
  });
  const ticket = unwrap<ReserveUploadRecord | null>(reserved, "Could not start the upload.");
  if (!ticket) throw new Error("Could not start the upload.");

  await putWithProgress(ticket.url, file, parseHeaders(ticket.headers), onProgress, setRequest);

  return {
    uploadId: ticket.uploadId,
    uploadKey: ticket.uploadKey,
    fileName: file.name,
    fileSize: file.size,
  };
}
