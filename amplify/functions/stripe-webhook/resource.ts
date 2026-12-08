import { defineFunction, secret } from "@aws-amplify/backend";

/** Reached through a Lambda function URL (see backend.ts); Stripe signs each call. */
export const stripeWebhook = defineFunction({
  name: "stripe-webhook",
  entry: "./handler.ts",
  runtime: 22,
  timeoutSeconds: 20,
  memoryMB: 256,
  resourceGroupName: "stripe-webhook",
  environment: {
    STRIPE_WEBHOOK_SECRET: secret("STRIPE_WEBHOOK_SECRET"),
  },
});
