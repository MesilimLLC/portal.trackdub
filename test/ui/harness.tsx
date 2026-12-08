import { QueryClient } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import axe from "axe-core";
import { expect, vi } from "vitest";
import { amplifyAuth, tokens } from "./fakes";
import { routeTree } from "../../src/routeTree.gen";
import { ensureSession, invalidateSession } from "../../src/lib/auth/ensure-session";

export const signedOut = () =>
  amplifyAuth.fetchAuthSession.mockResolvedValue({ tokens: undefined });
export const signedIn = (opts?: Parameters<typeof tokens>[0]) =>
  amplifyAuth.fetchAuthSession.mockResolvedValue(tokens(opts));

export const rows = <T,>(data: T[]) => ({ data, nextToken: null as string | null });

/** The real shell renders <html>/<head>, which only exists on the server or at document level. */
(routeTree.options as { shellComponent?: unknown }).shellComponent = ({
  children,
}: {
  children: ReactNode;
}) => <>{children}</>;

if (typeof window !== "undefined") {
  window.scrollTo = () => {};
  // jsdom has no <dialog> modal support.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
}

export function renderRoute(path: string) {
  invalidateSession();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient, auth: { ensureSession, invalidateSession } },
  });
  const view = render(<RouterProvider router={router} />);
  return { ...view, router, queryClient };
}

/** WCAG 2.1 A/AA rules except colour contrast, which jsdom cannot compute. */
export async function expectNoA11yViolations(container: HTMLElement) {
  const results = await axe.run(container, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    rules: { "color-contrast": { enabled: false } },
  });
  const summary = results.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`,
  );
  expect(summary).toEqual([]);
}
