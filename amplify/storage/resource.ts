import { defineStorage } from '@aws-amplify/backend';

// Private bucket. No per-user Amplify access rules: clients upload with
// server-issued presigned URLs under uploads/{sub}/..., and functions get
// explicit grants. Block-public-access, SSE, versioning, CORS (from
// PORTAL_ORIGINS) and a TLS-only bucket policy are applied as CDK overrides in
// amplify/backend.ts.
export const storage = defineStorage({
  name: 'trackdubPortal',
});
