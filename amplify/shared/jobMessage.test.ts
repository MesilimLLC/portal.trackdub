import { describe, it, expect } from 'vitest';
import { buildJobMessage, createJobRequestSchema } from './jobMessage';
import { fc, runProperty } from './testing/property';

const str = fc.string({ minLength: 1 });

// Feature: portal-amplify-revamp, Property 5: Queue message shape
// Validates: Requirements 5.3, 5.4
describe('Property 5: Queue message shape', () => {
  it('buildJobMessage returns exactly the fixed key set', () => {
    runProperty(
      fc.property(
        fc.record({ id: str, ownerSub: str, uploadKey: str, source: str, target: str }),
        fc.record({ source: str, target: str, preset: str }),
        fc.dictionary(fc.string(), fc.string()),
        (job, pair, extra) => {
          const msg = buildJobMessage({ ...extra, ...job } as never, { ...extra, ...pair } as never);
          expect(Object.keys(msg).sort()).toEqual(
            ['inputKey', 'jobId', 'ownerId', 'preset', 'source', 'target'].sort(),
          );
          expect(msg).toEqual({
            jobId: job.id,
            ownerId: job.ownerSub,
            inputKey: job.uploadKey,
            source: pair.source,
            target: pair.target,
            preset: pair.preset,
          });
        },
      ),
    );
  });

  it('strict createJob schema rejects requests with extra fields', () => {
    const extraKey = fc
      .constantFrom('command', 'cmd', 'modelId', 'model', 'path', 'bucket', 'bucketName', 'preset', 'inputKey')
      .chain((k) => fc.tuple(fc.constant(k), fc.anything()));
    runProperty(
      fc.property(
        fc.record({ uploadId: str, source: str, target: str, idempotencyKey: str }),
        extraKey,
        (base, [k, v]) => {
          expect(createJobRequestSchema.safeParse(base).success).toBe(true);
          expect(createJobRequestSchema.safeParse({ ...base, [k]: v }).success).toBe(false);
        },
      ),
    );
  });
});
