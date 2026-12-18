import { describe, expect, it } from 'vitest';
import type { LanguagePair } from '../../shared/catalog';
import { FakeClockPort, FakeJobQueue, FakeJobStore } from '../../shared/ports/fakes';
import type { JobRow } from '../../shared/ports/jobStore';
import type { UsagePort, UsageRecord } from '../../shared/ports/usage';
import {
  ENQUEUE_FAILED_REASON,
  TIMEOUT_REASON,
  UNENQUEUED_GRACE_MS,
  hashOwner,
  reconcile,
  type ReconcileDeps,
} from './handler-core';

class FakeUsage implements UsagePort {
  readonly rows = new Map<string, UsageRecord>();
  failing = false;
  async createIfAbsent(r: UsageRecord) {
    if (this.failing) throw new Error('usage down');
    if (this.rows.has(r.id)) return false;
    this.rows.set(r.id, r);
    return true;
  }
}

const T0 = new Date('2025-01-01T00:00:00Z');
const MIN = 60_000;
const deadlines = { queuedMaxMs: 60 * MIN, runningMaxMs: 120 * MIN };
const catalog: LanguagePair[] = [
  { source: 'en', target: 'es', preset: 'poc-server-v1', readiness: 'qualified' },
];

const job = (over: Partial<JobRow>): JobRow => ({
  id: 'j1',
  ownerSub: 'owner-sub-1',
  source: 'en',
  target: 'es',
  preset: 'poc-server-v1',
  status: 'queued',
  failedByTimeout: false,
  uploadKey: 'uploads/owner-sub-1/u1/input.mp4',
  queuedAt: T0,
  artifacts: [],
  createdAt: T0,
  ...over,
});

function setup(rows: JobRow[], advanceMs: number) {
  const jobs = new FakeJobStore();
  const queue = new FakeJobQueue();
  const clock = new FakeClockPort(T0);
  clock.advance(advanceMs);
  const logs: string[] = [];
  const usage = new FakeUsage();
  const deps: ReconcileDeps = {
    jobs,
    queue,
    clock,
    usage,
    loadDeadlines: async () => deadlines,
    loadCatalog: async () => catalog,
    log: (l) => logs.push(l),
  };
  return { jobs, queue, usage, deps, logs, seed: () => Promise.all(rows.map((r) => jobs.create(r))) };
}

describe('reconcile', () => {
  it('fails a queued job past its deadline with failedByTimeout and a safe reason', async () => {
    const s = setup([job({ enqueuedAt: T0 })], 61 * MIN);
    await s.seed();
    const out = await reconcile(s.deps);
    const j = await s.jobs.get('j1');
    expect(out.timedOut).toBe(1);
    expect(j).toMatchObject({
      status: 'failed',
      failedByTimeout: true,
      failureReason: TIMEOUT_REASON,
    });
    expect(j?.finishedAt).toBeInstanceOf(Date);
  });

  it('records exactly one UsageRecord for a timeout failure, even across repeated passes', async () => {
    const s = setup([job({ enqueuedAt: T0 })], 61 * MIN);
    await s.seed();
    await reconcile(s.deps);
    await reconcile(s.deps);
    expect([...s.usage.rows.values()]).toEqual([
      { id: 'j1', ownerSub: 'owner-sub-1', source: 'en', target: 'es', finalStatus: 'failed' },
    ]);
  });

  it('records usage for an enqueue failure and none for jobs left active', async () => {
    const s = setup([job({ id: 'bad', target: 'fr' }), job({ id: 'ok', enqueuedAt: T0 })], 3 * MIN);
    await s.seed();
    await reconcile(s.deps);
    expect([...s.usage.rows.keys()]).toEqual(['bad']);
  });

  it('does not record usage when it loses the transition race', async () => {
    const s = setup([job({ enqueuedAt: T0 })], 61 * MIN);
    await s.seed();
    s.jobs.update = async () => ({ ok: false, reason: 'conflict' });
    await reconcile(s.deps);
    expect(s.usage.rows.size).toBe(0);
  });

  it('a usage write failure is logged and does not undo the transition', async () => {
    const s = setup([job({ enqueuedAt: T0 })], 61 * MIN);
    s.usage.failing = true;
    await s.seed();
    const out = await reconcile(s.deps);
    expect(out.timedOut).toBe(1);
    expect(out.errors).toBe(1);
    expect((await s.jobs.get('j1'))?.status).toBe('failed');
    expect(s.logs.join('\n')).toContain('usage_record_failed');
  });

  it('fails a running job past its running deadline, leaves a fresh one alone', async () => {
    const s = setup(
      [
        job({ id: 'old', status: 'running', startedAt: T0, enqueuedAt: T0 }),
        job({ id: 'new', status: 'running', startedAt: new Date(T0.getTime() + 100 * MIN), enqueuedAt: T0 }),
      ],
      121 * MIN,
    );
    await s.seed();
    await reconcile(s.deps);
    expect((await s.jobs.get('old'))?.status).toBe('failed');
    expect((await s.jobs.get('new'))?.status).toBe('running');
  });

  it('does not touch terminal jobs', async () => {
    const s = setup([job({ status: 'succeeded' })], 500 * MIN);
    await s.seed();
    const out = await reconcile(s.deps);
    expect(out.scanned).toBe(0);
    expect((await s.jobs.get('j1'))?.status).toBe('succeeded');
  });

  it('re-sends an unenqueued queued job older than two minutes and sets enqueuedAt', async () => {
    const s = setup([job({})], UNENQUEUED_GRACE_MS + 1);
    await s.seed();
    const out = await reconcile(s.deps);
    expect(out.resent).toBe(1);
    expect(s.queue.sent).toEqual([
      {
        jobId: 'j1',
        ownerId: 'owner-sub-1',
        inputKey: 'uploads/owner-sub-1/u1/input.mp4',
        source: 'en',
        target: 'es',
        preset: 'poc-server-v1',
      },
    ]);
    const j = await s.jobs.get('j1');
    expect(j?.status).toBe('queued');
    expect(j?.enqueuedAt).toBeInstanceOf(Date);
  });

  it('leaves a recent unenqueued job and an enqueued job alone', async () => {
    const s = setup([job({ id: 'recent' }), job({ id: 'sent', enqueuedAt: T0 })], 2 * MIN);
    await s.seed();
    await reconcile(s.deps);
    expect(s.queue.sent).toHaveLength(0);
  });

  it('fails the job when the queue rejects the re-send', async () => {
    const s = setup([job({})], 3 * MIN);
    s.queue.failing = true;
    await s.seed();
    const out = await reconcile(s.deps);
    const j = await s.jobs.get('j1');
    expect(out.failed).toBe(1);
    expect(j).toMatchObject({ status: 'failed', failedByTimeout: false, failureReason: ENQUEUE_FAILED_REASON });
  });

  it('fails the job when its pair is not in the catalog', async () => {
    const s = setup([job({ target: 'fr' })], 3 * MIN);
    await s.seed();
    await reconcile(s.deps);
    expect((await s.jobs.get('j1'))?.status).toBe('failed');
    expect(s.queue.sent).toHaveLength(0);
  });

  it('a per-job error does not stop the pass', async () => {
    const s = setup([job({ id: 'a', enqueuedAt: T0 }), job({ id: 'b', enqueuedAt: T0 })], 61 * MIN);
    await s.seed();
    const realUpdate = s.jobs.update.bind(s.jobs);
    s.jobs.update = async (id, st, patch) => {
      if (id === 'a') throw new Error('boom https://x.s3.amazonaws.com/k?X-Amz-Signature=abc');
      return realUpdate(id, st, patch);
    };
    const out = await reconcile(s.deps);
    expect(out.errors).toBe(1);
    expect(out.timedOut).toBe(1);
    expect((await s.jobs.get('b'))?.status).toBe('failed');
    expect(s.logs.join('\n')).not.toContain('abc');
  });

  it('logs job ID, hashed owner and timestamp, never the raw owner', async () => {
    const s = setup([job({ enqueuedAt: T0 })], 61 * MIN);
    await s.seed();
    await reconcile(s.deps);
    const line = JSON.parse(s.logs[0]);
    expect(line).toMatchObject({
      jobId: 'j1',
      owner: hashOwner('owner-sub-1'),
      from: 'queued',
      to: 'failed',
      at: new Date(T0.getTime() + 61 * MIN).toISOString(),
    });
    expect(line.owner).toMatch(/^[0-9a-f]{16}$/);
    expect(s.logs.join('\n')).not.toContain('owner-sub-1');
  });
});
