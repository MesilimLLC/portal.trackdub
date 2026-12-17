import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getDataClient,
  mapAmplifyJob,
  unwrap,
  type Job,
  type JobRecord,
  type JobStatus,
} from "@/api/amplify-client";

export type { Job, JobStatus };

export interface JobsListResponse {
  items: Job[];
  totalCount: number;
}
export interface ActiveJobsResponse {
  activeCount: number;
  recentJobs: Job[];
}
export interface JobsListParams {
  status?: string;
}

/** Owner-scoped by the model's `ownerDefinedIn` authorization. */
async function listJobs(): Promise<Job[]> {
  const result = await getDataClient().models.Job.list({ limit: 500 });
  const records = unwrap<JobRecord[]>(result, "Failed to load jobs.");
  return records
    .map(mapAmplifyJob)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

async function fetchJob(id: string): Promise<Job> {
  const result = await getDataClient().models.Job.get({ id });
  const record = unwrap<JobRecord | null>(result, "Failed to load job.");
  if (!record) throw new Error("Job not found.");
  return mapAmplifyJob(record);
}

export async function cancelJob(id: string): Promise<void> {
  const result = await getDataClient().mutations.cancelJob({ jobId: id });
  unwrap<string | null>(result, "Failed to cancel job.");
}

/**
 * Subscribes to the owner's Job changes (AppSync subscriptions through
 * `observeQuery`) and refreshes the cached job queries on each change. The
 * queries keep a slow poll as a fallback if the subscription drops.
 */
export function useJobLiveUpdates(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    let first = true;
    let subscription: { unsubscribe(): void } | undefined;
    try {
      subscription = getDataClient()
        .models.Job.observeQuery()
        .subscribe({
          next: () => {
            // The first snapshot is the initial sync the queries already loaded.
            if (first) {
              first = false;
              return;
            }
            void queryClient.invalidateQueries({ queryKey: jobKeys.all });
          },
          error: () => {
            // Fall back to the polling intervals on the queries.
          },
        });
    } catch {
      // No subscription available (for example, signed out); polling still works.
    }
    return () => subscription?.unsubscribe();
  }, [queryClient]);
}

export const jobKeys = {
  all: ["jobs"] as const,
  active: () => [...jobKeys.all, "active"] as const,
  recent: () => [...jobKeys.all, "recent"] as const,
  list: (params?: JobsListParams) => [...jobKeys.all, "list", params] as const,
  detail: (id: string) => [...jobKeys.all, "detail", id] as const,
  capabilities: ["capabilities"] as const,
  uploadCapabilities: ["upload-capabilities"] as const,
};

const terminal = new Set<JobStatus>(["Completed", "Failed", "Cancelled"]);
export function isTerminalStatus(status: JobStatus): boolean {
  return terminal.has(status);
}

type CapabilitiesResponse = {
  status?: string;
  capabilities: {
    jobIntake: boolean;
    upload: boolean;
    jobProcessing: boolean;
    outputDownload: boolean;
  };
};

/**
 * The new backend has no separate worker-liveness endpoint yet. Treat a
 * readable AppConfig (authenticated read) as "backend reachable" and keep the
 * four capability flags on, so the portal no longer depends on the Worker
 * cookie session for this check.
 */
async function fetchCapabilities(): Promise<CapabilitiesResponse> {
  const result = await getDataClient().models.AppConfig.get({ id: "global" });
  unwrap(result, "Could not read app configuration.");
  return {
    status: "ready",
    capabilities: { jobIntake: true, upload: true, jobProcessing: true, outputDownload: true },
  };
}

export function useCapabilities() {
  return useQuery({
    queryKey: jobKeys.capabilities,
    queryFn: fetchCapabilities,
    staleTime: 30_000,
    retry: 1,
  });
}

export function useUploadCapabilities() {
  return useQuery({
    queryKey: jobKeys.uploadCapabilities,
    queryFn: fetchCapabilities,
    staleTime: 30_000,
    retry: 1,
  });
}

export function useIntakeCapabilities() {
  return useQuery({
    queryKey: ["capabilities", "intake"],
    queryFn: fetchCapabilities,
    staleTime: 30_000,
    retry: 1,
  });
}

// Live updates arrive through useJobLiveUpdates; polling is only a fallback.
const FALLBACK_POLL_MS = 30_000;

export function useActiveJobs() {
  return useQuery({
    queryKey: jobKeys.active(),
    queryFn: async (): Promise<ActiveJobsResponse> => {
      const jobs = await listJobs();
      const active = jobs.filter((job) => !isTerminalStatus(job.status));
      return { activeCount: active.length, recentJobs: active.slice(0, 5) };
    },
    refetchInterval: () =>
      typeof document !== "undefined" && document.hidden ? false : FALLBACK_POLL_MS,
  });
}

export function useRecentJobs() {
  return useQuery({
    queryKey: jobKeys.recent(),
    queryFn: async () => (await listJobs()).slice(0, 5),
    refetchInterval: () =>
      typeof document !== "undefined" && document.hidden ? false : FALLBACK_POLL_MS,
  });
}

export function useJobsList(params: JobsListParams = {}) {
  const resolved = { status: params.status };
  return useQuery({
    queryKey: jobKeys.list(resolved),
    queryFn: async (): Promise<JobsListResponse> => {
      const jobs = await listJobs();
      const items = resolved.status ? jobs.filter((job) => job.status === resolved.status) : jobs;
      return { items, totalCount: items.length };
    },
  });
}

export function useJobDetail(id: string) {
  return useQuery({
    queryKey: jobKeys.detail(id),
    queryFn: () => fetchJob(id),
    enabled: Boolean(id),
    refetchInterval: (query) => {
      const job = query.state.data;
      if (job && isTerminalStatus(job.status)) return false;
      return typeof document !== "undefined" && document.hidden ? false : FALLBACK_POLL_MS;
    },
  });
}

export function useCancelJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: cancelJob,
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: jobKeys.detail(id) });
      void queryClient.invalidateQueries({ queryKey: jobKeys.all });
    },
  });
}
