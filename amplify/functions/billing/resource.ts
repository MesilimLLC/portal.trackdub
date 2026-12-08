import { defineFunction, secret } from "@aws-amplify/backend";

/** Checkout and billing portal. Secrets are Amplify secrets, never source. */
export const billing = defineFunction({
  name: "billing",
  entry: "./handler.ts",
  runtime: 22,
  timeoutSeconds: 20,
  memoryMB: 256,
  resourceGroupName: "data",
  environment: {
    STRIPE_SECRET_KEY: secret("STRIPE_SECRET_KEY"),
  },
});
