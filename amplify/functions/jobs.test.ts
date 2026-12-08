import { describe, expect, it } from "vitest";
import { fc, runProperty } from "../test-utils/pbt";
import {
  FakeConfig,
  FakeIdempotency,
  FakeJobStore,
  FakeQueue,
  FakeSignal,
  FakeUploads,
  FakeUsage,
  FixedClock,
  LAUNCH_CATALOG,
  silentLogger,
} from "../test-utils/ports";
import { uploadKey } from "../shared/upload";
import { JOB_MESSAGE_KEYS } from "../shared/jobMessage";
import {
  createJob,
  idempotencyId,
  QUEUE_FAILURE_REASON,
  type CreateJobDeps,
} from "./create-job/core";
import { cancelJob } from "./cancel-job/core";
import { getArtifactUrl } from "./artifact-url/core";
import { reserveUpload } from "./reserve-upload/core";
import { ingestWorkerEvent } from "./status-ingest/core";
import { reconcile, TIMEOUT_REASON } from "./reconcile/core";
import { ServiceError } from "./_lib/errors";
import type { Caller } from "./_lib/types";

const caller = (sub = "user-1"): Caller => ({
  sub,
  emailVerified: true,
  groups: [],
  email: "u@example.com",
});

function setup(opts: { uploads?: string[]; queueFails?: boolean } = {}) {
  let n = 0;
  const deps: CreateJobDeps & {
    jobs: FakeJobStore;
    queue: FakeQueue;
    idempotency: FakeIdempotency;
    uploads: FakeUploads;
    config: FakeConfig;
    clock: FixedClock;
  } = {
    jobs: new FakeJobStore(),
    idempotency: new FakeIdempotency(),
    config: new FakeConfig(),
    uploads: new FakeUploads(new Set(opts.uploads ?? [])),
    queue: new FakeQueue(opts.queueFails),
    clock: new FixedClock(),
    log: silentLogger,
    newId: () => `job-${++n}`,
    waitMs: 1,
  };
  return deps;
}

const req = (over: Record<string, unknown> = {}) => ({
  uploadId: "up1",
  source: "en",
  target: "es",
  idempotencyKey: "idem-key-1",
  ...over,
});

describe("Feature: portal-amplify-revamp, Property 6: Idempotent submission", () => {
  it("any number of submissions with one key yields one job and one queue message", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            target: fc.constantFrom("es", "zh"),
            uploadId: fc.constantFrom("up1", "up2"),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        fc.boolean(),
        async (variants, concurrent) => {
          const deps = setup({ uploads: [uploadKey("user-1", "up1"), uploadKey("user-1", "up2")] });
          const calls = variants.map(
            (v) => () => createJob(deps, caller(), req({ target: v.target, uploadId: v.uploadId })),
          );
          const results = concurrent
            ? await Promise.allSettled(calls.map((c) => c()))
            : await (async () => {
                const out: PromiseSettledResult<unknown>[] = [];
                for (const c of calls)
                  out.push(
                    await c().then(
                      (value) => ({ status: "fulfilled" as const, value }),
                      (reason) => ({ status: "rejected" as const, reason }),
                    ),
                  );
                return out;
              })();
          expect(deps.jobs.rows.size).toBe(1);
          expect(deps.queue.sent).toHaveLength(1);
          const original = [...deps.jobs.rows.values()][0];
          for (const r of results) {
            if (r.status === "fulfilled") expect((r.value as { id: string }).id).toBe(original.id);
          }
          // The very first call determines the pair, so it must have succeeded.
          expect(results[0].status).toBe("fulfilled");
        },
      ),
      { numRuns: 100 },
    );
  });

  it("returns the original job when the key is reused with a different pair", async () => {
    const deps = setup({ uploads: [uploadKey("user-1", "up1")] });
    const a = await createJob(deps, caller(), req());
    const b = await createJob(deps, caller(), req({ target: "zh" }));
    expect(b.id).toBe(a.id);
    expect(b.target).toBe("es");
    expect(deps.queue.sent).toHaveLength(1);
  });

  it("scopes keys per owner", () => {
    expect(idempotencyId("a", "k")).not.toBe(idempotencyId("b", "k"));
  });
});

describe("Feature: portal-amplify-revamp, Property 7: Queue failure never leaves a queued job", () => {
  it("a rejected send leaves a failed job with a reason", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("es", "zh"),
        fc.string({ minLength: 8, maxLength: 40 }),
        async (target, key) => {
          const deps = setup({ uploads: [uploadKey("user-1", "up1")], queueFails: true });
          const job = await createJob(deps, caller(), req({ target, idempotencyKey: key }));
          expect(job.status).toBe("failed");
          expect(job.failureReason).toBe(QUEUE_FAILURE_REASON);
          expect([...deps.jobs.rows.values()].every((j) => j.status !== "queued")).toBe(true);
          expect(deps.queue.sent).toHaveLength(0);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("Feature: portal-amplify-revamp, Property 8: Input ownership", () => {
  it("accepts an upload only when it exists under the caller's own prefix", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("up1", "../u2/up1", "a/b", "x"),
        fc.boolean(),
        fc.boolean(),
        async (uploadId, existsForCaller, existsForOther) => {
          const keys = new Set<string>();
          if (existsForCaller) keys.add(uploadKey("user-1", uploadId));
          if (existsForOther) keys.add(uploadKey("user-2", uploadId));
          const deps = setup();
          deps.uploads.keys = keys;
          const res = await createJob(deps, caller(), req({ uploadId })).then(
            (j) => j,
            (e: unknown) => e,
          );
          const wellFormed = /^[A-Za-z0-9-]+$/.test(uploadId);
          if (wellFormed && existsForCaller) {
            expect((res as { status: string }).status).toBe("queued");
            expect((res as { uploadKey: string }).uploadKey.startsWith("uploads/user-1/")).toBe(
              true,
            );
          } else {
            expect(res).toBeInstanceOf(ServiceError);
            expect((res as ServiceError).code).toBe("upload_missing");
            expect(deps.jobs.rows.size).toBe(0);
            expect(deps.queue.sent).toHaveLength(0);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("Feature: portal-amplify-revamp, Property 9: Language pair validation", () => {
  it("accepts a pair exactly when the catalog has it, using the catalog's preset", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("en", "es", "zh", "fr"),
        fc.constantFrom("en", "es", "zh", "fr"),
        async (source, target) => {
          const deps = setup({ uploads: [uploadKey("user-1", "up1")] });
          const inCatalog = LAUNCH_CATALOG.find((p) => p.source === source && p.target === target);
          const res = await createJob(deps, caller(), req({ source, target })).then(
            (j) => j,
            (e: unknown) => e,
          );
          if (inCatalog) {
            expect(res).toMatchObject({ status: "queued", preset: inCatalog.preset });
            expect(deps.queue.sent[0].preset).toBe(inCatalog.preset);
          } else {
            expect((res as ServiceError).code).toBe("unsupported_pair");
            expect(deps.queue.sent).toHaveLength(0);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("createJob request handling", () => {
  it("rejects unknown fields and bad shapes", async () => {
    const deps = setup({ uploads: [uploadKey("user-1", "up1")] });
    await expect(createJob(deps, caller(), req({ extra: 1 }))).rejects.toMatchObject({
      code: "invalid_request",
    });
    await expect(createJob(deps, caller(), { source: "en" })).rejects.toMatchObject({
      code: "invalid_request",
    });
  });

  it("sends a message with exactly the fixed keys", async () => {
    const deps = setup({ uploads: [uploadKey("user-1", "up1")] });
    const job = await createJob(deps, caller(), req());
    expect(Object.keys(deps.queue.sent[0]).sort()).toEqual([...JOB_MESSAGE_KEYS].sort());
    expect(job.enqueuedAt).toBeDefined();
  });

  it("applies admission limits and email verification", async () => {
    const deps = setup({ uploads: [uploadKey("user-1", "up1")] });
    await expect(
      createJob(deps, { ...caller(), emailVerified: false }, req()),
    ).rejects.toMatchObject({ code: "email_unverified" });
    deps.config.config = { ...deps.config.config, maxActiveJobs: 1 };
    await createJob(deps, caller(), req());
    await expect(
      createJob(deps, caller(), req({ idempotencyKey: "another-key-2" })),
    ).rejects.toMatchObject({ code: "active_limit" });
  });

  it("requires an entitlement only when billing is enabled", async () => {
    const deps = setup({ uploads: [uploadKey("user-1", "up1")] });
    deps.config.config = { ...deps.config.config, billingEnabled: true };
    await expect(createJob(deps, caller(), req())).rejects.toMatchObject({
      code: "entitlement_required",
    });
  });
});

describe("reserveUpload", () => {
  const base = () => ({
    jobs: new FakeJobStore(),
    config: new FakeConfig(),
    uploads: new FakeUploads(),
    clock: new FixedClock(),
    newId: () => "u-1",
  });
  const sha = "a".repeat(64);
  it("returns a server-chosen key URL for valid MP4s", async () => {
    const r = await reserveUpload(base(), caller(), {
      contentType: "video/mp4",
      sizeBytes: 10,
      sha256: sha,
    });
    expect(r.uploadId).toBe("u-1");
    expect(r.url).toContain("uploads/user-1/u-1/input.mp4");
    expect(r.expiresInSec).toBe(900);
  });
  it("rejects bad type, size, checksum and unverified email", async () => {
    await expect(
      reserveUpload(base(), caller(), { contentType: "video/webm", sizeBytes: 10, sha256: sha }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      reserveUpload(base(), caller(), { contentType: "video/mp4", sizeBytes: 0, sha256: sha }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      reserveUpload(base(), caller(), { contentType: "video/mp4", sizeBytes: 5, sha256: "zz" }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      reserveUpload(
        base(),
        { ...caller(), emailVerified: false },
        { contentType: "video/mp4", sizeBytes: 5, sha256: sha },
      ),
    ).rejects.toMatchObject({ code: "email_unverified" });
  });
});

describe("cancelJob and getArtifactUrl", () => {
  async function seeded() {
    const deps = setup({ uploads: [uploadKey("user-1", "up1")] });
    const job = await createJob(deps, caller(), req());
    const signal = new FakeSignal();
    return {
      deps,
      job,
      signal,
      cancelDeps: { jobs: deps.jobs, signal, clock: deps.clock, log: silentLogger },
    };
  }
  it("cancels a queued job immediately", async () => {
    const { job, cancelDeps } = await seeded();
    expect((await cancelJob(cancelDeps, caller(), job.id)).status).toBe("canceled");
  });
  it("signals the worker for a running job", async () => {
    const { deps, job, signal, cancelDeps } = await seeded();
    await deps.jobs.update(job.id, { status: "running" });
    expect((await cancelJob(cancelDeps, caller(), job.id)).status).toBe("cancel_requested");
    expect(signal.cancels).toEqual([job.id]);
  });
  it("hides other users' jobs and rejects terminal ones", async () => {
    const { deps, job, cancelDeps } = await seeded();
    await expect(cancelJob(cancelDeps, caller("user-2"), job.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await deps.jobs.update(job.id, { status: "succeeded" });
    await expect(cancelJob(cancelDeps, caller(), job.id)).rejects.toMatchObject({
      code: "invalid_transition",
    });
  });
  it("issues artifact URLs only to the owner of a succeeded job", async () => {
    const { deps, job } = await seeded();
    const storage = new FakeUploads();
    const d = { jobs: deps.jobs, storage };
    await expect(getArtifactUrl(d, caller(), job.id, "out.mp4")).rejects.toMatchObject({
      code: "not_found",
    });
    await deps.jobs.update(job.id, {
      status: "succeeded",
      artifacts: [{ name: "out.mp4", key: "runs/x/out.mp4" }],
    });
    await expect(getArtifactUrl(d, caller("user-2"), job.id, "out.mp4")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(getArtifactUrl(d, caller(), job.id, "missing.mp4")).rejects.toMatchObject({
      code: "not_found",
    });
    expect((await getArtifactUrl(d, caller(), job.id, "out.mp4")).expiresInSec).toBe(300);
  });
});

describe("status-ingest and reconcile", () => {
  async function running() {
    const deps = setup({ uploads: [uploadKey("user-1", "up1")] });
    const job = await createJob(deps, caller(), req());
    const usage = new FakeUsage();
    const ing = { jobs: deps.jobs, clock: deps.clock, log: silentLogger, usage };
    return { deps, job, usage, ing };
  }
  it("walks a job to success and stores artifacts, safe failure text and usage", async () => {
    const { deps, job, ing, usage } = await running();
    expect(await ingestWorkerEvent(ing, { jobId: job.id, event: "worker_started" })).toBe(
      "applied",
    );
    expect(
      await ingestWorkerEvent(ing, {
        jobId: job.id,
        event: "worker_succeeded",
        artifacts: [{ name: "o.mp4", key: "k" }],
        inputSeconds: 12,
      }),
    ).toBe("applied");
    const done = deps.jobs.rows.get(job.id)!;
    expect(done.status).toBe("succeeded");
    expect(done.artifacts).toEqual([{ name: "o.mp4", key: "k" }]);
    expect(usage.rows).toEqual([
      expect.objectContaining({ id: job.id, finalStatus: "succeeded", inputSeconds: 12 }),
    ]);
    expect(await ingestWorkerEvent(ing, { jobId: job.id, event: "worker_failed" })).toBe("ignored");
  });
  it("stores only a user-safe failure reason", async () => {
    const { deps, job, ing } = await running();
    await ingestWorkerEvent(ing, {
      jobId: job.id,
      event: "worker_failed",
      reason: "boom at /srv/app/x.py arn:aws:s3:::secret-bucket/k",
    });
    const reason = deps.jobs.rows.get(job.id)!.failureReason!;
    expect(reason).not.toMatch(/arn:|\/srv/);
  });
  it("ignores malformed and unknown events", async () => {
    const { ing } = await running();
    expect(await ingestWorkerEvent(ing, { nope: 1 })).toBe("invalid");
    expect(await ingestWorkerEvent(ing, { jobId: "missing", event: "worker_started" })).toBe(
      "ignored",
    );
  });
  it("times out stale jobs, then lets a late worker report replace the timeout", async () => {
    const { deps, job, ing } = await running();
    const rdeps = {
      jobs: deps.jobs,
      config: deps.config,
      queue: deps.queue,
      clock: deps.clock,
      log: silentLogger,
    };
    await ingestWorkerEvent(ing, { jobId: job.id, event: "worker_started" });
    deps.clock.at = new Date(
      deps.clock.at.getTime() + (deps.config.config.runningDeadlineSec + 1) * 1000,
    );
    expect((await reconcile(rdeps)).timedOut).toBe(1);
    const failed = deps.jobs.rows.get(job.id)!;
    expect(failed).toMatchObject({
      status: "failed",
      failedByTimeout: true,
      failureReason: TIMEOUT_REASON,
    });

    expect(
      await ingestWorkerEvent(ing, {
        jobId: job.id,
        event: "worker_succeeded",
        artifacts: [{ name: "o", key: "k" }],
      }),
    ).toBe("applied");
    expect(deps.jobs.rows.get(job.id)).toMatchObject({
      status: "succeeded",
      failedByTimeout: false,
    });
    expect(deps.jobs.rows.get(job.id)!.failureReason).toBeUndefined();
  });
  it("re-sends or fails queued jobs that never got enqueuedAt", async () => {
    const deps = setup();
    const stuck = (id: string, queuedAt = deps.clock.now().toISOString()) => ({
      id,
      ownerSub: "user-1",
      source: "en",
      target: "es",
      preset: "poc-server-v1",
      status: "queued" as const,
      failedByTimeout: false,
      uploadKey: "uploads/user-1/x/input.mp4",
      queuedAt,
      createdAt: queuedAt,
    });
    await deps.jobs.create(stuck("s1"));
    deps.clock.at = new Date(deps.clock.at.getTime() + 3 * 60 * 1000);
    const rdeps = {
      jobs: deps.jobs,
      config: deps.config,
      queue: deps.queue,
      clock: deps.clock,
      log: silentLogger,
    };
    expect((await reconcile(rdeps)).resent).toBe(1);
    expect(deps.jobs.rows.get("s1")!.enqueuedAt).toBeDefined();

    await deps.jobs.create(
      stuck("s2", new Date(deps.clock.now().getTime() - 3 * 60 * 1000).toISOString()),
    );
    deps.queue.fail = true;
    expect((await reconcile(rdeps)).failed).toBe(1);
    expect(deps.jobs.rows.get("s2")!.status).toBe("failed");
  });
  it("logs transitions with a hashed owner and never the owner ID", async () => {
    silentLogger.lines.length = 0;
    const { job, ing } = await running();
    await ingestWorkerEvent(ing, { jobId: job.id, event: "worker_started" });
    const line = silentLogger.lines.find((l) => l.fields.to === "running")!;
    expect(line.fields.owner).toMatch(/^[0-9a-f]{12}$/);
    expect(JSON.stringify(silentLogger.lines)).not.toContain("user-1");
  });
});
