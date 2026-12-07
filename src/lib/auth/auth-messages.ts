import {
  INVALID_CREDENTIALS_MESSAGE,
  parseSignupDenied,
  type SignupDeniedReason,
} from "./auth-errors";

export const MIN_PASSWORD_LENGTH = 12;

export const PASSWORD_TOO_SHORT_MESSAGE = `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;

const INVITATION_ONLY = "Sign-up is by invitation only.";
const REQUEST_NEW = "Ask the person who invited you to send a new invitation.";

/**
 * Visitor-facing text for each sign-up denial reason.
 * `social` changes the wording for provider sign-ins that lack a verified email.
 */
export function signupDeniedMessage(
  reason: SignupDeniedReason,
  via: "email" | "social" = "email",
): string {
  switch (reason) {
    case "invitation_required":
      return `${INVITATION_ONLY} Use the link in your invitation email to sign up.`;
    case "invitation_expired":
      return `${INVITATION_ONLY} Your invitation has expired. ${REQUEST_NEW}`;
    case "invitation_used":
      return `${INVITATION_ONLY} Your invitation has already been used. ${REQUEST_NEW}`;
    case "invitation_revoked":
      return `${INVITATION_ONLY} Your invitation was revoked. ${REQUEST_NEW}`;
    case "email_unverified":
      return via === "social"
        ? "The provider did not confirm your email address. Use another sign-in method."
        : "Your email address is not verified. Use another sign-in method.";
    case "email_missing":
      return "The provider did not share an email address. Use another sign-in method.";
  }
}

/** Message for a failed auth result: invitation-aware for denials, generic otherwise. */
export function authFailureMessage(
  result: { kind?: string; reason?: SignupDeniedReason; message: string },
  via: "email" | "social" = "email",
): string {
  if (result.kind === "signup_denied") {
    return result.reason
      ? signupDeniedMessage(result.reason, via)
      : `${INVITATION_ONLY} Request an invitation to sign up.`;
  }
  if (result.kind === "invalid_credentials") return INVALID_CREDENTIALS_MESSAGE;
  return result.message || "Something went wrong. Please try again.";
}

/**
 * Reads a social sign-in denial from the OAuth redirect query
 * (`error_description` carrying `signup_denied:<reason>`), or from a Hub error message.
 */
export function socialDenialMessage(text: string | undefined): string | null {
  if (!text) return null;
  const reason = parseSignupDenied(text);
  if (reason) return signupDeniedMessage(reason, "social");
  return null;
}
