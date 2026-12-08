import { invitationState, normalizeEmail, type InvitationView } from "../../shared/invitation";
import {
  decideSignup,
  type SignupDenyReason,
  type SignupMode,
  type SignupProvider,
} from "../../shared/signup";

export const DENIED_PREFIX = "SIGNUP_DENIED:";

export interface PreSignUpPorts {
  getSignupMode(): Promise<SignupMode>;
  /** All invitations for a normalized email. */
  findInvitations(emailNormalized: string): Promise<InvitationView[]>;
  /** Marks the invitation used. False if it was used or revoked in the meantime. */
  consumeInvitation(id: string, at: Date): Promise<boolean>;
  /** An existing non-federated user with this (verified) email, if any. */
  findExistingUser(emailNormalized: string): Promise<{ username: string } | undefined>;
  linkFederatedIdentity(args: {
    existingUsername: string;
    providerName: string;
    providerSubject: string;
  }): Promise<void>;
}

export type PreSignUpInput = {
  triggerSource: string;
  userName: string;
  email: string | undefined;
  emailVerifiedAttr: string | undefined;
  now: Date;
  /** Providers whose email claim is trusted even without an `email_verified` attribute. */
  trustedProviders: readonly string[];
};

export type PreSignUpOutcome = { autoConfirm: boolean; autoVerifyEmail: boolean };

export class SignupDenied extends Error {
  constructor(readonly reason: SignupDenyReason) {
    super(`${DENIED_PREFIX}${reason}`);
  }
}

/** `Google_123` -> google, `SignInWithApple_x` -> apple, `Microsoft_x` -> microsoft. */
export function providerOf(triggerSource: string, userName: string): SignupProvider {
  if (triggerSource !== "PreSignUp_ExternalProvider") return "password";
  const prefix = userName.split("_")[0].toLowerCase();
  if (prefix === "google") return "google";
  if (prefix === "signinwithapple") return "apple";
  if (prefix === "microsoft") return "microsoft";
  return "oidc";
}

/** The provider name Cognito expects in AdminLinkProviderForUser. */
function providerName(userName: string): { name: string; subject: string } {
  const i = userName.indexOf("_");
  return { name: userName.slice(0, i), subject: userName.slice(i + 1) };
}

export async function runPreSignUp(
  ports: PreSignUpPorts,
  input: PreSignUpInput,
): Promise<PreSignUpOutcome> {
  // Accounts created by an admin are trusted.
  if (input.triggerSource === "PreSignUp_AdminCreateUser")
    return { autoConfirm: false, autoVerifyEmail: false };

  const provider = providerOf(input.triggerSource, input.userName);
  const federated = provider !== "password";
  // A password sign-up verifies its email by one-time code right after this
  // trigger; job admission separately requires the verified-email claim.
  const emailVerified = federated
    ? input.emailVerifiedAttr === "true" || input.trustedProviders.includes(provider)
    : true;
  const email = input.email?.trim();

  const base = decideSignup({
    mode: "open",
    email,
    emailVerified,
    provider,
    invitation: undefined,
    now: input.now,
  });
  if (!base.allow) throw new SignupDenied(base.reason);
  const emailNormalized = normalizeEmail(email!);

  if (federated) {
    // Link to the existing account instead of creating a duplicate.
    const existing = await ports.findExistingUser(emailNormalized);
    if (existing) {
      const p = providerName(input.userName);
      await ports.linkFederatedIdentity({
        existingUsername: existing.username,
        providerName: p.name,
        providerSubject: p.subject,
      });
      return { autoConfirm: true, autoVerifyEmail: true };
    }
  }

  const mode = await ports.getSignupMode();
  const invitations = mode === "invite_only" ? await ports.findInvitations(emailNormalized) : [];
  const decision = decideSignup({
    mode,
    email,
    emailVerified,
    provider,
    invitation: pickInvitation(invitations, input.now),
    now: input.now,
  });
  if (!decision.allow) throw new SignupDenied(decision.reason);

  if (
    decision.consumeInvitationId &&
    !(await ports.consumeInvitation(decision.consumeInvitationId, input.now))
  ) {
    throw new SignupDenied("invitation_used");
  }
  return { autoConfirm: federated, autoVerifyEmail: federated };
}

/** A pending invitation wins; otherwise the newest one explains why it cannot be used. */
export function pickInvitation(invs: InvitationView[], now: Date): InvitationView | undefined {
  const newestFirst = [...invs].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return newestFirst.find((i) => invitationState(i, now) === "pending") ?? newestFirst[0];
}
