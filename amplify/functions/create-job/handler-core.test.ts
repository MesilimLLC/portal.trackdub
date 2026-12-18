import { describe, expect, it } from 'vitest';
import {
  FakeClockPort,
  FakeIdempotency,
  FakeJobQueue,
  FakeJobStore,
  FakeUploadStore,
} from '../../shared/ports/fakes';
import { uploadKey } from '../../shared/upload';
import type { UsagePort, UsageRecord } from '../../shared/ports/usage';
import { createJob, type CreateJobConfigPort, type CreateJobDeps } from './handler-core';

class FakeUsage implements UsagePort {
  readonly rows = new Map<string, UsageRecord>();
  async createIfAbsent(r: UsageRecord) {
    if (this.rows.has(r.id)) return false;
    this.rows.set(r.id, r);
    return true;
  }
}

const SUB = 'user-1';
const PAIRS = [{ source: 'en', target: 'es', preset: 'poc-server-v1', readiness: 'qualified' as const }];

function setup(
  opts: {
    billing?: boolean;
    entitlement?: { allowsJobs: boolean; plan: string };
    limits?: { maxActive: number; maxPerDay: number };
  } = {},
) {
  const jobs = new FakeJobStore();
  const queue = new FakeJobQueue();
  const uploads = new FakeUploadStore();
  const usage = new FakeUsage();
  uploads.addObject(uploadKey(SUB, 'up1'), 100);
  let n = 0;
  const config: CreateJobConfigPort = {
    listLanguagePairs: async () => PAIRS,
    getAppConfig: async () => ({
      limits: opts.limits ?? { maxActive: 5, maxPerDay: 20 },
      billingEnabled: opts.billing ?? false,
    }),
    getEntitlement: async () => opts.entitlement,
  };
  const deps: CreateJobDeps = {
    jobs,
    queue,
    uploads,
    config,
    idempotency: new FakeIdempotency(),
    clock: new FakeClockPort(new Date('2025-01-01T00:00:00Z')),
    newId: () => `job-${++n}`,
    usage,
  };
  return { deps, jobs, queue, uploads, usage };
}

const req = (over: Record<string, unknown> = {}) => ({
  uploadId: 'up1',
  source: 'en',
  target: 'es',
  idempotencyKey: 'k1',
  ...over,
});
const caller = { sub: SUB, emailVerified: true };

describe('createJob', () => {
  it('creates a queued job, sends one message, sets enqueuedAt', async () => {
    const { deps, queue } = setup();
    const r = await createJob(req(), caller, deps);
    expect(r.ok && r.job.status).toBe('queued');
    expect(r.ok && r.job.enqueuedAt).toBeInstanceOf(Date);
    expect(queue.sent).toEqual([
      {
        jobId: 'job-1',
        ownerId: SUB,
        inputKey: uploadKey(SUB, 'up1'),
        source: 'en',
        target: 'es',
        preset: 'poc-server-v1',
      },
    ]);
  });

  it('needs no entitlement when billing is disabled', async () => {
    const { deps } = setup({ billing: false });
    expect((await createJob(req(), caller, deps)).ok).toBe(true);
  });

  it('with billing enabled, rejects a user with no entitlement and queues nothing', async () => {
    const { deps, queue, jobs } = setup({ billing: true });
    const r = await createJob(req(), caller, deps);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatchObject({ code: 'admission', reason: 'entitlement_required' });
    expect(queue.sent).toHaveLength(0);
    expect(await jobs.queryByOwner(SUB)).toHaveLength(0);
  });

  it('with billing enabled, names the plan when the entitlement does not allow jobs', async () => {
    const { deps } = setup({ billing: true, entitlement: { allowsJobs: false, plan: 'pro' } });
    const r = await createJob(req(), caller, deps);
    expect(!r.ok && r.error).toMatchObject({ reason: 'entitlement_required', plan: 'pro' });
  });

  it('with billing enabled, admits a user whose entitlement allows jobs', async () => {
    const { deps } = setup({ billing: true, entitlement: { allowsJobs: true, plan: 'pro' } });
    expect((await createJob(req(), caller, deps)).ok).toBe(true);
  });

  it('rejects extra fields', async () => {
    const { deps, queue } = setup();
    const r = await createJob(req({ preset: 'x' }), caller, deps);
    expect(r.ok).toBe(false);
    expect(queue.sent).toHaveLength(0);
  });

  it('returns the original job for a reused key with different parameters', async () => {
    const { deps, queue } = setup();
    const first = await createJob(req(), caller, deps);
    const second = await createJob(req({ target: 'zh', uploadId: 'other' }), caller, deps);
    expect(second.ok && first.ok && second.job).toEqual(first.ok && first.job);
    expect(queue.sent).toHaveLength(1);
    expect(await deps.jobs.queryByOwner(SUB)).toHaveLength(1);
  });

  it('rejects an unknown pair naming it', async () => {
    const { deps } = setup();
    const r = await createJob(req({ target: 'fr' }), caller, deps);
    expect(!r.ok && r.error.message).toContain('en to fr');
  });

  it('rejects a missing upload', async () => {
    const { deps, queue } = setup();
    const r = await createJob(req({ uploadId: 'nope' }), caller, deps);
    expect(!r.ok && r.error.code).toBe('upload_not_found');
    expect(queue.sent).toHaveLength(0);
  });

  it('cannot reference another user’s upload', async () => {
    const { deps, uploads } = setup();
    uploads.addObject(uploadKey('someone-else', 'up1'), 1);
    const r = await createJob(req({ uploadId: '../someone-else/up1' }), caller, deps);
    expect(r.ok).toBe(false);
  });

  it('applies admission: unverified email and active limit', async () => {
    const a = setup();
    const r1 = await createJob(req(), { sub: SUB, emailVerified: false }, a.deps);
    expect(!r1.ok && r1.error.code === 'admission' && r1.error.reason).toBe('email_unverified');

    const b = setup({ limits: { maxActive: 1, maxPerDay: 20 } });
    await createJob(req(), caller, b.deps);
    const r2 = await createJob(req({ idempotencyKey: 'k2' }), caller, b.deps);
    expect(!r2.ok && r2.error.code === 'admission' && r2.error.reason).toBe('active_limit');
  });

  it('marks the job failed (never queued) when the queue rejects', async () => {
    const { deps, queue, usage } = setup();
    queue.failing = true;
    const r = await createJob(req(), caller, deps);
    expect(r.ok && r.job.status).toBe('failed');
    expect(r.ok && r.job.failureReason).toBeTruthy();
    expect((await deps.jobs.get('job-1'))?.status).toBe('failed');
    expect((await deps.jobs.get('job-1'))?.enqueuedAt).toBeUndefined();
    expect(usage.rows.get('job-1')?.finalStatus).toBe('failed');
  });
});
