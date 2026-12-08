import { DynamoJobStore, DynamoUsageStore } from "../_lib/dynamo";
import { SqsWorkerSignal } from "../_lib/aws";
import { handle, jobRef, type AppSyncEvent } from "../_lib/appsync";
import { consoleLogger } from "../_lib/log";
import { cancelJob } from "./core";

const deps = {
  jobs: new DynamoJobStore(),
  usage: new DynamoUsageStore(),
  signal: new SqsWorkerSignal(consoleLogger),
  clock: { now: () => new Date() },
  log: consoleLogger,
};

export const handler = (event: AppSyncEvent<{ jobId: string }>) =>
  handle(event, async (caller, { jobId }) => jobRef(await cancelJob(deps, caller, jobId)));
