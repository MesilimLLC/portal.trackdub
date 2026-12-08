import { defineFunction } from "@aws-amplify/backend";

export const artifactUrl = defineFunction({
  name: "artifact-url",
  entry: "./handler.ts",
  runtime: 22,
  timeoutSeconds: 15,
  memoryMB: 256,
  resourceGroupName: "data",
});
