import { Amplify } from "aws-amplify";
import type { ResourcesConfig } from "aws-amplify";

/**
 * Backend configuration comes from the generated `amplify_outputs.json`
 * (never committed). The glob keeps the build and tests working when the file
 * has not been generated yet; in that case `backendConfigured` is false and
 * the Portal shows a clear "backend not configured" state instead of crashing.
 */
const found = import.meta.glob("../../amplify_outputs.json", { eager: true, import: "default" });
const outputs = Object.values(found)[0] as ResourcesConfig | undefined;

export const backendConfigured: boolean = outputs !== undefined;

let configured = false;
/** Idempotent: configures Amplify once per page load. */
export function configureAmplify(): void {
  if (configured) return;
  configured = true;
  if (outputs) Amplify.configure(outputs);
}

configureAmplify();
