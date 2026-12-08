import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { sortJobsNewestFirst } from "../../../amplify/shared/ui-rules";
import { dataClient, JobsApiError } from "./client";
import { serviceErrorMessage } from "./errors";
import { isActive, toJobView, type JobView } from "./types";

export const jobKeys = {
  all: ["jobs"] as const,
  list: () => [...jobKeys.all, "list"] as const,
  detail: (id: string) => [...jobKeys.all, "detail", id] as const,
};

type GqlErrors = ReadonlyArray<{ message: string }> | undefined;

/** Throws a user-safe error when a GraphQL response carries errors. */
export function unwrap<T>(res: { data: T | null | undefined; errors?: GqlErrors }): NonNullable<T> {
  if (res.errors?.length || res.data === null || res.data === undefined) {
    throw new JobsApiError("request_failed", serviceErrorMessage(res.errors?.[0]?.message));
  }
  return res.data as NonNullable<T>;
}

const visible = () => typeof document === "undefined" || !document.hidden;

/**
 * Live status without a page reload: the Job rows are written by Lambdas
 * straight to DynamoDB, which does not publish AppSync subscription events, so
 * the list and detail views poll while any job is active.
 */
const LIST_POLL_ACTIVE_MS = 5_000;
const LIST_POLL_IDLE_MS = 30_000;
const DETAIL_POLL_MS = 3_000;

async function listAllJobs(): Promise<JobView[]> {
  const client = dataClient();
  const out: JobView[] = [];
  let nextToken: string | null | undefined;
  do {
    const res = await client.models.Job.list({ limit: 100, nextToken });
    if (res.errors?.length) throw new JobsApiError("request_failed", "Could not load your jobs.");
    out.push(...res.data.map(toJobView));
    nextToken = res.nextToken;
  } while (nextToken);
  return sortJobsNewestFirst(out);
}

export function useJobs() {
  return useQuery({
    queryKey: jobKeys.list(),
    queryFn: listAllJobs,
    refetchInterval: (q) =>
      !visible() ? false : q.state.data?.some(isActive) ? LIST_POLL_ACTIVE_MS : LIST_POLL_IDLE_MS,
  });
}

export function useJob(id: string) {
  return useQuery({
    queryKey: jobKeys.detail(id),
    enabled: Boolean(id),
    queryFn: async (): Promise<JobView | null> => {
      const res = await dataClient().models.Job.get({ id });
      if (res.errors?.length) throw new JobsApiError("request_failed", "Could not load this job.");
      return res.data ? toJobView(res.data) : null;
    },
    refetchInterval: (q) =>
      !visible() ? false : q.state.data && isActive(q.state.data) ? DETAIL_POLL_MS : false,
  });
}

export function useCancelJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: string) => unwrap(await dataClient().mutations.cancelJob({ jobId })),
    onSettled: (_d, _e, jobId) => {
      void qc.invalidateQueries({ queryKey: jobKeys.detail(jobId) });
      void qc.invalidateQueries({ queryKey: jobKeys.list() });
    },
  });
}

export type CreateJobInput = {
  uploadId: string;
  source: string;
  target: string;
  idempotencyKey: string;
};

export function useCreateJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateJobInput) =>
      unwrap(await dataClient().mutations.createJob(input)),
    onSuccess: () => void qc.invalidateQueries({ queryKey: jobKeys.list() }),
  });
}

/** Short-lived signed URL. A fresh one is requested on every click, so expiry never matters. */
export async function fetchArtifactUrl(jobId: string, name: string): Promise<string> {
  const link = unwrap(await dataClient().queries.getArtifactUrl({ jobId, name }));
  return link.url;
}
