import { useMemo, useState } from "react";
import { useNavigate } from "@/lib/router-compat";
import { useJobs } from "@/api/jobs/hooks";
import { languageName } from "@/api/jobs/catalog";
import { STATUS_LABEL, type JobStatus, type JobView } from "@/api/jobs/types";
import { Button, ErrorState, LoadingSpinner, Pagination } from "@/components/portal";
import { JobStatusBadge } from "./JobStatusBadge";

const PAGE_SIZE = 20;
const FILTERS: Array<"all" | JobStatus> = [
  "all",
  "queued",
  "running",
  "cancel_requested",
  "succeeded",
  "failed",
  "canceled",
];

export function formatDate(iso: string | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Language name that stays readable for right-to-left and non-Latin scripts. */
export function LanguageText({ code }: { code: string }) {
  return (
    <bdi lang={code} dir="auto">
      {languageName(code)}
    </bdi>
  );
}

export function JobsListPage() {
  const navigate = useNavigate();
  const { data, isLoading, isError, refetch } = useJobs();
  const [filter, setFilter] = useState<"all" | JobStatus>("all");
  const [page, setPage] = useState(1);

  // `data` is already newest first (sortJobsNewestFirst).
  const filtered = useMemo(
    () => (data ?? []).filter((j) => filter === "all" || j.status === filter),
    [data, filter],
  );
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const rows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const open = (job: JobView) => navigate(`/jobs/${job.id}`);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold tracking-tight" style={{ color: "#1c1c1a" }}>
          Jobs
        </h1>
        <Button size="sm" onClick={() => navigate("/jobs/new")}>
          New Job
        </Button>
      </div>

      {isLoading && <LoadingSpinner message="Loading jobs…" />}
      {isError && (
        <ErrorState
          message="Failed to load jobs. Please try again."
          onRetry={() => void refetch()}
        />
      )}

      {data && (
        <>
          <div className="flex items-center gap-3">
            <label
              htmlFor="status-filter"
              className="text-[10px] font-semibold uppercase tracking-widest"
              style={{ color: "#8a8a82" }}
            >
              Status
            </label>
            <select
              id="status-filter"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value as "all" | JobStatus);
                setPage(1);
              }}
              className="px-3 py-1.5 text-xs font-mono focus:outline-none"
              style={{ border: "1px solid #c0b8ac", background: "#fff", color: "#1c1c1a" }}
            >
              {FILTERS.map((f) => (
                <option key={f} value={f}>
                  {f === "all" ? "All" : STATUS_LABEL[f]}
                </option>
              ))}
            </select>
          </div>

          <div
            className="overflow-x-auto"
            style={{ border: "1px solid #e0dbd2", borderTop: "2px solid #c0b8ac" }}
          >
            <table
              className="min-w-full bg-white"
              style={{ borderCollapse: "collapse" }}
              aria-label="Jobs list"
            >
              <thead>
                <tr style={{ borderBottom: "1px solid #e0dbd2", background: "#faf8f4" }}>
                  {["Languages", "Status", "Created", "Finished"].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-widest"
                      style={{ color: "#8a8a82" }}
                    >
                      {h}
                    </th>
                  ))}
                  <th scope="col" className="px-4 py-3">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-10 text-center font-mono text-xs"
                      style={{ color: "#8a8a82" }}
                    >
                      No jobs found.
                    </td>
                  </tr>
                ) : (
                  rows.map((job) => (
                    <tr key={job.id} style={{ borderBottom: "1px solid #f0ede8" }}>
                      <td
                        className="whitespace-nowrap px-4 py-3 text-sm"
                        style={{ color: "#3a3a32" }}
                      >
                        <LanguageText code={job.source} /> → <LanguageText code={job.target} />
                      </td>
                      <td className="px-4 py-3">
                        <JobStatusBadge status={job.status} />
                      </td>
                      <td
                        className="whitespace-nowrap px-4 py-3 text-sm"
                        style={{ color: "#3a3a32" }}
                      >
                        {formatDate(job.createdAt)}
                      </td>
                      <td
                        className="whitespace-nowrap px-4 py-3 text-sm"
                        style={{ color: "#3a3a32" }}
                      >
                        {formatDate(job.finishedAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          className="text-sm underline"
                          onClick={() => open(job)}
                          aria-label={`View job ${job.id}`}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <Pagination
            currentPage={page}
            totalPages={totalPages}
            totalCount={filtered.length}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}
