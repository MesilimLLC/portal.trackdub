import { DynamoJobStore } from "../_lib/dynamo";
import { S3Storage } from "../_lib/aws";
import { handle, type AppSyncEvent } from "../_lib/appsync";
import { getArtifactUrl } from "./core";

const deps = { jobs: new DynamoJobStore(), storage: new S3Storage() };

export const handler = (event: AppSyncEvent<{ jobId: string; name: string }>) =>
  handle(event, (caller, { jobId, name }) => getArtifactUrl(deps, caller, jobId, name));
