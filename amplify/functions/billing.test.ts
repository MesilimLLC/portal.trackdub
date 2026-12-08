import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { fc } from "../test-utils/pbt";
import { FakeConfig, FakeProfiles, FakeStripe, silentLogger } from "../test-utils/ports";
import type { Entitlement } from "../shared/billing";
import { ensureCustomer, openBillingPortal, startCheckout, type BillingDeps } from "./billing/core";
import { handleStripeWebhook, toEventLite, type WebhookStores } from "./stripe-webhook/core";
import type { Caller } from "./_lib/types";

describe("Feature: portal-amplify-revamp, Property 18: One Stripe customer per user", () => {
  it("creates exactly one customer for any number of concurrent or repeated calls", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 12 }),
        fc.integer({ min: 1, max: 8 }),
        fc.boolean(),
        async (sub, n, concurrent) => {
          const profiles = new FakeProfiles();
          const stripe = new FakeStripe();
          const call = () => ensureCustomer({ profiles, stripe }, sub, "a@b.co");
          let ids: string[];
          if (concurrent) ids = await Promise.all(Array.from({ length: n }, call));
          else {
            ids = [];
            for (let i = 0; i < n; i++) ids.push(await call());
          }
          expect(stripe.customersCreated).toBe(1);
          expect(new Set(ids).size).toBe(1);
          expect(profiles.rows.get(sub)?.stripeCustomerId).toBe(ids[0]);
        },
      ),
      { numRuns: 100 },
    );
  });
});

const caller: Caller = { sub: "u1", emailVerified: true, groups: [], email: "u@example.com" };

function billingDeps(enabled: boolean): BillingDeps {
  const config = new FakeConfig();
  config.config = { ...config.config, billingEnabled: enabled };
  return {
    profiles: new FakeProfiles(),
    stripe: new FakeStripe(),
    config,
    allowedPriceIds: ["price_ok"],
  };
}

describe("checkout and billing portal", () => {
  it("is blocked while the billing flag is off", async () => {
    await expect(startCheckout(billingDeps(false), caller, "price_ok")).rejects.toMatchObject({
      code: "billing_disabled",
    });
    await expect(openBillingPortal(billingDeps(false), caller)).rejects.toMatchObject({
      code: "billing_disabled",
    });
  });
  it("only accepts allow-listed prices", async () => {
    const deps = billingDeps(true);
    await expect(startCheckout(deps, caller, "price_other")).rejects.toMatchObject({
      code: "price_not_allowed",
    });
    expect((await startCheckout(deps, caller, "price_ok")).url).toContain("price_ok");
  });
});

describe("stripe webhook", () => {
  const secret = "whsec_test";
  const now = 1_800_000_000;
  const sign = (body: string, t = now) =>
    `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;

  function stores() {
    const claimed = new Set<string>();
    const ents = new Map<string, Entitlement>();
    const s: WebhookStores = {
      claimEvent: async (id) => (claimed.has(id) ? false : (claimed.add(id), true)),
      releaseEvent: async (id) => void claimed.delete(id),
      findSubByCustomer: async (c) => (c === "cus_1" ? "u1" : undefined),
      getEntitlement: async (sub) => ents.get(sub),
      putEntitlement: async (sub, e) => void ents.set(sub, e),
    };
    return { s, ents, claimed };
  }
  const event = (id: string, status = "active") =>
    JSON.stringify({
      id,
      type: "customer.subscription.updated",
      created: 100,
      data: {
        object: {
          id: "sub_1",
          customer: "cus_1",
          status,
          current_period_end: 999,
          items: { data: [{ price: { id: "price_ok" } }] },
        },
      },
    });
  const run = (st: ReturnType<typeof stores>, body: string, header?: string) =>
    handleStripeWebhook(
      { stores: st.s, secret, nowSec: now, planFor: () => "pro", log: silentLogger },
      body,
      header,
    );

  it("rejects bad signatures with 400 and changes nothing", async () => {
    const st = stores();
    const body = event("evt_1");
    expect((await run(st, body, "t=1,v1=bad")).statusCode).toBe(400);
    expect((await run(st, body, undefined)).statusCode).toBe(400);
    expect((await run(st, body + " ", sign(body))).statusCode).toBe(400);
    expect(st.ents.size).toBe(0);
    expect(st.claimed.size).toBe(0);
  });
  it("applies an event once and treats a duplicate as a no-op 200", async () => {
    const st = stores();
    const body = event("evt_1");
    expect((await run(st, body, sign(body))).statusCode).toBe(200);
    expect(st.ents.get("u1")).toMatchObject({ allowsJobs: true, plan: "pro" });
    const before = JSON.stringify(st.ents.get("u1"));
    const dup = await run(st, body, sign(body));
    expect(dup).toEqual({ statusCode: 200, body: "duplicate" });
    expect(JSON.stringify(st.ents.get("u1"))).toBe(before);
  });
  it("releases the claim on failure so Stripe's retry is processed", async () => {
    const st = stores();
    const original = st.s.putEntitlement;
    st.s.putEntitlement = async () => {
      throw new Error("db down");
    };
    const body = event("evt_2");
    expect((await run(st, body, sign(body))).statusCode).toBe(500);
    st.s.putEntitlement = original;
    expect((await run(st, body, sign(body))).statusCode).toBe(200);
    expect(st.ents.get("u1")?.allowsJobs).toBe(true);
  });
  it("parses invoice events from both API shapes", () => {
    const a = toEventLite(
      {
        id: "e",
        type: "invoice.payment_failed",
        created: 1,
        data: { object: { subscription: "sub_1", customer: "cus_1" } },
      },
      () => "x",
    );
    const b = toEventLite(
      {
        id: "e",
        type: "invoice.paid",
        created: 1,
        data: {
          object: {
            parent: { subscription_details: { subscription: "sub_2" } },
            customer: "cus_1",
          },
        },
      },
      () => "x",
    );
    expect(a.lite.subscriptionId).toBe("sub_1");
    expect(b.lite.subscriptionId).toBe("sub_2");
  });
});
