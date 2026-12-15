import { z } from 'zod';
import type { LanguagePair } from './catalog';

export type JobMessage = {
  jobId: string;
  ownerId: string;
  inputKey: string;
  source: string;
  target: string;
  preset: string;
};

export type JobRecord = {
  id: string;
  ownerSub: string;
  uploadKey: string;
  source: string;
  target: string;
};

/** Builds the queue message with the fixed key set only; nothing else is copied from the job. */
export function buildJobMessage(job: JobRecord, pair: LanguagePair): JobMessage {
  return {
    jobId: job.id,
    ownerId: job.ownerSub,
    inputKey: job.uploadKey,
    source: pair.source,
    target: pair.target,
    preset: pair.preset,
  };
}

/** createJob request. Strict: unknown fields are rejected. */
export const createJobRequestSchema = z
  .object({
    uploadId: z.string().min(1),
    source: z.string().min(1),
    target: z.string().min(1),
    idempotencyKey: z.string().min(1),
    projectName: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export type CreateJobRequest = z.infer<typeof createJobRequestSchema>;
