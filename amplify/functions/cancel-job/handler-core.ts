import { authorizeJobAccess } from '../../shared/authz';
import { applyEvent, type JobStatus } from '../../shared/jobState';
import { redactForLog } from '../../shared/sanitize';
import type { ClockPort } from '../../shared/ports/clock';
import type { JobStorePort } from '../../shared/ports/jobStore';
import type { UsagePort } from '../../shared/ports/usage';
import type { WorkerSignalPort } from '../../shared/ports/workerSignal';

export type CancelJobDeps = {
  jobs: Pick<JobStorePort, 'get' | 'update'>;
  signal: WorkerSignalPort;
  clock: ClockPort;
  /** Optional: records the terminal usage row when canceling a queued job. */
  usage?: UsagePort;
  /** Optional structured log sink for non-fatal failures. */
  log?: (line: string) => void;
};

export type CancelJobResult =
  | { ok: true; status: JobStatus }
  | { ok: false; error: 'not_found' | 'invalid_transition' | 'conflict' | 'signal_failed' };

const MAX_ATTEMPTS = 3;

export async function cancelJob(
  deps: CancelJobDeps,
  callerSub: string,
  jobId: string,
): Promise<CancelJobResult> {
  // True once this call has delivered a stop signal; if the worker's
  // worker_stopped then wins the status race, a re-read finds the job canceled
  // and the cancel is still a success for the caller.
  let signaled = false;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const job = await deps.jobs.get(jobId);
    // A missing job and a foreign job look the same to the caller.
    if (!job || authorizeJobAccess(callerSub, job) !== 'allow') {
      return { ok: false, error: 'not_found' };
    }
    if (signaled && job.status === 'canceled') {
      return { ok: true, status: 'canceled' };
    }
    // A previous attempt committed `cancel_requested` but failed to deliver the
    // signal. The status update is already done, so a retry only needs to send
    // the signal again (the state machine rejects `user_cancel` here).
    if (job.status === 'cancel_requested') {
      try {
        await deps.signal.requestCancel(jobId);
      } catch {
        return { ok: false, error: 'signal_failed' };
      }
      return { ok: true, status: 'cancel_requested' };
    }
    const t = applyEvent(
      { status: job.status, failedByTimeout: job.failedByTimeout },
      'user_cancel',
    );
    if (!t.ok) return { ok: false, error: 'invalid_transition' };

    const patch =
      t.next.status === 'canceled'
        ? { status: t.next.status, finishedAt: deps.clock.now() }
        : { status: t.next.status };
    // A queued job may already have an SQS message in flight. Deliver the stop
    // signal before committing the terminal state so a failure stays retryable
    // (the job is still queued if the signal cannot be sent).
    const needsQueuedStop =
      job.status === 'queued' && t.next.status === 'canceled' && job.enqueuedAt !== undefined;
    if (needsQueuedStop) {
      try {
        await deps.signal.requestCancel(jobId);
        signaled = true;
      } catch {
        return { ok: false, error: 'signal_failed' };
      }
    }
    const res = await deps.jobs.update(jobId, job.status, patch);
    if (!res.ok) {
      if (res.reason === 'not_found') return { ok: false, error: 'not_found' };
      continue; // status changed under us: re-read and re-evaluate
    }
    if (t.next.status === 'cancel_requested') {
      try {
        await deps.signal.requestCancel(jobId);
      } catch {
        return { ok: false, error: 'signal_failed' };
      }
    } else if (t.next.status === 'canceled') {
      // Terminal now: no worker event will arrive, so record usage here.
      await deps.usage
        ?.createIfAbsent({
          id: job.id,
          ownerSub: job.ownerSub,
          source: job.source,
          target: job.target,
          finalStatus: 'canceled',
        })
        .catch((e) => {
          deps.log?.(
            redactForLog(
              `usage_record_failed:${job.id}:${e instanceof Error ? e.message : String(e)}`,
            ),
          );
        });
    }
    return { ok: true, status: t.next.status };
  }
  return { ok: false, error: 'conflict' };
}
