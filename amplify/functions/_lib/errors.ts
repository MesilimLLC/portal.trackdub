/**
 * Typed errors. The message is `CODE` or `CODE: detail`; AppSync returns it to
 * the Portal, which maps the code to a user message (never raw server detail).
 */
export type ErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "email_unverified"
  | "active_limit"
  | "daily_limit"
  | "entitlement_required"
  | "unsupported_pair"
  | "upload_missing"
  | "invalid_transition"
  | "billing_disabled"
  | "price_not_allowed"
  | "unavailable";

export class ServiceError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "ServiceError";
  }
}
