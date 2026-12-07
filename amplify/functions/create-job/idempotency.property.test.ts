import { describe, expect, it } from 'vitest';
import { fc, propertyConfig } from '../../shared/testing/property';
import {
  FakeClockPort,
  FakeIdempotency,
  FakeJobQueue,
  FakeJobStore,
  FakeUploadStore,
} from '../../shared/ports/fakes';
import { uploadKey } from '../../shared/upload';
import { createJob, type CreateJobConfigPort, type CreateJobDeps } from './handler-core';

const PAIRS = [
  { source: 'en', target: 'es', preset: 'poc-server-v1', readiness: 'qualified' as const },
  { source: 'en', target: 'zh', preset: 'poc-server-v1', readiness: 'qualified' as const },
];

function setup(owner: string) {
  const jobs = new FakeJobStore();
  const queue = new FakeJobQueue();
  const uploads = new FakeUploadStore();
  uploads.addObject(uploadKey(owner, 'up1'), 100);
  uploads.addObject(uploadKey(owner, 'up2'), 100);
  let n = 0;
  const config: CreateJobConfigPort = {
    listLanguagePairs: async () => PAIRS,
    getAppConfig: async () => ({
      limits: { maxActive: 1000, maxPerDay: 1000 },
      billingEnabled: false,
    }),
    getEntitlement: async () => undefined,
  };
  const deps: CreateJobDeps = {
    jobs,
    queue,
    uploads,
    config,
    idempotency: new FakeIdempotency(),
    clock: new FakeClockPort(new Date('2025-01-01T00:00:00Z')),
    newId: () => `job-${++n}`,
  };
  return { deps, jobs, queue };
}

const ownerArb = fc.stringMatching(/^[a-z0-9-]{1,24}$/);
const keyArb = fc.string({ minLength: 1, maxLength: 40 });
const paramsArb = fc.record({
  uploadId: fc.constantFrom('up1', 'up2'),
  target: fc.constantFrom('es', 'zh'),
});

describe('createJob idempotency (property)', () => {
  // Feature: portal-amplify-revamp, Property 6: Idempotent submission
  // Validates: Requirements 5.5, 5.9
  it('Property 6: any number of submissions with one key yields one job and one message', async () => {
    await fc.assert(
      fc.asyncProperty(
        ownerArb,
        keyArb,
        fc.array(paramsArb, { minLength: 1, maxLength: 8 }),
        async (owner, key, calls) => {
          const { deps, jobs, queue } = setup(owner);
          const caller = { sub: owner, emailVerified: true };
          const results = [];
          for (const c of calls) {
            results.push(
              await createJob({ ...c, source: 'en', idempotencyKey: key }, caller, deps),
            );
          }
          const first = results[0]!;
          expect(first.ok).toBe(true);
          if (!first.ok) return;
          for (const r of results) {
            expect(r.ok).toBe(true);
            if (r.ok) expect(r.job).toEqual(first.job);
          }
          expect(await jobs.queryByOwner(owner)).toHaveLength(1);
          expect(queue.sent).toHaveLength(1);
        },
      ),
      propertyConfig as fc.Parameters<[string, string, { uploadId: string; target: string }[]]>,
    );
  });
});
