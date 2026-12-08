import { useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_UPLOAD_BYTES,
  validateUpload,
  type UploadRejection,
} from "../../../amplify/shared/upload";
import { putFile, reserveUpload, sha256Hex } from "@/api/jobs/upload";
import { formatBytes } from "@/api/jobs/types";
import { Button } from "@/components/portal";

export type UploadedInput = { uploadId: string; fileName: string; sizeBytes: number };

type Phase = "hashing" | "uploading" | "done" | "failed";
type Draft = { file: File; phase: Phase; progress: number; error?: string; uploadId?: string };

export function rejectionMessage(reason: UploadRejection): string {
  switch (reason) {
    case "type":
      return "Only MP4 video files are supported.";
    case "empty":
      return "That file is empty.";
    case "size":
      return `That file is larger than ${formatBytes(MAX_UPLOAD_BYTES)}.`;
  }
}

/** Browsers sometimes leave `type` empty for .mp4 files. */
export function contentTypeOf(file: File): string {
  return file.type || (file.name.toLowerCase().endsWith(".mp4") ? "video/mp4" : "");
}

type Props = {
  onUploaded: (input: UploadedInput) => void;
  onCleared: () => void;
  disabled?: boolean;
};

/**
 * Validates the file in the browser, asks the backend for a presigned URL
 * bound to the file's size and checksum, and uploads with progress. A failed
 * or canceled upload stays as a draft with retry and discard.
 */
export function FileDropZone({ onUploaded, onCleared, disabled = false }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [rejection, setRejection] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback(
    async (file: File) => {
      const controller = new AbortController();
      abortRef.current = controller;
      const patch = (p: Partial<Draft>) =>
        setDraft((d) => (d && d.file === file ? { ...d, ...p } : d));
      try {
        patch({ phase: "hashing", progress: 0, error: undefined });
        const checksum = await sha256Hex(file, (f) => patch({ progress: f }), controller.signal);
        const reserved = await reserveUpload(file, checksum);
        patch({ phase: "uploading", progress: 0, uploadId: reserved.uploadId });
        await putFile(reserved, file, (f) => patch({ progress: f }), controller.signal);
        patch({ phase: "done", progress: 1 });
        onUploaded({ uploadId: reserved.uploadId, fileName: file.name, sizeBytes: file.size });
      } catch (err) {
        const aborted = err instanceof DOMException && err.name === "AbortError";
        patch({
          phase: "failed",
          error: aborted
            ? "Upload canceled."
            : err instanceof Error
              ? err.message
              : "Upload failed.",
        });
        onCleared();
      }
    },
    [onUploaded, onCleared],
  );

  function accept(file: File | undefined) {
    if (!file || disabled) return;
    const check = validateUpload({ contentType: contentTypeOf(file), sizeBytes: file.size });
    if (!check.ok) {
      setRejection(rejectionMessage(check.reason));
      return;
    }
    setRejection(null);
    setDraft({ file, phase: "hashing", progress: 0 });
    void run(file);
  }

  function discard() {
    abortRef.current?.abort();
    setDraft(null);
    setRejection(null);
    onCleared();
    if (inputRef.current) inputRef.current.value = "";
  }

  const busy = draft?.phase === "hashing" || draft?.phase === "uploading";

  return (
    <div className="space-y-3">
      {!draft && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            accept(e.dataTransfer.files[0]);
          }}
          className={`rounded-md border-2 border-dashed p-8 text-center ${dragging ? "border-indigo-500 bg-indigo-50" : "border-gray-300"}`}
        >
          <p className="text-sm text-gray-700">Drag an MP4 video here, or</p>
          <label className="mt-2 inline-block cursor-pointer text-sm font-medium text-indigo-700 underline focus-within:ring-2">
            choose a file
            <input
              ref={inputRef}
              type="file"
              accept="video/mp4,.mp4"
              className="sr-only"
              disabled={disabled}
              onChange={(e) => accept(e.target.files?.[0])}
            />
          </label>
          <p className="mt-2 text-xs text-gray-500">
            MP4 only, up to {formatBytes(MAX_UPLOAD_BYTES)}.
          </p>
        </div>
      )}

      {rejection && (
        <p role="alert" className="text-sm text-red-700">
          {rejection}
        </p>
      )}

      {draft && (
        <div className="space-y-2 rounded-md border border-gray-200 p-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <p className="truncate text-sm font-medium text-gray-900" title={draft.file.name}>
              {draft.file.name}
            </p>
            <p className="shrink-0 text-xs text-gray-500">{formatBytes(draft.file.size)}</p>
          </div>
          {(busy || draft.phase === "done") && (
            <>
              <div
                role="progressbar"
                aria-label={draft.phase === "hashing" ? "Preparing file" : "Upload progress"}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(draft.progress * 100)}
                className="h-2 overflow-hidden rounded bg-gray-100"
              >
                <div
                  className="h-full bg-indigo-600 transition-all"
                  style={{ width: `${Math.round(draft.progress * 100)}%` }}
                />
              </div>
              <p className="text-xs text-gray-600">
                {draft.phase === "hashing" && "Preparing file…"}
                {draft.phase === "uploading" && `Uploading… ${Math.round(draft.progress * 100)}%`}
                {draft.phase === "done" && "Upload complete."}
              </p>
            </>
          )}
          {draft.phase === "failed" && (
            <p role="alert" className="text-sm text-red-700">
              {draft.error}
            </p>
          )}
          <div className="flex gap-2">
            {busy && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => abortRef.current?.abort()}
              >
                Cancel upload
              </Button>
            )}
            {draft.phase === "failed" && (
              <Button type="button" size="sm" onClick={() => void run(draft.file)}>
                Retry upload
              </Button>
            )}
            {!busy && (
              <Button type="button" size="sm" variant="secondary" onClick={discard}>
                {draft.phase === "done" ? "Remove file" : "Discard"}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
