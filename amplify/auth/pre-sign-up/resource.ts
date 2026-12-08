import { defineFunction } from "@aws-amplify/backend";

export const preSignUp = defineFunction({
  name: "pre-sign-up",
  entry: "./handler.ts",
  runtime: 22,
  timeoutSeconds: 10,
  memoryMB: 256,
  resourceGroupName: "auth",
});
