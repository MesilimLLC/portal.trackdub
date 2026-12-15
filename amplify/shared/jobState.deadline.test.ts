import { describe, expect, it } from 'vitest';
import { evaluateDeadline, type JobStatus } from './jobState';
import { fc, runProperty } from './testing/property';

// Feature: portal-amplify-revamp, Property 15: Deadline evaluation
// **Validates: Requirements 7.7**

const STATUSES: JobStatus[] = [
  'uploading',
  'queued',
  'running',
  'cancel_requested',
  'canceled',
  'succeeded',
  'failed',
];

const ms = fc.integer({ min: 0, max: 10_000_000_000 });
const dateArb = fc.integer({ min: 0, max: 4_000_000_000_000 }).map((t) => new Date(t));

describe('Property 15: Deadline evaluation', () => {
  it('times out exactly when a queued/running job has exceeded its relevant deadline', () => {
    runProperty(
      fc.property(
        fc.constantFrom(...STATUSES),
        dateArb,
        fc.option(dateArb, { nil: undefined }),
        ms,
        ms,
        fc.integer({ min: -1_000_000, max: 20_000_000_000 }),
        (status, queuedAt, startedAt, queuedMaxMs, runningMaxMs, offset) => {
          const cfg = { queuedMaxMs, runningMaxMs };
          const job = { status, queuedAt, startedAt };
          const now = new Date(Math.max(0, queuedAt.getTime() + offset));
          const result = evaluateDeadline(job, now, cfg);

          let expected: 'ok' | 'timeout' = 'ok';
          if (status === 'queued') {
            expected = now.getTime() - queuedAt.getTime() > queuedMaxMs ? 'timeout' : 'ok';
          } else if (status === 'running' || status === 'cancel_requested') {
            const since = (startedAt ?? queuedAt).getTime();
            expected = now.getTime() - since > runningMaxMs ? 'timeout' : 'ok';
          }
          expect(result).toBe(expected);
        },
      ),
    );
  });

  it('is ok for every non-active status regardless of elapsed time', () => {
    runProperty(
      fc.property(
        fc.constantFrom<JobStatus>('uploading', 'canceled', 'succeeded', 'failed'),
        dateArb,
        ms,
        (status, queuedAt, elapsed) => {
          const now = new Date(queuedAt.getTime() + elapsed);
          expect(evaluateDeadline({ status, queuedAt }, now, { queuedMaxMs: 0, runningMaxMs: 0 })).toBe('ok');
        },
      ),
    );
  });

  it('boundary: exactly at the deadline is ok, one ms later is timeout', () => {
    const queuedAt = new Date(1_000_000);
    const cfg = { queuedMaxMs: 500, runningMaxMs: 700 };
    expect(evaluateDeadline({ status: 'queued', queuedAt }, new Date(1_000_500), cfg)).toBe('ok');
    expect(evaluateDeadline({ status: 'queued', queuedAt }, new Date(1_000_501), cfg)).toBe('timeout');
    const startedAt = new Date(1_000_100);
    expect(evaluateDeadline({ status: 'running', queuedAt, startedAt }, new Date(1_000_800), cfg)).toBe('ok');
    expect(evaluateDeadline({ status: 'running', queuedAt, startedAt }, new Date(1_000_801), cfg)).toBe('timeout');
  });
});
