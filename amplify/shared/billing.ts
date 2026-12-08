import { createHmac, timingSafeEqual } from "node:crypto";

export type SubscriptionState = {
  status: string;
  plan: string;
  periodEnd?: number;
  created: number;
  eventId: string;
};

export type Entitlement = {
  plan: string;
  allowsJobs: boolean;
  periodEnd?: number;
  lastEventCreated: number;
  subscriptions: Record<string, SubscriptionState>;
};

export type StripeEventLite = {
  id: string;
  type: string;
  /** Stripe `created`, seconds since epoch. */
  created: number;
  subscriptionId?: string;
  status?: string;
  plan?: string;
  periodEnd?: number;
};

export const FREE_PLAN = "free";
const ACTIVE_STATUSES: ReadonlySet<string> = new Set(["active", "trialing"]);

/** Verifies a `Stripe-Signature` header (`t=…,v1=…`). `now` is in seconds. */
export function verifyStripeSignature(
  payload: string,
  header: string,
  secret: string,
  now: number,
  toleranceSec: number,
): boolean {
  if (!secret || !header) return false;
  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === "t") timestamp = /^\d+$/.test(v) ? Number(v) : undefined;
    else if (k === "v1") signatures.push(v);
  }
  if (timestamp === undefined || signatures.length === 0) return false;
  if (Math.abs(now - timestamp) > toleranceSec) return false;

  const expected = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest();
  return signatures.some((sig) => {
    if (!/^[0-9a-f]{64}$/i.test(sig)) return false;
    return timingSafeEqual(expected, Buffer.from(sig, "hex"));
  });
}

/** Total order on events: later `created` wins; ties break on event id. */
function newer(a: { created: number; eventId: string }, b: { created: number; eventId: string }) {
  return a.created > b.created || (a.created === b.created && a.eventId > b.eventId);
}

function statusFor(ev: StripeEventLite): string | undefined {
  switch (ev.type) {
    case "customer.subscription.deleted":
      return "canceled";
    case "customer.subscription.created":
    case "customer.subscription.updated":
      return ev.status;
    case "invoice.payment_failed":
      return "past_due";
    case "invoice.paid":
    case "invoice.payment_succeeded":
      return "active";
    default:
      return undefined;
  }
}

function derive(
  subs: Record<string, SubscriptionState>,
  lastEventCreated: number,
): Entitlement {
  const active = Object.values(subs)
    .filter((s) => ACTIVE_STATUSES.has(s.status))
    .sort((a, b) => (b.periodEnd ?? 0) - (a.periodEnd ?? 0) || (a.plan < b.plan ? -1 : 1));
  const top = active[0];
  return {
    plan: top?.plan ?? FREE_PLAN,
    allowsJobs: active.length > 0,
    ...(top?.periodEnd !== undefined ? { periodEnd: top.periodEnd } : {}),
    lastEventCreated,
    subscriptions: subs,
  };
}

/**
 * Pure and order-independent: each subscription keeps its latest event, and
 * the entitlement is derived from that map. Replaying an event is a no-op.
 */
export function reduceEntitlement(prev: Entitlement | undefined, ev: StripeEventLite): Entitlement {
  const subs = { ...(prev?.subscriptions ?? {}) };
  const last = Math.max(prev?.lastEventCreated ?? 0, ev.created);
  const status = statusFor(ev);
  if (!ev.subscriptionId || status === undefined) return derive(subs, last);

  const cur = subs[ev.subscriptionId];
  const incoming = { created: ev.created, eventId: ev.id };
  if (cur && !newer(incoming, cur)) return derive(subs, last);

  subs[ev.subscriptionId] = {
    status,
    plan: ev.plan ?? cur?.plan ?? FREE_PLAN,
    periodEnd: ev.periodEnd ?? cur?.periodEnd,
    created: ev.created,
    eventId: ev.id,
  };
  return derive(subs, last);
}

export function checkoutPriceAllowed(priceId: string, allowed: readonly string[]): boolean {
  return priceId.length > 0 && allowed.includes(priceId);
}
