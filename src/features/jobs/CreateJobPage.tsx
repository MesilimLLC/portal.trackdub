import { useCallback, useMemo, useRef, useState } from "react";
import { useNavigate } from "@/lib/router-compat";
import { Button, Card, ErrorState, LoadingSpinner } from "@/components/portal";
import { FileDropZone, type UploadedInput } from "./FileDropZone";
import { useCatalog, sourceOptions, targetOptions, EXPERIMENTAL_NOTE } from "@/api/jobs/catalog";
import { useCreateJob } from "@/api/jobs/hooks";
import { resolvePreset } from "../../../amplify/shared/catalog";

const newKey = () => crypto.randomUUID();

export function CreateJobPage() {
  const navigate = useNavigate();
  const catalog = useCatalog();
  const createJob = useCreateJob();

  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [upload, setUpload] = useState<UploadedInput | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // One key per submit attempt: a retry of the same request cannot create a second job.
  const idempotencyKey = useRef(newKey());

  const rows = useMemo(() => catalog.data ?? [], [catalog.data]);
  const sources = useMemo(() => sourceOptions(rows), [rows]);
  const targets = useMemo(() => (source ? targetOptions(rows, source) : []), [rows, source]);
  const pair = source && target ? resolvePreset(rows, source, target) : undefined;
  const experimental = pair?.readiness === "experimental";

  const handleUploaded = useCallback((u: UploadedInput) => {
    setUpload(u);
    idempotencyKey.current = newKey();
  }, []);
  const handleCleared = useCallback(() => setUpload(null), []);

  const canSubmit =
    Boolean(catalog.data) &&
    !catalog.isError &&
    Boolean(pair) &&
    upload !== null &&
    !createJob.isPending;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || !upload) return;
    setSubmitError(null);
    try {
      const job = await createJob.mutateAsync({
        uploadId: upload.uploadId,
        source,
        target,
        idempotencyKey: idempotencyKey.current,
      });
      navigate(`/jobs/${job.id}`);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Something went wrong. Please try again.",
      );
    }
  }

  if (catalog.isLoading) return <LoadingSpinner message="Loading languages..." />;
  if (catalog.isError) {
    // Submission stays impossible until the catalog loads.
    return (
      <ErrorState
        message="Could not load the supported languages."
        onRetry={() => void catalog.refetch()}
      />
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Create Job</h1>
        <p className="mt-1 text-sm text-gray-600">Upload an MP4 video and choose the languages.</p>
      </div>

      <form onSubmit={onSubmit} className="space-y-6">
        <Card title="Media File">
          <FileDropZone
            onUploaded={handleUploaded}
            onCleared={handleCleared}
            disabled={createJob.isPending}
          />
        </Card>

        <Card title="Languages">
          <div className="space-y-4">
            <div>
              <label htmlFor="source" className="block text-sm font-medium text-gray-700">
                Source language
              </label>
              <select
                id="source"
                value={source}
                onChange={(e) => {
                  setSource(e.target.value);
                  setTarget("");
                }}
                required
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">Select source language</option>
                {sources.map((l) => (
                  <option key={l.code} value={l.code} lang={l.code} dir="auto">
                    {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="target" className="block text-sm font-medium text-gray-700">
                Target language
              </label>
              <select
                id="target"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                required
                disabled={!source}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-gray-50"
              >
                <option value="">
                  {source ? "Select target language" : "Choose a source language first"}
                </option>
                {targets.map((l) => {
                  const readiness = resolvePreset(rows, source, l.code)?.readiness;
                  return (
                    <option key={l.code} value={l.code} lang={l.code} dir="auto">
                      {l.name} ({l.code}){readiness === "experimental" ? " — experimental" : ""}
                    </option>
                  );
                })}
              </select>
            </div>

            {experimental && (
              <p
                role="status"
                className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
              >
                {EXPERIMENTAL_NOTE} You can still submit the job.
              </p>
            )}
          </div>
        </Card>

        {submitError && (
          <div role="alert" className="rounded-md bg-red-50 p-4">
            <p className="text-sm text-red-700">{submitError}</p>
          </div>
        )}

        <div className="flex justify-end">
          <Button type="submit" disabled={!canSubmit} loading={createJob.isPending} size="lg">
            Create Job
          </Button>
        </div>
      </form>
    </div>
  );
}
