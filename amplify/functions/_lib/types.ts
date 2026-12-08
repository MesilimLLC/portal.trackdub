import type { LanguagePair } from "../../shared/catalog";
import type { Entitlement } from "../../shared/billing";
import type { InvitationView } from "../../shared/invitation";
import type { JobMessage } from "../../shared/jobMessage";
import type { JobStatus } from "../../shared/jobState";
import type { SignupMode } from "../../shared/signup";

export type Artifact = { name: string; key: string; sizeBytes?: number };

export type JobRecord = {
  id: string;
  ownerSub: string;
  source: string;
  target: string;
  preset: string;
  status: JobStatus;
  failedByTimeout: boolean;
  failureReason?: string;
  uploadKey: string;
  queuedAt: string;
  enqueuedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  artifacts?: Artifact[];
  createdAt: string;
};

export type AppConfigRecord = {
  signupMode: SignupMode;
  billingEnabled: boolean;
  maxActiveJobs: number;
  maxJobsPerDay: number;
  queuedDeadlineSec: number;
  runningDeadlineSec: number;
};

export const DEFAULT_CONFIG: AppConfigRecord = {
  signupMode: "invite_only",
  billingEnabled: false,
  maxActiveJobs: 5,
  maxJobsPerDay: 20,
  queuedDeadlineSec: 60 * 60,
  runningDeadlineSec: 2 * 60 * 60,
};

export type UsageRecord = {
  id: string;
  ownerSub: string;
  source: string;
  target: string;
  inputSeconds?: number;
  finalStatus: JobStatus;
};

export type InvitationRecord = InvitationView & { createdBy: string };

export type Caller = { sub: string; emailVerified: boolean; groups: string[]; email?: string };

// ── Ports ────────────────────────────────────────────────────────────────────

export interface JobStore {
  get(id: string): Promise<JobRecord | undefined>;
  /** Fails if the id already exists. */
  create(job: JobRecord): Promise<void>;
  /** Conditional on the current status when `expectStatus` is given. Returns undefined if the condition failed. */
  update(
    id: string,
    patch: Partial<JobRecord>,
    expectStatus?: JobStatus,
  ): Promise<JobRecord | undefined>;
  countActive(ownerSub: string): Promise<number>;
  countCreatedSince(ownerSub: string, sinceIso: string): Promise<number>;
  listByStatus(status: JobStatus): Promise<JobRecord[]>;
}

export interface IdempotencyStore {
  get(id: string): Promise<{ jobId: string } | undefined>;
  /** Returns false when the id was already claimed. */
  claim(id: string, jobId: string): Promise<boolean>;
}

export interface ConfigStore {
  getConfig(): Promise<AppConfigRecord>;
  getCatalog(): Promise<LanguagePair[]>;
  getEntitlement(sub: string): Promise<Entitlement | undefined>;
}

export interface UploadStore {
  exists(key: string): Promise<boolean>;
  presignPut(args: {
    key: string;
    contentType: string;
    sizeBytes: number;
    sha256Hex: string;
    expiresInSec: number;
  }): Promise<{ url: string; headers: Record<string, string> }>;
  presignGet(args: { key: string; expiresInSec: number; fileName?: string }): Promise<string>;
}

/** Sends a job message to the GPU path. Rejects when the queue refuses it. */
export interface JobQueuePort {
  send(msg: JobMessage): Promise<void>;
}

export interface WorkerSignalPort {
  requestCancel(jobId: string): Promise<void>;
}

export interface UsageStore {
  record(u: UsageRecord): Promise<void>;
}

export interface Clock {
  now(): Date;
}

export interface Logger {
  info(event: string, fields: Record<string, unknown>): void;
}
