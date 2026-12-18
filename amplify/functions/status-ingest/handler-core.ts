import { applyEvent, isTerminal, type JobStatus } from '../../shared/jobState';
import { isJobScopedArtifactKey } from '../../shared/artifact';
import type { ClockPort } from '../../shared/ports/clock';
import type { JobPatch, JobRow, JobStorePort } from '../../shared/ports/jobStore';
import type { UsagePort, UsageRecord } from '../../shared/ports/usage';
import { parseWorkerStatusEvent, type WorkerStatusEvent } from '../../shared/ports/workerSignal';
import { redactForLog, userSafeMessage } from '../../shared/sanitize';

export type { UsagePort, UsageRecord };

export type SqsRecordLike = { messageId: string; body: string; eventSourceARN?: string };
export type BatchResponse = { batchItemFailures: { itemIdentifier: string }[] };

export type StatusIngestDeps = {
  store: JobStorePort;
  usage: UsagePort;
  clock: ClockPort;
  /** Only records from these queue ARNs are accepted (the SnapSoft status queue). */
  allowedQueueArns: readonly string[];
  /** Prefix artifacts must live under (`<prefix><jobId>/...`). */
  artifactPrefix?: string;
  log?: (line: string) => void;
  maxConflictRetries?: number;
};

const DEFAULT_FAILURE_MESSAGE = 'The job could not be completed.';

type Outcome = 'applied' | 'ignored';

function buildPatch(
  ev: WorkerStatusEvent,
  next: { status: JobStatus; failedByTimeout: boolean },
  job: JobRow,
  now: Date,
  artifactPrefix?: string,
  log?: (line: string) => void,
): JobPatch {
  const patch: JobPatch = { status: next.status, failedByTimeout: next.failedByTimeout };
  switch (ev.event) {
    case 'worker_started':
      patch.startedAt = job.startedAt ?? now;
      break;
    case 'worker_succeeded':
      // Only accept artifacts under this job's own prefix. Log when a non-empty
      // list is filtered down so a prefix mismatch is visible instead of silent.
      {
        const raw = ev.artifacts ?? [];
        const scoped = raw.filter((a) => isJobScopedArtifactKey(job.id, a.key, artifactPrefix));
        if (scoped.length < raw.length) {
          log?.(
            `status-ingest: dropped ${raw.length - scoped.length} artifact(s) outside job prefix for ${job.id}`,
          );
        }
        patch.artifacts = scoped;
      }
      patch.finishedAt = now;
      // A late success replaces a timeout failure: drop the timeout reason.
      patch.failureReason = undefined;
      break;
    case 'worker_failed': {
      const safe = userSafeMessage(ev.reason ?? '');
      patch.failureReason = safe.length > 0 ? safe : DEFAULT_FAILURE_MESSAGE;
      patch.finishedAt = now;
      break;
    }
    case 'worker_stopped':
      patch.finishedAt = now;
      patch.failureReason = undefined;
      break;
  }
  return patch;
}

async function recordUsage(job: JobRow, deps: StatusIngestDeps): Promise<void> {
  await deps.usage.createIfAbsent({
    id: job.id,
    ownerSub: job.ownerSub,
    source: job.source,
    target: job.target,
    finalStatus: job.status,
  });
  // Keep an existing row in sync when a late outcome changed the final status.
  await deps.usage.setFinalStatus?.(job.id, job.status);
}

async function applyToJob(ev: WorkerStatusEvent, deps: StatusIngestDeps): Promise<Outcome> {
  const log = deps.log ?? (() => undefined);
  const retries = deps.maxConflictRetries ?? 3;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const job = await deps.store.get(ev.jobId);
    if (!job) {
      log(`status-ingest: unknown job ${ev.jobId}`);
      return 'ignored';
    }
    const res = applyEvent({ status: job.status, failedByTimeout: job.failedByTimeout }, ev.event);
    if (!res.ok) {
      log(`status-ingest: ignored ${ev.event} for job ${job.id} in status ${job.status}`);
      // Redelivery after a usage-write failure lands here; heal it (conditional create).
      if (isTerminal(job.status) && !job.failedByTimeout) await recordUsage(job, deps);
      return 'ignored';
    }
    const patch = buildPatch(ev, res.next, job, deps.clock.now(), deps.artifactPrefix, log);
    const upd = await deps.store.update(job.id, job.status, patch);
    if (!upd.ok) {
      if (upd.reason === 'not_found') return 'ignored';
      continue; // conflict: re-read and re-evaluate
    }
    if (isTerminal(upd.job.status)) await recordUsage(upd.job, deps);
    return 'applied';
  }
  throw new Error('conflict_retries_exhausted');
}

/** Returns true when the record was handled (acknowledge), throws to request redelivery. */
async function processRecord(rec: SqsRecordLike, deps: StatusIngestDeps): Promise<void> {
  const log = deps.log ?? (() => undefined);
  if (!rec.eventSourceARN || !deps.allowedQueueArns.includes(rec.eventSourceARN)) {
    log(`status-ingest: dropped record ${rec.messageId} from unexpected source`);
    return;
  }
  const parsed = parseWorkerStatusEvent(rec.body);
  if (!parsed.ok) {
    log(`status-ingest: dropped record ${rec.messageId}: ${parsed.error}`);
    return;
  }
  await applyToJob(parsed.value, deps);
}

export async function handleStatusBatch(
  records: readonly SqsRecordLike[],
  deps: StatusIngestDeps,
): Promise<BatchResponse> {
  const failures: { itemIdentifier: string }[] = [];
  const log = deps.log;
  const safeLog = log ? (line: string) => log(redactForLog(line)) : undefined;
  const safeDeps = { ...deps, log: safeLog };
  for (const rec of records) {
    try {
      await processRecord(rec, safeDeps);
    } catch (e) {
      safeLog?.(
        `status-ingest: record ${rec.messageId} failed: ${e instanceof Error ? e.message : String(e)}`,
      );
      failures.push({ itemIdentifier: rec.messageId });
    }
  }
  return { batchItemFailures: failures };
}
