import { defineFunction, secret } from '@aws-amplify/backend';

/**
 * Stripe webhook receiver, exposed through a Lambda Function URL with
 * authType NONE (public by necessity: Stripe cannot sign AWS requests).
 * The security boundary is the Stripe signature, verified before anything
 * else (see handler-core.ts). The Function URL itself is added in backend.ts.
 *
 * Table names come from SSM (CONFIG_SSM_PREFIX); grants live in backend.ts.
 */
export const stripeWebhook = defineFunction({
  name: 'stripe-webhook',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 20,
  environment: {
    STRIPE_WEBHOOK_SECRET: secret('STRIPE_WEBHOOK_SECRET'),
  },
});
