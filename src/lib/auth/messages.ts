/**
 * Maps Cognito and trigger errors to user-facing text. Pure, so it can be
 * tested without Amplify. Nothing here reveals whether an email has an account.
 */
export const GENERIC_CREDENTIALS_MESSAGE = "Invalid email or password.";

export type SignupDenyCode =
  | "invitation_required"
  | "invitation_expired"
  | "invitation_used"
  | "invitation_revoked"
  | "email_unverified"
  | "email_missing"
  | "unavailable";

const DENIED = /SIGNUP_DENIED:([a-z_]+)/;

export function parseSignupDenied(message: string | null | undefined): SignupDenyCode | undefined {
  const m = message ? DENIED.exec(message) : null;
  return m ? (m[1] as SignupDenyCode) : undefined;
}

export function signupDeniedMessage(code: SignupDenyCode): string {
  switch (code) {
    case "invitation_required":
      return "Sign-up is by invitation. Ask a Trackdub admin to invite you.";
    case "invitation_expired":
    case "invitation_used":
    case "invitation_revoked":
      return "This invitation can no longer be used. Request a new invitation.";
    case "email_unverified":
    case "email_missing":
      return "We could not get a verified email address from that provider. Use another sign-in method.";
    default:
      return "Sign-up is temporarily unavailable. Try again shortly.";
  }
}

export type AuthErrorCode =
  | "invalid_credentials"
  | "unconfirmed"
  | "signup_denied"
  | "invalid_password"
  | "bad_code"
  | "rate_limited"
  | "network"
  | "not_configured"
  | "unknown";

export type MappedAuthError = { code: AuthErrorCode; message: string };

export function mapAuthError(err: unknown): MappedAuthError {
  const name = (err as { name?: string } | null)?.name ?? "";
  const message = (err as { message?: string } | null)?.message ?? "";

  const denied = parseSignupDenied(message);
  if (denied) return { code: "signup_denied", message: signupDeniedMessage(denied) };

  switch (name) {
    case "NotAuthorizedException":
    case "UserNotFoundException":
      return { code: "invalid_credentials", message: GENERIC_CREDENTIALS_MESSAGE };
    case "UserNotConfirmedException":
      return {
        code: "unconfirmed",
        message: "Confirm your email address with the code we sent you.",
      };
    case "InvalidPasswordException":
    case "InvalidParameterException":
      return {
        code: "invalid_password",
        message: "Use at least 12 characters, with upper-case and lower-case letters and a number.",
      };
    case "CodeMismatchException":
    case "ExpiredCodeException":
      return {
        code: "bad_code",
        message: "That code is incorrect or has expired. Request a new one.",
      };
    case "LimitExceededException":
    case "TooManyRequestsException":
    case "TooManyFailedAttemptsException":
      return { code: "rate_limited", message: "Too many attempts. Try again in a few minutes." };
    case "NetworkError":
      return { code: "network", message: "Network error. Check your connection and retry." };
    case "UsernameExistsException":
      // Same wording as any other failed sign-up, so it does not confirm an account exists.
      return {
        code: "unknown",
        message: "We could not create that account. Try signing in or resetting your password.",
      };
    default:
      return { code: "unknown", message: "Something went wrong. Please try again." };
  }
}

/** Reads a sign-up denial that Cognito returned on the OAuth redirect (`?error_description=`). */
export function denialFromSearch(search: string): string | undefined {
  const params = new URLSearchParams(search);
  const description = params.get("error_description");
  if (!description && !params.get("error")) return undefined;
  const code = parseSignupDenied(description);
  return code
    ? signupDeniedMessage(code)
    : "Sign-in with that provider did not complete. Try again or use another method.";
}
