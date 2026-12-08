import type { JobStatus } from "../../../amplify/shared/jobState";
import { isTerminal } from "../../../amplify/shared/jobState";

export type { JobStatus };

export type ArtifactView = { name: string; key: string; sizeBytes?: number };

export type JobView = {
  id: string;
  source: string;
  target: string;
  status: JobStatus;
  failureReason?: string;
  createdAt: string;
  queuedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  artifacts: ArtifactView[];
};

type Nullable<T> = { [K in keyof T]: T[K] | null | undefined };

/** Maps a Data model row (nullable fields) to the view the UI uses. */
export function toJobView(
  row: Nullable<{
    id: string;
    source: string;
    target: string;
    status: JobStatus;
    failureReason: string;
    createdAt: string;
    queuedAt: string;
    startedAt: string;
    finishedAt: string;
    artifacts: Array<Nullable<ArtifactView> | null>;
  }>,
): JobView {
  return {
    id: row.id ?? "",
    source: row.source ?? "",
    target: row.target ?? "",
    status: row.status ?? "queued",
    ...(row.failureReason ? { failureReason: row.failureReason } : {}),
    createdAt: row.createdAt ?? row.queuedAt ?? "",
    ...(row.queuedAt ? { queuedAt: row.queuedAt } : {}),
    ...(row.startedAt ? { startedAt: row.startedAt } : {}),
    ...(row.finishedAt ? { finishedAt: row.finishedAt } : {}),
    artifacts: (row.artifacts ?? [])
      .filter((a): a is NonNullable<typeof a> => !!a && !!a.name && !!a.key)
      .map((a) => ({
        name: a.name!,
        key: a.key!,
        ...(typeof a.sizeBytes === "number" ? { sizeBytes: a.sizeBytes } : {}),
      })),
  };
}

export const isActive = (j: Pick<JobView, "status">): boolean => !isTerminal(j.status);

export const STATUS_LABEL: Record<JobStatus, string> = {
  uploading: "Uploading",
  queued: "Queued",
  running: "Running",
  cancel_requested: "Canceling",
  canceled: "Canceled",
  succeeded: "Done",
  failed: "Failed",
};

export function formatBytes(n: number | undefined): string {
  if (n === undefined) return "";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}
