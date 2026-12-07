import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import type { JobMessage } from '../jobMessage';
import { ENV_JOB_QUEUE_URL, encodeJobMessage } from './snapsoftContract';

export interface JobQueuePort {
  send(msg: JobMessage): Promise<void>;
}

/** Thrown when the queue refuses or fails to accept a message. */
export class QueueRejectedError extends Error {
  readonly code = 'queue_rejected';
  constructor(message = 'queue rejected message', options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'QueueRejectedError';
  }
}

type SqsLike = Pick<SQSClient, 'send'>;

export class SqsJobQueue implements JobQueuePort {
  constructor(
    private readonly client: SqsLike = new SQSClient({}),
    private readonly queueUrl: string | undefined = process.env[ENV_JOB_QUEUE_URL],
  ) {}

  async send(msg: JobMessage): Promise<void> {
    if (!this.queueUrl) throw new QueueRejectedError(`${ENV_JOB_QUEUE_URL} is not configured`);
    try {
      await this.client.send(
        new SendMessageCommand({ QueueUrl: this.queueUrl, MessageBody: encodeJobMessage(msg) }),
      );
    } catch (cause) {
      throw new QueueRejectedError('queue rejected message', { cause });
    }
  }
}
