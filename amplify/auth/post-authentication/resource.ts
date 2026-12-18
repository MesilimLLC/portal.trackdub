import { defineFunction } from '@aws-amplify/backend';

/**
 * Cognito post-authentication trigger. Ensures every signed-in user — including
 * federated and admin-created users, which never run post-confirmation — has a
 * UserProfile row. Idempotent conditional create; grant scoped in backend.ts.
 */
export const postAuthentication = defineFunction({
  name: 'post-authentication',
  entry: './handler.ts',
  // Keeps the function in the auth stack to avoid an auth/data stack cycle.
  resourceGroupName: 'auth',
  timeoutSeconds: 10,
});
