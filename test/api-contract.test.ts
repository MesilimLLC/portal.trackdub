import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiJson,
  capabilitiesSchema,
  filenameFromDisposition,
  jobsListSchema,
  languagesSchema,
} from "../src/api/runtime";
import { mapAmplifyJob, type JobRecord } from "../src/api/amplify-client";
import { z } from "zod";
import { adminApiJson, AccessDeniedError } from "../src/api/runtime";
import { adminApi } from "../src/api/client";

vi.mock("../src/lib/auth/access-token", () => ({
  getAccessToken: vi.fn().mockResolvedValue("cognito-access-token"),
}));

afterEach(() => vi.unstubAllGlobals());

describe("Legacy_API admin client", () => {
  const schema = z.object({ ok: z.boolean() });

  it("sends a Cognito Bearer token without cookies", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(adminApiJson("/api/users", schema)).resolves.toEqual({ ok: true });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer cognito-access-token");
    expect(init.credentials).toBe("omit");
  });

  it.each([401, 403])(
    "maps %i to a generic AccessDeniedError without server detail",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            new Response(JSON.stringify({ error: { message: "secret stack detail" } }), { status }),
          ),
      );
      const error = await adminApiJson("/api/licenses", schema).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AccessDeniedError);
      expect((error as Error).message).not.toContain("secret");
      expect((error as AccessDeniedError).status).toBe(status);
    },
  );

  it("rejects non-admin paths", async () => {
    await expect(adminApiJson("/api/dubs", schema)).rejects.toMatchObject({ code: "INVALID_PATH" });
  });

  it("rejects admin-looking paths that normalize elsewhere", async () => {
    await expect(adminApiJson("/api/users/../dubs", schema)).rejects.toMatchObject({
      code: "INVALID_PATH",
    });
  });

  it("typed client adds Bearer and throws AccessDeniedError on 403", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('{"error":"detail"}', { status: 403 }));
    await expect(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (adminApi as any).GET("/api/keys", { fetch: fetchMock }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    const req = fetchMock.mock.calls[0][0] as Request;
    expect(req.headers.get("Authorization")).toBe("Bearer cognito-access-token");
  });
});

const amplifyJob: JobRecord = {
  id: "job-1",
  ownerSub: "u1",
  projectName: "Sample",
  source: "en",
  target: "fr",
  preset: "poc-server-v1",
  status: "succeeded",
  failedByTimeout: false,
  uploadKey: "uploads/u1/up1/input.mp4",
  queuedAt: "2026-09-01T12:00:00.000Z",
  startedAt: "2026-09-01T12:00:10.000Z",
  finishedAt: "2026-09-01T12:00:40.000Z",
  artifacts: [{ name: "output.mp4", key: "runs/job-1/output.mp4", sizeBytes: 10 }],
  createdAt: "2026-09-01T12:00:00.000Z",
  updatedAt: "2026-09-01T12:00:40.000Z",
};

describe("portal API response contracts", () => {
  it("maps Amplify job statuses to the portal vocabulary", () => {
    expect(mapAmplifyJob({ ...amplifyJob, status: "queued" }).status).toBe("Queued");
    expect(mapAmplifyJob({ ...amplifyJob, status: "running" }).status).toBe("Running");
    expect(mapAmplifyJob({ ...amplifyJob, status: "cancel_requested" }).status).toBe("Running");
    expect(mapAmplifyJob({ ...amplifyJob, status: "succeeded" }).status).toBe("Completed");
    expect(mapAmplifyJob({ ...amplifyJob, status: "failed" }).status).toBe("Failed");
    expect(mapAmplifyJob({ ...amplifyJob, status: "canceled" }).status).toBe("Cancelled");
  });

  it("derives duration and exposes artifacts", () => {
    const job = mapAmplifyJob(amplifyJob);
    expect(job.duration).toBe(30);
    expect(job.completedAt).toBe(amplifyJob.finishedAt);
    expect(job.artifacts).toEqual([
      { name: "output.mp4", key: "runs/job-1/output.mp4", sizeBytes: 10 },
    ]);
  });

  it("falls back to the upload id when projectName is missing", () => {
    expect(mapAmplifyJob({ ...amplifyJob, projectName: undefined }).projectName).toBe("up1");
  });

  it("requires the documented language envelope", () => {
    expect(languagesSchema.safeParse({ items: [{ code: "en", name: "English" }] }).success).toBe(
      true,
    );
    expect(languagesSchema.safeParse({ items: [] }).success).toBe(false);
    expect(languagesSchema.safeParse([{ code: "en", name: "English" }]).success).toBe(false);
  });

  it("keeps an explicit upload flag distinct from job intake", () => {
    const response = capabilitiesSchema.parse({
      status: "healthy",
      capabilities: { jobIntake: true, upload: false, jobProcessing: false, outputDownload: true },
    });
    expect(response.capabilities.upload).toBe(false);
    expect(response.capabilities.jobIntake).toBe(true);
    expect(response.capabilities.jobProcessing).toBe(false);
    expect(response.capabilities.outputDownload).toBe(true);
  });

  it("fills omitted capability flags instead of rejecting a partial health payload", () => {
    const response = capabilitiesSchema.parse({
      capabilities: { jobIntake: false },
    });
    expect(response.status).toBeUndefined();
    expect(response.capabilities.jobIntake).toBe(false);
    expect(response.capabilities.upload).toBe(true);
    expect(response.capabilities.jobProcessing).toBe(true);
    expect(response.capabilities.outputDownload).toBe(true);
    expect(capabilitiesSchema.parse({}).capabilities).toEqual({
      jobIntake: true,
      upload: true,
      jobProcessing: true,
      outputDownload: true,
    });
  });

  it("surfaces API error envelope and validates successful responses", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: "Worker unavailable", code: "SERVICE_UNAVAILABLE" } }),
          { status: 503 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ items: [], totalCount: 0 }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(apiJson("/api/dubs", jobsListSchema)).rejects.toMatchObject({
      status: 503,
      message: "Worker unavailable",
    });
    await expect(apiJson("/api/dubs", jobsListSchema)).resolves.toEqual({
      items: [],
      totalCount: 0,
    });
  });

  it("uses safe API-provided download filename", () => {
    expect(filenameFromDisposition('attachment; filename="voice.webm"', "fallback.bin")).toBe(
      "voice.webm",
    );
    expect(
      filenameFromDisposition("attachment; filename*=UTF-8''voice%20track.wav", "fallback.bin"),
    ).toBe("voice track.wav");
    expect(filenameFromDisposition('attachment; filename="..\\evil.wav"', "fallback.bin")).toBe(
      ".._evil.wav",
    );
  });
});
