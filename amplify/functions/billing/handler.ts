import Stripe from "stripe";
import { getById, tableFor, updateById } from "../_lib/dynamo";
import { handle, type AppSyncEvent } from "../_lib/appsync";
import { ServiceError } from "../_lib/errors";
import { DynamoConfigStore } from "../_lib/dynamo";
import {
  openBillingPortal,
  startCheckout,
  type BillingDeps,
  type ProfileStore,
  type StripePort,
} from "./core";

const origin = process.env.PORTAL_ORIGIN ?? "";

function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  // Outside production only test-mode keys are accepted.
  if (process.env.STRIPE_LIVE_ALLOWED !== "true" && !/^(sk|rk)_test_/.test(key)) {
    throw new ServiceError("unavailable", "stripe_test_mode_required");
  }
  return new Stripe(key);
}

const profiles: ProfileStore = {
  get: (sub) => getById<{ stripeCustomerId?: string }>(tableFor("UserProfile"), sub),
  async setCustomerIdIfAbsent(sub, customerId) {
    const r = await updateById(
      tableFor("UserProfile"),
      sub,
      { stripeCustomerId: customerId },
      {},
      { expression: "attribute_not_exists(#cid)", names: { "#cid": "stripeCustomerId" } },
    );
    return r !== undefined;
  },
};

const stripePort: StripePort = {
  async createCustomer({ sub, email, idempotencyKey }) {
    const c = await stripeClient().customers.create(
      { email, metadata: { sub } },
      { idempotencyKey },
    );
    return c.id;
  },
  async createCheckout({ customerId, priceId, sub }) {
    const s = await stripeClient().checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      client_reference_id: sub,
      line_items: [{ price: priceId, quantity: 1 }],
      subscription_data: { metadata: { sub } },
      success_url: `${origin}/billing?checkout=success`,
      cancel_url: `${origin}/billing?checkout=canceled`,
    });
    if (!s.url) throw new ServiceError("unavailable");
    return s.url;
  },
  async createPortalSession({ customerId }) {
    const s = await stripeClient().billingPortal.sessions.create({
      customer: customerId,
      return_url: `${origin}/billing`,
    });
    return s.url;
  },
};

const deps: BillingDeps = {
  profiles,
  stripe: stripePort,
  config: new DynamoConfigStore(),
  allowedPriceIds: (process.env.STRIPE_ALLOWED_PRICES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};

export const handler = (event: AppSyncEvent<{ priceId?: string }>) =>
  handle(event, async (caller, args, field) => {
    if (field === "startCheckout") return startCheckout(deps, caller, args.priceId ?? "");
    if (field === "openBillingPortal") return openBillingPortal(deps, caller);
    throw new ServiceError("invalid_request", "operation");
  });
