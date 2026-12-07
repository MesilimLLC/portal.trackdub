import { defineFunction } from '@aws-amplify/backend';

/**
 * Cognito post-confirmation trigger. Creates the UserProfile row. The table
 * name (USERPROFILE_TABLE) is published as an SSM parameter by
 * amplify/backend.ts and read through CONFIG_SSM_PREFIX. Grant
 * (dynamodb:PutItem on that table) is scoped in backend.ts.
 */
export const postConfirmation = defineFunction({
  name: 'post-confirmation',
  entry: './handler.ts',
  // Keeps the function in the auth stack to avoid an auth/data stack cycle.
  resourceGroupName: 'auth',
  timeoutSeconds: 10,
});
