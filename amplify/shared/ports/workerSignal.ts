import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { QueueRejectedError } from './jobQueue';
import { ENV_WORKER_CANCEL_QUEUE_URL, encodeCancelSignal } from './snapsoftContract';

export interface WorkerSignalPort {
  requestCancel(jobId: string): Promise<void>;
}

export { parseWorkerStatusEvent, workerStatusEventSchema } from './snapsoftContract';
export type { WorkerStatusEvent } from './snapsoftContract';

type SqsLike = Pick<SQSClient, 'send'>;

export class SqsWorkerSignal implements WorkerSignalPort {
  constructor(
    private readonly client: SqsLike = new SQSClient({}),
    private readonly queueUrl: string | undefined = process.env[ENV_WORKER_CANCEL_QUEUE_URL],
  ) {}

  async requestCancel(jobId: string): Promise<void> {
    if (!this.queueUrl) {
      throw new QueueRejectedError(`${ENV_WORKER_CANCEL_QUEUE_URL} is not configured`);
    }
    try {
      await this.client.send(
        new SendMessageCommand({ QueueUrl: this.queueUrl, MessageBody: encodeCancelSignal(jobId) }),
      );
    } catch (cause) {
      throw new QueueRejectedError('cancel signal rejected', { cause });
    }
  }
}
