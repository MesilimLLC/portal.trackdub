import { defineStorage } from '@aws-amplify/backend';

// Private bucket. No per-user Amplify access rules: clients upload with
// server-issued presigned URLs under uploads/{sub}/..., and functions get
// explicit grants in later tasks. Block-public-access, SSE, versioning, CORS
// and enforceSSL are applied as CDK overrides in amplify/backend.ts.
export const storage = defineStorage({
  name: 'trackdubPortal',
});
