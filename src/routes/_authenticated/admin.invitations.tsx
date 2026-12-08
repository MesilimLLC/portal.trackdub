import { createFileRoute } from "@tanstack/react-router";
import { AdminInvitationsPage } from "@/features/admin/AdminPages";
export const Route = createFileRoute("/_authenticated/admin/invitations")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Invitations — Trackdub Portal" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminInvitationsPage,
});
