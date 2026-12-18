// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { wcagViolations } from "./a11y";

// Render the route's component without a router: file routes are replaced by a
// stub that keeps their options.
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useSearch: () => ({}),
  }),
  redirect: vi.fn(),
  useNavigate: () => vi.fn(),
  useRouter: () => ({ invalidate: vi.fn() }),
}));

vi.mock("@/lib/auth/ensure-session", () => ({
  ensureSession: async () => null,
  invalidateSession: vi.fn(),
  setSession: vi.fn(),
  getSessionStatus: () => "unauthenticated",
  onUnauthorized: vi.fn(),
  notifyUnauthorized: vi.fn(),
}));

import { AuthProvider } from "@/lib/auth";
import { Route } from "@/routes/login";

function renderLogin() {
  const Component = (Route as unknown as { options: { component: () => React.JSX.Element } })
    .options.component;
  return render(
    <AuthProvider>
      <Component />
    </AuthProvider>,
  );
}

afterEach(cleanup);

describe("sign-in page", () => {
  it("renders the form, social buttons and sign-up link", async () => {
    renderLogin();
    expect(await screen.findByLabelText("Email")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in with Google" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in with Microsoft" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /sign up/i })).toBeTruthy();
  });

  it("has no WCAG 2.1 A/AA violations", async () => {
    const { container } = renderLogin();
    await screen.findByLabelText("Email");
    expect(await wcagViolations(container)).toEqual([]);
  });
});
