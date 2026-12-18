// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { wcagViolations } from "./a11y";

const listPairs = vi.fn();

vi.mock("@/lib/router-compat", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}));

vi.mock("@/api/amplify-client", async () => {
  const actual =
    await vi.importActual<typeof import("@/api/amplify-client")>("@/api/amplify-client");
  return {
    ...actual,
    getDataClient: () => ({
      models: {
        LanguagePair: { list: listPairs },
        AppConfig: { get: async () => ({ data: { id: "global" } }) },
      },
      mutations: {},
      queries: {},
    }),
  };
});

vi.mock("@/api/runtime", () => ({
  apiJson: vi.fn(async () => ({
    status: "healthy",
    capabilities: { jobIntake: true, upload: true, jobProcessing: true, outputDownload: true },
  })),
  capabilitiesSchema: {},
}));

import { CreateJobPage } from "@/features/jobs/CreateJobPage";

const PAIRS = [
  { id: "1", source: "en", target: "es", preset: "poc-server-v1", readiness: "qualified" },
  { id: "2", source: "en", target: "zh", preset: "poc-server-zh-v1", readiness: "experimental" },
];

function renderPage(ui: ReactNode = <CreateJobPage />) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  listPairs.mockReset();
});
afterEach(cleanup);

describe("CreateJobPage", () => {
  it("shows a loading state while the catalog loads", () => {
    listPairs.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("status", { name: /loading languages/i })).toBeTruthy();
  });

  it("shows an error with retry and no submit button when the catalog fails", async () => {
    // useLanguagePairs retries once, so the failure must persist across calls.
    listPairs.mockResolvedValue({ data: [], errors: [{ message: "Catalog unavailable" }] });
    renderPage();
    expect(await screen.findByText("Catalog unavailable")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /create job/i })).toBeNull();

    listPairs.mockResolvedValue({ data: PAIRS });
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("button", { name: /create job/i })).toBeTruthy();
  });

  it("offers only catalog sources and the targets of the chosen source", async () => {
    listPairs.mockResolvedValue({ data: PAIRS });
    renderPage();
    const source = (await screen.findByLabelText("Source Language")) as HTMLSelectElement;
    const target = screen.getByLabelText("Target Language") as HTMLSelectElement;

    expect([...source.options].map((o) => o.value)).toEqual(["", "en"]);
    expect([...target.options].map((o) => o.value)).toEqual([""]);

    fireEvent.change(source, { target: { value: "en" } });
    expect([...target.options].map((o) => o.value)).toEqual(["", "es", "zh"]);
  });

  it("labels an experimental pair but does not block it", async () => {
    listPairs.mockResolvedValue({ data: PAIRS });
    renderPage();
    const source = (await screen.findByLabelText("Source Language")) as HTMLSelectElement;
    const target = screen.getByLabelText("Target Language") as HTMLSelectElement;

    fireEvent.change(source, { target: { value: "en" } });
    fireEvent.change(target, { target: { value: "es" } });
    expect(screen.queryByText(/experimental:/i)).toBeNull();

    fireEvent.change(target, { target: { value: "zh" } });
    expect(screen.getByText(/experimental:/i)).toBeTruthy();
    expect(target.value).toBe("zh");
  });

  it("keeps submit disabled until a file is uploaded", async () => {
    listPairs.mockResolvedValue({ data: PAIRS });
    renderPage();
    await screen.findByLabelText("Source Language");
    const submit = screen.getByRole("button", { name: /create job/i }) as HTMLButtonElement;
    await waitFor(() => expect(submit.disabled).toBe(true));
  });

  it("has no WCAG 2.1 A/AA violations", async () => {
    listPairs.mockResolvedValue({ data: PAIRS });
    const { container } = renderPage();
    await screen.findByLabelText("Source Language");
    expect(await wcagViolations(container)).toEqual([]);
  });
});
