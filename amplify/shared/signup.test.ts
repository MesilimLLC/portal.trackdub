import { describe, it, expect } from "vitest";
import { fc, runProperty } from "../test-utils/pbt";
import { decideSignup, type SignupInput } from "./signup";
import { INVITATION_TTL_MS, canRevoke, invitationState, normalizeEmail } from "./invitation";

const T0 = new Date("2026-01-01T00:00:00Z").getTime();
const dateArb = fc.integer({ min: 0, max: 30 * 24 * 3600 * 1000 }).map((o) => new Date(T0 + o));
const emailArb = fc.emailAddress();

const invitationArb = (email: fc.Arbitrary<string>) =>
  fc.record({
    id: fc.uuid(),
    emailNormalized: email.map(normalizeEmail),
    createdAt: dateArb,
    usedAt: fc.option(dateArb, { nil: undefined }),
    revokedAt: fc.option(dateArb, { nil: undefined }),
  });

describe("Feature: portal-amplify-revamp, Property 1: Sign-up decision", () => {
  it("allows only for a present, verified email with open mode or a matching pending invitation", () => {
    runProperty(
      fc.property(
        fc.constantFrom("invite_only", "open"),
        fc.option(fc.oneof(emailArb, fc.constant("  ")), { nil: undefined }),
        fc.boolean(),
        fc.constantFrom("password", "google", "apple", "microsoft", "oidc"),
        fc.option(invitationArb(emailArb), { nil: undefined }),
        fc.boolean(),
        dateArb,
        (mode, email, emailVerified, provider, invitation, matchEmail, now) => {
          const inv =
            invitation && matchEmail && email?.trim()
              ? { ...invitation, emailNormalized: normalizeEmail(email) }
              : invitation;
          const input: SignupInput = { mode, email, emailVerified, provider, invitation: inv, now };
          const d = decideSignup(input);

          const hasEmail = !!email?.trim();
          const matches = !!inv && hasEmail && inv.emailNormalized === normalizeEmail(email!);
          const pending = !!inv && invitationState(inv, now) === "pending";
          const expectAllow =
            hasEmail && emailVerified && (mode === "open" || (matches && pending));
          expect(d.allow).toBe(expectAllow);

          if (d.allow) {
            expect(d.consumeInvitationId).toBe(mode === "invite_only" ? inv!.id : undefined);
          } else if (!hasEmail) expect(d.reason).toBe("email_missing");
          else if (!emailVerified) expect(d.reason).toBe("email_unverified");
          else if (!matches) expect(d.reason).toBe("invitation_required");
          else expect(d.reason).toBe(`invitation_${invitationState(inv!, now)}`);
        },
      ),
    );
  });
});

describe("Feature: portal-amplify-revamp, Property 2: Invitation lifecycle", () => {
  it("derives state by revoked > used > expired > pending with an inclusive 7-day window", () => {
    runProperty(
      fc.property(
        dateArb,
        fc.option(dateArb, { nil: undefined }),
        fc.option(dateArb, { nil: undefined }),
        fc.integer({ min: -1000, max: 10 * 24 * 3600 * 1000 }),
        (createdAt, usedAt, revokedAt, offset) => {
          const now = new Date(createdAt.getTime() + offset);
          const state = invitationState({ createdAt, usedAt, revokedAt }, now);
          if (revokedAt) expect(state).toBe("revoked");
          else if (usedAt) expect(state).toBe("used");
          else if (offset > INVITATION_TTL_MS) expect(state).toBe("expired");
          else expect(state).toBe("pending");
          expect(canRevoke(state)).toBe(state === "pending");
        },
      ),
    );
  });

  it("still accepts at exactly seven days and consumes the invitation", () => {
    const createdAt = new Date(T0);
    const now = new Date(T0 + INVITATION_TTL_MS);
    const inv = { id: "i1", emailNormalized: "a@b.co", createdAt };
    expect(invitationState(inv, now)).toBe("pending");
    expect(
      decideSignup({
        mode: "invite_only",
        email: "A@B.co",
        emailVerified: true,
        provider: "google",
        invitation: inv,
        now,
      }),
    ).toEqual({ allow: true, consumeInvitationId: "i1" });
    expect(invitationState(inv, new Date(now.getTime() + 1))).toBe("expired");
  });

  it("a consumed invitation becomes used and cannot be reused", () => {
    const inv = { id: "i1", emailNormalized: "a@b.co", createdAt: new Date(T0) };
    const now = new Date(T0 + 1000);
    const used = { ...inv, usedAt: now };
    expect(invitationState(used, now)).toBe("used");
    expect(
      decideSignup({
        mode: "invite_only",
        email: "a@b.co",
        emailVerified: true,
        provider: "password",
        invitation: used,
        now,
      }),
    ).toEqual({ allow: false, reason: "invitation_used" });
  });
});
