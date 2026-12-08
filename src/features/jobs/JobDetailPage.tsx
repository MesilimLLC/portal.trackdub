import { useState } from "react";
import { useParams, useNavigate } from "@/lib/router-compat";
import { fetchArtifactUrl, useCancelJob, useJob } from "@/api/jobs/hooks";
import { formatBytes, type ArtifactView } from "@/api/jobs/types";
import { Button, Card, ErrorState, LoadingSpinner } from "@/components/portal";
import { downloadActionsVisible } from "../../../amplify/shared/ui-rules";
import { JobStatusBadge } from "./JobStatusBadge";
import { LanguageText, formatDate } from "./JobsListPage";

export function JobDetailPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const navigate = useNavigate();
  const { data: job, isLoading, isError, refetch } = useJob(jobId ?? "");
  const cancel = useCancelJob();
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  async function download(artifact: ArtifactView) {
    if (!jobId) return;
    setDownloadError(null);
    setDownloading(artifact.name);
    try {
      // A fresh URL every time: an expired one is never reused.
      const url = await fetchArtifactUrl(jobId, artifact.name);
      const a = document.createElement("a");
      a.href = url;
      a.rel = "noopener";
      a.download = artifact.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "Could not start the download.");
    } finally {
      setDownloading(null);
    }
  }

  if (isLoading) return <LoadingSpinner message="Loading job details…" />;
  if (isError)
    return (
      <ErrorState
        message="Failed to load job details. Please try again."
        onRetry={() => void refetch()}
      />
    );
  if (!job)
    return (
      <ErrorState
        title="Job not found"
        message="This job does not exist or you do not have access to it."
        onGoBack={() => navigate("/jobs")}
      />
    );

  const cancelable = job.status === "queued" || job.status === "running";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <button
            onClick={() => navigate("/jobs")}
            className="text-sm text-gray-500 hover:text-gray-700"
            aria-label="Back to jobs list"
          >
            ← Jobs
          </button>
          <h1 className="text-2xl font-bold text-gray-900">
            <LanguageText code={job.source} /> → <LanguageText code={job.target} />
          </h1>
        </div>
        {cancelable && (
          <Button
            variant="danger"
            size="sm"
            onClick={() => cancel.mutate(job.id)}
            loading={cancel.isPending}
          >
            Cancel Job
          </Button>
        )}
      </div>

      {cancel.isError && (
        <p role="alert" className="text-sm text-red-700">
          {cancel.error instanceof Error ? cancel.error.message : "Could not cancel this job."}
        </p>
      )}

      <Card title="Status">
        <div className="space-y-3" aria-live="polite">
          <JobStatusBadge status={job.status} />
          {job.status === "failed" && job.failureReason && (
            <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">
              {job.failureReason}
            </p>
          )}
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-gray-500">Created</dt>
              <dd>{formatDate(job.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Started</dt>
              <dd>{formatDate(job.startedAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Finished</dt>
              <dd>{formatDate(job.finishedAt)}</dd>
            </div>
          </dl>
        </div>
      </Card>

      {downloadActionsVisible(job.status) && (
        <Card title="Files">
          {job.artifacts.length === 0 ? (
            <p className="text-sm text-gray-600">This job finished without downloadable files.</p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {job.artifacts.map((a) => (
                <li key={a.name} className="flex items-center justify-between py-2">
                  <span className="text-sm text-gray-900">
                    {a.name}{" "}
                    <span className="text-xs text-gray-500">{formatBytes(a.sizeBytes)}</span>
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void download(a)}
                    loading={downloading === a.name}
                    aria-label={`Download ${a.name}`}
                  >
                    Download
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {downloadError && (
            <p role="alert" className="mt-3 text-sm text-red-700">
              {downloadError}
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
