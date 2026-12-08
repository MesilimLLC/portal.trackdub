import type { JobStatus } from "./jobState";

/** Download actions exist only for succeeded jobs, even with no artifacts. */
export function downloadActionsVisible(status: JobStatus): boolean {
  return status === "succeeded";
}

/** Returns a new array ordered newest first by `createdAt` (stable on ties). */
export function sortJobsNewestFirst<T extends { createdAt: string }>(jobs: T[]): T[] {
  return jobs
    .map((job, index) => ({ job, index, t: Date.parse(job.createdAt) }))
    .sort((a, b) => b.t - a.t || a.index - b.index)
    .map((x) => x.job);
}
