import {
  foldEvents,
  verifyStripeSignature,
  type Entitlement,
  type StripeEventLite,
} from '../../shared/billing';

/** Stripe's recommended replay tolerance. */
export const SIGNATURE_TOLERANCE_SEC = 300;

export type WebhookResult = { status: 200 | 400 | 500; body: string };

export interface ProcessedEventStore {
  /** Conditional create. Returns false when the event id already exists. */
  claim(eventId: string, processedAtIso: string): Promise<boolean>;
  /** Releases a claim so Stripe's retry can process the event again. */
  release(eventId: string): Promise<void>;
  /** Marks a claimed event as fully processed so its lease is never reclaimed. */
  markProcessed?(eventId: string): Promise<void>;
}

export interface CustomerLookup {
  /** The user sub for a Stripe customer id, from UserProfile.stripeCustomerId. */
  subForCustomer(customerId: string): Promise<string | undefined>;
}

export interface EntitlementStore {
  get(sub: string): Promise<Entitlement | undefined>;
  /**
   * Conditional write: succeeds only if no row exists or the stored
   * (lastEventCreated, lastEventId) is older than the new one. Returns false
   * when a newer event already won.
   */
  putIfNewer(sub: string, next: Entitlement): Promise<boolean>;
}

export type WebhookDeps = {
  secret: string;
  events: ProcessedEventStore;
  customers: CustomerLookup;
  entitlements: EntitlementStore;
  /** Unix seconds. */
  now: () => number;
  log?: (msg: string) => void;
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
/** Stripe fields are either an id string or an expanded object with an id. */
const idOf = (v: unknown): string | undefined => str(v) ?? str(obj(v)?.id);

export type MappedEvent = {
  customerId: string;
  /** `plan` is empty when the event does not carry a price; the core falls back to the stored plan. */
  event: Omit<StripeEventLite, 'plan'> & { plan?: string };
};

const SUBSCRIPTION_EVENTS = [
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
];

function mapSubscription(id: string, type: string, created: number, o: Obj): MappedEvent | undefined {
  const customerId = idOf(o.customer);
  const subscriptionId = str(o.id);
  const status = str(o.status);
  if (!customerId || !subscriptionId || !status) return undefined;
  const item = obj((Array.isArray(obj(o.items)?.data) ? (obj(o.items)!.data as unknown[]) : [])[0]);
  const plan = idOf(obj(item?.price)) ?? idOf(obj(o.plan));
  const periodEnd = num(o.current_period_end) ?? num(item?.current_period_end);
  return { customerId, event: { id, created, type, subscriptionId, status, plan, periodEnd } };
}

function mapInvoice(id: string, type: string, created: number, o: Obj): MappedEvent | undefined {
  const customerId = idOf(o.customer);
  const parentSub = obj(obj(o.parent)?.subscription_details)?.subscription;
  const subscriptionId = idOf(o.subscription) ?? idOf(parentSub);
  if (!customerId || !subscriptionId) return undefined; // not a subscription invoice
  const line = obj((Array.isArray(obj(o.lines)?.data) ? (obj(o.lines)!.data as unknown[]) : [])[0]);
  const priceDetails = obj(obj(line?.pricing)?.price_details);
  const plan = idOf(obj(line?.price)) ?? str(priceDetails?.price);
  const periodEnd = num(obj(line?.period)?.end);
  // An invoice is not authoritative for subscription state: an old invoice
  // paid after customer.subscription.deleted must not restore entitlement.
  // Subscription events carry the live status.
  if (type === 'invoice.paid') return undefined;
  const status = 'past_due';
  return { customerId, event: { id, created, type, subscriptionId, status, plan, periodEnd } };
}

/** Maps a verified Stripe event to the entitlement-relevant subset; undefined means "not ours". */
export function mapStripeEvent(raw: unknown): MappedEvent | undefined {
  const e = obj(raw);
  const id = str(e?.id);
  const type = str(e?.type);
  const created = num(e?.created);
  const object = obj(obj(e?.data)?.object);
  if (!e || !id || !type || created === undefined || !object) return undefined;
  if (SUBSCRIPTION_EVENTS.includes(type)) return mapSubscription(id, type, created, object);
  if (type === 'invoice.paid' || type === 'invoice.payment_failed') {
    return mapInvoice(id, type, created, object);
  }
  return undefined;
}

const res = (status: WebhookResult['status'], body: string): WebhookResult => ({ status, body });

/**
 * Order of operations (Req 13.6-13.9):
 * 1. verify the signature over the raw body; invalid -> 400, nothing touched
 * 2. ignore event types we do not use (200)
 * 3. claim the event id with a conditional create; duplicate -> 200, no effect
 * 4. resolve the user and fold the event into the Entitlement with a
 *    conditional write, so an older event can never overwrite a newer one
 * A failure after the claim releases it so Stripe's retry is processed.
 */
export async function handleWebhook(
  deps: WebhookDeps,
  input: { rawBody: string; signature: string | undefined },
): Promise<WebhookResult> {
  const nowSec = deps.now();
  if (
    !input.signature ||
    !verifyStripeSignature(input.rawBody, input.signature, deps.secret, nowSec, SIGNATURE_TOLERANCE_SEC)
  ) {
    return res(400, 'invalid_signature');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.rawBody);
  } catch {
    return res(400, 'invalid_payload');
  }

  const mapped = mapStripeEvent(parsed);
  if (!mapped) return res(200, 'ignored');

  const eventId = mapped.event.id;
  if (!(await deps.events.claim(eventId, new Date(nowSec * 1000).toISOString()))) {
    return res(200, 'duplicate');
  }

  try {
    const sub = await deps.customers.subForCustomer(mapped.customerId);
    if (!sub) throw new Error('unknown_customer');
    const prev = await deps.entitlements.get(sub);
    const lite: StripeEventLite = {
      ...mapped.event,
      plan: mapped.event.plan ?? prev?.plan ?? '',
    };
    const next = foldEvents([lite], prev);
    if (next && next !== prev) await deps.entitlements.putIfNewer(sub, next);
    // Mark processed so a failed release/crash cannot suppress the retry: an
    // unmarked claim is reclaimable after its lease expires.
    await deps.events.markProcessed?.(eventId);
    return res(200, 'ok');
  } catch (e) {
    deps.log?.(`webhook_failed:${eventId}:${e instanceof Error ? e.message : 'error'}`);
    await deps.events.release(eventId).catch((re) => {
      deps.log?.(
        `webhook_release_failed:${eventId}:${re instanceof Error ? re.message : 'error'}`,
      );
    });
    return res(500, 'retry');
  }
}
