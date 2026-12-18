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

const PERMANENT_SQS_ERROR_NAMES = new Set([
  'AccessDenied',
  'AccessDeniedException',
  'InvalidAddress',
  'InvalidMessageContents',
  'InvalidParameterValue',
  'InvalidSecurity',
  'MissingParameter',
  'NonExistentQueue',
  'QueueDoesNotExist',
  'AWS.SimpleQueueService.NonExistentQueue',
  'UnsupportedOperation',
]);

/** True when retrying the send can never succeed (bad config/permissions/payload). */
function isPermanentQueueError(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') return false;
  const e = cause as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const names = [e.name, e.Code].filter((n): n is string => typeof n === 'string');
  if (names.some((n) => PERMANENT_SQS_ERROR_NAMES.has(n))) return true;
  const status = e.$metadata?.httpStatusCode;
  // 4xx except throttling (429) is a permanent rejection.
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 429;
}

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
      if (isPermanentQueueError(cause)) {
        throw new QueueRejectedError('queue rejected message', { cause });
      }
      // Timeout/throttling/5xx/network: the message may or may not have been
      // accepted. Surface the original failure so the caller can retry instead
      // of marking the job permanently failed.
      throw cause instanceof Error ? cause : new Error('queue send failed', { cause });
    }
  }
}
