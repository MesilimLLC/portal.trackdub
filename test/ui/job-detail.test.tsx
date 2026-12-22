// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { wcagViolations } from "./a11y";

const getJob = vi.fn();

vi.mock("@/lib/router-compat", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ jobId: "job-1" }),
}));

vi.mock("@/api/amplify-client", async () => {
  const actual =
    await vi.importActual<typeof import("@/api/amplify-client")>("@/api/amplify-client");
  return {
    ...actual,
    getDataClient: () => ({
      models: { Job: { get: getJob } },
      mutations: {},
      queries: {},
    }),
  };
});

import { JobDetailPage } from "@/features/jobs/JobDetailPage";

function record(overrides: Record<string, unknown> = {}) {
  return {
    id: "job-1",
    ownerSub: "sub-1",
    projectName: "Launch trailer",
    source: "en",
    target: "es",
    preset: "poc-server-v1",
    status: "succeeded",
    failedByTimeout: false,
    uploadKey: "uploads/sub-1/u1/input.mp4",
    queuedAt: "2026-01-01T00:00:00Z",
    startedAt: "2026-01-01T00:01:00Z",
    finishedAt: "2026-01-01T00:05:00Z",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:05:00Z",
    artifacts: [{ name: "dubbed.mp4", key: "runs/job-1/dubbed.mp4", sizeBytes: 10 }],
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <JobDetailPage />
    </QueryClientProvider>,
  );
}

// Braces matter: a function returned from beforeEach is run as teardown, and
// returning the mock would call it and await its never-settling promise.
beforeEach(() => {
  getJob.mockReset();
});
afterEach(cleanup);

describe("JobDetailPage", () => {
  it("shows a loading state", () => {
    getJob.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("status", { name: /loading job details/i })).toBeTruthy();
  });

  it("shows an error state with retry when the job cannot be loaded", async () => {
    getJob.mockResolvedValue({ data: null, errors: [{ message: "boom" }] });
    renderPage();
    expect(await screen.findByText(/failed to load job details/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /try again/i })).toBeTruthy();
  });

  it("offers downloads for a succeeded job", async () => {
    getJob.mockResolvedValue({ data: record() });
    renderPage();
    expect(await screen.findByText("dubbed.mp4")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^download dubbed\.mp4$/i })).toBeTruthy();
  });

  it("shows the artifact card but no download action when the list is empty", async () => {
    getJob.mockResolvedValue({ data: record({ artifacts: [] }) });
    renderPage();
    expect(await screen.findByText(/no output files are listed/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
  });

  it.each(["queued", "running", "failed", "canceled"])(
    "offers no download actions for a %s job",
    async (status) => {
      getJob.mockResolvedValue({
        data: record({ status, failureReason: status === "failed" ? "Dubbing failed." : null }),
      });
      renderPage();
      await screen.findByText("Launch trailer");
      expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
      expect(screen.queryByText("Output files")).toBeNull();
    },
  );

  it("shows the failure reason for a failed job", async () => {
    getJob.mockResolvedValue({
      data: record({ status: "failed", failureReason: "Dubbing failed." }),
    });
    renderPage();
    expect(await screen.findByText("Dubbing failed.")).toBeTruthy();
  });

  it("has no WCAG 2.1 A/AA violations", async () => {
    getJob.mockResolvedValue({ data: record() });
    const { container } = renderPage();
    await screen.findByText("dubbed.mp4");
    expect(await wcagViolations(container)).toEqual([]);
  });
});
