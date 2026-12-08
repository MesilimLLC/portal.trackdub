import { defineFunction } from "@aws-amplify/backend";

export const createJob = defineFunction({
  name: "create-job",
  entry: "./handler.ts",
  runtime: 22,
  timeoutSeconds: 30,
  memoryMB: 256,
  resourceGroupName: "data",
});
