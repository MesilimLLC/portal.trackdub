import { generateClient } from "aws-amplify/data";
import type { Schema } from "../../../amplify/data/resource";
import { backendConfigured } from "@/lib/amplify";

/** Typed Amplify Data client. Created lazily so a missing backend config fails at use, not at import. */
let client: ReturnType<typeof generateClient<Schema>> | null = null;

export function dataClient() {
  if (!backendConfigured) {
    throw new JobsApiError("unavailable", "The Portal backend is not configured.");
  }
  client ??= generateClient<Schema>({ authMode: "userPool" });
  return client;
}

export class JobsApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "JobsApiError";
  }
}
