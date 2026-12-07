import { checkoutPriceAllowed } from '../../shared/billing';
import type { StripePort } from '../../shared/ports/stripe';

export type ProfileStore = {
  get(sub: string): Promise<{ email: string; stripeCustomerId?: string } | undefined>;
  /** Conditional write (attribute_not_exists). False when already set. */
  setCustomerIdIfAbsent(sub: string, customerId: string): Promise<boolean>;
};

export type BillingDeps = {
  stripe: StripePort;
  profiles: ProfileStore;
  billingEnabled(): Promise<boolean>;
  allowedPriceIds: readonly string[];
  successUrl: string;
  cancelUrl: string;
  returnUrl: string;
};

export type Caller = { sub: string; email?: string };

/** Reuses the stored customer (Req 13.14); otherwise creates exactly one. */
export async function ensureCustomer(
  deps: Pick<BillingDeps, 'stripe' | 'profiles'>,
  caller: Caller,
): Promise<string> {
  const profile = await deps.profiles.get(caller.sub);
  if (!profile) throw new Error('profile_not_found');
  if (profile.stripeCustomerId) return profile.stripeCustomerId;

  // The adapter keys customer creation on the sub, so concurrent callers get
  // the same Stripe customer even before the conditional write lands.
  const created = await deps.stripe.ensureCustomer(caller.sub, profile.email || caller.email || '');
  if (await deps.profiles.setCustomerIdIfAbsent(caller.sub, created)) return created;

  const winner = (await deps.profiles.get(caller.sub))?.stripeCustomerId;
  if (!winner) throw new Error('customer_conflict');
  return winner;
}

async function requireBilling(deps: BillingDeps): Promise<void> {
  if (!(await deps.billingEnabled())) throw new Error('billing_disabled');
}

export async function startCheckout(
  deps: BillingDeps,
  caller: Caller,
  priceId: string,
): Promise<string> {
  await requireBilling(deps);
  if (!checkoutPriceAllowed(priceId, deps.allowedPriceIds)) throw new Error('price_not_allowed');
  const customerId = await ensureCustomer(deps, caller);
  return deps.stripe.createCheckout({
    customerId,
    priceId,
    successUrl: deps.successUrl,
    cancelUrl: deps.cancelUrl,
  });
}

export async function openBillingPortal(deps: BillingDeps, caller: Caller): Promise<string> {
  await requireBilling(deps);
  const customerId = await ensureCustomer(deps, caller);
  return deps.stripe.createPortalSession({ customerId, returnUrl: deps.returnUrl });
}
