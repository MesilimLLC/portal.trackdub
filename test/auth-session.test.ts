import { afterEach, describe, expect, it, vi } from "vitest";

const fetchAuthSession = vi.fn();
const getCurrentUser = vi.fn();
vi.mock("aws-amplify/auth", () => ({
  fetchAuthSession: (...a: unknown[]) => fetchAuthSession(...a),
  getCurrentUser: (...a: unknown[]) => getCurrentUser(...a),
  signIn: vi.fn(),
  signInWithRedirect: vi.fn(),
  signUp: vi.fn(),
  confirmSignUp: vi.fn(),
  resendSignUpCode: vi.fn(),
  resetPassword: vi.fn(),
  confirmResetPassword: vi.fn(),
  signOut: vi.fn(),
}));

import { authService, SessionTransientError } from "../src/lib/auth/auth-service";
import { ensureSession, invalidateSession } from "../src/lib/auth/ensure-session";

afterEach(() => {
  vi.clearAllMocks();
  invalidateSession();
});

function tokens(groups?: string[]) {
  return {
    tokens: {
      accessToken: { payload: { "cognito:groups": groups, exp: 1_900_000_000 } },
      idToken: { payload: { email: "a@b.co", email_verified: true } },
    },
  };
}

describe("session failure classification", () => {
  it("treats a missing token set as unauthenticated", async () => {
    fetchAuthSession.mockResolvedValue({});
    await expect(authService.getSession()).resolves.toBeNull();
  });

  it("treats network errors as transient and clears rejected cache", async () => {
    const net = Object.assign(new Error("Network error"), { name: "NetworkError" });
    fetchAuthSession.mockRejectedValueOnce(net).mockResolvedValueOnce({});
    await expect(ensureSession()).rejects.toBeInstanceOf(SessionTransientError);
    await expect(ensureSession()).resolves.toBeNull();
  });
});

describe("session shape", () => {
  it("exposes the admin group from cognito:groups", async () => {
    fetchAuthSession.mockResolvedValue(tokens(["admin"]));
    getCurrentUser.mockResolvedValue({ userId: "u1" });
    const s = await authService.getSession();
    expect(s?.isAdmin).toBe(true);
    expect(s?.user.email).toBe("a@b.co");
  });

  it("is not admin without the group claim", async () => {
    fetchAuthSession.mockResolvedValue(tokens(undefined));
    getCurrentUser.mockResolvedValue({ userId: "u1" });
    const s = await authService.getSession();
    expect(s?.isAdmin).toBe(false);
    expect(s?.groups).toEqual([]);
  });
});
