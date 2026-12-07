import Stripe from 'stripe';

export type CreateCheckoutInput = {
  customerId: string;
  priceId: string;
  successUrl: string;
  cancelUrl: string;
};
export type CreatePortalSessionInput = {
  customerId: string;
  returnUrl: string;
};
export interface StripePort {
  /** Returns the Stripe customer ID for the user, creating it at most once. */
  ensureCustomer(sub: string, email: string): Promise<string>;
  /** Returns the checkout session URL. */
  createCheckout(input: CreateCheckoutInput): Promise<string>;
  /** Returns the billing portal URL. */
  createPortalSession(input: CreatePortalSessionInput): Promise<string>;
}

/**
 * Real adapter on the official Stripe SDK. Prices are never created or
 * archived here (Req 13.12); checkout only references existing price IDs.
 */
export class StripeSdkAdapter implements StripePort {
  private readonly stripe: Stripe;

  constructor(secretKey: string, client?: Stripe) {
    this.stripe = client ?? new Stripe(secretKey);
  }

  async ensureCustomer(sub: string, email: string): Promise<string> {
    // Idempotency key derived from the user sub: repeated or concurrent calls
    // resolve to the same customer.
    const customer = await this.stripe.customers.create(
      { email, metadata: { sub } },
      { idempotencyKey: `customer-${sub}` },
    );
    return customer.id;
  }

  async createCheckout(input: CreateCheckoutInput): Promise<string> {
    const session = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: input.customerId,
      line_items: [{ price: input.priceId, quantity: 1 }],
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
    });
    if (!session.url) throw new Error('stripe_no_url');
    return session.url;
  }

  async createPortalSession(input: CreatePortalSessionInput): Promise<string> {
    const session = await this.stripe.billingPortal.sessions.create({
      customer: input.customerId,
      return_url: input.returnUrl,
    });
    return session.url;
  }
}
