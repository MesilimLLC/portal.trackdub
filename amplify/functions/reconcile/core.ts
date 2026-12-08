import { buildJobMessage } from "../../shared/jobMessage";
import { applyEvent, evaluateDeadline, type JobStatus } from "../../shared/jobState";
import { QUEUE_FAILURE_REASON } from "../create-job/core";
import { logTransition } from "../_lib/log";
import type {
  Clock,
  ConfigStore,
  JobQueuePort,
  JobRecord,
  JobStore,
  Logger,
  UsageStore,
} from "../_lib/types";
import { recordUsage } from "../_lib/usage";

export const TIMEOUT_REASON = "The job took too long and was stopped. Please try again.";
export const ENQUEUE_GRACE_MS = 2 * 60 * 1000;
const ACTIVE: JobStatus[] = ["queued", "running", "cancel_requested"];

export type ReconcileDeps = {
  jobs: JobStore;
  config: ConfigStore;
  queue: JobQueuePort;
  clock: Clock;
  log: Logger;
  usage?: UsageStore;
};

export async function reconcile(
  deps: ReconcileDeps,
): Promise<{ timedOut: number; resent: number; failed: number }> {
  const cfg = await deps.config.getConfig();
  const deadlines = {
    queuedMs: cfg.queuedDeadlineSec * 1000,
    runningMs: cfg.runningDeadlineSec * 1000,
  };
  const out = { timedOut: 0, resent: 0, failed: 0 };

  for (const status of ACTIVE) {
    for (const job of await deps.jobs.listByStatus(status)) {
      const now = deps.clock.now();
      const verdict = evaluateDeadline(
        {
          status: job.status,
          queuedAt: new Date(job.queuedAt),
          startedAt: job.startedAt ? new Date(job.startedAt) : undefined,
        },
        now,
        deadlines,
      );
      if (verdict === "timeout") {
        if (await failJob(deps, job, "deadline_exceeded", TIMEOUT_REASON)) out.timedOut++;
        continue;
      }
      if (
        job.status === "queued" &&
        !job.enqueuedAt &&
        now.getTime() - new Date(job.queuedAt).getTime() > ENQUEUE_GRACE_MS
      ) {
        try {
          // The message carries the job ID, so the worker claim dedupes a resend.
          await deps.queue.send(buildJobMessage(job, job));
          await deps.jobs.update(job.id, { enqueuedAt: now.toISOString() }, "queued");
          out.resent++;
        } catch {
          if (await failJob(deps, job, "enqueue_failed", QUEUE_FAILURE_REASON)) out.failed++;
        }
      }
    }
  }
  return out;
}

async function failJob(
  deps: ReconcileDeps,
  job: JobRecord,
  event: "deadline_exceeded" | "enqueue_failed",
  reason: string,
): Promise<boolean> {
  const r = applyEvent({ status: job.status, failedByTimeout: job.failedByTimeout }, event);
  if (!r.ok) return false;
  const updated = await deps.jobs.update(
    job.id,
    {
      status: r.next.status,
      failedByTimeout: r.next.failedByTimeout,
      failureReason: reason,
      finishedAt: deps.clock.now().toISOString(),
    },
    job.status,
  );
  if (!updated) return false;
  logTransition(deps.log, job, job.status, r.next.status, deps.clock.now());
  await recordUsage(deps.usage, updated);
  return true;
}
