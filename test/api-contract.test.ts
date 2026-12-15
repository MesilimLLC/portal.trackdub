import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiJson,
  capabilitiesSchema,
  dubJobSchema,
  filenameFromDisposition,
  jobsListSchema,
  languagesSchema,
} from "../src/api/runtime";
import { cancelJob, mapJob } from "../src/api/hooks/useJobs";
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

const validJob = {
  id: "job-1",
  projectName: "Sample",
  sourceLanguage: "en",
  targetLanguage: "fr",
  status: "Queued",
  progressPercent: 0,
  currentStage: null,
  errorMessage: null,
  durationSeconds: null,
  createdAt: "2026-09-01T12:00:00.000Z",
  completedAt: null,
};

describe("portal API response contracts", () => {
  it("accepts job and list response shape and maps it without changing status", () => {
    const job = dubJobSchema.parse(validJob);
    expect(mapJob(job)).toMatchObject({ id: "job-1", status: "Queued", progress: 0 });
    expect(jobsListSchema.parse({ items: [validJob], totalCount: 1 }).items).toHaveLength(1);
  });

  it("rejects unknown status and malformed required job fields", () => {
    expect(dubJobSchema.safeParse({ ...validJob, status: "WaitingForever" }).success).toBe(false);
    expect(dubJobSchema.safeParse({ ...validJob, createdAt: "yesterday" }).success).toBe(false);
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

  it("treats an empty cancel body as success and still surfaces cancel rejection", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { message: "Cannot cancel a job in status Completed", code: "BAD_REQUEST" },
          }),
          { status: 400 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(cancelJob("job/1")).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/\/api\/dubs\/job%2F1$/),
      expect.objectContaining({ method: "DELETE", credentials: "include" }),
    );

    await expect(cancelJob("job-1")).rejects.toMatchObject({
      status: 400,
      message: "Cannot cancel a job in status Completed",
      code: "BAD_REQUEST",
    });
  });

  it("accepts a worker cancel payload without requiring the job schema", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ message: "Job cancelled", jobId: "job-1" }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(cancelJob("job-1")).resolves.toBeUndefined();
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
