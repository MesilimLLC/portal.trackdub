import { admit, type AdmissionReason } from '../../shared/admission';
import { resolvePreset, type LanguagePair } from '../../shared/catalog';
import { buildJobMessage, createJobRequestSchema } from '../../shared/jobMessage';
import { applyEvent, isTerminal } from '../../shared/jobState';
import type {
  ClockPort,
  IdempotencyPort,
  JobQueuePort,
  JobRow,
  JobStorePort,
  UploadStorePort,
  UsagePort,
} from '../../shared/ports';
import { QueueRejectedError } from '../../shared/ports/jobQueue';
import { redactForLog, userSafeMessage } from '../../shared/sanitize';
import { ownsUploadKey, uploadKey } from '../../shared/upload';

/** Reads the data createJob needs besides jobs: catalog, app config, entitlement. */
export interface CreateJobConfigPort {
  listLanguagePairs(): Promise<LanguagePair[]>;
  getAppConfig(): Promise<{
    limits: { maxActive: number; maxPerDay: number };
    billingEnabled: boolean;
  }>;
  getEntitlement(ownerSub: string): Promise<{ allowsJobs: boolean; plan: string } | undefined>;
}

export type CreateJobDeps = {
  jobs: JobStorePort;
  idempotency: IdempotencyPort;
  uploads: UploadStorePort;
  queue: JobQueuePort;
  config: CreateJobConfigPort;
  clock: ClockPort;
  newId: () => string;
  /** Optional: records the terminal usage row when a queue rejection fails the job. */
  usage?: UsagePort;
  /** Optional structured log sink for non-fatal failures. */
  log?: (line: string) => void;
};

export type Caller = { sub: string; emailVerified: boolean };

export type CreateJobError =
  | { code: 'validation'; message: string }
  | { code: 'upload_not_found'; message: string }
  | { code: 'idempotency_unresolved'; message: string }
  | { code: 'admission'; reason: AdmissionReason; plan?: string; message: string };

export type CreateJobResult = { ok: true; job: JobRow } | { ok: false; error: CreateJobError };

const QUEUE_FAILURE_REASON = 'The job could not be queued. Please try again.';

const fail = (error: CreateJobError): CreateJobResult => ({ ok: false, error });

function sameUtcDay(a: Date, b: Date): boolean {
  return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
}

export async function createJob(
  rawRequest: unknown,
  caller: Caller,
  deps: CreateJobDeps,
): Promise<CreateJobResult> {
  const parsed = createJobRequestSchema.safeParse(rawRequest);
  if (!parsed.success) {
    return fail({ code: 'validation', message: 'Invalid createJob request.' });
  }
  const req = parsed.data;

  // Idempotency first (Req 5.5, 5.9): a reused key returns the original job
  // unchanged, whatever the other parameters are. Nothing else runs.
  const jobId = deps.newId();
  const idem = await deps.idempotency.createIfAbsent(caller.sub, req.idempotencyKey, jobId);
  if (!idem.created) {
    const original = await deps.jobs.get(idem.jobId);
    if (original && original.ownerSub === caller.sub) return { ok: true, job: original };
    return fail({
      code: 'idempotency_unresolved',
      message: 'This idempotency key was already used. Retry shortly or use a new key.',
    });
  }

  // The claim is written before validation/admission so a reused key still
  // returns the original job. Every rejection or throw before `jobs.create`
  // must release it, otherwise the key points at a job that will never exist
  // and every retry returns `idempotency_unresolved`.
  const release = () =>
    deps.idempotency.release(caller.sub, req.idempotencyKey, jobId).catch(() => undefined);

  const prepare = async (): Promise<
    { ok: true; job: JobRow; pair: LanguagePair } | { ok: false; error: CreateJobError }
  > => {
    const pairs = await deps.config.listLanguagePairs();
    const pair = resolvePreset(pairs, req.source, req.target);
    if (!pair) {
      return {
        ok: false,
        error: {
          code: 'validation',
          message: `Unsupported language pair: ${req.source} to ${req.target}.`,
        },
      };
    }

    const inputKey = uploadKey(caller.sub, req.uploadId);
    const head = ownsUploadKey(caller.sub, inputKey)
      ? await deps.uploads.headObject(inputKey)
      : { exists: false };
    if (!head.exists) {
      return {
        ok: false,
        error: { code: 'upload_not_found', message: 'The uploaded video was not found.' },
      };
    }

    const now = deps.clock.now();
    const [appConfig, owned, entitlement] = await Promise.all([
      deps.config.getAppConfig(),
      deps.jobs.queryByOwner(caller.sub),
      deps.config.getEntitlement(caller.sub),
    ]);
    const decision = admit({
      emailVerified: caller.emailVerified,
      active: owned.filter((j) => !isTerminal(j.status)).length,
      createdToday: owned.filter((j) => sameUtcDay(j.createdAt, now)).length,
      limits: appConfig.limits,
      billing: { enabled: appConfig.billingEnabled, ...(entitlement ? { entitlement } : {}) },
    });
    if (!decision.allow) {
      return {
        ok: false,
        error: {
          code: 'admission',
          reason: decision.reason,
          ...(decision.plan ? { plan: decision.plan } : {}),
          message: `Job not admitted: ${decision.reason}.`,
        },
      };
    }

    const job: JobRow = {
      id: jobId,
      ownerSub: caller.sub,
      source: pair.source,
      target: pair.target,
      preset: pair.preset,
      ...(req.projectName ? { projectName: req.projectName } : {}),
      status: 'queued',
      failedByTimeout: false,
      uploadKey: inputKey,
      queuedAt: now,
      artifacts: [],
      createdAt: now,
    };
    return { ok: true, job, pair };
  };

  let prepared: Awaited<ReturnType<typeof prepare>>;
  try {
    prepared = await prepare();
  } catch (e) {
    await release();
    throw e;
  }
  if (!prepared.ok) {
    await release();
    return fail(prepared.error);
  }
  const { job, pair } = prepared;
  try {
    await deps.jobs.create(job);
  } catch (e) {
    // A timeout/5xx after the PutItem committed is indistinguishable from a
    // rejected write. Releasing the claim then would let a retry create a
    // second job for the same key, so only release when the job is confirmed
    // absent; if the check itself fails, keep the claim.
    let absent = false;
    try {
      absent = (await deps.jobs.get(jobId)) === undefined;
    } catch {
      // Unknown outcome: keep the claim rather than risk a duplicate job.
    }
    if (absent) await release();
    throw e;
  }

  try {
    await deps.queue.send(buildJobMessage(job, pair));
  } catch (e) {
    if (!(e instanceof QueueRejectedError)) throw e;
    // Never leave the row queued (Req 5.6). The job was never enqueued, so the
    // transition is the one from the pre-enqueue state.
    const t = applyEvent({ status: 'uploading', failedByTimeout: false }, 'enqueue_failed');
    const status = t.ok ? t.next.status : 'failed';
    const upd = await deps.jobs.update(jobId, 'queued', {
      status,
      failureReason: userSafeMessage(QUEUE_FAILURE_REASON),
      finishedAt: deps.clock.now(),
    });
    // Only record usage when this transition won; a concurrent cancel that won
    // the conditional update records its own terminal status.
    if (upd.ok) {
      await deps.usage
        ?.createIfAbsent({
          id: job.id,
          ownerSub: job.ownerSub,
          source: job.source,
          target: job.target,
          finalStatus: status,
        })
        .catch((e) => {
          deps.log?.(
            redactForLog(
              `usage_record_failed:${job.id}:${e instanceof Error ? e.message : String(e)}`,
            ),
          );
        });
    }
    return { ok: true, job: upd.ok ? upd.job : { ...job, status } };
  }

  const upd = await deps.jobs.update(jobId, 'queued', { enqueuedAt: deps.clock.now() });
  return { ok: true, job: upd.ok ? upd.job : ((await deps.jobs.get(jobId)) ?? job) };
}
