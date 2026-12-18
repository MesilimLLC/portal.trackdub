import { describe, it, expect } from 'vitest';
import { applyEvent, isTerminal, type JobEvent, type JobState, type JobStatus } from './jobState';
import { fc, runProperty } from './testing/property';

// Feature: portal-amplify-revamp, Property 13: Job status state machine
// **Validates: Requirements 7.3, 7.9, 8.1, 8.2, 8.3, 8.4**

const STATUSES: JobStatus[] = [
  'uploading',
  'queued',
  'running',
  'cancel_requested',
  'canceled',
  'succeeded',
  'failed',
];
const TERMINALS: JobStatus[] = ['canceled', 'succeeded', 'failed'];
const EVENTS: JobEvent[] = [
  'enqueued',
  'enqueue_failed',
  'worker_started',
  'worker_succeeded',
  'worker_failed',
  'user_cancel',
  'worker_stopped',
  'deadline_exceeded',
];
const LATE: Record<string, JobStatus> = {
  worker_succeeded: 'succeeded',
  worker_failed: 'failed',
  worker_stopped: 'canceled',
};

const eventArb = fc.constantFrom(...EVENTS);
const stateArb: fc.Arbitrary<JobState> = fc.record({
  status: fc.constantFrom(...STATUSES),
  failedByTimeout: fc.boolean(),
});
const terminalStateArb: fc.Arbitrary<JobState> = fc.record({
  status: fc.constantFrom(...TERMINALS),
  failedByTimeout: fc.boolean(),
});

const isTimeoutFailure = (s: JobState) => s.status === 'failed' && s.failedByTimeout;

describe('Property 13: Job status state machine', () => {
  it('terminal statuses accept no events, except late worker reports on a timeout failure', () => {
    runProperty(
      fc.property(terminalStateArb, eventArb, (s, e) => {
        const r = applyEvent(s, e);
        if (isTimeoutFailure(s) && e in LATE) {
          expect(r).toEqual({
            ok: true,
            next: { status: LATE[e], failedByTimeout: false },
          });
        } else {
          expect(r).toEqual({ ok: false, error: 'invalid_transition' });
        }
      }),
    );
  });

  it('user_cancel: queued -> canceled, running -> cancel_requested, terminal -> invalid_transition', () => {
    runProperty(
      fc.property(stateArb, (s) => {
        const r = applyEvent(s, 'user_cancel');
        if (s.status === 'queued') {
          expect(r.ok && r.next.status).toBe('canceled');
        } else if (s.status === 'running') {
          expect(r.ok && r.next.status).toBe('cancel_requested');
        } else if (isTerminal(s.status)) {
          expect(r).toEqual({ ok: false, error: 'invalid_transition' });
        }
      }),
    );
  });

  it('worker_stopped moves cancel_requested to canceled', () => {
    runProperty(
      fc.property(fc.boolean(), (failedByTimeout) => {
        const r = applyEvent({ status: 'cancel_requested', failedByTimeout }, 'worker_stopped');
        expect(r).toEqual({ ok: true, next: { status: 'canceled', failedByTimeout: false } });
      }),
    );
  });

  it('accepts worker_stopped from queued/running (in-flight cancel window)', () => {
    expect(applyEvent({ status: 'queued', failedByTimeout: false }, 'worker_stopped')).toEqual({
      ok: true,
      next: { status: 'canceled', failedByTimeout: false },
    });
    expect(applyEvent({ status: 'running', failedByTimeout: false }, 'worker_stopped')).toEqual({
      ok: true,
      next: { status: 'canceled', failedByTimeout: false },
    });
  });

  it('over arbitrary event sequences a terminal status is only left by a worker report replacing a timeout failure', () => {
    runProperty(
      fc.property(fc.array(eventArb, { maxLength: 30 }), (events) => {
        let s: JobState = { status: 'uploading', failedByTimeout: false };
        for (const e of events) {
          const r = applyEvent(s, e);
          if (!r.ok) continue;
          if (isTerminal(s.status) && r.next.status !== s.status) {
            expect(isTimeoutFailure(s)).toBe(true);
            expect(e in LATE).toBe(true);
            expect(r.next.status).toBe(LATE[e]);
          } else if (isTerminal(s.status)) {
            // Same-status transition from terminal: only a timeout failure replaced by worker_failed.
            expect(isTimeoutFailure(s)).toBe(true);
            expect(e).toBe('worker_failed');
          }
          s = r.next;
        }
      }),
    );
  });
});
