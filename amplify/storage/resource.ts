import { defineStorage } from "@aws-amplify/backend";

/**
 * Private bucket for uploads. No client access rules: the browser only ever
 * holds a presigned URL minted by `reserveUpload`, and downloads go through
 * `getArtifactUrl`. Hardening (CORS, versioning) is applied in backend.ts.
 */
export const storage = defineStorage({
  name: "trackdubJobs",
});
