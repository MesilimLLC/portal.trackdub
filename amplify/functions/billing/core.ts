import { checkoutPriceAllowed } from "../../shared/billing";
import { ServiceError } from "../_lib/errors";
import type { Caller, ConfigStore } from "../_lib/types";

export interface ProfileStore {
  get(sub: string): Promise<{ stripeCustomerId?: string } | undefined>;
  /** Conditional write: returns false when a customer ID is already stored. */
  setCustomerIdIfAbsent(sub: string, customerId: string): Promise<boolean>;
}

export interface StripePort {
  /** Must honor `idempotencyKey` so concurrent calls create one customer. */
  createCustomer(args: { sub: string; email: string; idempotencyKey: string }): Promise<string>;
  createCheckout(args: { customerId: string; priceId: string; sub: string }): Promise<string>;
  createPortalSession(args: { customerId: string }): Promise<string>;
}

export type BillingDeps = {
  profiles: ProfileStore;
  stripe: StripePort;
  config: Pick<ConfigStore, "getConfig">;
  allowedPriceIds: readonly string[];
};

/** Stored ID first; a conditional write guards against concurrent creators. */
export async function ensureCustomer(
  deps: Pick<BillingDeps, "profiles" | "stripe">,
  sub: string,
  email: string,
): Promise<string> {
  const existing = (await deps.profiles.get(sub))?.stripeCustomerId;
  if (existing) return existing;

  const created = await deps.stripe.createCustomer({
    sub,
    email,
    idempotencyKey: `customer-${sub}`,
  });
  if (await deps.profiles.setCustomerIdIfAbsent(sub, created)) return created;

  const stored = (await deps.profiles.get(sub))?.stripeCustomerId;
  if (!stored) throw new ServiceError("unavailable");
  return stored;
}

async function requireBilling(deps: BillingDeps): Promise<void> {
  if (!(await deps.config.getConfig()).billingEnabled) throw new ServiceError("billing_disabled");
}

export async function startCheckout(
  deps: BillingDeps,
  caller: Caller,
  priceId: string,
): Promise<{ url: string }> {
  await requireBilling(deps);
  if (!checkoutPriceAllowed(priceId, deps.allowedPriceIds))
    throw new ServiceError("price_not_allowed");
  if (!caller.email) throw new ServiceError("invalid_request", "email");
  const customerId = await ensureCustomer(deps, caller.sub, caller.email);
  return { url: await deps.stripe.createCheckout({ customerId, priceId, sub: caller.sub }) };
}

export async function openBillingPortal(
  deps: BillingDeps,
  caller: Caller,
): Promise<{ url: string }> {
  await requireBilling(deps);
  if (!caller.email) throw new ServiceError("invalid_request", "email");
  const customerId = await ensureCustomer(deps, caller.sub, caller.email);
  return { url: await deps.stripe.createPortalSession({ customerId }) };
}
