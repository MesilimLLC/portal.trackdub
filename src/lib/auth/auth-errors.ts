/**
 * Maps Cognito / Amplify auth errors to user-facing results.
 * Pure module: no Amplify imports, safe to unit test.
 */
export const INVALID_CREDENTIALS_MESSAGE = "Invalid email or password.";

export const SIGNUP_DENIED_REASONS = [
  "invitation_required",
  "invitation_expired",
  "invitation_used",
  "invitation_revoked",
  "email_unverified",
  "email_missing",
] as const;
export type SignupDeniedReason = (typeof SIGNUP_DENIED_REASONS)[number];

export const SIGNUP_DENIED_MESSAGES: Record<SignupDeniedReason, string> = {
  invitation_required: "Sign-up is by invitation only.",
  invitation_expired: "This invitation has expired. Ask for a new one.",
  invitation_used: "This invitation has already been used.",
  invitation_revoked: "This invitation is no longer valid.",
  email_unverified: "Your email address could not be verified by the sign-in provider.",
  email_missing: "The sign-in provider did not share an email address.",
};

export type AuthErrorKind =
  | "invalid_credentials"
  | "signup_denied"
  | "user_exists"
  | "invalid_code"
  | "expired_code"
  | "weak_password"
  | "rate_limited"
  | "network"
  | "unknown";

export type MappedAuthError = {
  kind: AuthErrorKind;
  /** HTTP-like status so existing callers can branch (401 for credentials, 0 network). */
  status: number;
  code: string;
  message: string;
  reason?: SignupDeniedReason;
};

/** Extract the typed reason from `signup_denied:<reason>` in a trigger error message. */
export function parseSignupDenied(message: string | undefined): SignupDeniedReason | null {
  if (!message) return null;
  const match = /signup_denied:([a-z_]+)/.exec(message);
  if (!match) return null;
  const reason = match[1] as SignupDeniedReason;
  return (SIGNUP_DENIED_REASONS as readonly string[]).includes(reason) ? reason : null;
}

function errorFields(error: unknown): { name: string; message: string } {
  if (error && typeof error === "object") {
    const e = error as { name?: unknown; message?: unknown };
    return {
      name: typeof e.name === "string" ? e.name : "Error",
      message: typeof e.message === "string" ? e.message : "",
    };
  }
  return { name: "Error", message: "" };
}

export function mapAuthError(error: unknown): MappedAuthError {
  const { name, message } = errorFields(error);

  const reason = parseSignupDenied(message);
  if (reason) {
    return {
      kind: "signup_denied",
      status: 403,
      code: `signup_denied:${reason}`,
      message: SIGNUP_DENIED_MESSAGES[reason],
      reason,
    };
  }
  // Pre-sign-up trigger rejected with something we don't recognise: stay generic.
  if (name === "UserLambdaValidationException") {
    return {
      kind: "signup_denied",
      status: 403,
      code: "signup_denied",
      message: "Sign-up is not available for this account.",
    };
  }

  switch (name) {
    // Wrong password, unknown user and unconfirmed user are indistinguishable on purpose.
    case "NotAuthorizedException":
    case "UserNotFoundException":
    case "UserNotConfirmedException":
    case "PasswordResetRequiredException":
      return {
        kind: "invalid_credentials",
        status: 401,
        code: "INVALID_CREDENTIALS",
        message: INVALID_CREDENTIALS_MESSAGE,
      };
    case "UsernameExistsException":
      return {
        kind: "user_exists",
        status: 409,
        code: name,
        message: "An account with this email already exists.",
      };
    case "CodeMismatchException":
      return {
        kind: "invalid_code",
        status: 400,
        code: name,
        message: "That code is not correct.",
      };
    case "ExpiredCodeException":
      return {
        kind: "expired_code",
        status: 400,
        code: name,
        message: "That code has expired. Request a new one.",
      };
    case "LimitExceededException":
    case "TooManyRequestsException":
    case "TooManyFailedAttemptsException":
      return {
        kind: "rate_limited",
        status: 429,
        code: name,
        message: "Too many attempts. Wait a moment and try again.",
      };
    case "NetworkError":
      return { kind: "network", status: 0, code: "NETWORK_ERROR", message: "Network error" };
    default:
      break;
  }
  if (name === "InvalidPasswordException") {
    return {
      kind: "weak_password",
      status: 400,
      code: name,
      message: "Password does not meet the requirements.",
    };
  }
  if (name === "IncompleteSignInException") {
    return {
      kind: "unknown",
      status: 400,
      code: "INCOMPLETE_SIGN_IN",
      message: message || "Additional steps are required to finish signing in.",
    };
  }
  return {
    kind: "unknown",
    status: 500,
    code: name,
    message: "Something went wrong. Please try again.",
  };
}

/** True when the failure looks like connectivity rather than a rejected session. */
export function isNetworkError(error: unknown): boolean {
  const { name, message } = errorFields(error);
  return name === "NetworkError" || /network|failed to fetch/i.test(message);
}
