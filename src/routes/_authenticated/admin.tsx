import { Link, Outlet, createFileRoute, redirect } from "@tanstack/react-router";

/**
 * Admin area. The redirect below is UX only: every admin call is authorized
 * again by the backend (Cognito group on the Legacy_API and on the Lambdas).
 */
export const Route = createFileRoute("/_authenticated/admin")({
  ssr: false,
  beforeLoad: async ({ context }) => {
    const session = await context.auth.ensureSession().catch(() => null);
    if (!session?.user.isAdmin) throw redirect({ to: "/dashboard" });
  },
  component: AdminLayout,
});

const TABS = [
  { to: "/admin/invitations", label: "Invitations" },
  { to: "/admin/users", label: "Users" },
  { to: "/admin/licenses", label: "Licenses" },
  { to: "/admin/keys", label: "Keys" },
] as const;

function AdminLayout() {
  return (
    <div className="space-y-6">
      <h1 className="text-lg font-semibold tracking-tight" style={{ color: "#1c1c1a" }}>
        Admin
      </h1>
      <nav aria-label="Admin sections" className="flex gap-4 border-b border-gray-200">
        {TABS.map((t) => (
          <Link
            key={t.to}
            to={t.to}
            className="pb-2 text-sm text-gray-600 hover:text-gray-900"
            activeProps={{
              className: "pb-2 text-sm font-semibold text-gray-900 border-b-2 border-[#c17f3a]",
            }}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
