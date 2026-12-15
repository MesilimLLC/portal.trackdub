export type IdempotencyResult =
  | { created: true; jobId: string }
  | { created: false; jobId: string };

export interface IdempotencyPort {
  /**
   * Conditionally creates the record for (ownerSub, key). If one already exists
   * the existing jobId is returned with created=false and nothing is changed.
   */
  createIfAbsent(ownerSub: string, key: string, jobId: string): Promise<IdempotencyResult>;
  /**
   * Removes a claim whose job was never created, so a retry with the same key
   * can make progress instead of returning `idempotency_unresolved` forever.
   */
  release(ownerSub: string, key: string): Promise<void>;
}
