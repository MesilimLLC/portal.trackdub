import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import { fc, runProperty } from "../test-utils/pbt";
import {
  checkoutPriceAllowed,
  reduceEntitlement,
  verifyStripeSignature,
  type Entitlement,
  type StripeEventLite,
} from "./billing";

const sign = (payload: string, secret: string, t: number) =>
  `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;

describe("Feature: portal-amplify-revamp, Property 19: Checkout price allowlist", () => {
  it("allows a price only if it is configured", () => {
    runProperty(
      fc.property(fc.string(), fc.array(fc.string()), fc.boolean(), (price, allowed, include) => {
        const list = include && price ? [...allowed, price] : allowed;
        expect(checkoutPriceAllowed(price, list)).toBe(price.length > 0 && list.includes(price));
      }),
    );
  });
});

describe("Feature: portal-amplify-revamp, Property 20: Webhook signature verification", () => {
  const tol = 300;
  it("accepts a valid signature within tolerance and rejects tampering, wrong secret and stale time", () => {
    runProperty(
      fc.property(
        fc.string(),
        fc.string({ minLength: 1 }),
        fc.string({ minLength: 1 }),
        fc.integer({ min: 1_000_000, max: 2_000_000_000 }),
        fc.integer({ min: 0, max: tol }),
        fc.integer({ min: tol + 1, max: 100_000 }),
        (payload, secret, otherSecret, t, skew, staleSkew) => {
          const header = sign(payload, secret, t);
          expect(verifyStripeSignature(payload, header, secret, t + skew, tol)).toBe(true);
          expect(verifyStripeSignature(`${payload}x`, header, secret, t, tol)).toBe(false);
          if (otherSecret !== secret)
            expect(verifyStripeSignature(payload, header, otherSecret, t, tol)).toBe(false);
          expect(verifyStripeSignature(payload, header, secret, t + staleSkew, tol)).toBe(false);
          expect(verifyStripeSignature(payload, "", secret, t, tol)).toBe(false);
          expect(verifyStripeSignature(payload, `t=${t},v1=zz`, secret, t, tol)).toBe(false);
        },
      ),
    );
  });
});

const eventArb: fc.Arbitrary<StripeEventLite> = fc.record({
  id: fc.uuid(),
  type: fc.constantFrom(
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.deleted",
    "invoice.payment_failed",
    "invoice.paid",
    "charge.refunded",
  ),
  created: fc.integer({ min: 1, max: 1000 }),
  subscriptionId: fc.constantFrom("sub_a", "sub_b"),
  status: fc.constantFrom("active", "trialing", "past_due", "canceled"),
  plan: fc.constantFrom("starter", "pro"),
  periodEnd: fc.integer({ min: 1, max: 5000 }),
});

const fold = (events: StripeEventLite[]): Entitlement | undefined =>
  events.reduce<Entitlement | undefined>((acc, ev) => reduceEntitlement(acc, ev), undefined);

describe("Feature: portal-amplify-revamp, Property 21: Webhook idempotence and entitlement reduction", () => {
  it("is invariant to duplicates and reordering", () => {
    runProperty(
      fc.property(
        fc.uniqueArray(eventArb, { selector: (e) => e.id, minLength: 1, maxLength: 12 }),
        fc.nat(),
        (events, seed) => {
          const base = fold(events)!;
          const shuffled = [...events].sort((a, b) => (a.id + seed < b.id + seed ? 1 : -1));
          const withDupes = [
            ...shuffled,
            ...events.filter((_, i) => (i + seed) % 2 === 0),
            ...shuffled,
          ];
          expect(fold(withDupes)).toEqual(base);
          expect(fold(shuffled)).toEqual(base);
        },
      ),
    );
  });

  it("equals the entitlement derived from the latest event per subscription", () => {
    runProperty(
      fc.property(
        fc.uniqueArray(eventArb, { selector: (e) => e.id, minLength: 1, maxLength: 12 }),
        (events) => {
          const result = fold(events)!;
          const latest = new Map<string, StripeEventLite>();
          for (const e of events) {
            if (!e.type.startsWith("customer.subscription.") && !e.type.startsWith("invoice."))
              continue;
            const cur = latest.get(e.subscriptionId!);
            if (!cur || e.created > cur.created || (e.created === cur.created && e.id > cur.id))
              latest.set(e.subscriptionId!, e);
          }
          const status = (e: StripeEventLite) =>
            e.type === "customer.subscription.deleted"
              ? "canceled"
              : e.type === "invoice.payment_failed"
                ? "past_due"
                : e.type === "invoice.paid"
                  ? "active"
                  : e.status!;
          const anyActive = [...latest.values()].some((e) =>
            ["active", "trialing"].includes(status(e)),
          );
          expect(result.allowsJobs).toBe(anyActive);
        },
      ),
    );
  });

  it("a replayed event is a no-op", () => {
    runProperty(
      fc.property(eventArb, (ev) => {
        const once = reduceEntitlement(undefined, ev);
        expect(reduceEntitlement(once, ev)).toEqual(once);
      }),
    );
  });
});
