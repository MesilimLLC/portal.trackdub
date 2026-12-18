import { generateClient } from "aws-amplify/data";

/**
 * Typed boundary over the Amplify Data client.
 *
 * The generated `Schema` type lives in `amplify/data/resource.ts`, which pulls
 * in `@aws-amplify/backend` (server-only, Node APIs). Importing it into the SPA
 * program would drag those deps into the browser typecheck, so this module
 * declares the small slice of the schema the portal actually uses and casts the
 * untyped client once, here.
 */

export type JobStatus = "Queued" | "Running" | "Completed" | "Failed" | "Cancelled";

export interface Job {
  id: string;
  projectName: string;
  status: JobStatus;
  sourceLanguage: string;
  targetLanguage: string;
  createdAt: string;
  completedAt: string | null;
  duration: number | null;
  progress: number | null;
  pipelineStage: string | null;
  errorMessage: string | null;
  artifacts: Array<{ name: string; key: string; sizeBytes: number }>;
}

export interface Language {
  code: string;
  name: string;
}

type BackendJobStatus =
  | "uploading"
  | "queued"
  | "running"
  | "cancel_requested"
  | "canceled"
  | "succeeded"
  | "failed";

export interface JobRecord {
  id: string;
  ownerSub: string;
  projectName?: string | null;
  source: string;
  target: string;
  preset: string;
  status: BackendJobStatus;
  failureReason?: string | null;
  failedByTimeout: boolean;
  uploadKey: string;
  queuedAt: string;
  enqueuedAt?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  artifacts?: Array<{ name: string; key: string; sizeBytes: number }> | null;
  createdAt: string;
  updatedAt: string;
}

export interface LanguagePairRecord {
  id: string;
  source: string;
  target: string;
  preset: string;
  readiness: string;
}

export interface AppConfigRecord {
  id: string;
  signupMode: string;
  billingEnabled: boolean;
  limits: { maxActive: number; maxPerDay: number };
  deadlines: { queuedMaxMs: number; runningMaxMs: number };
}

export interface ReserveUploadRecord {
  uploadId: string;
  uploadKey: string;
  url: string;
  expiresAt: string;
  headers: unknown;
}

export type DataResult<T> = {
  data: T;
  errors?: Array<{ message?: string }> | null;
  /** Present when the list result has more pages. */
  nextToken?: string | null;
};

/** The operations the portal uses; mirrors the Amplify Gen 2 client surface. */
export interface DataClient {
  models: {
    Job: {
      list(options?: Record<string, unknown>): Promise<DataResult<JobRecord[]>>;
      get(options: { id: string }): Promise<DataResult<JobRecord | null>>;
      /** Owner-scoped live query; emits a snapshot on every create/update/delete. */
      observeQuery(options?: Record<string, unknown>): {
        subscribe(observer: {
          next: (snapshot: { items: JobRecord[]; isSynced: boolean }) => void;
          error?: (error: unknown) => void;
        }): { unsubscribe(): void };
      };
    };
    LanguagePair: {
      list(options?: Record<string, unknown>): Promise<DataResult<LanguagePairRecord[]>>;
    };
    AppConfig: {
      get(options: { id: string }): Promise<DataResult<AppConfigRecord | null>>;
    };
  };
  mutations: {
    createJob(args: {
      uploadId: string;
      source: string;
      target: string;
      idempotencyKey: string;
      projectName?: string;
    }): Promise<DataResult<JobRecord | null>>;
    cancelJob(args: { jobId: string }): Promise<DataResult<string | null>>;
    reserveUpload(args: {
      contentType: string;
      sizeBytes: number;
      sha256: string;
    }): Promise<DataResult<ReserveUploadRecord | null>>;
  };
  queries: {
    getArtifactUrl(args: { jobId: string; name: string }): Promise<DataResult<string | null>>;
  };
}

let client: DataClient | null = null;

export function getDataClient(): DataClient {
  client ??= generateClient() as unknown as DataClient;
  return client;
}

/** Throws the first GraphQL error so hooks surface a real message. */
export function unwrap<T>(result: DataResult<T>, fallback: string): T {
  const message = result.errors?.find((e) => e?.message)?.message;
  if (message) throw new Error(message);
  if (result.errors && result.errors.length > 0) throw new Error(fallback);
  return result.data;
}

/** Follows `nextToken` until every page has been read. */
export async function listAllPages<T>(
  page: (nextToken?: string | null) => Promise<DataResult<T[]>>,
  fallback: string,
): Promise<T[]> {
  const all: T[] = [];
  const seen = new Set<string>();
  let nextToken: string | null | undefined;
  for (;;) {
    const result = await page(nextToken);
    const items = unwrap<T[]>(result, fallback);
    if (Array.isArray(items)) all.push(...items);
    const token = result.nextToken ?? null;
    if (!token) return all;
    if (seen.has(token)) throw new Error(fallback);
    seen.add(token);
    nextToken = token;
  }
}

const STATUS_MAP: Record<BackendJobStatus, JobStatus> = {
  uploading: "Queued",
  queued: "Queued",
  running: "Running",
  // A cancellation is still in flight; keep it non-terminal in the UI.
  cancel_requested: "Running",
  canceled: "Cancelled",
  succeeded: "Completed",
  failed: "Failed",
};

function deriveDuration(record: JobRecord): number | null {
  if (!record.startedAt || !record.finishedAt) return null;
  const ms = Date.parse(record.finishedAt) - Date.parse(record.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? ms / 1000 : null;
}

/** `uploads/{sub}/{uploadId}/input.mp4` -> `uploadId`, used when no label exists. */
function uploadLabel(uploadKey: string): string | undefined {
  const parts = uploadKey.split("/");
  return parts.length >= 2 ? parts[parts.length - 2] : undefined;
}

export function mapAmplifyJob(record: JobRecord): Job {
  const artifacts = (record.artifacts ?? []).map((a) => ({
    name: a.name,
    key: a.key,
    sizeBytes: a.sizeBytes,
  }));
  return {
    id: record.id,
    projectName:
      record.projectName?.trim() || uploadLabel(record.uploadKey) || `Job ${record.id.slice(0, 8)}`,
    status: STATUS_MAP[record.status] ?? "Queued",
    sourceLanguage: record.source,
    targetLanguage: record.target,
    createdAt: record.createdAt,
    completedAt: record.finishedAt ?? null,
    duration: deriveDuration(record),
    progress: null,
    pipelineStage: null,
    errorMessage: record.failureReason ?? null,
    artifacts,
  };
}

const LANGUAGE_NAMES: Record<string, string> = {
  ar: "Arabic",
  de: "German",
  en: "English",
  es: "Spanish",
  fr: "French",
  hi: "Hindi",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
  nl: "Dutch",
  pl: "Polish",
  pt: "Portuguese",
  ru: "Russian",
  tr: "Turkish",
  uk: "Ukrainian",
  zh: "Chinese",
};

/** Unique languages across the catalog pairs, sorted by code. */
export function mapLanguagePairs(records: LanguagePairRecord[]): Language[] {
  const codes = new Set<string>();
  for (const record of records) {
    if (record.source) codes.add(record.source);
    if (record.target) codes.add(record.target);
  }
  return [...codes]
    .sort()
    .map((code) => ({ code, name: LANGUAGE_NAMES[code] ?? code.toUpperCase() }));
}
