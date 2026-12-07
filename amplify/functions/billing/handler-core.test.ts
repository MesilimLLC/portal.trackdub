import { describe, expect, it } from 'vitest';
import { FakeStripe } from '../../shared/ports/fakes';
import {
  ensureCustomer,
  openBillingPortal,
  startCheckout,
  type BillingDeps,
  type ProfileStore,
} from './handler-core';

class FakeProfiles implements ProfileStore {
  rows = new Map<string, { email: string; stripeCustomerId?: string }>();
  constructor(sub = 'u1', stripeCustomerId?: string) {
    this.rows.set(sub, { email: 'a@b.c', stripeCustomerId });
  }
  async get(sub: string) {
    const r = this.rows.get(sub);
    return r ? { ...r } : undefined;
  }
  async setCustomerIdIfAbsent(sub: string, id: string) {
    const r = this.rows.get(sub)!;
    if (r.stripeCustomerId) return false;
    r.stripeCustomerId = id;
    return true;
  }
}

function make(over: Partial<BillingDeps> = {}) {
  const stripe = new FakeStripe();
  const profiles = new FakeProfiles();
  const deps: BillingDeps = {
    stripe,
    profiles,
    billingEnabled: async () => true,
    allowedPriceIds: ['price_ok'],
    successUrl: 's',
    cancelUrl: 'c',
    returnUrl: 'r',
    ...over,
  };
  return { stripe, profiles, deps };
}

describe('billing core', () => {
  it('reuses a stored customer id without calling Stripe', async () => {
    const { stripe, deps } = make({ profiles: new FakeProfiles('u1', 'cus_stored') });
    expect(await ensureCustomer(deps, { sub: 'u1' })).toBe('cus_stored');
    expect(stripe.customersCreated).toBe(0);
  });

  it('creates one customer for repeated and concurrent calls', async () => {
    const { stripe, profiles, deps } = make();
    const ids = await Promise.all(
      Array.from({ length: 5 }, () => ensureCustomer(deps, { sub: 'u1' })),
    );
    expect(new Set(ids).size).toBe(1);
    expect(stripe.customersCreated).toBe(1);
    expect(profiles.rows.get('u1')!.stripeCustomerId).toBe(ids[0]);
    expect(await ensureCustomer(deps, { sub: 'u1' })).toBe(ids[0]);
  });

  it('re-reads and reuses the winner when the conditional write loses', async () => {
    const { profiles, deps } = make();
    const orig = profiles.setCustomerIdIfAbsent.bind(profiles);
    profiles.setCustomerIdIfAbsent = async (sub, id) => {
      profiles.rows.get(sub)!.stripeCustomerId = 'cus_winner';
      return orig(sub, id);
    };
    expect(await ensureCustomer(deps, { sub: 'u1' })).toBe('cus_winner');
  });

  it('rejects checkout when billing is disabled', async () => {
    const { deps } = make({ billingEnabled: async () => false });
    await expect(startCheckout(deps, { sub: 'u1' }, 'price_ok')).rejects.toThrow('billing_disabled');
    await expect(openBillingPortal(deps, { sub: 'u1' })).rejects.toThrow('billing_disabled');
  });

  it('rejects prices outside the allowed list without creating a customer', async () => {
    const { stripe, deps } = make();
    await expect(startCheckout(deps, { sub: 'u1' }, 'price_evil')).rejects.toThrow('price_not_allowed');
    expect(stripe.customersCreated).toBe(0);
  });

  it('returns checkout and portal URLs', async () => {
    const { deps } = make();
    expect(await startCheckout(deps, { sub: 'u1' }, 'price_ok')).toBe('https://fake.stripe/checkout');
    expect(await openBillingPortal(deps, { sub: 'u1' })).toBe('https://fake.stripe/portal');
  });
});
