import { defineFunction } from '@aws-amplify/backend';

/**
 * AppSync custom mutation reserveUpload. Table names and the upload bucket
 * name come from SSM parameters (CONFIG_SSM_PREFIX, set in backend.ts) so the
 * function does not create a stack cycle. Grants are scoped in backend.ts:
 * s3:PutObject on uploads/* of the storage bucket, DynamoDB reads on the Job,
 * AppConfig and Entitlement tables.
 */
export const reserveUpload = defineFunction({
  name: 'reserve-upload',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 15,
});
