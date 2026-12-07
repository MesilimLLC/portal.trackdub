import { describe, expect, it } from 'vitest';
import {
  FakeClockPort,
  FakeIdempotency,
  FakeJobQueue,
  FakeJobStore,
  FakeUploadStore,
} from '../../shared/ports/fakes';
import { fc, PROPERTY_NUM_RUNS, propertyConfig } from '../../shared/testing/property';
import { ownsUploadKey, uploadKey } from '../../shared/upload';
import { createJob, type CreateJobDeps } from './handler-core';

const PAIRS = [{ source: 'en', target: 'es', preset: 'poc-server-v1', readiness: 'qualified' as const }];

function setup(objects: string[]) {
  const jobs = new FakeJobStore();
  const queue = new FakeJobQueue();
  const uploads = new FakeUploadStore();
  for (const k of objects) uploads.addObject(k, 100);
  let n = 0;
  const deps: CreateJobDeps = {
    jobs,
    queue,
    uploads,
    config: {
      listLanguagePairs: async () => PAIRS,
      getAppConfig: async () => ({ limits: { maxActive: 5, maxPerDay: 20 }, billingEnabled: false }),
      getEntitlement: async () => undefined,
    },
    idempotency: new FakeIdempotency(),
    clock: new FakeClockPort(new Date('2025-01-01T00:00:00Z')),
    newId: () => `job-${++n}`,
  };
  return { deps, jobs, queue };
}

const ident = fc.stringMatching(/^[a-z0-9-]{1,12}$/);
// Owners, including malformed subs that can never own a key.
const sub = fc.oneof(ident, fc.constant(''), ident.map((s) => `${s}/${s}`));
// Upload ids: plain, traversal, nested, and arbitrary strings.
const uploadId = fc.oneof(
  ident,
  fc.constantFrom('..', '.', 'a/b', '../x'),
  fc.string({ minLength: 1, maxLength: 12 }),
  fc.tuple(ident, ident).map(([o, i]) => `../${o}/${i}`),
);

describe('Property 8: Input ownership', () => {
  // Feature: portal-amplify-revamp, Property 8: Input ownership
  // Validates: Requirements 5.7
  it('accepts only existing objects the caller owns; otherwise rejects with no job and no message', async () => {
    await fc.assert(
      fc.asyncProperty(
        sub,
        uploadId,
        fc.array(fc.tuple(sub, uploadId), { maxLength: 4 }),
        fc.boolean(),
        async (callerSub, id, others, storeCallerKey) => {
          const key = uploadKey(callerSub, id);
          const stored = others.map(([o, i]) => uploadKey(o, i));
          if (storeCallerKey) stored.push(key);
          const { deps, jobs, queue } = setup(stored);

          const r = await createJob(
            { uploadId: id, source: 'en', target: 'es', idempotencyKey: 'k' },
            { sub: callerSub, emailVerified: true },
            deps,
          );

          const exists = stored.includes(key);
          const shouldAccept = exists && ownsUploadKey(callerSub, key);
          expect(r.ok).toBe(shouldAccept);
          if (r.ok) {
            expect(r.job.uploadKey).toBe(key);
            expect(r.job.ownerSub).toBe(callerSub);
            expect(queue.sent).toHaveLength(1);
            expect(queue.sent[0]?.inputKey).toBe(key);
          } else {
            expect(['validation', 'upload_not_found']).toContain(r.error.code);
            expect(queue.sent).toHaveLength(0);
            expect(await jobs.queryByOwner(callerSub)).toHaveLength(0);
          }
        },
      ),
      { ...propertyConfig, numRuns: PROPERTY_NUM_RUNS },
    );
  });
});
