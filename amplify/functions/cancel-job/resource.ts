import { defineFunction } from "@aws-amplify/backend";

export const cancelJob = defineFunction({
  name: "cancel-job",
  entry: "./handler.ts",
  runtime: 22,
  timeoutSeconds: 15,
  memoryMB: 256,
  resourceGroupName: "data",
});
