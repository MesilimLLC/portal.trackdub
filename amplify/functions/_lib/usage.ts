import type { JobRecord, UsageStore } from "./types";

/** Writes the per-job usage record when a job reaches a terminal status. */
export async function recordUsage(
  usage: UsageStore | undefined,
  job: JobRecord,
  inputSeconds?: number,
): Promise<void> {
  if (!usage) return;
  await usage.record({
    id: job.id,
    ownerSub: job.ownerSub,
    source: job.source,
    target: job.target,
    ...(inputSeconds !== undefined ? { inputSeconds } : {}),
    finalStatus: job.status,
  });
}
