export type PostAuthenticationEvent = {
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
}

export async function handlePostAuthentication(
  event: PostAuthenticationEvent,
  port: ProfilePort,
  now: () => Date = () => new Date(),
  log?: (line: string) => void,
): Promise<PostAuthenticationEvent> {
  const { sub, email } = event.request.userAttributes;
  if (!sub) return event;
  try {
    await port.createIfAbsent({
      id: sub,
      ownerSub: sub,
      email: (email ?? '').trim().toLowerCase(),
      createdAt: now().toISOString(),
    });
  } catch {
    // A profile-store/SSM outage must not block every sign-in; profiles are
    // provisioned lazily again on the next authentication. Log without any
    // event/profile data so persistent failures stay visible operationally.
    log?.('post-authentication: profile_provision_failed');
  }
  return event;
}
