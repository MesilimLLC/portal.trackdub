import { DynamoConfigStore, DynamoJobStore } from "../_lib/dynamo";
import { S3Storage } from "../_lib/aws";
import { handle, type AppSyncEvent } from "../_lib/appsync";
import { reserveUpload, type ReserveUploadArgs } from "./core";

const deps = {
  jobs: new DynamoJobStore(),
  config: new DynamoConfigStore(),
  uploads: new S3Storage(),
  clock: { now: () => new Date() },
};

export const handler = (event: AppSyncEvent<ReserveUploadArgs>) =>
  handle(event, async (caller, args) => {
    const r = await reserveUpload(deps, caller, args);
    return { ...r, headers: JSON.stringify(r.headers) };
  });
