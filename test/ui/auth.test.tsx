// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { amplifyAuth, dataFake } from "./fakes";
import { expectNoA11yViolations, renderRoute, rows, signedIn, signedOut } from "./harness";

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

beforeEach(() => {
  vi.clearAllMocks();
  dataFake.models.Job.list.mockResolvedValue(rows([]));
  dataFake.models.AppConfig.get.mockResolvedValue({
    data: { signupMode: "invite_only", billingEnabled: false },
  });
});
afterEach(() => cleanup());

describe("route guards", () => {
  it("redirects a signed-out visitor from a protected page to sign-in", async () => {
    signedOut();
    const { router } = renderRoute("/dashboard");
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toMatchObject({ redirect: "/dashboard" });
  });

  it("sends a signed-in user from sign-in to the dashboard", async () => {
    signedIn();
    const { router } = renderRoute("/login");
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/dashboard");
  });

  it("keeps non-admins out of the admin area and hides its navigation", async () => {
    signedIn({ groups: [] });
    const { router } = renderRoute("/admin/users");
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/dashboard");
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).queryByText("Admin")).toBeNull();
  });

  it("shows admin navigation and routes to admin members", async () => {
    signedIn({ groups: ["admin"] });
    dataFake.models.Invitation.list.mockResolvedValue(rows([]));
    const { router } = renderRoute("/admin");
    expect(await screen.findByRole("navigation", { name: "Admin sections" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/admin/invitations");
    expect(
      within(screen.getByRole("navigation", { name: "Main navigation" })).getByText("Admin"),
    ).toBeTruthy();
  });
});

describe("sign-in screen", () => {
  it("shows one generic message for invalid credentials", async () => {
    signedOut();
    amplifyAuth.signIn.mockRejectedValue(
      Object.assign(new Error("User does not exist."), { name: "UserNotFoundException" }),
    );
    renderRoute("/login");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), "nobody@example.com");
    await user.type(screen.getByLabelText("Password"), "wrong-password-123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid email or password.");
  });

  it("offers Google, Microsoft and Apple", async () => {
    signedOut();
    renderRoute("/login");
    const group = await screen.findByRole("group", { name: /another provider/i });
    expect(
      within(group)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Continue with Google", "Continue with Microsoft", "Continue with Apple"]);
  });

  it("explains a refused invitation-only social sign-in from the redirect", async () => {
    signedOut();
    renderRoute(
      "/login?error=invalid_request&error_description=PreSignUp%20failed%20with%20error%20SIGNUP_DENIED%3Ainvitation_required.",
    );
    expect((await screen.findByRole("alert")).textContent).toMatch(/by invitation/i);
  });

  it("has no detectable WCAG 2.1 A/AA violations", async () => {
    signedOut();
    const { container } = renderRoute("/login");
    await screen.findByRole("heading", { name: "Sign in" });
    await expectNoA11yViolations(container);
  });
});

describe("sign-out", () => {
  it("signs out through Amplify and returns to sign-in", async () => {
    signedIn();
    amplifyAuth.signOut.mockImplementation(async () => signedOut());
    const { router } = renderRoute("/dashboard");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(amplifyAuth.signOut).toHaveBeenCalled();
  });
});
