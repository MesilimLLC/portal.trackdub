import type { SQSBatchResponse, SQSEvent } from "aws-lambda";
import { DynamoJobStore, DynamoUsageStore } from "../_lib/dynamo";
import { consoleLogger } from "../_lib/log";
import { ingestWorkerEvent } from "./core";

const deps = {
  jobs: new DynamoJobStore(),
  usage: new DynamoUsageStore(),
  clock: { now: () => new Date() },
  log: consoleLogger,
};

/**
 * Consumes the GPU worker's status signal. Only the worker's role may send to
 * that queue (queue resource policy), which is the sender authentication.
 * Bad payloads are dropped; storage errors are retried per record.
 */
export const handler = async (event: SQSEvent): Promise<SQSBatchResponse> => {
  const failures: SQSBatchResponse["batchItemFailures"] = [];
  for (const record of event.Records) {
    try {
      let body: unknown;
      try {
        body = JSON.parse(record.body);
      } catch {
        continue;
      }
      await ingestWorkerEvent(deps, body);
    } catch (e) {
      consoleLogger.info("status_ingest_error", { messageId: record.messageId, error: String(e) });
      failures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures: failures };
};
