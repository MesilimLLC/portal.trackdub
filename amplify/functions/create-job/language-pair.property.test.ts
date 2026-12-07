import { describe, it, expect } from 'vitest';
import {
  FakeClockPort,
  FakeIdempotency,
  FakeJobQueue,
  FakeJobStore,
  FakeUploadStore,
} from '../../shared/ports/fakes';
import { fc, PROPERTY_NUM_RUNS } from '../../shared/testing/property';
import { uploadKey } from '../../shared/upload';
import type { LanguagePair } from '../../shared/catalog';
import { createJob, type CreateJobDeps } from './handler-core';

const SUB = 'user-1';
const code = fc.constantFrom('en', 'es', 'fr', 'de', 'zh', 'ja', 'pt-BR', 'ko');

const catalogArb = fc
  .uniqueArray(fc.tuple(code, code), {
    selector: ([s, t]) => `${s}|${t}`,
    maxLength: 20,
  })
  .chain((pairs) =>
    fc.array(fc.constantFrom('poc-server-v1', 'hq-v2', 'fast-v3'), {
      minLength: pairs.length,
      maxLength: pairs.length,
    }).chain((presets) =>
      fc.array(fc.constantFrom<'qualified' | 'experimental'>('qualified', 'experimental'), {
        minLength: pairs.length,
        maxLength: pairs.length,
      }).map((ready): LanguagePair[] =>
        pairs.map(([source, target], i) => ({
          source,
          target,
          preset: presets[i]!,
          readiness: ready[i]!,
        })),
      ),
    ),
  );

// Feature: portal-amplify-revamp, Property 9: Language pair validation
describe('createJob language pair validation (property)', () => {
  it('accepts exactly catalog pairs, uses the mapped preset, and creates nothing on rejection', async () => {
    await fc.assert(
      fc.asyncProperty(catalogArb, code, code, async (catalog, source, target) => {
        const jobs = new FakeJobStore();
        const queue = new FakeJobQueue();
        const uploads = new FakeUploadStore();
        uploads.addObject(uploadKey(SUB, 'up1'), 100);
        const deps: CreateJobDeps = {
          jobs,
          queue,
          uploads,
          idempotency: new FakeIdempotency(),
          clock: new FakeClockPort(new Date('2025-01-01T00:00:00Z')),
          newId: () => 'job-1',
          config: {
            listLanguagePairs: async () => catalog,
            getAppConfig: async () => ({
              limits: { maxActive: 5, maxPerDay: 20 },
              billingEnabled: false,
            }),
            getEntitlement: async () => undefined,
          },
        };
        const expected = catalog.find((p) => p.source === source && p.target === target);
        const r = await createJob(
          { uploadId: 'up1', source, target, idempotencyKey: 'k1' },
          { sub: SUB, emailVerified: true },
          deps,
        );
        if (expected) {
          expect(r.ok).toBe(true);
          expect(queue.sent).toHaveLength(1);
          expect(queue.sent[0]!.preset).toBe(expected.preset);
          expect(queue.sent[0]!.source).toBe(source);
          expect(queue.sent[0]!.target).toBe(target);
          expect(r.ok && r.job.preset).toBe(expected.preset);
        } else {
          expect(r.ok).toBe(false);
          if (!r.ok) {
            expect(r.error.code).toBe('validation');
            expect(r.error.message).toContain(source);
            expect(r.error.message).toContain(target);
          }
          expect(queue.sent).toHaveLength(0);
          expect(await jobs.queryByOwner(SUB)).toHaveLength(0);
        }
      }),
      { numRuns: PROPERTY_NUM_RUNS },
    );
  });
});
