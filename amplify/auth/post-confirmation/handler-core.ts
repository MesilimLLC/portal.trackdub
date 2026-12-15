export type PostConfirmationEvent = {
  triggerSource: string;
  userPoolId?: string;
  userName?: string;
  request: { userAttributes: Record<string, string | undefined> };
  response: Record<string, unknown>;
};

export type UserProfileRecord = {
  id: string;
  ownerSub: string;
  email: string;
  createdAt: string;
};

export interface ProfilePort {
  /** Conditional create. Returns false if a row with this id already exists. */
  createIfAbsent(profile: UserProfileRecord): Promise<boolean>;
  /**
   * Marks a still-pending invitation for this email used. Best-effort: the
   * native path defers invitation consumption here until the email is confirmed.
   */
  consumeInvitation?(emailNormalized: string, usedAt: Date): Promise<void>;
}

const CREATE_SOURCES = new Set(['PostConfirmation_ConfirmSignUp']);

export async function handlePostConfirmation(
  event: PostConfirmationEvent,
  port: ProfilePort,
  now: () => Date = () => new Date(),
): Promise<PostConfirmationEvent> {
  // ConfirmForgotPassword does not create a user. External-provider sign-ins
  // arrive as ConfirmSignUp with a username prefixed by the provider name.
  if (!CREATE_SOURCES.has(event.triggerSource)) return event;

  const { sub, email } = event.request.userAttributes;
  if (!sub) throw new Error('missing_sub');

  await port.createIfAbsent({
    id: sub,
    ownerSub: sub,
    email: (email ?? '').trim().toLowerCase(),
    createdAt: now().toISOString(),
  });
  // Consumption was deferred from pre-sign-up for native users; do it now that
  // they have proven they own the address. Failures here must not fail the
  // confirmation (the account already exists), so they are swallowed.
  await port
    .consumeInvitation?.((email ?? '').trim().toLowerCase(), now())
    .catch(() => undefined);
  return event;
}
