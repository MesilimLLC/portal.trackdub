import { describe, expect, it } from 'vitest';
import { FakeClockPort, FakeJobStore, FakeWorkerSignal } from '../../shared/ports/fakes';
import type { JobRow } from '../../shared/ports/jobStore';
import type { UsagePort, UsageRecord } from '../../shared/ports/usage';
import { cancelJob } from './handler-core';

class FakeUsage implements UsagePort {
  readonly rows = new Map<string, UsageRecord>();
  async createIfAbsent(r: UsageRecord) {
    if (this.rows.has(r.id)) return false;
    this.rows.set(r.id, r);
    return true;
  }
}

const row = (status: JobRow['status'], ownerSub = 'u1'): JobRow => ({
  id: 'j1', ownerSub, source: 'en', target: 'es', preset: 'p', status, failedByTimeout: false,
  uploadKey: 'k', queuedAt: new Date(0), artifacts: [], createdAt: new Date(0),
});

async function setup(status: JobRow['status'], ownerSub = 'u1', over: Partial<JobRow> = {}) {
  const jobs = new FakeJobStore();
  await jobs.create({ ...row(status, ownerSub), ...over });
  const signal = new FakeWorkerSignal();
  const clock = new FakeClockPort(new Date('2025-01-01T00:00:00Z'));
  const usage = new FakeUsage();
  return { jobs, signal, clock, usage };
}

describe('cancelJob core', () => {
  it('cancels a queued job without signalling the worker', async () => {
    const { jobs, signal, clock } = await setup('queued');
    const r = await cancelJob({ jobs, signal, clock }, 'u1', 'j1');
    expect(r).toEqual({ ok: true, status: 'canceled' });
    expect((await jobs.get('j1'))?.status).toBe('canceled');
    expect(signal.cancels).toEqual([]);
  });

  it('moves a running job to cancel_requested and signals the worker', async () => {
    const { jobs, signal, clock } = await setup('running');
    const r = await cancelJob({ jobs, signal, clock }, 'u1', 'j1');
    expect(r).toEqual({ ok: true, status: 'cancel_requested' });
    expect((await jobs.get('j1'))?.status).toBe('cancel_requested');
    expect(signal.cancels).toEqual(['j1']);
  });

  it('signals the worker and records usage when canceling an enqueued queued job', async () => {
    const { jobs, signal, clock, usage } = await setup('queued', 'u1', {
      enqueuedAt: new Date(1000),
    });
    const r = await cancelJob({ jobs, signal, clock, usage }, 'u1', 'j1');
    expect(r).toEqual({ ok: true, status: 'canceled' });
    expect(signal.cancels).toEqual(['j1']);
    expect(usage.rows.get('j1')?.finalStatus).toBe('canceled');
  });

  it('leaves an enqueued queued job queued when the stop signal fails', async () => {
    const { jobs, signal, clock, usage } = await setup('queued', 'u1', {
      enqueuedAt: new Date(1000),
    });
    signal.failing = true;
    const r = await cancelJob({ jobs, signal, clock, usage }, 'u1', 'j1');
    expect(r).toEqual({ ok: false, error: 'signal_failed' });
    expect((await jobs.get('j1'))?.status).toBe('queued');
    expect(usage.rows.size).toBe(0);
  });

  it('returns success when worker_stopped wins the race after the stop signal', async () => {
    const { jobs, signal, clock, usage } = await setup('queued', 'u1', {
      enqueuedAt: new Date(1000),
    });
    const realUpdate = jobs.update.bind(jobs);
    let first = true;
    const racing = {
      get: jobs.get.bind(jobs),
      update: async (
        id: string,
        expected: JobRow['status'],
        patch: Parameters<typeof realUpdate>[2],
      ) => {
        if (first) {
          first = false;
          // Simulate status-ingest applying worker_stopped before our update.
          await jobs.update(id, 'queued', { status: 'canceled' });
        }
        return realUpdate(id, expected, patch);
      },
    };
    const r = await cancelJob({ jobs: racing, signal, clock, usage }, 'u1', 'j1');
    expect(r).toEqual({ ok: true, status: 'canceled' });
    expect((await jobs.get('j1'))?.status).toBe('canceled');
  });

  it.each(['succeeded', 'failed', 'canceled'] as const)(
    'rejects cancel on terminal status %s',
    async (status) => {
      const { jobs, signal, clock } = await setup(status);
      expect(await cancelJob({ jobs, signal, clock }, 'u1', 'j1')).toEqual({
        ok: false,
        error: 'invalid_transition',
      });
      expect((await jobs.get('j1'))?.status).toBe(status);
    },
  );

  it('returns not_found for a foreign or missing job and changes nothing', async () => {
    const { jobs, signal, clock } = await setup('queued', 'someone-else');
    expect(await cancelJob({ jobs, signal, clock }, 'u1', 'j1')).toEqual({ ok: false, error: 'not_found' });
    expect(await cancelJob({ jobs, signal, clock }, 'u1', 'nope')).toEqual({ ok: false, error: 'not_found' });
    expect((await jobs.get('j1'))?.status).toBe('queued');
    expect(signal.cancels).toEqual([]);
  });

  it('reports signal_failed when the cancel signal is rejected', async () => {
    const { jobs, signal, clock } = await setup('running');
    signal.failing = true;
    expect(await cancelJob({ jobs, signal, clock }, 'u1', 'j1')).toEqual({
      ok: false,
      error: 'signal_failed',
    });
  });

  it('re-sends the signal on retry when the job is already cancel_requested', async () => {
    const { jobs, signal, clock } = await setup('running');
    signal.failing = true;
    expect(await cancelJob({ jobs, signal, clock }, 'u1', 'j1')).toEqual({
      ok: false,
      error: 'signal_failed',
    });
    expect((await jobs.get('j1'))?.status).toBe('cancel_requested');
    signal.failing = false;
    expect(await cancelJob({ jobs, signal, clock }, 'u1', 'j1')).toEqual({
      ok: true,
      status: 'cancel_requested',
    });
    expect(signal.cancels).toEqual(['j1']);
  });

  it('re-reads and retries when the status changes between read and write', async () => {
    const { jobs, signal, clock } = await setup('queued');
    const realGet = jobs.get.bind(jobs);
    let first = true;
    const racing = {
      get: async (id: string) => {
        const j = await realGet(id);
        if (first) {
          first = false;
          await jobs.update(id, 'queued', { status: 'running' });
        }
        return j;
      },
      update: jobs.update.bind(jobs),
    };
    const r = await cancelJob({ jobs: racing, signal, clock }, 'u1', 'j1');
    expect(r).toEqual({ ok: true, status: 'cancel_requested' });
    expect(signal.cancels).toEqual(['j1']);
  });
});
