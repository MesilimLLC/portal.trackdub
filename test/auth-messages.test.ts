import { describe, expect, it } from "vitest";

import { SIGNUP_DENIED_REASONS } from "../src/lib/auth/auth-errors";
import {
  authFailureMessage,
  signupDeniedMessage,
  socialDenialMessage,
} from "../src/lib/auth/auth-messages";

describe("signupDeniedMessage", () => {
  it("states sign-up is by invitation for every invitation reason", () => {
    for (const r of [
      "invitation_required",
      "invitation_expired",
      "invitation_used",
      "invitation_revoked",
    ] as const) {
      expect(signupDeniedMessage(r)).toMatch(/by invitation/i);
    }
  });

  it("tells the visitor to request a new invitation when expired, used or revoked", () => {
    for (const r of ["invitation_expired", "invitation_used", "invitation_revoked"] as const) {
      expect(signupDeniedMessage(r)).toMatch(/new invitation/i);
    }
  });

  it("tells the visitor to use another method for email problems", () => {
    expect(signupDeniedMessage("email_unverified", "social")).toMatch(/another sign-in method/i);
    expect(signupDeniedMessage("email_missing", "social")).toMatch(/another sign-in method/i);
  });

  it("returns a distinct non-empty message per reason", () => {
    const msgs = SIGNUP_DENIED_REASONS.map((r) => signupDeniedMessage(r));
    expect(new Set(msgs).size).toBe(SIGNUP_DENIED_REASONS.length);
  });
});

describe("authFailureMessage", () => {
  it("uses the invitation text for a denial with a reason", () => {
    expect(
      authFailureMessage({ kind: "signup_denied", reason: "invitation_used", message: "x" }),
    ).toBe(signupDeniedMessage("invitation_used"));
  });

  it("uses one generic message for invalid credentials", () => {
    expect(
      authFailureMessage({ kind: "invalid_credentials", message: "User does not exist" }),
    ).toBe("Invalid email or password.");
  });
});

describe("socialDenialMessage", () => {
  it("reads the reason from an OAuth error description", () => {
    expect(
      socialDenialMessage("PreSignUp failed with error signup_denied:email_unverified."),
    ).toMatch(/another sign-in method/i);
  });

  it("returns null when there is no denial", () => {
    expect(socialDenialMessage("something else")).toBeNull();
    expect(socialDenialMessage(undefined)).toBeNull();
  });
});
