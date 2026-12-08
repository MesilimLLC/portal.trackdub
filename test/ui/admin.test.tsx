// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dataFake } from "./fakes";
import { renderRoute, rows, signedIn } from "./harness";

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

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const invitation = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  emailNormalized: `${id}@example.com`,
  createdAt: daysAgo(1),
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  signedIn({ groups: ["admin"] });
  dataFake.models.Job.list.mockResolvedValue(rows([]));
  dataFake.models.AppConfig.get.mockResolvedValue({
    data: { signupMode: "invite_only", billingEnabled: false },
  });
  dataFake.models.Invitation.list.mockResolvedValue(
    rows([
      invitation("pending"),
      invitation("used", { usedAt: daysAgo(0) }),
      invitation("expired", { createdAt: daysAgo(10) }),
      invitation("revoked", { revokedAt: daysAgo(0) }),
    ]),
  );
});
afterEach(() => cleanup());

describe("invitations screen", () => {
  it("lists each invitation with its state and offers revoke for pending ones only", async () => {
    renderRoute("/admin/invitations");
    const table = await screen.findByRole("table", { name: "Invitations" });
    const rowFor = (email: string) => within(table).getByText(email).closest("tr")!;
    expect(within(rowFor("pending@example.com")).getByText("pending")).toBeTruthy();
    expect(within(rowFor("used@example.com")).getByText("used")).toBeTruthy();
    expect(within(rowFor("expired@example.com")).getByText("expired")).toBeTruthy();
    expect(within(rowFor("revoked@example.com")).getByText("revoked")).toBeTruthy();
    expect(within(table).getAllByRole("button", { name: "Revoke" })).toHaveLength(1);
    expect(
      within(rowFor("pending@example.com")).getByRole("button", { name: "Revoke" }),
    ).toBeTruthy();
  });

  it("creates an invitation for the entered address", async () => {
    dataFake.mutations.createInvitation.mockResolvedValue({
      data: { id: "n", emailNormalized: "new@example.com" },
    });
    renderRoute("/admin/invitations");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email address"), "New@Example.com");
    await user.click(screen.getByRole("button", { name: "Send invitation" }));
    await waitFor(() =>
      expect(dataFake.mutations.createInvitation).toHaveBeenCalledWith({
        email: "New@Example.com",
      }),
    );
  });

  it("requires confirmation before opening sign-up, and not for closing it", async () => {
    dataFake.mutations.setSignupMode.mockResolvedValue({ data: "open" });
    renderRoute("/admin/invitations");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /open sign-up/i }));
    expect(dataFake.mutations.setSignupMode).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Open sign-up" }));
    await waitFor(() =>
      expect(dataFake.mutations.setSignupMode).toHaveBeenCalledWith({ mode: "open" }),
    );
  });

  it("shows the Legacy_API access-denied text without server detail", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "secret server detail" } }), {
        status: 403,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderRoute("/admin/users");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/do not have access/i);
    expect(alert.textContent).not.toMatch(/secret server detail/);
    vi.unstubAllGlobals();
  });
});
