export const ACCESS_DENIED_MESSAGE = "You don't have access to this resource.";

/**
 * Raised for 401/403 responses from the Legacy_API. The message is fixed and
 * generic; server-provided detail is never surfaced (Req 10.4).
 */
export class AccessDeniedError extends Error {
  constructor(readonly status: 401 | 403) {
    super(ACCESS_DENIED_MESSAGE);
    this.name = "AccessDeniedError";
  }
}
