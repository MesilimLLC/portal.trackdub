import type { JobStatus } from './jobState';

/** Download actions are shown only for succeeded jobs, even when the artifact list is empty. */
export function downloadActionsVisible(status: JobStatus): boolean {
  return status === 'succeeded';
}

/** Returns a new array ordered by `createdAt`, newest first. */
export function sortJobsNewestFirst<T extends { createdAt: string }>(jobs: T[]): T[] {
  return [...jobs].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}
