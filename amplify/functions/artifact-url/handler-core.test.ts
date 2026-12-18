import { describe, expect, it } from 'vitest';
import { FakeJobStore, FakeUploadStore } from '../../shared/ports/fakes';
import type { JobRow } from '../../shared/ports/jobStore';
import { ARTIFACT_URL_TTL_SEC, getArtifactUrl } from './handler-core';

const row = (status: JobRow['status'], ownerSub = 'u1'): JobRow => ({
  id: 'j1', ownerSub, source: 'en', target: 'es', preset: 'p', status, failedByTimeout: false,
  uploadKey: 'k', queuedAt: new Date(0), createdAt: new Date(0),
  artifacts: [{ name: 'dub.mp4', key: 'runs/j1/dub.mp4', sizeBytes: 10 }],
});

async function setup(status: JobRow['status'], ownerSub = 'u1') {
  const jobs = new FakeJobStore();
  await jobs.create(row(status, ownerSub));
  return { jobs, store: new FakeUploadStore() };
}

describe('getArtifactUrl core', () => {
  it('presigns a listed artifact of a succeeded job for at most 5 minutes', async () => {
    const deps = await setup('succeeded');
    const r = await getArtifactUrl(deps, 'u1', 'j1', 'dub.mp4');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.expiresInSec).toBe(ARTIFACT_URL_TTL_SEC);
      expect(r.expiresInSec).toBeLessThanOrEqual(300);
      expect(r.url).toContain('runs/j1/dub.mp4');
      expect(r.url).toContain('expires=300');
    }
  });

  it('returns not_found for a foreign or missing job', async () => {
    const deps = await setup('succeeded', 'other');
    expect(await getArtifactUrl(deps, 'u1', 'j1', 'dub.mp4')).toEqual({ ok: false, error: 'not_found' });
    expect(await getArtifactUrl(deps, 'u1', 'zz', 'dub.mp4')).toEqual({ ok: false, error: 'not_found' });
  });

  it.each(['uploading', 'queued', 'running', 'cancel_requested', 'canceled', 'failed'] as const)(
    'rejects a %s job',
    async (status) => {
      const deps = await setup(status);
      expect(await getArtifactUrl(deps, 'u1', 'j1', 'dub.mp4')).toEqual({
        ok: false,
        error: 'not_succeeded',
      });
    },
  );

  it('rejects a name that is not in the job artifacts, including key-like names', async () => {
    const deps = await setup('succeeded');
    for (const name of ['other.mp4', 'runs/j1/dub.mp4', '../x', '']) {
      expect(await getArtifactUrl(deps, 'u1', 'j1', name)).toEqual({
        ok: false,
        error: 'artifact_not_found',
      });
    }
  });

  it('rejects an artifact whose key is outside the job prefix', async () => {
    const jobs = new FakeJobStore();
    await jobs.create({
      ...row('succeeded'),
      artifacts: [{ name: 'dub.mp4', key: 'runs/other/dub.mp4', sizeBytes: 10 }],
    });
    const r = await getArtifactUrl({ jobs, store: new FakeUploadStore() }, 'u1', 'j1', 'dub.mp4');
    expect(r).toEqual({ ok: false, error: 'artifact_not_found' });
  });
});
