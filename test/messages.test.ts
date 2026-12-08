import { describe, expect, it } from "vitest";
import {
  denialFromSearch,
  GENERIC_CREDENTIALS_MESSAGE,
  mapAuthError,
  parseSignupDenied,
  signupDeniedMessage,
} from "../src/lib/auth/messages";
import { parseServiceError, serviceErrorMessage } from "../src/api/jobs/errors";
import { parsePlans } from "../src/api/billing/hooks";

describe("sign-up denial messages", () => {
  it("parses the trigger's error code out of Cognito's wrapper text", () => {
    expect(parseSignupDenied("PreSignUp failed with error SIGNUP_DENIED:invitation_expired.")).toBe(
      "invitation_expired",
    );
    expect(parseSignupDenied("something else")).toBeUndefined();
  });

  it("tells visitors what to do for each reason", () => {
    expect(signupDeniedMessage("invitation_required")).toMatch(/by invitation/i);
    for (const r of ["invitation_expired", "invitation_used", "invitation_revoked"] as const) {
      expect(signupDeniedMessage(r)).toMatch(/request a new invitation/i);
    }
    for (const r of ["email_unverified", "email_missing"] as const) {
      expect(signupDeniedMessage(r)).toMatch(/another sign-in method/i);
    }
  });

  it("reads a denial from the OAuth redirect query string", () => {
    const qs =
      "?error=invalid_request&error_description=PreSignUp+failed+with+error+SIGNUP_DENIED%3Ainvitation_required.";
    expect(denialFromSearch(qs)).toMatch(/by invitation/i);
    expect(denialFromSearch("?error=access_denied")).toMatch(/did not complete/i);
    expect(denialFromSearch("")).toBeUndefined();
  });
});

describe("auth error mapping", () => {
  it("never reveals whether an account exists", () => {
    const a = mapAuthError({
      name: "NotAuthorizedException",
      message: "Incorrect username or password.",
    });
    const b = mapAuthError({ name: "UserNotFoundException", message: "User does not exist." });
    expect(a).toEqual(b);
    expect(a.message).toBe(GENERIC_CREDENTIALS_MESSAGE);
    expect(mapAuthError({ name: "UsernameExistsException" }).message).not.toMatch(
      /exists|already/i,
    );
  });

  it("maps denials, bad codes and rate limits", () => {
    expect(
      mapAuthError({
        name: "UserLambdaValidationException",
        message: "PreSignUp failed with error SIGNUP_DENIED:invitation_used.",
      }),
    ).toMatchObject({ code: "signup_denied" });
    expect(mapAuthError({ name: "CodeMismatchException" }).code).toBe("bad_code");
    expect(mapAuthError({ name: "LimitExceededException" }).code).toBe("rate_limited");
    expect(mapAuthError(new Error("boom")).message).not.toMatch(/boom/);
  });
});

describe("job service error messages", () => {
  it("maps backend codes to safe text", () => {
    expect(parseServiceError("entitlement_required: pro")).toEqual({
      code: "entitlement_required",
      detail: "pro",
    });
    expect(serviceErrorMessage("entitlement_required: Pro")).toMatch(/Pro/);
    expect(serviceErrorMessage("active_limit")).toMatch(/maximum number of active jobs/);
    expect(serviceErrorMessage("daily_limit")).toMatch(/today's job limit/);
    expect(serviceErrorMessage("unsupported_pair: en->xx")).toMatch(/en → xx/);
    expect(serviceErrorMessage("Lambda:Unhandled: TypeError at /var/task/index.js")).toBe(
      "Something went wrong. Please try again.",
    );
    expect(serviceErrorMessage(undefined)).toBe("Something went wrong. Please try again.");
  });
});

describe("plans config", () => {
  it("parses a public plan list and ignores junk", () => {
    expect(parsePlans('[{"priceId":"price_1","name":"Pro"},{"nope":1}]')).toEqual([
      { priceId: "price_1", name: "Pro" },
    ]);
    expect(parsePlans("not json")).toEqual([]);
    expect(parsePlans(undefined)).toEqual([]);
  });
});
