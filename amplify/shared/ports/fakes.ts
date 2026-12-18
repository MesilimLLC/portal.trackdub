import { InMemoryStore } from '../testing/fakes';
import type { JobMessage } from '../jobMessage';
import { isTerminal, type JobStatus } from '../jobState';
import type { ClockPort } from './clock';
import type { IdempotencyPort, IdempotencyResult } from './idempotency';
import { QueueRejectedError, type JobQueuePort } from './jobQueue';
import type { JobPatch, JobRow, JobStorePort, UpdateResult } from './jobStore';
import type { StripePort } from './stripe';
import type { PutPresignInput, UploadStorePort } from './uploadStore';
import type { WorkerSignalPort } from './workerSignal';

/** Queue that records messages; can be configured to fail. */
export class FakeJobQueue implements JobQueuePort {
  readonly sent: JobMessage[] = [];
  constructor(public failing = false) {}

  async send(msg: JobMessage): Promise<void> {
    if (this.failing) throw new QueueRejectedError('fake queue failure');
    this.sent.push(msg);
  }
}

export class FakeWorkerSignal implements WorkerSignalPort {
  readonly cancels: string[] = [];
  constructor(public failing = false) {}

  async requestCancel(jobId: string): Promise<void> {
    if (this.failing) throw new QueueRejectedError('fake cancel failure');
    this.cancels.push(jobId);
  }
}

export class FakeJobStore implements JobStorePort {
  private readonly rows = new InMemoryStore<JobRow>();

  async create(job: JobRow): Promise<void> {
    if (this.rows.get(job.id)) throw new Error('job exists');
    this.rows.put(job.id, { ...job });
  }

  async get(id: string): Promise<JobRow | undefined> {
    const r = this.rows.get(id);
    return r && { ...r };
  }

  async update(id: string, expectedStatus: JobStatus, patch: JobPatch): Promise<UpdateResult> {
    const cur = this.rows.get(id);
    if (!cur) return { ok: false, reason: 'not_found' };
    if (cur.status !== expectedStatus) return { ok: false, reason: 'conflict' };
    const next = { ...cur, ...patch };
    this.rows.put(id, next);
    return { ok: true, job: { ...next } };
  }

  async queryByOwner(ownerSub: string): Promise<JobRow[]> {
    return this.rows.list().filter((j) => j.ownerSub === ownerSub).map((j) => ({ ...j }));
  }

  async listActive(): Promise<JobRow[]> {
    return this.rows.list().filter((j) => !isTerminal(j.status)).map((j) => ({ ...j }));
  }
}

export class FakeIdempotency implements IdempotencyPort {
  private readonly rows = new InMemoryStore<string>();

  async createIfAbsent(ownerSub: string, key: string, jobId: string): Promise<IdempotencyResult> {
    const id = `${ownerSub}\u0000${key}`;
    const existing = this.rows.get(id);
    if (existing !== undefined) return { created: false, jobId: existing };
    this.rows.put(id, jobId);
    return { created: true, jobId };
  }

  async release(ownerSub: string, key: string, jobId: string): Promise<void> {
    const id = `${ownerSub}\u0000${key}`;
    if (this.rows.get(id) === jobId) this.rows.delete(id);
  }
}

export class FakeUploadStore implements UploadStorePort {
  private readonly objects = new InMemoryStore<number>();
  readonly presignedPuts: PutPresignInput[] = [];

  /** Test helper: simulate a completed upload. */
  addObject(key: string, sizeBytes: number): void {
    this.objects.put(key, sizeBytes);
  }

  async headObject(key: string): Promise<{ exists: boolean; sizeBytes?: number }> {
    const size = this.objects.get(key);
    return size === undefined ? { exists: false } : { exists: true, sizeBytes: size };
  }

  async presignPut(input: PutPresignInput): Promise<string> {
    this.presignedPuts.push(input);
    return `https://fake.s3/put/${input.key}?sig=fake`;
  }

  async presignGet(key: string, expiresInSec: number, downloadName?: string): Promise<string> {
    const name = downloadName ? `&name=${encodeURIComponent(downloadName)}` : '';
    return `https://fake.s3/get/${key}?expires=${expiresInSec}${name}&sig=fake`;
  }
}

/** Clock port over a mutable Date. */
export class FakeClockPort implements ClockPort {
  constructor(private current: Date = new Date(0)) {}
  now(): Date {
    return new Date(this.current);
  }
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export class FakeStripe implements StripePort {
  readonly customers = new Map<string, string>();
  customersCreated = 0;

  async ensureCustomer(sub: string, _email: string): Promise<string> {
    const existing = this.customers.get(sub);
    if (existing) return existing;
    const id = `cus_fake_${++this.customersCreated}`;
    this.customers.set(sub, id);
    return id;
  }

  async createCheckout(): Promise<string> {
    return 'https://fake.stripe/checkout';
  }

  async createPortalSession(): Promise<string> {
    return 'https://fake.stripe/portal';
  }
}
