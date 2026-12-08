// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dataFake } from "./fakes";
import { expectNoA11yViolations, renderRoute, rows, signedIn } from "./harness";

vi.mock("aws-amplify/auth", async () => (await import("./fakes")).amplifyAuth);
vi.mock("../../src/lib/amplify", () => ({ backendConfigured: true, configureAmplify: () => {} }));
vi.mock("../../src/api/jobs/client", async () => {
  const { dataFake } = await import("./fakes");
  class JobsApiError extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { dataClient: () => dataFake, JobsApiError };
});

const pair = (source: string, target: string, readiness = "qualified") => ({
  source,
  target,
  preset: `${source}-${target}-preset`,
  readiness,
});

const job = (over: Record<string, unknown> = {}) => ({
  id: "job-1",
  source: "en",
  target: "es",
  status: "queued",
  createdAt: "2026-03-01T10:00:00.000Z",
  queuedAt: "2026-03-01T10:00:00.000Z",
  artifacts: [],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  signedIn();
  dataFake.models.AppConfig.get.mockResolvedValue({
    data: { signupMode: "invite_only", billingEnabled: false },
  });
  dataFake.models.Job.list.mockResolvedValue(rows([]));
});
afterEach(() => cleanup());

describe("new job page", () => {
  it("shows a loading state, then the catalog-driven selectors", async () => {
    dataFake.models.LanguagePair.list.mockResolvedValue(rows([pair("en", "es"), pair("en", "zh")]));
    renderRoute("/jobs/new");
    expect(await screen.findByRole("status")).toBeTruthy(); // loading
    const source = await screen.findByLabelText("Source language");
    expect(
      within(source)
        .getAllByRole("option")
        .map((o) => o.getAttribute("value")),
    ).toEqual(["", "en"]);
  });

  it("limits targets to what the catalog supports for the chosen source", async () => {
    dataFake.models.LanguagePair.list.mockResolvedValue(
      rows([pair("en", "es"), pair("en", "zh"), pair("fr", "de")]),
    );
    renderRoute("/jobs/new");
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText("Source language"), "en");
    const targets = within(screen.getByLabelText("Target language"))
      .getAllByRole("option")
      .map((o) => o.getAttribute("value"));
    expect([...targets].sort()).toEqual(["", "es", "zh"]);
    await user.selectOptions(screen.getByLabelText("Source language"), "fr");
    expect(
      within(screen.getByLabelText("Target language"))
        .getAllByRole("option")
        .map((o) => o.getAttribute("value")),
    ).toEqual(["", "de"]);
  });

  it("labels experimental pairs, warns about quality, and still allows submission", async () => {
    dataFake.models.LanguagePair.list.mockResolvedValue(
      rows([pair("en", "es"), pair("en", "ar", "experimental")]),
    );
    renderRoute("/jobs/new");
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText("Source language"), "en");
    const arabic = within(screen.getByLabelText("Target language")).getByRole("option", {
      name: /experimental/i,
    });
    expect(arabic.getAttribute("dir")).toBe("auto"); // right-to-left names stay readable
    expect(arabic.getAttribute("lang")).toBe("ar");
    await user.selectOptions(screen.getByLabelText("Target language"), "ar");
    expect((await screen.findByText(/audio quality is not verified/i)).textContent).toMatch(
      /can still submit/i,
    );
    // No upload yet, so the button is disabled for that reason only, never for the experimental label.
    expect(screen.getByRole("button", { name: "Create Job" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows an error state with retry and no submit button when the catalog cannot load", async () => {
    dataFake.models.LanguagePair.list.mockResolvedValueOnce({
      data: [],
      errors: [{ message: "boom" }],
    });
    renderRoute("/jobs/new");
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /could not load the supported languages/i,
    );
    expect(screen.queryByRole("button", { name: "Create Job" })).toBeNull();

    dataFake.models.LanguagePair.list.mockResolvedValue(rows([pair("en", "es")]));
    await userEvent.setup().click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByLabelText("Source language")).toBeTruthy();
  });

  it("rejects non-MP4 files in the browser before any upload starts", async () => {
    dataFake.models.LanguagePair.list.mockResolvedValue(rows([pair("en", "es")]));
    renderRoute("/jobs/new");
    const input = (await screen.findByLabelText(/choose a file/i)) as HTMLInputElement;
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(input, new File(["x"], "clip.mov", { type: "video/quicktime" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/only mp4/i);
    expect(dataFake.mutations.reserveUpload).not.toHaveBeenCalled();
  });

  it("has no detectable WCAG 2.1 A/AA violations", async () => {
    dataFake.models.LanguagePair.list.mockResolvedValue(rows([pair("en", "es")]));
    const { container } = renderRoute("/jobs/new");
    await screen.findByLabelText("Source language");
    await expectNoA11yViolations(container);
  });
});

describe("job detail page", () => {
  it("shows a loading state and then the job", async () => {
    dataFake.models.Job.get.mockResolvedValue({ data: job({ status: "running" }) });
    renderRoute("/jobs/job-1");
    expect(await screen.findByText(/loading job details/i)).toBeTruthy();
    expect(await screen.findByText(/running/i)).toBeTruthy();
  });

  it("shows an error state with retry when the job cannot be loaded", async () => {
    dataFake.models.Job.get.mockResolvedValueOnce({ data: null, errors: [{ message: "x" }] });
    renderRoute("/jobs/job-1");
    expect((await screen.findByRole("alert")).textContent).toMatch(/failed to load job details/i);
    dataFake.models.Job.get.mockResolvedValue({ data: job() });
    await userEvent.setup().click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText(/queued/i)).toBeTruthy();
  });

  it.each(["uploading", "queued", "running", "cancel_requested", "failed", "canceled"])(
    "shows no download actions while the job is %s",
    async (status) => {
      dataFake.models.Job.get.mockResolvedValue({
        data: job({
          status,
          failureReason: status === "failed" ? "Audio track missing." : undefined,
          artifacts: [{ name: "out.mp4", key: "k", sizeBytes: 10 }],
        }),
      });
      renderRoute("/jobs/job-1");
      await screen.findByRole("heading", { level: 1 });
      expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
    },
  );

  it("shows the failure reason for a failed job", async () => {
    dataFake.models.Job.get.mockResolvedValue({
      data: job({ status: "failed", failureReason: "Audio track missing." }),
    });
    renderRoute("/jobs/job-1");
    expect((await screen.findByRole("alert")).textContent).toBe("Audio track missing.");
  });

  it("lists artifacts with a fresh signed URL per click once succeeded", async () => {
    dataFake.models.Job.get.mockResolvedValue({
      data: job({
        status: "succeeded",
        artifacts: [
          { name: "dubbed.mp4", key: "k1", sizeBytes: 2048 },
          { name: "subs.srt", key: "k2", sizeBytes: 12 },
        ],
      }),
    });
    dataFake.queries.getArtifactUrl.mockResolvedValue({
      data: { url: "https://signed.example/file", expiresInSec: 300 },
    });
    renderRoute("/jobs/job-1");
    const user = userEvent.setup();
    const button = await screen.findByRole("button", { name: "Download dubbed.mp4" });
    expect(screen.getByRole("button", { name: "Download subs.srt" })).toBeTruthy();
    await user.click(button);
    await user.click(button);
    await waitFor(() => expect(dataFake.queries.getArtifactUrl).toHaveBeenCalledTimes(2));
    expect(dataFake.queries.getArtifactUrl).toHaveBeenCalledWith({
      jobId: "job-1",
      name: "dubbed.mp4",
    });
  });

  it("offers cancel only while queued or running", async () => {
    dataFake.models.Job.get.mockResolvedValue({ data: job({ status: "queued" }) });
    renderRoute("/jobs/job-1");
    expect(await screen.findByRole("button", { name: "Cancel Job" })).toBeTruthy();
    cleanup();
    dataFake.models.Job.get.mockResolvedValue({ data: job({ status: "succeeded" }) });
    renderRoute("/jobs/job-1");
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: "Cancel Job" })).toBeNull();
  });

  it("has no detectable WCAG 2.1 A/AA violations", async () => {
    dataFake.models.Job.get.mockResolvedValue({
      data: job({
        status: "succeeded",
        artifacts: [{ name: "dubbed.mp4", key: "k", sizeBytes: 5 }],
      }),
    });
    const { container } = renderRoute("/jobs/job-1");
    await screen.findByRole("button", { name: "Download dubbed.mp4" });
    await expectNoA11yViolations(container);
  });
});

describe("job list", () => {
  it("lists jobs newest first with languages, status and timestamps", async () => {
    dataFake.models.Job.list.mockResolvedValue(
      rows([
        job({ id: "old", createdAt: "2026-01-01T00:00:00.000Z", status: "succeeded" }),
        job({ id: "new", createdAt: "2026-03-01T00:00:00.000Z", status: "running", target: "zh" }),
      ]),
    );
    renderRoute("/jobs");
    const table = await screen.findByRole("table", { name: "Jobs list" });
    const links = within(table).getAllByRole("button", { name: /view job/i });
    expect(links.map((l) => l.getAttribute("aria-label"))).toEqual([
      "View job new",
      "View job old",
    ]);
  });
});
