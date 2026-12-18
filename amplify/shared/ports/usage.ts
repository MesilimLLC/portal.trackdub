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
  /**
   * Updates an existing record's final status. A late worker outcome can flip
   * a timeout-failed job to succeeded/canceled, so the row must follow.
   */
  setFinalStatus?(id: string, finalStatus: JobStatus): Promise<void>;
}
