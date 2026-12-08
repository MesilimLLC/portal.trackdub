import { invitationState, normalizeEmail, type InvitationView } from "./invitation";

export type SignupMode = "invite_only" | "open";
export type SignupProvider = "password" | "google" | "apple" | "microsoft" | "oidc";

export type SignupInput = {
  mode: SignupMode;
  email: string | undefined;
  emailVerified: boolean;
  provider: SignupProvider;
  /** Invitation looked up by normalized email, if any. */
  invitation: InvitationView | undefined;
  now: Date;
};

export type SignupDenyReason =
  | "invitation_required"
  | "invitation_expired"
  | "invitation_used"
  | "invitation_revoked"
  | "email_unverified"
  | "email_missing";

export type SignupDecision =
  | { allow: true; consumeInvitationId?: string }
  | { allow: false; reason: SignupDenyReason };

export function decideSignup(i: SignupInput): SignupDecision {
  const email = i.email?.trim();
  if (!email) return { allow: false, reason: "email_missing" };
  if (!i.emailVerified) return { allow: false, reason: "email_unverified" };
  if (i.mode === "open") return { allow: true };

  const inv = i.invitation;
  if (!inv || inv.emailNormalized !== normalizeEmail(email)) {
    return { allow: false, reason: "invitation_required" };
  }
  const state = invitationState(inv, i.now);
  if (state === "pending") return { allow: true, consumeInvitationId: inv.id };
  return { allow: false, reason: `invitation_${state}` };
}
