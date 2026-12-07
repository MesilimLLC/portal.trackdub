import { defineFunction, secret } from '@aws-amplify/backend';

/**
 * AppSync custom mutations startCheckout(priceId) and openBillingPortal().
 * Table names come from SSM (CONFIG_SSM_PREFIX); grants live in backend.ts.
 *
 * Stripe mode follows the environment through Amplify secrets, which are
 * scoped per environment (sandbox secrets and per-branch hosting secrets are
 * separate stores). Per environment, set:
 *   - sandbox, PR previews, staging: STRIPE_SECRET_KEY = `sk_test_...`,
 *     STRIPE_ALLOWED_PRICE_IDS = test-mode price IDs,
 *     STRIPE_WEBHOOK_SECRET (stripe-webhook) = the test-mode endpoint's `whsec_...`.
 *   - production branch only: the live-mode equivalents of the same three names.
 * The code never inspects the key, so a live key must never be set outside
 * production. See amplify/README.md ("Stripe environments").
 * STRIPE_ALLOWED_PRICE_IDS is a comma-separated list of pre-created price IDs;
 * this function never creates or archives prices.
 */
export const billing = defineFunction({
  name: 'billing',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 20,
  environment: {
    STRIPE_SECRET_KEY: secret('STRIPE_SECRET_KEY'),
    STRIPE_ALLOWED_PRICE_IDS: secret('STRIPE_ALLOWED_PRICE_IDS'),
  },
});
