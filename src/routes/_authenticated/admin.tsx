import { createFileRoute, redirect } from "@tanstack/react-router";
import { decideAccess } from "@/lib/auth/guards";

/**
 * Admin-only section. UX guard: non-admins are sent to the dashboard.
 * Admin API endpoints authorize independently of this check.
 */
export const Route = createFileRoute("/_authenticated/admin")({
  ssr: false,
  beforeLoad: async ({ context, location }) => {
    const session = await context.auth.ensureSession();
    const decision = decideAccess(session, location, { requireAdmin: true });
    if (decision.kind === "login") {
      throw redirect({ to: "/login", search: { redirect: decision.redirect } });
    }
    if (decision.kind === "forbidden") {
      throw redirect({ to: "/dashboard" });
    }
  },
  component: () => <h1 className="text-lg font-semibold">Admin</h1>,
});
