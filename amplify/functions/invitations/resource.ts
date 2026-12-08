import { defineFunction } from "@aws-amplify/backend";

export const invitations = defineFunction({
  name: "invitations",
  entry: "./handler.ts",
  runtime: 22,
  timeoutSeconds: 20,
  memoryMB: 256,
  resourceGroupName: "data",
});
