import { describe, expect, it } from 'vitest';
import { FakeClockPort, FakeJobStore, FakeWorkerSignal } from '../../shared/ports/fakes';
import type { JobRow } from '../../shared/ports/jobStore';
import { cancelJob } from './handler-core';

const row = (status: JobRow['status'], ownerSub = 'u1'): JobRow => ({
  id: 'j1', ownerSub, source: 'en', target: 'es', preset: 'p', status, failedByTimeout: false,
  uploadKey: 'k', queuedAt: new Date(0), artifacts: [], createdAt: new Date(0),
});

async function setup(status: JobRow['status'], ownerSub = 'u1') {
  const jobs = new FakeJobStore();
  await jobs.create(row(status, ownerSub));
  const signal = new FakeWorkerSignal();
  const clock = new FakeClockPort(new Date('2025-01-01T00:00:00Z'));
  return { jobs, signal, clock };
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
