import type { LanguagePair } from "../shared/catalog";
import type { Entitlement } from "../shared/billing";
import type { JobMessage } from "../shared/jobMessage";
import type { JobStatus } from "../shared/jobState";
import {
  DEFAULT_CONFIG,
  type AppConfigRecord,
  type Clock,
  type ConfigStore,
  type IdempotencyStore,
  type JobQueuePort,
  type JobRecord,
  type JobStore,
  type Logger,
  type UploadStore,
  type UsageRecord,
  type UsageStore,
  type WorkerSignalPort,
} from "../functions/_lib/types";
import type { ProfileStore, StripePort } from "../functions/billing/core";

export class FakeJobStore implements JobStore {
  readonly rows = new Map<string, JobRecord>();
  async get(id: string) {
    return this.rows.get(id);
  }
  async create(job: JobRecord) {
    if (this.rows.has(job.id)) throw new Error("exists");
    this.rows.set(job.id, { ...job });
  }
  async update(id: string, patch: Partial<JobRecord>, expectStatus?: JobStatus) {
    const cur = this.rows.get(id);
    if (!cur || (expectStatus && cur.status !== expectStatus)) return undefined;
    const next = { ...cur, ...patch };
    for (const k of Object.keys(next) as (keyof JobRecord)[])
      if (next[k] === undefined) delete next[k];
    this.rows.set(id, next);
    return next;
  }
  async countActive(ownerSub: string) {
    return [...this.rows.values()].filter(
      (j) =>
        j.ownerSub === ownerSub && ["queued", "running", "cancel_requested"].includes(j.status),
    ).length;
  }
  async countCreatedSince(ownerSub: string, sinceIso: string) {
    return [...this.rows.values()].filter((j) => j.ownerSub === ownerSub && j.createdAt >= sinceIso)
      .length;
  }
  async listByStatus(status: JobStatus) {
    return [...this.rows.values()].filter((j) => j.status === status);
  }
}

export class FakeIdempotency implements IdempotencyStore {
  readonly rows = new Map<string, { jobId: string }>();
  async get(id: string) {
    return this.rows.get(id);
  }
  async claim(id: string, jobId: string) {
    if (this.rows.has(id)) return false;
    this.rows.set(id, { jobId });
    return true;
  }
}

export const LAUNCH_CATALOG: LanguagePair[] = [
  { source: "en", target: "es", preset: "poc-server-v1", readiness: "qualified" },
  { source: "en", target: "zh", preset: "poc-server-zh-v1", readiness: "qualified" },
];

export class FakeConfig implements ConfigStore {
  constructor(
    public config: AppConfigRecord = { ...DEFAULT_CONFIG },
    public catalog: LanguagePair[] = LAUNCH_CATALOG,
    public entitlements = new Map<string, Entitlement>(),
  ) {}
  async getConfig() {
    return this.config;
  }
  async getCatalog() {
    return this.catalog;
  }
  async getEntitlement(sub: string) {
    return this.entitlements.get(sub);
  }
}

export class FakeUploads implements UploadStore {
  constructor(public keys = new Set<string>()) {}
  async exists(key: string) {
    return this.keys.has(key);
  }
  async presignPut(a: { key: string }) {
    return {
      url: `https://fake.invalid/put/${a.key}?sig=x`,
      headers: { "content-type": "video/mp4" },
    };
  }
  async presignGet(a: { key: string }) {
    return `https://fake.invalid/get/${a.key}?sig=x`;
  }
}

export class FakeQueue implements JobQueuePort {
  readonly sent: JobMessage[] = [];
  constructor(public fail = false) {}
  async send(msg: JobMessage) {
    if (this.fail) throw new Error("queue rejected");
    this.sent.push(msg);
  }
}

export class FakeSignal implements WorkerSignalPort {
  readonly cancels: string[] = [];
  async requestCancel(jobId: string) {
    this.cancels.push(jobId);
  }
}

export class FakeUsage implements UsageStore {
  readonly rows: UsageRecord[] = [];
  async record(u: UsageRecord) {
    this.rows.push(u);
  }
}

export class FixedClock implements Clock {
  constructor(public at: Date = new Date("2026-03-01T12:00:00Z")) {}
  now() {
    return new Date(this.at);
  }
}

export const silentLogger: Logger & {
  lines: Array<{ event: string; fields: Record<string, unknown> }>;
} = {
  lines: [],
  info(event, fields) {
    this.lines.push({ event, fields });
  },
};

export class FakeProfiles implements ProfileStore {
  readonly rows = new Map<string, { stripeCustomerId?: string }>();
  async get(sub: string) {
    return this.rows.get(sub);
  }
  async setCustomerIdIfAbsent(sub: string, customerId: string) {
    const cur = this.rows.get(sub);
    if (cur?.stripeCustomerId) return false;
    this.rows.set(sub, { ...cur, stripeCustomerId: customerId });
    return true;
  }
}

/** Honors idempotency keys like the real Stripe API. */
export class FakeStripe implements StripePort {
  customersCreated = 0;
  private readonly byKey = new Map<string, string>();
  async createCustomer(a: { idempotencyKey: string }) {
    await Promise.resolve();
    const seen = this.byKey.get(a.idempotencyKey);
    if (seen) return seen;
    const id = `cus_${++this.customersCreated}`;
    this.byKey.set(a.idempotencyKey, id);
    return id;
  }
  async createCheckout(a: { customerId: string; priceId: string }) {
    return `https://checkout.invalid/${a.customerId}/${a.priceId}`;
  }
  async createPortalSession(a: { customerId: string }) {
    return `https://billing.invalid/${a.customerId}`;
  }
}
