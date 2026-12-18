import { describe, expect, it } from 'vitest';
import { FakeClockPort, FakeJobStore } from '../../shared/ports/fakes';
import type { JobRow } from '../../shared/ports/jobStore';
import {
  handleStatusBatch,
  type StatusIngestDeps,
  type UsagePort,
  type UsageRecord,
} from './handler-core';

const ARN = 'arn:aws:sqs:us-east-1:111111111111:worker-status';

class FakeUsage implements UsagePort {
  readonly rows = new Map<string, UsageRecord>();
  failing = false;
  async createIfAbsent(r: UsageRecord) {
    if (this.failing) throw new Error('usage down');
    if (this.rows.has(r.id)) return false;
    this.rows.set(r.id, r);
    return true;
  }
  async setFinalStatus(id: string, finalStatus: UsageRecord['finalStatus']) {
    if (this.failing) throw new Error('usage down');
    const existing = this.rows.get(id);
    if (existing) this.rows.set(id, { ...existing, finalStatus });
  }
}

const job = (over: Partial<JobRow> = {}): JobRow => ({
  id: 'j1',
  ownerSub: 'u1',
  source: 'en',
  target: 'es',
  preset: 'poc-server-v1',
  status: 'queued',
  failedByTimeout: false,
  uploadKey: 'uploads/u1/x/input.mp4',
  queuedAt: new Date('2024-01-01T00:00:00Z'),
  artifacts: [],
  createdAt: new Date('2024-01-01T00:00:00Z'),
  ...over,
});

async function setup(row: JobRow) {
  const store = new FakeJobStore();
  await store.create(row);
  const usage = new FakeUsage();
  const logs: string[] = [];
  const deps: StatusIngestDeps = {
    store,
    usage,
    clock: new FakeClockPort(new Date('2024-01-02T00:00:00Z')),
    allowedQueueArns: [ARN],
    log: (l) => logs.push(l),
  };
  const send = (body: unknown, eventSourceARN: string = ARN, messageId = 'm1') =>
    handleStatusBatch([{ messageId, body: JSON.stringify(body), eventSourceARN }], deps);
  return { store, usage, logs, send, deps };
}

describe('status-ingest core', () => {
  it('worker_started sets running and startedAt', async () => {
    const t = await setup(job());
    const r = await t.send({ jobId: 'j1', event: 'worker_started' });
    expect(r.batchItemFailures).toEqual([]);
    const j = (await t.store.get('j1'))!;
    expect(j.status).toBe('running');
    expect(j.startedAt).toEqual(new Date('2024-01-02T00:00:00Z'));
    expect(t.usage.rows.size).toBe(0);
  });

  it('success records artifacts, finishedAt and a usage record', async () => {
    const t = await setup(job({ status: 'running' }));
    const artifacts = [{ name: 'dub.mp4', key: 'runs/j1/dub.mp4', sizeBytes: 10 }];
    await t.send({ jobId: 'j1', event: 'worker_succeeded', artifacts });
    const j = (await t.store.get('j1'))!;
    expect(j.status).toBe('succeeded');
    expect(j.artifacts).toEqual(artifacts);
    expect(j.finishedAt).toBeDefined();
    expect(t.usage.rows.get('j1')).toEqual({
      id: 'j1',
      ownerSub: 'u1',
      source: 'en',
      target: 'es',
      finalStatus: 'succeeded',
    });
  });

  it('failure stores a user-safe reason', async () => {
    const t = await setup(job({ status: 'running' }));
    await t.send({ jobId: 'j1', event: 'worker_failed', reason: 'boom at /srv/app/x.py in s3://secret/key' });
    const j = (await t.store.get('j1'))!;
    expect(j.status).toBe('failed');
    expect(j.failureReason).not.toMatch(/\/srv|s3:\/\//);
    expect(t.usage.rows.get('j1')?.finalStatus).toBe('failed');
  });

  it('cancel_requested + worker_stopped becomes canceled', async () => {
    const t = await setup(job({ status: 'cancel_requested' }));
    await t.send({ jobId: 'j1', event: 'worker_stopped' });
    expect((await t.store.get('j1'))!.status).toBe('canceled');
    expect(t.usage.rows.get('j1')?.finalStatus).toBe('canceled');
  });

  it('late success replaces a timeout failure', async () => {
    const t = await setup(
      job({ status: 'failed', failedByTimeout: true, failureReason: 'Timed out', finishedAt: new Date(0) }),
    );
    t.usage.rows.set('j1', {
      id: 'j1',
      ownerSub: 'u1',
      source: 'en',
      target: 'es',
      finalStatus: 'failed',
    });
    await t.send({ jobId: 'j1', event: 'worker_succeeded', artifacts: [] });
    const j = (await t.store.get('j1'))!;
    expect(j.status).toBe('succeeded');
    expect(j.failedByTimeout).toBe(false);
    expect(j.failureReason).toBeUndefined();
    expect(t.usage.rows.get('j1')?.finalStatus).toBe('succeeded');
  });

  it('drops artifacts outside the job prefix', async () => {
    const t = await setup(job({ status: 'running' }));
    const ok = { name: 'ok.mp4', key: 'runs/j1/ok.mp4', sizeBytes: 1 };
    const dots = { name: 'dots..mp4', key: 'runs/j1/dots..mp4', sizeBytes: 1 };
    const emptySeg = { name: 'nested.mp4', key: 'runs/j1/a//b.mp4', sizeBytes: 1 };
    const dirKey = { name: 'dir', key: 'runs/j1/dir/', sizeBytes: 1 };
    await t.send({
      jobId: 'j1',
      event: 'worker_succeeded',
      artifacts: [
        ok,
        dots,
        emptySeg,
        dirKey,
        { name: 'other.mp4', key: 'runs/other/other.mp4', sizeBytes: 1 },
        { name: 'trav.mp4', key: 'runs/j1/../other/x.mp4', sizeBytes: 1 },
      ],
    });
    expect((await t.store.get('j1'))!.artifacts).toEqual([ok, dots, emptySeg, dirKey]);
    expect(t.logs.join('\n')).toContain('dropped 2 artifact(s)');
  });

  it('late failure replaces the timeout reason', async () => {
    const t = await setup(job({ status: 'failed', failedByTimeout: true, failureReason: 'Timed out' }));
    await t.send({ jobId: 'j1', event: 'worker_failed', reason: 'GPU out of memory' });
    const j = (await t.store.get('j1'))!;
    expect(j.status).toBe('failed');
    expect(j.failedByTimeout).toBe(false);
    expect(j.failureReason).toBe('GPU out of memory');
  });

  it('ignores invalid transitions without failing the batch', async () => {
    const t = await setup(job({ status: 'succeeded' }));
    const r = await t.send({ jobId: 'j1', event: 'worker_failed', reason: 'late' });
    expect(r.batchItemFailures).toEqual([]);
    expect((await t.store.get('j1'))!.status).toBe('succeeded');
  });

  it('redacts logs', async () => {
    const t = await setup(job());
    await handleStatusBatch(
      [{ messageId: 'm', body: 'Bearer abc.def', eventSourceARN: ARN }],
      { ...t.deps, log: (l) => t.logs.push(l) },
    );
    expect(t.logs.join('\n')).not.toContain('abc.def');
  });

  it('drops invalid payloads, unknown jobs and foreign sources', async () => {
    const t = await setup(job());
    expect((await t.send({ nope: 1 })).batchItemFailures).toEqual([]);
    expect((await t.send({ jobId: 'zzz', event: 'worker_started' })).batchItemFailures).toEqual([]);
    const r = await t.send({ jobId: 'j1', event: 'worker_started' }, 'arn:aws:sqs:us-east-1:2:other');
    expect(r.batchItemFailures).toEqual([]);
    expect((await t.store.get('j1'))!.status).toBe('queued');
    expect((await t.send({ jobId: 'j1', event: 'worker_started' }, '')).batchItemFailures).toEqual([]);
    expect((await t.store.get('j1'))!.status).toBe('queued');
  });

  it('retries on status conflict', async () => {
    const t = await setup(job());
    const real = t.deps.store.update.bind(t.deps.store);
    let first = true;
    t.deps.store.update = async (id, exp, patch) => {
      if (first) {
        first = false;
        await real(id, 'queued', { status: 'running' }); // concurrent writer
      }
      return real(id, exp, patch);
    };
    await t.send({ jobId: 'j1', event: 'worker_started' }); // now invalid on retry (already running)
    expect((await t.store.get('j1'))!.status).toBe('running');
  });

  it('requests redelivery when usage write fails, then heals', async () => {
    const t = await setup(job({ status: 'running' }));
    t.usage.failing = true;
    const r = await t.send({ jobId: 'j1', event: 'worker_succeeded' });
    expect(r.batchItemFailures).toEqual([{ itemIdentifier: 'm1' }]);
    t.usage.failing = false;
    const r2 = await t.send({ jobId: 'j1', event: 'worker_succeeded' });
    expect(r2.batchItemFailures).toEqual([]);
    expect(t.usage.rows.get('j1')?.finalStatus).toBe('succeeded');
  });
});
