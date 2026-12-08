import { z } from "zod";
import type { LanguagePair } from "./catalog";

export type JobMessage = {
  jobId: string;
  ownerId: string;
  inputKey: string;
  source: string;
  target: string;
  preset: string;
};

export const JOB_MESSAGE_KEYS = [
  "jobId",
  "ownerId",
  "inputKey",
  "source",
  "target",
  "preset",
] as const;

/** Builds a message with exactly the fixed key set; nothing else is copied. */
export function buildJobMessage(
  job: { id: string; ownerSub: string; uploadKey: string },
  pair: Pick<LanguagePair, "source" | "target" | "preset">,
): JobMessage {
  return {
    jobId: job.id,
    ownerId: job.ownerSub,
    inputKey: job.uploadKey,
    source: pair.source,
    target: pair.target,
    preset: pair.preset,
  };
}

/** Strict: unknown fields are rejected, not stripped. */
export const createJobRequestSchema = z
  .object({
    uploadId: z.string().min(1).max(128),
    source: z.string().min(2).max(35),
    target: z.string().min(2).max(35),
    idempotencyKey: z.string().min(8).max(128),
  })
  .strict();

export type CreateJobRequest = z.infer<typeof createJobRequestSchema>;
