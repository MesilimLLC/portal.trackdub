import { DynamoConfigStore, DynamoJobStore, DynamoUsageStore } from "../_lib/dynamo";
import { SqsJobQueue } from "../_lib/aws";
import { consoleLogger } from "../_lib/log";
import { reconcile } from "./core";

const deps = {
  jobs: new DynamoJobStore(),
  config: new DynamoConfigStore(),
  queue: new SqsJobQueue(),
  usage: new DynamoUsageStore(),
  clock: { now: () => new Date() },
  log: consoleLogger,
};

export const handler = async () => {
  const result = await reconcile(deps);
  consoleLogger.info("reconcile_done", result);
  return result;
};
