import { defineFunction } from '@aws-amplify/backend';

/**
 * SQS-triggered Lambda that consumes the GPU worker's status queue and applies
 * worker events to the Job row (Req 7.3, 7.5, 7.6, 7.8, 7.9, 8.3, 13.10).
 *
 * The status queue is owned by SnapSoft. Its resource policy must allow only
 * the GPU worker role principal to SendMessage, and this account's Lambda
 * execution role to Receive/Delete. This repo defines only the event-source
 * mapping and the consumer-side IAM (amplify/backend.ts). The queue ARN comes
 * from config (STATUS_QUEUE_ARN, published to SSM) and the handler additionally
 * checks each record's eventSourceARN against it.
 *
 * Table names and the queue ARN are read from SSM via CONFIG_SSM_PREFIX
 * (see shared/runtime-config.ts).
 */
export const statusIngest = defineFunction({
  name: 'status-ingest',
  entry: './handler.ts',
  timeoutSeconds: 30,
});
