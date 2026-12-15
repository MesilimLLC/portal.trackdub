import { describe, expect, it } from "vitest";
import {
  INVALID_CREDENTIALS_MESSAGE,
  SIGNUP_DENIED_REASONS,
  mapAuthError,
  parseSignupDenied,
} from "../src/lib/auth/auth-errors";

const err = (name: string, message = "") => Object.assign(new Error(message), { name });

describe("mapAuthError", () => {
  it.each(["NotAuthorizedException", "UserNotFoundException", "UserNotConfirmedException"])(
    "maps %s to the single generic credentials message",
    (name) => {
      const m = mapAuthError(err(name, "Incorrect username or password."));
      expect(m.kind).toBe("invalid_credentials");
      expect(m.message).toBe(INVALID_CREDENTIALS_MESSAGE);
      expect(m.status).toBe(401);
    },
  );

  it.each(SIGNUP_DENIED_REASONS)("maps signup_denied:%s", (reason) => {
    const m = mapAuthError(
      err("UserLambdaValidationException", `PreSignUp failed with error signup_denied:${reason}.`),
    );
    expect(m.kind).toBe("signup_denied");
    expect(m.reason).toBe(reason);
    expect(m.code).toBe(`signup_denied:${reason}`);
  });

  it("keeps unknown trigger rejections generic", () => {
    const m = mapAuthError(
      err("UserLambdaValidationException", "PreSignUp failed with error boom."),
    );
    expect(m.kind).toBe("signup_denied");
    expect(m.reason).toBeUndefined();
  });

  it("ignores unknown reasons and leaks no raw message", () => {
    expect(parseSignupDenied("signup_denied:nope")).toBeNull();
    const m = mapAuthError(err("InternalErrorException", "stack secrets"));
    expect(m.message).not.toContain("secrets");
  });

  it("maps code and password errors", () => {
    expect(mapAuthError(err("CodeMismatchException")).kind).toBe("invalid_code");
    expect(mapAuthError(err("ExpiredCodeException")).kind).toBe("expired_code");
    expect(mapAuthError(err("InvalidPasswordException")).kind).toBe("weak_password");
    expect(mapAuthError(err("UsernameExistsException")).kind).toBe("user_exists");
  });
});
