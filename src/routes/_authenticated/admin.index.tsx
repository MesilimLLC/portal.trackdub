import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/admin/")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Admin — Trackdub Portal" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  beforeLoad: () => {
    throw redirect({ to: "/admin/invitations" });
  },
});
