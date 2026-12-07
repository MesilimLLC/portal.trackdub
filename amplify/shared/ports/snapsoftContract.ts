/**
 * SnapSoft interface contract mapping.
 *
 * NOTE: The exact SnapSoft message / status / cancel contract is NOT final.
 * Everything that depends on it (env var names, wire encoding of the job
 * message, the cancel body, and the inbound status event shape) lives in this
 * one file. Adapters import from here and nowhere else hard-codes the wire format.
 */
import { z } from 'zod';
import type { JobMessage } from '../jobMessage';
import type { JobEvent } from '../jobState';

export const ENV_JOB_QUEUE_URL = 'JOB_QUEUE_URL';
export const ENV_WORKER_CANCEL_QUEUE_URL = 'WORKER_CANCEL_QUEUE_URL';

/** Wire body for the job queue: JSON of the JobMessage only. */
export function encodeJobMessage(msg: JobMessage): string {
  return JSON.stringify({
    jobId: msg.jobId,
    ownerId: msg.ownerId,
    inputKey: msg.inputKey,
    source: msg.source,
    target: msg.target,
    preset: msg.preset,
  });
}

/** Wire body for the cancel queue. */
export function encodeCancelSignal(jobId: string): string {
  return JSON.stringify({ jobId });
}

/** Events the worker may report. Subset of JobEvent. */
export const WORKER_EVENTS = [
  'worker_started',
  'worker_succeeded',
  'worker_failed',
  'worker_stopped',
] as const satisfies readonly JobEvent[];

export type WorkerEvent = (typeof WORKER_EVENTS)[number];

const artifactSchema = z
  .object({
    name: z.string().min(1),
    key: z.string().min(1),
    sizeBytes: z.number().int().nonnegative(),
  })
  .strict();

export const workerStatusEventSchema = z
  .object({
    jobId: z.string().min(1),
    event: z.enum(WORKER_EVENTS),
    reason: z.string().optional(),
    artifacts: z.array(artifactSchema).optional(),
  })
  .strict();

export type WorkerStatusEvent = z.infer<typeof workerStatusEventSchema>;

export type ParseResult =
  | { ok: true; value: WorkerStatusEvent }
  | { ok: false; error: string };

/** Parses an inbound status signal (object or JSON string). */
export function parseWorkerStatusEvent(input: unknown): ParseResult {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, error: 'invalid_json' };
    }
  }
  const r = workerStatusEventSchema.safeParse(raw);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: 'invalid_event' };
}
