import { useNavigate } from "@/lib/router-compat";
import { Button, ErrorState, DashboardSkeletons } from "@/components/portal";
import { useJobs } from "@/api/jobs/hooks";
import { isActive } from "@/api/jobs/types";
import { useLastUpdated } from "@/hooks";
import { ActiveJobsCard } from "./ActiveJobsCard";
import { RecentJobsList } from "./RecentJobsList";

export function DashboardPage() {
  const navigate = useNavigate();
  const jobs = useJobs();
  const { displayTime } = useLastUpdated(jobs.isFetching);

  if (jobs.isPending) return <DashboardSkeletons />;

  const all = jobs.data ?? [];
  const active = all.filter(isActive);

  return (
    <div className="space-y-7">
      <div
        className="flex items-center justify-between"
        style={{ borderBottom: "1px solid #e0dbd2", paddingBottom: "16px" }}
      >
        <div>
          <h1 className="text-lg font-semibold tracking-tight" style={{ color: "#1c1c1a" }}>
            Dashboard
          </h1>
          <p className="mt-0.5 font-mono text-[10px]" style={{ color: "#8a8a82" }}>
            {jobs.isFetching ? "Updating…" : `Last updated ${displayTime}`}
          </p>
        </div>
        <Button onClick={() => navigate("/jobs/new")}>New Job</Button>
      </div>

      {jobs.isError ? (
        <ErrorState message="Could not load your jobs." onRetry={() => void jobs.refetch()} />
      ) : (
        <>
          <ActiveJobsCard jobs={active} />
          <RecentJobsList jobs={all.slice(0, 5)} />
        </>
      )}
    </div>
  );
}
