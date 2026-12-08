import { z } from "zod";
import { applyEvent, isTerminal, type JobEvent } from "../../shared/jobState";
import { userSafeMessage } from "../../shared/sanitize";
import { logTransition } from "../_lib/log";
import type { Clock, JobRecord, JobStore, Logger, UsageStore } from "../_lib/types";
import { recordUsage } from "../_lib/usage";

/** Unknown fields are stripped: the SnapSoft signal contract is not final. */
export const workerEventSchema = z.object({
  jobId: z.string().min(1).max(128),
  event: z.enum(["worker_started", "worker_succeeded", "worker_failed", "worker_stopped"]),
  reason: z.string().max(8000).optional(),
  artifacts: z
    .array(
      z.object({
        name: z.string().min(1).max(256),
        key: z.string().min(1).max(1024),
        sizeBytes: z.number().nonnegative().optional(),
      }),
    )
    .max(50)
    .optional(),
  inputSeconds: z.number().nonnegative().optional(),
});

export type IngestOutcome = "applied" | "ignored" | "invalid";

export async function ingestWorkerEvent(
  deps: { jobs: JobStore; clock: Clock; log: Logger; usage?: UsageStore },
  raw: unknown,
): Promise<IngestOutcome> {
  const parsed = workerEventSchema.safeParse(raw);
  if (!parsed.success) return "invalid";
  const ev = parsed.data;

  const job = await deps.jobs.get(ev.jobId);
  if (!job) return "ignored";

  const event: JobEvent = ev.event;
  const r = applyEvent({ status: job.status, failedByTimeout: job.failedByTimeout }, event);
  if (!r.ok) return "ignored";

  const now = deps.clock.now().toISOString();
  const terminal = isTerminal(r.next.status);
  const patch: Partial<JobRecord> = {
    status: r.next.status,
    failedByTimeout: r.next.failedByTimeout,
    // A late worker report replaces any timeout reason.
    failureReason: r.next.status === "failed" ? userSafeMessage(ev.reason ?? "") : undefined,
    ...(event === "worker_started" ? { startedAt: now } : {}),
    ...(terminal ? { finishedAt: now } : {}),
    ...(r.next.status === "succeeded" && ev.artifacts ? { artifacts: ev.artifacts } : {}),
  };
  const updated = await deps.jobs.update(job.id, patch, job.status);
  if (!updated) return "ignored";

  logTransition(deps.log, job, job.status, r.next.status, deps.clock.now());
  if (terminal) await recordUsage(deps.usage, updated, ev.inputSeconds);
  return "applied";
}
