import { ServiceError } from "./errors";
import type { Caller } from "./types";

type AppSyncIdentity =
  | {
      sub?: string;
      groups?: string[] | null;
      claims?: Record<string, unknown>;
    }
  | null
  | undefined;

/** Builds the caller from the AppSync Cognito identity. */
export function callerFrom(identity: AppSyncIdentity): Caller {
  if (!identity?.sub) throw new ServiceError("unauthorized");
  const claims = identity.claims ?? {};
  const verified = claims.email_verified;
  const groups =
    identity.groups ??
    (Array.isArray(claims["cognito:groups"]) ? (claims["cognito:groups"] as string[]) : []);
  return {
    sub: identity.sub,
    emailVerified: verified === true || verified === "true",
    groups,
    email: typeof claims.email === "string" ? claims.email : undefined,
  };
}

export function requireAdmin(caller: Caller): void {
  if (!caller.groups.includes("admin")) throw new ServiceError("forbidden");
}
