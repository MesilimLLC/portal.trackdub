import { createFileRoute, redirect } from "@tanstack/react-router";
import { AppLayout } from "@/layouts/AppLayout";
import { decideAccess } from "@/lib/auth/guards";
import type { Session } from "@/lib/auth/auth-service";

/**
 * Portal auth gate + shell. Awaits the memoized session before deciding.
 *
 * The Cloudflare Worker at api.trackdub.com is the authorization boundary
 * for every protected endpoint. This guard is UX only: redirect users to
 * /login when there is no session, and preserve a safe same-origin target
 * so they land back after signing in. When authenticated, render the portal
 * shell (sidebar + header) with the matched child route inside its <Outlet />.
 */
export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ context, location }) => {
    let session: Session | null;
    try {
      session = await context.auth.ensureSession();
    } catch {
      // Transient outage: do not treat as signed out. Render the shell;
      // AuthProvider shows a retryable banner and the API still enforces auth.
      return;
    }
    const decision = decideAccess(session, location);
    if (decision.kind === "login") {
      throw redirect({ to: "/login", search: { redirect: decision.redirect } });
    }
  },
  component: AppLayout,
});
