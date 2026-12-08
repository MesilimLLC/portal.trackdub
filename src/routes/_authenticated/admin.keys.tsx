import { createFileRoute } from "@tanstack/react-router";
import { AdminKeysPage } from "@/features/admin/AdminPages";
export const Route = createFileRoute("/_authenticated/admin/keys")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "API keys — Trackdub Portal" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminKeysPage,
});
