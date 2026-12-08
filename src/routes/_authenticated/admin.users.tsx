import { createFileRoute } from "@tanstack/react-router";
import { AdminUsersPage } from "@/features/admin/AdminPages";
export const Route = createFileRoute("/_authenticated/admin/users")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Users — Trackdub Portal" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: AdminUsersPage,
});
