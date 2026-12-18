import { createHash } from 'node:crypto';
import type { LanguagePair } from '../../shared/catalog';
import { buildJobMessage } from '../../shared/jobMessage';
import {
  applyEvent,
  evaluateDeadline,
  isTerminal,
  type Deadlines,
  type JobEvent,
  type JobStatus,
} from '../../shared/jobState';
import type { ClockPort } from '../../shared/ports/clock';
import { QueueRejectedError, type JobQueuePort } from '../../shared/ports/jobQueue';
import type { JobRow, JobStorePort } from '../../shared/ports/jobStore';
import type { UsagePort } from '../../shared/ports/usage';
import { redactForLog, userSafeMessage } from '../../shared/sanitize';

/** A queued job with no enqueuedAt older than this is re-sent or failed (design: job lifecycle). */
export const UNENQUEUED_GRACE_MS = 2 * 60 * 1000;

export const TIMEOUT_REASON = 'This job took too long and was stopped. Please try again.';
export const ENQUEUE_FAILED_REASON = 'We could not start this job. Please try again.';

export type ReconcileDeps = {
  jobs: JobStorePort;
  queue: JobQueuePort;
  clock: ClockPort;
  usage: UsagePort;
  loadDeadlines(): Promise<Deadlines>;
  loadCatalog(): Promise<LanguagePair[]>;
  /** Receives already-redacted single-line log entries. */
  log(line: string): void;
};

export type ReconcileSummary = {
  scanned: number;
  timedOut: number;
  resent: number;
  failed: number;
  errors: number;
};

/** sha256 hex prefix of the owner ID, so logs never carry the raw sub. */
export function hashOwner(ownerSub: string): string {
  return createHash('sha256').update(ownerSub).digest('hex').slice(0, 16);
}

function logTransition(
  deps: ReconcileDeps,
  job: JobRow,
  transition: string,
  from: JobStatus,
  to: JobStatus,
): void {
  deps.log(
    redactForLog(
      JSON.stringify({
        fn: 'reconcile',
        jobId: job.id,
        owner: hashOwner(job.ownerSub),
        transition,
        from,
        to,
        at: deps.clock.now().toISOString(),
      }),
    ),
  );
}

/**
 * Conditional create of the job's UsageRecord (exactly once per job, shared with
 * status-ingest). A failure is logged, not thrown: the job is already terminal and
 * the transition must still count.
 */
async function recordUsage(deps: ReconcileDeps, job: JobRow): Promise<boolean> {
  try {
    await deps.usage.createIfAbsent({
      id: job.id,
      ownerSub: job.ownerSub,
      source: job.source,
      target: job.target,
      finalStatus: job.status,
    });
    return true;
  } catch (e) {
    deps.log(
      redactForLog(
        JSON.stringify({
          fn: 'reconcile',
          jobId: job.id,
          owner: hashOwner(job.ownerSub),
          error: `usage_record_failed: ${e instanceof Error ? e.message : String(e)}`,
          at: deps.clock.now().toISOString(),
        }),
      ),
    );
    return false;
  }
}

/** Applies `event` to the job and stores the result; returns false on a lost race or invalid transition. */
async function transition(
  deps: ReconcileDeps,
  job: JobRow,
  event: JobEvent,
  reason: string,
  summary: ReconcileSummary,
): Promise<boolean> {
  const res = applyEvent({ status: job.status, failedByTimeout: job.failedByTimeout }, event);
  if (!res.ok) return false;
  const upd = await deps.jobs.update(job.id, job.status, {
    status: res.next.status,
    failedByTimeout: res.next.failedByTimeout,
    failureReason: userSafeMessage(reason),
    finishedAt: deps.clock.now(),
  });
  if (!upd.ok) return false; // someone else (status-ingest, cancel) moved it first
  logTransition(deps, job, event, job.status, res.next.status);
  if (isTerminal(upd.job.status)) {
    if (!(await recordUsage(deps, upd.job))) summary.errors++;
  }
  return true;
}

async function resendOrFail(
  deps: ReconcileDeps,
  job: JobRow,
  catalog: LanguagePair[],
  summary: ReconcileSummary,
): Promise<void> {
  const pair = catalog.find((p) => p.source === job.source && p.target === job.target);
  if (!pair) {
    if (await transition(deps, job, 'worker_failed', ENQUEUE_FAILED_REASON, summary))
      summary.failed++;
    return;
  }
  try {
    // The message carries the job ID, so a duplicate send dedupes on the worker claim.
    await deps.queue.send(buildJobMessage(job, pair));
  } catch (e) {
    if (e instanceof QueueRejectedError) {
      if (await transition(deps, job, 'worker_failed', ENQUEUE_FAILED_REASON, summary))
        summary.failed++;
      return;
    }
    throw e;
  }
  const upd = await deps.jobs.update(job.id, 'queued', { enqueuedAt: deps.clock.now() });
  if (upd.ok) {
    summary.resent++;
    logTransition(deps, job, 'resent', 'queued', 'queued');
  }
}

async function reconcileJob(
  deps: ReconcileDeps,
  job: JobRow,
  deadlines: Deadlines,
  getCatalog: () => Promise<LanguagePair[]>,
  summary: ReconcileSummary,
): Promise<void> {
  const now = deps.clock.now();
  const verdict = evaluateDeadline(
    { status: job.status, queuedAt: job.queuedAt, startedAt: job.startedAt },
    now,
    deadlines,
  );
  if (verdict === 'timeout') {
    if (await transition(deps, job, 'deadline_exceeded', TIMEOUT_REASON, summary))
      summary.timedOut++;
    return;
  }
  if (
    job.status === 'queued' &&
    !job.enqueuedAt &&
    now.getTime() - job.queuedAt.getTime() > UNENQUEUED_GRACE_MS
  ) {
    await resendOrFail(deps, job, await getCatalog(), summary);
  }
}

/** One reconcile pass. A failure on one job never stops the others. */
export async function reconcile(deps: ReconcileDeps): Promise<ReconcileSummary> {
  const summary: ReconcileSummary = { scanned: 0, timedOut: 0, resent: 0, failed: 0, errors: 0 };
  const [active, deadlines] = await Promise.all([deps.jobs.listActive(), deps.loadDeadlines()]);

  let catalogP: Promise<LanguagePair[]> | undefined;
  const getCatalog = () => (catalogP ??= deps.loadCatalog());

  for (const job of active) {
    summary.scanned++;
    try {
      await reconcileJob(deps, job, deadlines, getCatalog, summary);
    } catch (e) {
      summary.errors++;
      catalogP = undefined; // a failed catalog load may be retried by the next job
      const msg = e instanceof Error ? e.message : String(e);
      deps.log(
        redactForLog(
          JSON.stringify({
            fn: 'reconcile',
            jobId: job.id,
            owner: hashOwner(job.ownerSub),
            error: msg,
            at: deps.clock.now().toISOString(),
          }),
        ),
      );
    }
  }
  return summary;
}
