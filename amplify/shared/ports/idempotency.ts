export type IdempotencyResult =
  | { created: true; jobId: string }
  | { created: false; jobId: string };

export interface IdempotencyPort {
  /**
   * Conditionally creates the record for (ownerSub, key). If one already exists
   * the existing jobId is returned with created=false and nothing is changed.
   */
  createIfAbsent(ownerSub: string, key: string, jobId: string): Promise<IdempotencyResult>;
}
