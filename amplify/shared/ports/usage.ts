import type { JobStatus } from '../jobState';

export type UsageRecord = {
  id: string; // = jobId
  ownerSub: string;
  source: string;
  target: string;
  inputSeconds?: number;
  finalStatus: JobStatus;
};

export interface UsagePort {
  /** Conditional create. Returns false if a record for this job already exists. */
  createIfAbsent(record: UsageRecord): Promise<boolean>;
}
