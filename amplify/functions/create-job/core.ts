import { createHash, randomUUID } from "node:crypto";
import { resolvePreset } from "../../shared/catalog";
import { buildJobMessage, createJobRequestSchema } from "../../shared/jobMessage";
import { applyEvent } from "../../shared/jobState";
import { ownsUploadKey, uploadKey } from "../../shared/upload";
import { enforceAdmission } from "../_lib/admission";
import { ServiceError } from "../_lib/errors";
import { logTransition } from "../_lib/log";
import type {
  Caller,
  Clock,
  ConfigStore,
  IdempotencyStore,
  JobQueuePort,
  JobRecord,
  JobStore,
  Logger,
  UploadStore,
} from "../_lib/types";

export const QUEUE_FAILURE_REASON =
  "The job could not be submitted for processing. Please try again.";

export type CreateJobDeps = {
  jobs: JobStore;
  idempotency: IdempotencyStore;
  config: ConfigStore;
  uploads: UploadStore;
  queue: JobQueuePort;
  clock: Clock;
  log: Logger;
  newId?: () => string;
  /** Delay between reads while another request finishes creating the job. */
  waitMs?: number;
};

export function idempotencyId(ownerSub: string, key: string): string {
  return createHash("sha256").update(`${ownerSub}\u0000${key}`).digest("hex");
}

async function readExisting(deps: CreateJobDeps, jobId: string): Promise<JobRecord> {
  for (let i = 0; i < 20; i++) {
    const job = await deps.jobs.get(jobId);
    if (job) return job;
    await new Promise((r) => setTimeout(r, deps.waitMs ?? 50));
  }
  throw new ServiceError("unavailable", "job_pending");
}

export async function createJob(
  deps: CreateJobDeps,
  caller: Caller,
  rawRequest: unknown,
): Promise<JobRecord> {
  const parsed = createJobRequestSchema.safeParse(rawRequest);
  if (!parsed.success) throw new ServiceError("invalid_request");
  const req = parsed.data;

  // A repeated key returns the original job unchanged, whatever else differs.
  const idemId = idempotencyId(caller.sub, req.idempotencyKey);
  const prior = await deps.idempotency.get(idemId);
  if (prior) return readExisting(deps, prior.jobId);

  await enforceAdmission(deps, caller);

  const inputKey = uploadKey(caller.sub, req.uploadId);
  if (!ownsUploadKey(caller.sub, inputKey) || !(await deps.uploads.exists(inputKey))) {
    throw new ServiceError("upload_missing");
  }

  const pair = resolvePreset(await deps.config.getCatalog(), req.source, req.target);
  if (!pair) throw new ServiceError("unsupported_pair", `${req.source}->${req.target}`);

  const jobId = (deps.newId ?? randomUUID)();
  if (!(await deps.idempotency.claim(idemId, jobId))) {
    const winner = await deps.idempotency.get(idemId);
    if (!winner) throw new ServiceError("unavailable");
    return readExisting(deps, winner.jobId);
  }

  const now = deps.clock.now().toISOString();
  const job: JobRecord = {
    id: jobId,
    ownerSub: caller.sub,
    source: pair.source,
    target: pair.target,
    preset: pair.preset,
    status: "queued",
    failedByTimeout: false,
    uploadKey: inputKey,
    queuedAt: now,
    createdAt: now,
  };
  await deps.jobs.create(job);

  try {
    await deps.queue.send(buildJobMessage(job, pair));
  } catch {
    // Never leave a job queued when the queue refused it.
    const next = applyEvent({ status: "queued", failedByTimeout: false }, "enqueue_failed");
    if (!next.ok) throw new ServiceError("invalid_transition");
    const failed = await deps.jobs.update(
      job.id,
      {
        status: next.next.status,
        failureReason: QUEUE_FAILURE_REASON,
        finishedAt: deps.clock.now().toISOString(),
      },
      "queued",
    );
    logTransition(deps.log, job, "queued", "failed", deps.clock.now());
    return failed ?? { ...job, status: "failed", failureReason: QUEUE_FAILURE_REASON };
  }

  const enqueued = await deps.jobs.update(
    job.id,
    { enqueuedAt: deps.clock.now().toISOString() },
    "queued",
  );
  logTransition(deps.log, job, "uploading", "queued", deps.clock.now());
  return enqueued ?? job;
}
