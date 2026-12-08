import { DynamoConfigStore, DynamoIdempotencyStore, DynamoJobStore } from "../_lib/dynamo";
import { S3Storage, SqsJobQueue } from "../_lib/aws";
import { handle, jobRef, type AppSyncEvent } from "../_lib/appsync";
import { consoleLogger } from "../_lib/log";
import { createJob } from "./core";

const deps = {
  jobs: new DynamoJobStore(),
  idempotency: new DynamoIdempotencyStore(),
  config: new DynamoConfigStore(),
  uploads: new S3Storage(),
  queue: new SqsJobQueue(),
  clock: { now: () => new Date() },
  log: consoleLogger,
};

export const handler = (event: AppSyncEvent<Record<string, unknown>>) =>
  handle(event, async (caller, args) => jobRef(await createJob(deps, caller, args)));
