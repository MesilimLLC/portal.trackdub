import { useNavigate } from "@/lib/router-compat";
import { Card, Button } from "@/components/portal";
import { STATUS_LABEL, type JobView } from "@/api/jobs/types";
import { LanguageText } from "@/features/jobs/JobsListPage";

export function ActiveJobsCard({ jobs }: { jobs: JobView[] }) {
  const navigate = useNavigate();
  return (
    <Card title="Active Jobs">
      <div className="space-y-4">
        <div className="flex items-baseline gap-2">
          <span
            className="font-mono text-5xl font-bold"
            style={{ color: "#1c1c1a", letterSpacing: "-0.03em" }}
          >
            {jobs.length}
          </span>
          <span className="text-xs" style={{ color: "#8a8a82" }}>
            {jobs.length === 1 ? "job" : "jobs"} in progress
          </span>
        </div>
        {jobs.length > 0 && (
          <ul className="max-h-32 space-y-1 overflow-y-auto">
            {jobs.slice(0, 3).map((job) => (
              <li
                key={job.id}
                className="flex items-center justify-between px-2 py-1.5 text-xs"
                style={{ background: "#f5f3ee", borderLeft: "2px solid #c17f3a" }}
              >
                <span className="truncate font-medium" style={{ color: "#1c1c1a" }}>
                  <LanguageText code={job.source} /> → <LanguageText code={job.target} />
                </span>
                <span className="ml-2 shrink-0 font-mono text-[10px]" style={{ color: "#8a8a82" }}>
                  {STATUS_LABEL[job.status]}
                </span>
              </li>
            ))}
            {jobs.length > 3 && (
              <li className="font-mono text-[10px]" style={{ color: "#8a8a82" }}>
                +{jobs.length - 3} more
              </li>
            )}
          </ul>
        )}
        <Button variant="secondary" size="sm" onClick={() => navigate("/jobs")} className="w-full">
          View All Jobs
        </Button>
      </div>
    </Card>
  );
}
