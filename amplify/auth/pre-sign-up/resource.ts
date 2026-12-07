import { defineFunction } from '@aws-amplify/backend';

/**
 * Cognito pre-sign-up trigger. Table names (APPCONFIG_TABLE, APPCONFIG_ID
 * "global", INVITATION_TABLE, INVITATION_EMAIL_INDEX) are published as SSM
 * parameters by amplify/backend.ts and read at runtime through
 * CONFIG_SSM_PREFIX (a direct env reference would create an auth/data stack
 * cycle). Grants are scoped in backend.ts.
 */
export const preSignUp = defineFunction({
  name: 'pre-sign-up',
  entry: './handler.ts',
  // Keeps the function in the auth stack so it does not create a circular
  // dependency between the auth and data stacks.
  resourceGroupName: 'auth',
  timeoutSeconds: 10,
});
