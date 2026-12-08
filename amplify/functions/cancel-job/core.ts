import { applyEvent } from "../../shared/jobState";
import { authorizeJobAccess } from "../../shared/authz";
import { ServiceError } from "../_lib/errors";
import { logTransition } from "../_lib/log";
import type {
  Caller,
  Clock,
  JobRecord,
  JobStore,
  Logger,
  UsageStore,
  WorkerSignalPort,
} from "../_lib/types";
import { recordUsage } from "../_lib/usage";

export async function cancelJob(
  deps: { jobs: JobStore; signal: WorkerSignalPort; clock: Clock; log: Logger; usage?: UsageStore },
  caller: Caller,
  jobId: string,
): Promise<JobRecord> {
  const job = await deps.jobs.get(jobId);
  if (!job || authorizeJobAccess(caller.sub, job) !== "allow") throw new ServiceError("not_found");

  const r = applyEvent({ status: job.status, failedByTimeout: job.failedByTimeout }, "user_cancel");
  if (!r.ok) throw new ServiceError("invalid_transition");

  const finished =
    r.next.status === "canceled" ? { finishedAt: deps.clock.now().toISOString() } : {};
  const updated = await deps.jobs.update(
    job.id,
    { status: r.next.status, ...finished },
    job.status,
  );
  // Lost a race with the worker or the reconciler: report the state error.
  if (!updated) throw new ServiceError("invalid_transition");

  logTransition(deps.log, job, job.status, r.next.status, deps.clock.now());
  if (r.next.status === "cancel_requested") await deps.signal.requestCancel(job.id);
  else await recordUsage(deps.usage, updated);
  return updated;
}
