import {
  HeadObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { JobMessage } from "../../shared/jobMessage";
import type { Mailer } from "../invitations/core";
import type { JobQueuePort, Logger, UploadStore, WorkerSignalPort } from "./types";

const s3 = new S3Client({ requestChecksumCalculation: "WHEN_REQUIRED" });
const sqs = new SQSClient({});
const ses = new SESClient({});

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not configured`);
  return v;
}

/** Uploads live in the Amplify bucket; artifacts in the worker's bucket (may differ). */
export class S3Storage implements UploadStore {
  async exists(key: string): Promise<boolean> {
    try {
      await s3.send(new HeadObjectCommand({ Bucket: required("UPLOAD_BUCKET"), Key: key }));
      return true;
    } catch (e) {
      const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (e as { name?: string }).name === "NotFound") return false;
      throw e;
    }
  }

  async presignPut(a: {
    key: string;
    contentType: string;
    sizeBytes: number;
    sha256Hex: string;
    expiresInSec: number;
  }) {
    const checksum = Buffer.from(a.sha256Hex, "hex").toString("base64");
    const url = await getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket: required("UPLOAD_BUCKET"),
        Key: a.key,
        ContentType: a.contentType,
        ContentLength: a.sizeBytes,
        ChecksumSHA256: checksum,
      }),
      {
        expiresIn: a.expiresInSec,
        // Bind the length and checksum into the signature.
        signableHeaders: new Set(["content-type", "content-length"]),
        unhoistableHeaders: new Set(["x-amz-checksum-sha256"]),
      },
    );
    return { url, headers: { "Content-Type": a.contentType, "x-amz-checksum-sha256": checksum } };
  }

  async presignGet(a: { key: string; expiresInSec: number; fileName?: string }): Promise<string> {
    const bucket = process.env.ARTIFACT_BUCKET ?? required("UPLOAD_BUCKET");
    return getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: bucket,
        Key: a.key,
        ...(a.fileName
          ? {
              ResponseContentDisposition: `attachment; filename="${a.fileName.replace(/[^\w.\- ]/g, "_")}"`,
            }
          : {}),
      }),
      { expiresIn: a.expiresInSec },
    );
  }
}

function queueSend(url: string, body: unknown, group?: string, dedupe?: string) {
  const fifo = url.endsWith(".fifo");
  return sqs.send(
    new SendMessageCommand({
      QueueUrl: url,
      MessageBody: JSON.stringify(body),
      ...(fifo && group ? { MessageGroupId: group, MessageDeduplicationId: dedupe ?? group } : {}),
    }),
  );
}

/** The one place the SnapSoft job-queue contract is touched (message shape: `JobMessage`). */
export class SqsJobQueue implements JobQueuePort {
  async send(msg: JobMessage): Promise<void> {
    await queueSend(required("JOB_QUEUE_URL"), msg, msg.ownerId, msg.jobId);
  }
}

/** Cancel signal adapter. Unconfigured => logged; the job then ends by deadline. */
export class SqsWorkerSignal implements WorkerSignalPort {
  constructor(private readonly log: Logger) {}
  async requestCancel(jobId: string): Promise<void> {
    const url = process.env.WORKER_CANCEL_QUEUE_URL;
    if (!url) {
      this.log.info("cancel_signal_unconfigured", { jobId });
      return;
    }
    await queueSend(url, { jobId, action: "cancel" }, jobId, `${jobId}-cancel`);
  }
}

export class SesMailer implements Mailer {
  async sendInvitation(to: string, signUpUrl: string): Promise<void> {
    await ses.send(
      new SendEmailCommand({
        Source: required("SES_FROM_ADDRESS"),
        Destination: { ToAddresses: [to] },
        Message: {
          Subject: { Data: "You're invited to Trackdub" },
          Body: {
            Text: {
              Data: `You have been invited to Trackdub.\n\nCreate your account: ${signUpUrl}\n\nThis invitation expires in 7 days.`,
            },
          },
        },
      }),
    );
  }
}
