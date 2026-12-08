import { useNavigate } from "@/lib/router-compat";
import { Card, Button } from "@/components/portal";
import type { JobView } from "@/api/jobs/types";
import { JobStatusBadge } from "@/features/jobs/JobStatusBadge";
import { LanguageText } from "@/features/jobs/JobsListPage";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function RecentJobsList({ jobs }: { jobs: JobView[] }) {
  const navigate = useNavigate();
  return (
    <Card title="Recent Jobs">
      {jobs.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-8 text-center">
          <p className="mb-1 text-sm font-medium" style={{ color: "#1c1c1a" }}>
            No jobs yet
          </p>
          <p className="mb-4 text-xs" style={{ color: "#8a8a82" }}>
            Create your first job to see it here
          </p>
          <Button size="sm" onClick={() => navigate("/jobs/new")}>
            New Job
          </Button>
        </div>
      ) : (
        <table className="w-full text-sm" style={{ borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ borderBottom: "1px solid #e0dbd2" }}>
              {["Languages", "Created", "Status"].map((h) => (
                <th
                  key={h}
                  scope="col"
                  className="pb-2 pr-4 text-left text-[10px] font-semibold uppercase tracking-widest"
                  style={{ color: "#8a8a82" }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {jobs.map((job) => (
              <tr key={job.id} style={{ borderBottom: "1px solid #f0ede8" }}>
                <td className="py-2 pr-4">
                  <button className="underline" onClick={() => navigate(`/jobs/${job.id}`)}>
                    <LanguageText code={job.source} /> → <LanguageText code={job.target} />
                  </button>
                </td>
                <td className="py-2 pr-4 font-mono text-xs" style={{ color: "#8a8a82" }}>
                  {formatDate(job.createdAt)}
                </td>
                <td className="py-2">
                  <JobStatusBadge status={job.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
