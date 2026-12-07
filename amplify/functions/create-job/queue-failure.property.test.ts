import { describe, it } from 'vitest';
import {
  FakeClockPort,
  FakeIdempotency,
  FakeJobQueue,
  FakeJobStore,
  FakeUploadStore,
} from '../../shared/ports/fakes';
import { fc, PROPERTY_NUM_RUNS } from '../../shared/testing/property';
import { uploadKey } from '../../shared/upload';
import { createJob, type CreateJobDeps } from './handler-core';

const PAIRS = [
  { source: 'en', target: 'es', preset: 'poc-server-v1', readiness: 'qualified' as const },
  { source: 'en', target: 'zh', preset: 'poc-server-v1', readiness: 'qualified' as const },
  { source: 'es', target: 'en', preset: 'poc-server-v1', readiness: 'qualified' as const },
];

const idArb = fc.stringMatching(/^[A-Za-z0-9]{1,24}$/);

const submissionArb = fc.record({
  sub: idArb,
  uploadId: idArb,
  idempotencyKey: idArb,
  pair: fc.constantFrom(...PAIRS),
});

// Paths, ARNs, or storage-style identifiers must not appear in the user-facing reason.
const LEAK = /arn:|\/|\\|\.(mp4|mov|wav)\b|uploads\/|sqs\.|amazonaws|[A-Za-z]:\\/i;

describe('create-job queue failure (property)', () => {
  // Feature: portal-amplify-revamp, Property 7: Queue failure never leaves a queued job
  // Validates: Requirements 5.6
  it('Property 7: Queue failure never leaves a queued job', async () => {
    await fc.assert(
      fc.asyncProperty(submissionArb, async ({ sub, uploadId, idempotencyKey, pair }) => {
        const jobs = new FakeJobStore();
        const queue = new FakeJobQueue();
        queue.failing = true;
        const uploads = new FakeUploadStore();
        uploads.addObject(uploadKey(sub, uploadId), 100);
        const deps: CreateJobDeps = {
          jobs,
          queue,
          uploads,
          idempotency: new FakeIdempotency(),
          clock: new FakeClockPort(new Date('2025-01-01T00:00:00Z')),
          newId: () => 'job-1',
          config: {
            listLanguagePairs: async () => PAIRS,
            getAppConfig: async () => ({
              limits: { maxActive: 5, maxPerDay: 20 },
              billingEnabled: false,
            }),
            getEntitlement: async () => undefined,
          },
        };

        const r = await createJob(
          { uploadId, source: pair.source, target: pair.target, idempotencyKey },
          { sub, emailVerified: true },
          deps,
        );
        if (!r.ok) throw new Error(`valid submission rejected: ${JSON.stringify(r.error)}`);

        const stored = await jobs.get('job-1');
        for (const job of [r.job, stored]) {
          if (!job) throw new Error('job missing');
          if (job.status === 'queued') throw new Error('job left queued');
          if (job.status !== 'failed') throw new Error(`unexpected status ${job.status}`);
          if (!job.failureReason || job.failureReason.trim() === '') {
            throw new Error('empty failure reason');
          }
          if (LEAK.test(job.failureReason)) {
            throw new Error(`unsafe failure reason: ${job.failureReason}`);
          }
        }
        if (queue.sent.length !== 0) throw new Error('message recorded despite failure');
      }),
      { numRuns: PROPERTY_NUM_RUNS },
    );
  });
});
