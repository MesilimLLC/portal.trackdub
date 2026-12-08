import { createFileRoute } from "@tanstack/react-router";
import { AdminLicensesPage } from "@/features/admin/AdminPages";
export const Route = createFileRoute("/_authenticated/admin/licenses")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Licenses — Trackdub Portal" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminLicensesPage,
});
