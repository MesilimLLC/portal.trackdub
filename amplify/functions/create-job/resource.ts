import { defineFunction } from '@aws-amplify/backend';

/**
 * AppSync custom mutation handler for `createJob`. Table names and the
 * uploads bucket come from SSM parameters published by amplify/backend.ts
 * (see shared/runtime-config.ts); JOB_QUEUE_URL is set in backend.ts from the
 * configured queue ARN. Least-privilege grants are attached in backend.ts.
 */
export const createJob = defineFunction({
  name: 'create-job',
  entry: './handler.ts',
  // Same stack as the data resources that reference this function.
  resourceGroupName: 'data',
  timeoutSeconds: 30,
});
