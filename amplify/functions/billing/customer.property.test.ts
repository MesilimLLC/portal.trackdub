import { describe, expect, it } from 'vitest';
import { FakeStripe } from '../../shared/ports/fakes';
import { fc, PROPERTY_NUM_RUNS } from '../../shared/testing/property';
import { ensureCustomer, type ProfileStore } from './handler-core';

class FlakyStripe extends FakeStripe {
  constructor(private failures: boolean[]) {
    super();
  }
  override async ensureCustomer(sub: string, email: string): Promise<string> {
    const fail = this.failures.shift();
    // Transient failure after the customer was created (response lost).
    const id = await super.ensureCustomer(sub, email);
    if (fail) throw new Error('transient_stripe');
    return id;
  }
}

class FlakyProfiles implements ProfileStore {
  rows = new Map<string, { email: string; stripeCustomerId?: string }>();
  writes = 0;
  constructor(
    sub: string,
    private failures: boolean[],
    stored?: string,
  ) {
    this.rows.set(sub, { email: 'a@b.c', stripeCustomerId: stored });
  }
  async get(sub: string) {
    await Promise.resolve();
    const r = this.rows.get(sub);
    return r ? { ...r } : undefined;
  }
  async setCustomerIdIfAbsent(sub: string, id: string) {
    await Promise.resolve();
    if (this.failures.shift()) throw new Error('transient_ddb');
    const r = this.rows.get(sub)!;
    if (r.stripeCustomerId) return false;
    r.stripeCustomerId = id;
    this.writes++;
    return true;
  }
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 20): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

describe('billing customer property', () => {
  // Feature: portal-amplify-revamp, Property 18: One Stripe customer per user
  // Validates: Requirements 13.3, 13.14
  it('Property 18: One Stripe customer per user', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 12 }),
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 0, max: 3 }),
        fc.option(fc.string({ minLength: 1, maxLength: 10 }).map((s) => `cus_${s}`), { nil: undefined }),
        fc.array(fc.boolean(), { maxLength: 5 }),
        fc.array(fc.boolean(), { maxLength: 5 }),
        async (sub, concurrent, repeats, stored, stripeFail, dbFail) => {
          const stripe = new FlakyStripe([...stripeFail]);
          const profiles = new FlakyProfiles(sub, [...dbFail], stored);
          const deps = { stripe, profiles };
          const caller = { sub };

          const ids = await Promise.all(
            Array.from({ length: concurrent }, () => withRetry(() => ensureCustomer(deps, caller))),
          );
          for (let i = 0; i < repeats; i++) {
            ids.push(await withRetry(() => ensureCustomer(deps, caller)));
          }

          expect(new Set(ids).size).toBe(1);
          const persisted = profiles.rows.get(sub)!.stripeCustomerId;
          expect(persisted).toBe(ids[0]);
          if (stored) {
            expect(ids[0]).toBe(stored);
            expect(stripe.customersCreated).toBe(0);
          } else {
            expect(stripe.customersCreated).toBe(1);
            expect(profiles.writes).toBe(1);
          }
        },
      ),
      { numRuns: PROPERTY_NUM_RUNS },
    );
  });
});
