import {
  reduceEntitlement,
  verifyStripeSignature,
  type Entitlement,
  type StripeEventLite,
} from "../../shared/billing";
import type { Logger } from "../_lib/types";

export const SIGNATURE_TOLERANCE_SEC = 300;

// Stripe payloads differ by API version; fields are read defensively below.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StripeObject = Record<string, any>;

/** Extracts the fields the entitlement reducer needs from a raw Stripe event. */
export function toEventLite(
  event: StripeObject,
  planFor: (priceId: string) => string,
): {
  lite: StripeEventLite;
  customerId?: string;
} {
  const obj: StripeObject = event.data?.object ?? {};
  const isSubscription =
    typeof event.type === "string" && event.type.startsWith("customer.subscription.");
  const subscriptionId: string | undefined = isSubscription
    ? obj.id
    : (obj.subscription ?? obj.parent?.subscription_details?.subscription ?? undefined);
  const item = obj.items?.data?.[0];
  const priceId: string | undefined = item?.price?.id;
  const periodEnd: number | undefined =
    obj.current_period_end ?? item?.current_period_end ?? undefined;
  return {
    lite: {
      id: event.id,
      type: event.type,
      created: event.created,
      ...(subscriptionId ? { subscriptionId } : {}),
      ...(isSubscription && typeof obj.status === "string" ? { status: obj.status } : {}),
      ...(priceId ? { plan: planFor(priceId) } : {}),
      ...(typeof periodEnd === "number" ? { periodEnd } : {}),
    },
    customerId: typeof obj.customer === "string" ? obj.customer : undefined,
  };
}

export interface WebhookStores {
  /** Returns false when this event ID was already processed. */
  claimEvent(id: string): Promise<boolean>;
  releaseEvent(id: string): Promise<void>;
  findSubByCustomer(customerId: string): Promise<string | undefined>;
  getEntitlement(sub: string): Promise<Entitlement | undefined>;
  putEntitlement(sub: string, e: Entitlement): Promise<void>;
}

export type WebhookResult = { statusCode: 200 | 400 | 500; body: string };

export async function handleStripeWebhook(
  deps: {
    stores: WebhookStores;
    secret: string;
    nowSec: number;
    planFor: (priceId: string) => string;
    log: Logger;
  },
  rawBody: string,
  signatureHeader: string | undefined,
): Promise<WebhookResult> {
  // Verify first: a rejected request must not touch any state.
  if (
    !verifyStripeSignature(
      rawBody,
      signatureHeader ?? "",
      deps.secret,
      deps.nowSec,
      SIGNATURE_TOLERANCE_SEC,
    )
  ) {
    return { statusCode: 400, body: "invalid signature" };
  }
  let event: StripeObject;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return { statusCode: 400, body: "invalid payload" };
  }
  if (
    typeof event.id !== "string" ||
    typeof event.type !== "string" ||
    typeof event.created !== "number"
  ) {
    return { statusCode: 400, body: "invalid payload" };
  }

  if (!(await deps.stores.claimEvent(event.id))) return { statusCode: 200, body: "duplicate" };

  try {
    const { lite, customerId } = toEventLite(event, deps.planFor);
    const sub = customerId ? await deps.stores.findSubByCustomer(customerId) : undefined;
    if (!sub) {
      deps.log.info("stripe_event_unmatched", { eventId: event.id, type: event.type });
      return { statusCode: 200, body: "ignored" };
    }
    const next = reduceEntitlement(await deps.stores.getEntitlement(sub), lite);
    await deps.stores.putEntitlement(sub, next);
    return { statusCode: 200, body: "ok" };
  } catch {
    // Let Stripe retry: release the claim so the retry is not dropped as a duplicate.
    await deps.stores.releaseEvent(event.id).catch(() => undefined);
    return { statusCode: 500, body: "error" };
  }
}
