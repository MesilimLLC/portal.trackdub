import { defineFunction } from '@aws-amplify/backend';

/**
 * AppSync custom mutation handler for cancelJob(jobId). Table name comes from
 * SSM (CONFIG_SSM_PREFIX); least-privilege grants are attached in backend.ts.
 * Grouped with data because the data schema both invokes it and grants it
 * model access (allow.resource), which would otherwise create a stack cycle.
 */
export const cancelJob = defineFunction({
  name: 'cancel-job',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 15,
});
