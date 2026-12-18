import type { JobStatus } from '../jobState';

export type JobArtifact = { name: string; key: string; sizeBytes: number };

export type JobRow = {
  id: string;
  ownerSub: string;
  source: string;
  target: string;
  preset: string;
  /** User-supplied label; absent on jobs created before it was tracked. */
  projectName?: string;
  status: JobStatus;
  failedByTimeout: boolean;
  failureReason?: string;
  uploadKey: string;
  queuedAt: Date;
  enqueuedAt?: Date;
  startedAt?: Date;
  finishedAt?: Date;
  artifacts: JobArtifact[];
  createdAt: Date;
  /** Set on every write; absent only on rows created before it was tracked. */
  updatedAt?: Date;
};

// Adapters own `updatedAt` (they always SET it themselves), so callers must not
// pass it in a patch or the DynamoDB UpdateExpression would set it twice.
export type JobPatch = Partial<Omit<JobRow, 'id' | 'ownerSub' | 'createdAt' | 'updatedAt'>>;

export type UpdateResult = { ok: true; job: JobRow } | { ok: false; reason: 'not_found' | 'conflict' };

export interface JobStorePort {
  create(job: JobRow): Promise<void>;
  get(id: string): Promise<JobRow | undefined>;
  /** Applies the patch only if the current status equals `expectedStatus`. */
  update(id: string, expectedStatus: JobStatus, patch: JobPatch): Promise<UpdateResult>;
  queryByOwner(ownerSub: string): Promise<JobRow[]>;
  /** Jobs in a non-terminal status (uploading, queued, running, cancel_requested). */
  listActive(): Promise<JobRow[]>;
}
