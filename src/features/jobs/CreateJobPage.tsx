import { useCallback, useMemo, useRef, useState } from "react";
import { useNavigate } from "@/lib/router-compat";

import { Button, Card, LoadingSpinner, ErrorState } from "@/components/portal";
import { FileDropZone, type UploadResult } from "./FileDropZone";
import { languageDisplayName, useLanguagePairs } from "@/api/hooks/useLanguages";
import { resolvePreset, sourcesOf, targetsFor } from "@/lib/shared-rules";
import { useUploadCapabilities, useIntakeCapabilities } from "@/api/hooks/useJobs";
import { getDataClient, unwrap } from "@/api/amplify-client";

export function CreateJobPage() {
  const navigate = useNavigate();

  // Form state
  const [projectName, setProjectName] = useState("");
  const [sourceLanguage, setSourceLanguage] = useState("");
  const [targetLanguage, setTargetLanguage] = useState("");

  // Upload state
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<{ key: string; signature: string } | null>(null);

  // Languages come from the authenticated Amplify LanguagePair catalog.
  const languagesQuery = useLanguagePairs();
  const capabilitiesQuery = useUploadCapabilities();
  const intakeCapabilitiesQuery = useIntakeCapabilities();
  const intakeReady = intakeCapabilitiesQuery.data?.capabilities?.jobIntake !== false;
  const uploadReady = capabilitiesQuery.data?.capabilities?.jobIntake !== false;
  const pairs = useMemo(() => languagesQuery.data ?? [], [languagesQuery.data]);
  const sourceCodes = useMemo(() => sourcesOf(pairs), [pairs]);
  const targetCodes = useMemo(
    () => (sourceLanguage ? targetsFor(pairs, sourceLanguage) : []),
    [pairs, sourceLanguage],
  );
  const selectedPair =
    sourceLanguage && targetLanguage
      ? resolvePreset(pairs, sourceLanguage, targetLanguage)
      : undefined;
  const isExperimental = selectedPair?.readiness === "experimental";
  const languagesLoading = languagesQuery.isLoading;
  const languagesError =
    languagesQuery.isError && !languagesQuery.data
      ? (languagesQuery.error?.message ?? "Failed to load languages.")
      : null;

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleUploadComplete = useCallback((result: UploadResult) => {
    setUploadId(result.uploadId);
    idempotencyKeyRef.current = null;
    setUploading(false);
    setUploadError(null);
  }, []);

  const handleUploadError = useCallback((error: string) => {
    setUploading(false);
    setUploadError(error);
    setUploadId(null);
  }, []);

  const handleUploadDiscard = useCallback(() => {
    setUploading(false);
    setUploadError(null);
    setUploadId(null);
    idempotencyKeyRef.current = null;
  }, []);

  const handleUploadStart = useCallback(() => {
    setUploading(true);
    setUploadError(null);
    setUploadId(null);
  }, []);

  // Validation
  const trimmedProjectName = projectName.trim();
  const projectNameValid = trimmedProjectName.length >= 1 && trimmedProjectName.length <= 128;
  // A pair is valid only when the catalog lists it (experimental pairs may be submitted).
  const languagesDistinct =
    sourceLanguage !== "" &&
    targetLanguage !== "" &&
    sourceLanguage !== targetLanguage &&
    selectedPair !== undefined;
  const formValid = projectNameValid && languagesDistinct && uploadId !== null;

  const isSubmitDisabled = !formValid || uploading || submitting || !intakeReady;

  // Computed validation messages
  const projectNameError = useMemo(() => {
    if (projectName.length === 0) return null; // Don't show error for empty (pristine)
    const trimmed = projectName.trim();
    if (trimmed.length === 0) return "Project name is required.";
    if (trimmed.length > 128) return "Project name must be 128 characters or fewer.";
    return null;
  }, [projectName]);

  const languageError = useMemo(() => {
    if (sourceLanguage && targetLanguage && sourceLanguage === targetLanguage) {
      return "Source and target language must be different.";
    }
    return null;
  }, [sourceLanguage, targetLanguage]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (isSubmitDisabled || !uploadId) return;

      setSubmitting(true);
      setSubmitError(null);

      try {
        // Reuse the key only for an identical payload; an edited submission is
        // a new job, not a retry of the old one.
        const signature = JSON.stringify([
          uploadId,
          sourceLanguage,
          targetLanguage,
          projectName.trim(),
        ]);
        if (!idempotencyKeyRef.current || idempotencyKeyRef.current.signature !== signature) {
          idempotencyKeyRef.current = { key: crypto.randomUUID(), signature };
        }
        const result = await getDataClient().mutations.createJob({
          uploadId,
          source: sourceLanguage,
          target: targetLanguage,
          idempotencyKey: idempotencyKeyRef.current.key,
          projectName: projectName.trim(),
        });
        const job = unwrap(result, "Could not create the job.");
        if (!job) throw new Error("Could not create the job.");
        idempotencyKeyRef.current = null;
        navigate(`/jobs/${job.id}`);
      } catch (err) {
        setSubmitError(err instanceof Error ? err.message : "An unexpected error occurred.");
      } finally {
        setSubmitting(false);
      }
    },
    [isSubmitDisabled, uploadId, projectName, sourceLanguage, targetLanguage, navigate],
  );

  if (languagesLoading) {
    return <LoadingSpinner message="Loading languages..." />;
  }

  if (languagesError) {
    // Submission stays unavailable until the catalog loads again.
    return <ErrorState message={languagesError} onRetry={() => void languagesQuery.refetch()} />;
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Create Job</h1>
        <p className="mt-1 text-sm text-gray-600">
          Upload a media file and configure your dubbing job.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {(capabilitiesQuery.isError ||
          !uploadReady ||
          !intakeReady ||
          intakeCapabilitiesQuery.isError) && (
          <div
            role="status"
            className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
          >
            {capabilitiesQuery.isError || intakeCapabilitiesQuery.isError
              ? `Could not verify cloud processing availability. ${capabilitiesQuery.error?.message ?? intakeCapabilitiesQuery.error?.message}`
              : !uploadReady
                ? "Cloud processing is unavailable, so uploads and new jobs are paused. Existing jobs remain available from Jobs."
                : ""}
            {(capabilitiesQuery.isError || intakeCapabilitiesQuery.isError) && (
              <button
                type="button"
                className="ml-2 underline"
                onClick={() => {
                  void capabilitiesQuery.refetch();
                  void intakeCapabilitiesQuery.refetch();
                }}
              >
                Retry
              </button>
            )}
          </div>
        )}
        {/* File Upload */}
        <Card title="Media File">
          <FileDropZone
            onUploadComplete={handleUploadComplete}
            onUploadError={handleUploadError}
            onUploadStart={handleUploadStart}
            onUploadDiscard={handleUploadDiscard}
            disabled={submitting || !uploadReady}
          />
        </Card>

        {/* Job Configuration */}
        <Card title="Job Configuration">
          <div className="space-y-4">
            {/* Project Name */}
            <div>
              <label htmlFor="projectName" className="block text-sm font-medium text-gray-700">
                Project Name
              </label>
              <input
                id="projectName"
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Enter project name"
                maxLength={128}
                required
                aria-describedby={projectNameError ? "projectName-error" : undefined}
                aria-invalid={!!projectNameError}
                className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm shadow-sm placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  projectNameError ? "border-red-300 focus:ring-red-500" : "border-gray-300"
                }`}
              />
              <div className="mt-1 flex items-center justify-between">
                {projectNameError ? (
                  <p id="projectName-error" className="text-xs text-red-600">
                    {projectNameError}
                  </p>
                ) : (
                  <span />
                )}
                <p className="text-xs text-gray-400">{projectName.length}/128</p>
              </div>
            </div>

            {/* Source Language */}
            <div>
              <label htmlFor="sourceLanguage" className="block text-sm font-medium text-gray-700">
                Source Language
              </label>
              <select
                id="sourceLanguage"
                value={sourceLanguage}
                onChange={(e) => {
                  const next = e.target.value;
                  setSourceLanguage(next);
                  // Drop a target that the new source does not offer.
                  if (!targetsFor(pairs, next).includes(targetLanguage)) setTargetLanguage("");
                }}
                required
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">Select source language</option>
                {sourceCodes.map((code) => (
                  <option key={code} value={code}>
                    {languageDisplayName(code)} ({code})
                  </option>
                ))}
              </select>
            </div>

            {/* Target Language */}
            <div>
              <label htmlFor="targetLanguage" className="block text-sm font-medium text-gray-700">
                Target Language
              </label>
              <select
                id="targetLanguage"
                value={targetLanguage}
                onChange={(e) => setTargetLanguage(e.target.value)}
                required
                aria-describedby={languageError ? "language-error" : undefined}
                aria-invalid={!!languageError}
                className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  languageError ? "border-red-300 focus:ring-red-500" : "border-gray-300"
                }`}
              >
                <option value="">Select target language</option>
                {targetCodes.map((code) => {
                  const pair = resolvePreset(pairs, sourceLanguage, code);
                  return (
                    <option key={code} value={code}>
                      {languageDisplayName(code)} ({code})
                      {pair?.readiness === "experimental" ? " - experimental" : ""}
                    </option>
                  );
                })}
              </select>
              {isExperimental && (
                <p role="status" className="mt-1 text-xs text-amber-700">
                  Experimental: this language pair has not been fully qualified. Results may vary,
                  and you can still submit the job.
                </p>
              )}
              {languageError && (
                <p id="language-error" className="mt-1 text-xs text-red-600">
                  {languageError}
                </p>
              )}
            </div>
          </div>
        </Card>

        {/* Submit Error */}
        {submitError && (
          <div role="alert" className="rounded-md bg-red-50 p-4">
            <p className="text-sm text-red-700">{submitError}</p>
          </div>
        )}

        {/* Upload Error (inline at form level) */}
        {uploadError && !uploadId && (
          <div role="alert" className="rounded-md bg-yellow-50 p-4">
            <p className="text-sm text-yellow-800">File upload issue: {uploadError}</p>
          </div>
        )}

        {/* Submit */}
        <div className="flex justify-end">
          <Button type="submit" disabled={isSubmitDisabled} loading={submitting} size="lg">
            Create Job
          </Button>
        </div>
      </form>
    </div>
  );
}
