import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const amplifyAuth = vi.hoisted(() => ({
  fetchAuthSession: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  signUp: vi.fn(),
  confirmSignUp: vi.fn(),
  resendSignUpCode: vi.fn(),
  resetPassword: vi.fn(),
  confirmResetPassword: vi.fn(),
  signInWithRedirect: vi.fn(),
}));
vi.mock("aws-amplify/auth", () => amplifyAuth);
vi.mock("../src/lib/amplify", () => ({ backendConfigured: true, configureAmplify: () => {} }));

import { authService, SessionTransientError } from "../src/lib/auth/auth-service";
import { ensureSession, invalidateSession } from "../src/lib/auth/ensure-session";
import { GENERIC_CREDENTIALS_MESSAGE } from "../src/lib/auth/messages";

const tokens = (groups?: string[]) => ({
  tokens: {
    idToken: { payload: { sub: "u1", email: "a@b.co", email_verified: true } },
    accessToken: {
      payload: { sub: "u1", exp: 2_000_000_000, ...(groups ? { "cognito:groups": groups } : {}) },
      toString: () => "access.jwt",
    },
  },
});

beforeEach(() => vi.clearAllMocks());
afterEach(() => invalidateSession());

describe("session classification", () => {
  it("treats a missing token set as signed out", async () => {
    amplifyAuth.fetchAuthSession.mockResolvedValue({ tokens: undefined });
    await expect(authService.getSession()).resolves.toBeNull();
  });

  it("reads the admin group from the access token", async () => {
    amplifyAuth.fetchAuthSession.mockResolvedValue(tokens(["admin"]));
    const s = await authService.getSession();
    expect(s?.user).toMatchObject({
      id: "u1",
      email: "a@b.co",
      emailVerified: true,
      isAdmin: true,
      groups: ["admin"],
    });
    amplifyAuth.fetchAuthSession.mockResolvedValue(tokens());
    expect((await authService.getSession())?.user.isAdmin).toBe(false);
  });

  it("treats a revoked refresh token as signed out", async () => {
    amplifyAuth.fetchAuthSession.mockRejectedValue(
      Object.assign(new Error("x"), { name: "NotAuthorizedException" }),
    );
    await expect(authService.getSession()).resolves.toBeNull();
  });

  it("treats network errors as transient and does not cache the failure", async () => {
    amplifyAuth.fetchAuthSession
      .mockRejectedValueOnce(Object.assign(new Error("offline"), { name: "NetworkError" }))
      .mockResolvedValueOnce({ tokens: undefined });
    await expect(ensureSession()).rejects.toBeInstanceOf(SessionTransientError);
    await expect(ensureSession()).resolves.toBeNull();
  });

  it("shares one in-flight request between concurrent callers", async () => {
    amplifyAuth.fetchAuthSession.mockResolvedValue({ tokens: undefined });
    await Promise.all([ensureSession(), ensureSession(), ensureSession()]);
    expect(amplifyAuth.fetchAuthSession).toHaveBeenCalledTimes(1);
  });
});

describe("sign-in and sign-out", () => {
  it("returns the same generic message whether or not the account exists", async () => {
    amplifyAuth.signIn.mockRejectedValueOnce(
      Object.assign(new Error("Incorrect username or password."), {
        name: "NotAuthorizedException",
      }),
    );
    const wrongPassword = await authService.signIn({ email: "a@b.co", password: "x" });
    amplifyAuth.signIn.mockRejectedValueOnce(
      Object.assign(new Error("User does not exist."), { name: "UserNotFoundException" }),
    );
    const unknownUser = await authService.signIn({ email: "nobody@b.co", password: "x" });
    expect(wrongPassword).toMatchObject({ ok: false, message: GENERIC_CREDENTIALS_MESSAGE });
    expect(unknownUser).toMatchObject({ ok: false, message: GENERIC_CREDENTIALS_MESSAGE });
  });

  it("normalizes the email and reports completion", async () => {
    amplifyAuth.signIn.mockResolvedValue({ isSignedIn: true, nextStep: { signInStep: "DONE" } });
    const res = await authService.signIn({ email: "  A@B.co ", password: "pw" });
    expect(amplifyAuth.signIn).toHaveBeenCalledWith({ username: "a@b.co", password: "pw" });
    expect(res).toEqual({ ok: true, data: { done: true, nextStep: "DONE" } });
  });

  it("signs out through Amplify", async () => {
    amplifyAuth.signOut.mockResolvedValue(undefined);
    await expect(authService.signOut()).resolves.toMatchObject({ ok: true });
    expect(amplifyAuth.signOut).toHaveBeenCalled();
  });

  it("starts social sign-in with the right provider, Microsoft as the custom OIDC provider", async () => {
    amplifyAuth.signInWithRedirect.mockResolvedValue(undefined);
    await authService.signInWithProvider("google");
    await authService.signInWithProvider("apple");
    await authService.signInWithProvider("microsoft");
    expect(amplifyAuth.signInWithRedirect.mock.calls.map((c) => c[0].provider)).toEqual([
      "Google",
      "Apple",
      { custom: "Microsoft" },
    ]);
  });

  it("returns the bearer token for the Legacy_API", async () => {
    amplifyAuth.fetchAuthSession.mockResolvedValue(tokens(["admin"]));
    await expect(authService.getAccessToken()).resolves.toBe("access.jwt");
  });
});
