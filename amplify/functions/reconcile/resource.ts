import { defineFunction } from '@aws-amplify/backend';

/**
 * Scheduled sweep (every 5 minutes): fails jobs past their deadline with
 * failedByTimeout, and re-sends or fails queued jobs that never got an
 * enqueuedAt. Table names come from SSM (CONFIG_SSM_PREFIX), the queue URL
 * from JOB_QUEUE_URL; grants are scoped in amplify/backend.ts.
 */
export const reconcile = defineFunction({
  name: 'reconcile',
  entry: './handler.ts',
  schedule: 'every 5m',
  timeoutSeconds: 120,
});
