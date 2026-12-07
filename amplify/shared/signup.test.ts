import { describe, it, expect } from 'vitest';
import { fc, runProperty } from './testing/property';
import { decideSignup, type SignupInput } from './signup';
import { invitationState, normalizeEmail } from './invitation';

// Feature: portal-amplify-revamp, Property 1: Sign-up decision
// **Validates: Requirements 2.4, 2.5, 2.6, 2.10, 12.3, 12.5**

const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.UTC(2025, 0, 1);

const emailArb = fc
  .tuple(
    fc.stringMatching(/^[a-zA-Z0-9]{1,8}$/),
    fc.constantFrom('example.com', 'Trackdub.com', 'mail.org'),
  )
  .map(([l, d]) => `${l}@${d}`);

const maybeEmail = fc.oneof(
  { weight: 6, arbitrary: emailArb },
  { weight: 1, arbitrary: fc.constant(undefined) },
  { weight: 1, arbitrary: fc.constantFrom('', '   ') },
);

const dateArb = fc.integer({ min: 0, max: 20 * DAY }).map((o) => new Date(BASE + o));

const invitationArb = (email: fc.Arbitrary<string | undefined>) =>
  fc
    .record({
      id: fc.uuid(),
      email,
      createdAt: dateArb,
      used: fc.option(dateArb, { nil: undefined }),
      revoked: fc.option(dateArb, { nil: undefined }),
      matchCase: fc.boolean(),
    })
    .map((r) => ({
      id: r.id,
      emailNormalized: normalizeEmail(r.email ?? 'other@example.com'),
      createdAt: r.createdAt,
      usedAt: r.used,
      revokedAt: r.revoked,
    }));

const inputArb: fc.Arbitrary<SignupInput> = maybeEmail.chain((email) =>
  fc.record({
    mode: fc.constantFrom('invite_only', 'open') as fc.Arbitrary<'invite_only' | 'open'>,
    email: fc.constant(email),
    emailVerified: fc.boolean(),
    provider: fc.constantFrom('password', 'google', 'apple', 'microsoft', 'oidc') as fc.Arbitrary<
      SignupInput['provider']
    >,
    invitation: fc.option(
      fc.oneof(
        invitationArb(fc.constant(email)), // matching (or fallback other)
        invitationArb(emailArb), // usually non-matching
      ),
      { nil: undefined },
    ),
    now: dateArb,
  }),
);

describe('Property 1: Sign-up decision', () => {
  it('allows only with verified email and (open mode or matching pending invitation); denial reason matches invitation state', () => {
    runProperty(
      fc.property(inputArb, (i) => {
        const d = decideSignup(i);
        const emailPresent = !!i.email && normalizeEmail(i.email) !== '';
        const matching =
          emailPresent && i.invitation && i.invitation.emailNormalized === normalizeEmail(i.email!)
            ? i.invitation
            : undefined;
        const state = matching ? invitationState(matching, i.now) : undefined;
        const expectAllow = emailPresent && i.emailVerified && (i.mode === 'open' || state === 'pending');

        expect(d.allow).toBe(expectAllow);

        if (d.allow) {
          if (state === 'pending') expect(d).toEqual({ allow: true, consumeInvitationId: matching!.id });
          else expect('consumeInvitationId' in d).toBe(false);
          return;
        }
        if (!emailPresent) expect(d.reason).toBe('email_missing');
        else if (!i.emailVerified) expect(d.reason).toBe('email_unverified');
        else if (state === undefined) expect(d.reason).toBe('invitation_required');
        else expect(d.reason).toBe(`invitation_${state}`);
      }),
    );
  });

  it('denies invite_only sign-up without any invitation as invitation_required', () => {
    expect(
      decideSignup({
        mode: 'invite_only',
        email: 'a@example.com',
        emailVerified: true,
        provider: 'google',
        invitation: undefined,
        now: new Date(BASE),
      }),
    ).toEqual({ allow: false, reason: 'invitation_required' });
  });
});
