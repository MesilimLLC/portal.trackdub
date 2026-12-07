import { defineFunction } from '@aws-amplify/backend';

/**
 * AppSync custom query handler for getArtifactUrl(jobId, name). Table and
 * bucket names come from SSM (CONFIG_SSM_PREFIX); grants are in backend.ts.
 * Grouped with data to avoid a stack cycle (see cancel-job/resource.ts).
 */
export const artifactUrl = defineFunction({
  name: 'artifact-url',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 10,
});
