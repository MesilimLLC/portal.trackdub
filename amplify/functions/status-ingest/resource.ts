import { defineFunction } from "@aws-amplify/backend";

export const statusIngest = defineFunction({
  name: "status-ingest",
  entry: "./handler.ts",
  runtime: 22,
  timeoutSeconds: 30,
  memoryMB: 256,
  resourceGroupName: "status-ingest",
});
