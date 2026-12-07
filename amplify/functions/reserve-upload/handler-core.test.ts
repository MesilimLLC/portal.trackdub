import { describe, expect, it } from 'vitest';
import { FakeClockPort, FakeJobStore, FakeUploadStore } from '../../shared/ports/fakes';
import type { JobRow } from '../../shared/ports';
import { MAX_UPLOAD_BYTES, ownsUploadKey } from '../../shared/upload';
import {
  normalizeSha256,
  reserveUpload,
  UPLOAD_URL_TTL_SEC,
  type ReserveUploadInput,
} from './handler-core';

const HEX = 'a'.repeat(64);
const B64 = Buffer.from(HEX, 'hex').toString('base64');
const NOW = new Date('2025-01-15T12:00:00Z');

const base: ReserveUploadInput = {
  ownerSub: 'user-1',
  emailVerified: true,
  contentType: 'video/mp4',
  sizeBytes: 1000,
  sha256: HEX,
  limits: { maxActive: 2, maxPerDay: 5 },
  billing: { enabled: false },
};

function job(over: Partial<JobRow>): JobRow {
  return {
    id: crypto.randomUUID(),
    ownerSub: 'user-1',
    source: 'en',
    target: 'es',
    preset: 'p',
    status: 'queued',
    failedByTimeout: false,
    uploadKey: 'k',
    queuedAt: NOW,
    artifacts: [],
    createdAt: NOW,
    ...over,
  };
}

function setup() {
  const uploads = new FakeUploadStore();
  const jobs = new FakeJobStore();
  const deps = { uploads, jobs, clock: new FakeClockPort(NOW), newId: () => 'up-1' };
  return { uploads, jobs, deps };
}

describe('reserveUpload', () => {
  it('returns a 15-minute presigned PUT bound to length and checksum', async () => {
    const { uploads, deps } = setup();
    const r = await reserveUpload(base, deps);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.uploadId).toBe('up-1');
    expect(r.uploadKey).toBe('uploads/user-1/up-1/input.mp4');
    expect(ownsUploadKey('user-1', r.uploadKey)).toBe(true);
    expect(uploads.presignedPuts).toEqual([
      { key: r.uploadKey, contentType: 'video/mp4', sizeBytes: 1000, sha256: B64, expiresInSec: 900 },
    ]);
    expect(UPLOAD_URL_TTL_SEC).toBe(900);
    expect(r.expiresAt).toBe(new Date(NOW.getTime() + 900_000).toISOString());
    expect(r.headers).toEqual({
      'Content-Type': 'video/mp4',
      'Content-Length': '1000',
      'x-amz-checksum-sha256': B64,
    });
  });

  it.each([
    [{ contentType: 'video/webm' }, 'type'],
    [{ sizeBytes: 0 }, 'empty'],
    [{ sizeBytes: MAX_UPLOAD_BYTES + 1 }, 'size'],
  ])('rejects invalid upload %j', async (over, reason) => {
    const { uploads, deps } = setup();
    const r = await reserveUpload({ ...base, ...over }, deps);
    expect(r).toEqual({ ok: false, error: { code: 'invalid_upload', reason } });
    expect(uploads.presignedPuts).toHaveLength(0);
  });

  it('rejects a malformed checksum', async () => {
    const { deps } = setup();
    const r = await reserveUpload({ ...base, sha256: 'nope' }, deps);
    expect(r).toEqual({ ok: false, error: { code: 'invalid_checksum' } });
  });

  it('accepts a base64 checksum unchanged', () => {
    expect(normalizeSha256(B64)).toBe(B64);
  });

  it('rejects unverified email', async () => {
    const { deps } = setup();
    const r = await reserveUpload({ ...base, emailVerified: false }, deps);
    expect(r).toEqual({ ok: false, error: { code: 'not_admitted', reason: 'email_unverified' } });
  });

  it('counts only non-terminal jobs of the owner against the active limit', async () => {
    const { jobs, deps } = setup();
    await jobs.create(job({ status: 'running' }));
    await jobs.create(job({ status: 'succeeded' }));
    await jobs.create(job({ status: 'queued', ownerSub: 'other' }));
    expect((await reserveUpload(base, deps)).ok).toBe(true);
    await jobs.create(job({ status: 'uploading' }));
    const r = await reserveUpload(base, deps);
    expect(r).toEqual({ ok: false, error: { code: 'not_admitted', reason: 'active_limit' } });
  });

  it('applies the daily limit using the UTC day of the clock', async () => {
    const { jobs, deps } = setup();
    const yesterday = new Date('2025-01-14T23:59:59Z');
    for (let i = 0; i < 4; i++) await jobs.create(job({ status: 'succeeded', createdAt: yesterday }));
    for (let i = 0; i < 5; i++) await jobs.create(job({ status: 'succeeded' }));
    const r = await reserveUpload(base, deps);
    expect(r).toEqual({ ok: false, error: { code: 'not_admitted', reason: 'daily_limit' } });
    const ok = await reserveUpload({ ...base, limits: { maxActive: 2, maxPerDay: 10 } }, deps);
    expect(ok.ok).toBe(true);
  });

  it('requires an entitlement only when billing is enabled', async () => {
    const { deps } = setup();
    const needed = await reserveUpload({ ...base, billing: { enabled: true } }, deps);
    expect(needed).toEqual({
      ok: false,
      error: { code: 'not_admitted', reason: 'entitlement_required' },
    });
    const withPlan = await reserveUpload(
      { ...base, billing: { enabled: true, entitlement: { allowsJobs: false, plan: 'pro' } } },
      deps,
    );
    expect(withPlan).toEqual({
      ok: false,
      error: { code: 'not_admitted', reason: 'entitlement_required', plan: 'pro' },
    });
    const allowed = await reserveUpload(
      { ...base, billing: { enabled: true, entitlement: { allowsJobs: true, plan: 'pro' } } },
      deps,
    );
    expect(allowed.ok).toBe(true);
  });
});
