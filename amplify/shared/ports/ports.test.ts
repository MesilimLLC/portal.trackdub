import { describe, expect, it } from 'vitest';
import {
  FakeClockPort,
  FakeIdempotency,
  FakeJobQueue,
  FakeJobStore,
  FakeStripe,
  FakeUploadStore,
  FakeWorkerSignal,
} from './fakes';
import { QueueRejectedError, SqsJobQueue } from './jobQueue';
import { SqsWorkerSignal } from './workerSignal';
import { parseWorkerStatusEvent } from './snapsoftContract';
import type { JobRow } from './jobStore';

const msg = { jobId: 'j1', ownerId: 'u1', inputKey: 'k', source: 'en', target: 'es', preset: 'p' };
const row = (id: string, ownerSub: string, status: JobRow['status'] = 'queued'): JobRow => ({
  id, ownerSub, source: 'en', target: 'es', preset: 'p', status, failedByTimeout: false,
  uploadKey: 'k', queuedAt: new Date(0), artifacts: [], createdAt: new Date(0),
});

describe('in-memory fakes', () => {
  it('queue records messages and can be configured to fail', async () => {
    const q = new FakeJobQueue();
    await q.send(msg);
    expect(q.sent).toEqual([msg]);
    q.failing = true;
    await expect(q.send(msg)).rejects.toBeInstanceOf(QueueRejectedError);
    expect(q.sent).toHaveLength(1);
  });

  it('job store updates only when expected status matches', async () => {
    const s = new FakeJobStore();
    await s.create(row('a', 'u1'));
    await s.create(row('b', 'u2', 'succeeded'));
    expect(await s.update('a', 'running', { status: 'failed' })).toEqual({ ok: false, reason: 'conflict' });
    expect(await s.update('zz', 'queued', {})).toEqual({ ok: false, reason: 'not_found' });
    const r = await s.update('a', 'queued', { status: 'running' });
    expect(r.ok && r.job.status).toBe('running');
    expect((await s.queryByOwner('u1')).map((j) => j.id)).toEqual(['a']);
    expect((await s.listActive()).map((j) => j.id)).toEqual(['a']);
  });

  it('idempotency returns the existing job id', async () => {
    const i = new FakeIdempotency();
    expect(await i.createIfAbsent('u', 'k', 'j1')).toEqual({ created: true, jobId: 'j1' });
    expect(await i.createIfAbsent('u', 'k', 'j2')).toEqual({ created: false, jobId: 'j1' });
  });

  it('upload store, clock, signal and stripe behave', async () => {
    const u = new FakeUploadStore();
    expect(await u.headObject('x')).toEqual({ exists: false });
    u.addObject('x', 5);
    expect(await u.headObject('x')).toEqual({ exists: true, sizeBytes: 5 });
    const c = new FakeClockPort(new Date(1000));
    c.advance(500);
    expect(c.now().getTime()).toBe(1500);
    const w = new FakeWorkerSignal();
    await w.requestCancel('j1');
    expect(w.cancels).toEqual(['j1']);
    const st = new FakeStripe();
    const [a, b] = await Promise.all([st.ensureCustomer('s', 'e'), st.ensureCustomer('s', 'e')]);
    expect(a).toBe(b);
    expect(st.customersCreated).toBe(1);
  });
});

describe('SQS adapters', () => {
  it('send the job message body only, and map failures to QueueRejectedError', async () => {
    const calls: any[] = [];
    const ok = { send: async (c: any) => void calls.push(c.input) } as any;
    await new SqsJobQueue(ok, 'https://q/jobs').send(msg);
    expect(calls[0].QueueUrl).toBe('https://q/jobs');
    expect(JSON.parse(calls[0].MessageBody)).toEqual(msg);

    const denied = Object.assign(new Error('denied'), { name: 'AccessDeniedException' });
    const bad = { send: async () => { throw denied; } } as any;
    await expect(new SqsJobQueue(bad, 'https://q/jobs').send(msg)).rejects.toBeInstanceOf(QueueRejectedError);

    // Transient/ambiguous failures must not be classified as permanent rejection.
    const throttled = Object.assign(new Error('slow down'), { name: 'ThrottlingException' });
    const flaky = { send: async () => { throw throttled; } } as any;
    await expect(new SqsJobQueue(flaky, 'https://q/jobs').send(msg)).rejects.toBe(throttled);

    await expect(new SqsJobQueue(ok, undefined).send(msg)).rejects.toBeInstanceOf(QueueRejectedError);

    await new SqsWorkerSignal(ok, 'https://q/cancel').requestCancel('j1');
    expect(calls[1].QueueUrl).toBe('https://q/cancel');
    expect(JSON.parse(calls[1].MessageBody)).toEqual({ jobId: 'j1' });
  });
});

describe('parseWorkerStatusEvent', () => {
  it('accepts valid events and rejects others', () => {
    expect(parseWorkerStatusEvent({ jobId: 'j', event: 'worker_started' }).ok).toBe(true);
    expect(parseWorkerStatusEvent('{"jobId":"j","event":"worker_failed","reason":"x"}').ok).toBe(true);
    expect(parseWorkerStatusEvent({ jobId: 'j', event: 'user_cancel' }).ok).toBe(false);
    expect(parseWorkerStatusEvent('not json').ok).toBe(false);
  });
});
