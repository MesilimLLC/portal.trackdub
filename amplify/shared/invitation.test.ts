import { describe, it, expect } from "vitest";
import { fc, runProperty } from "./testing/property";
import { INVITATION_TTL_MS, canRevoke, invitationState } from "./invitation";

// Feature: portal-amplify-revamp, Property 2: Invitation lifecycle
// **Validates: Requirements 12.3, 12.4, 12.8**
const dateArb = fc.integer({ min: 0, max: 4_000_000_000_000 }).map((t) => new Date(t));
const optDate = fc.option(dateArb, { nil: undefined });

describe("Property 2: Invitation lifecycle", () => {
  it("state follows revoked > used > expired (>7d) > pending; only pending is revocable", () => {
    runProperty(
      fc.property(
        dateArb,
        optDate,
        optDate,
        fc.integer({ min: -INVITATION_TTL_MS, max: 3 * INVITATION_TTL_MS }),
        (createdAt, usedAt, revokedAt, elapsed) => {
          const now = new Date(createdAt.getTime() + elapsed);
          const state = invitationState({ createdAt, usedAt, revokedAt }, now);
          const expected = revokedAt
            ? "revoked"
            : usedAt
              ? "used"
              : elapsed > INVITATION_TTL_MS
                ? "expired"
                : "pending";
          expect(state).toBe(expected);
          expect(canRevoke(state)).toBe(state === "pending");
        },
      ),
    );
  });

  it("exactly seven days is still pending; one ms more is expired", () => {
    const createdAt = new Date(1_700_000_000_000);
    expect(invitationState({ createdAt }, new Date(createdAt.getTime() + INVITATION_TTL_MS))).toBe("pending");
    expect(invitationState({ createdAt }, new Date(createdAt.getTime() + INVITATION_TTL_MS + 1))).toBe("expired");
  });
});
