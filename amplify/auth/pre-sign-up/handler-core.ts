import { decideSignup, type SignupInput } from '../../shared/signup';
import { normalizeEmail, type InvitationView } from '../../shared/invitation';

export type PreSignUpEvent = {
  userPoolId: string;
  userName: string;
  triggerSource: string;
  request: { userAttributes: Record<string, string | undefined> };
  response: {
    autoConfirmUser?: boolean;
    autoVerifyEmail?: boolean;
    autoVerifyPhone?: boolean;
  };
};

export type SignupMode = 'invite_only' | 'open';

export interface DataPort {
  /** Returns undefined when the AppConfig row is missing. */
  getSignupMode(): Promise<SignupMode | undefined>;
  findInvitationByEmail(emailNormalized: string): Promise<InvitationView | undefined>;
  /** Conditional write (not used and not revoked). False when the condition fails. */
  markInvitationUsed(id: string, usedAt: Date): Promise<boolean>;
}

export interface UserDirectoryPort {
  /** Finds a native (non-federated) user with this email. */
  findNativeUserByEmail(email: string): Promise<{ username: string } | undefined>;
  linkProvider(
    destinationUsername: string,
    providerName: string,
    providerUserId: string,
  ): Promise<void>;
}

export type Ports = { data: DataPort; users: UserDirectoryPort };

const APPLE_RELAY_DOMAIN = '@privaterelay.appleid.com';
const KNOWN_TRIGGERS = [
  'PreSignUp_SignUp',
  'PreSignUp_ExternalProvider',
  'PreSignUp_AdminCreateUser',
] as const;

export function denyError(reason: string): Error {
  return new Error(`signup_denied:${reason}`);
}

export function isApplePrivateRelay(email: string): boolean {
  return normalizeEmail(email).endsWith(APPLE_RELAY_DOMAIN);
}

/** Cognito names federated users `<ProviderName>_<subject>`. */
export function splitFederatedUserName(
  userName: string,
): { providerName: string; providerUserId: string } | undefined {
  const i = userName.indexOf('_');
  if (i <= 0 || i === userName.length - 1) return undefined;
  return { providerName: userName.slice(0, i), providerUserId: userName.slice(i + 1) };
}

export function providerOf(
  triggerSource: string,
  userName: string,
): SignupInput['provider'] {
  if (triggerSource !== 'PreSignUp_ExternalProvider') return 'password';
  const name = splitFederatedUserName(userName)?.providerName.toLowerCase();
  if (name === 'google') return 'google';
  if (name === 'signinwithapple' || name === 'apple') return 'apple';
  if (name === 'microsoft') return 'microsoft';
  return 'oidc';
}

/**
 * Native sign-ups and admin-created users are not yet verified when this
 * trigger runs; Cognito's confirmation step verifies the email before the
 * account can sign in, so they count as verified here. External providers
 * must assert email_verified themselves.
 */
export function emailVerifiedOf(
  triggerSource: string,
  attrs: Record<string, string | undefined>,
): boolean {
  if (triggerSource !== 'PreSignUp_ExternalProvider') return true;
  return String(attrs.email_verified ?? '').toLowerCase() === 'true';
}

export async function handlePreSignUp(
  event: PreSignUpEvent,
  ports: Ports,
  now: Date = new Date(),
): Promise<PreSignUpEvent> {
  if (!(KNOWN_TRIGGERS as readonly string[]).includes(event.triggerSource)) return event;

  const attrs = event.request.userAttributes;
  const email = attrs.email;
  const external = event.triggerSource === 'PreSignUp_ExternalProvider';
  const emailVerified = emailVerifiedOf(event.triggerSource, attrs);

  // A verified external identity for an existing native account is linked to
  // it, so the person keeps one account. Apple private-relay addresses are
  // never matched to existing accounts.
  if (external && email && emailVerified && !isApplePrivateRelay(email)) {
    const fed = splitFederatedUserName(event.userName);
    if (fed) {
      const existing = await ports.users.findNativeUserByEmail(email);
      if (existing) {
        await ports.users.linkProvider(existing.username, fed.providerName, fed.providerUserId);
        return event;
      }
    }
  }

  // Fail closed: a missing AppConfig behaves as invite_only.
  const mode: SignupMode = (await ports.data.getSignupMode()) ?? 'invite_only';
  const invitation = email ? await ports.data.findInvitationByEmail(normalizeEmail(email)) : undefined;

  const decision = decideSignup({
    mode,
    email,
    emailVerified,
    provider: providerOf(event.triggerSource, event.userName),
    invitation,
    now,
  });

  if (!decision.allow) throw denyError(decision.reason);

  if (decision.consumeInvitationId) {
    // Native sign-ups are not verified until the confirmation code is entered,
    // so consuming here would burn the invitation for anyone who merely knows
    // the address (they could sign up and never confirm). Defer consumption for
    // the native path to post-confirmation; external identities are already
    // verified and never reach post-confirmation.
    if (event.triggerSource !== 'PreSignUp_SignUp') {
      const ok = await ports.data.markInvitationUsed(decision.consumeInvitationId, now);
      // Lost a race with another sign-up using the same invitation.
      if (!ok) throw denyError('invitation_used');
    }
  }
  return event;
}
