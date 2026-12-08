import { defineFunction } from "@aws-amplify/backend";

export const reconcile = defineFunction({
  name: "reconcile",
  entry: "./handler.ts",
  runtime: 22,
  timeoutSeconds: 60,
  memoryMB: 256,
  resourceGroupName: "reconcile",
  schedule: "every 1m",
});
