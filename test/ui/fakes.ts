import { vi } from "vitest";

/** Fakes for the Amplify auth and data modules. Kept free of app imports so vi.mock factories can load it safely. */
export const amplifyAuth = {
  fetchAuthSession: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  signUp: vi.fn(),
  confirmSignUp: vi.fn(),
  resendSignUpCode: vi.fn(),
  resetPassword: vi.fn(),
  confirmResetPassword: vi.fn(),
  signInWithRedirect: vi.fn(),
};

type Rows<T> = { data: T[]; errors?: Array<{ message: string }>; nextToken?: string | null };

export const dataFake = {
  models: {
    LanguagePair: { list: vi.fn() },
    Job: { list: vi.fn(), get: vi.fn() },
    Invitation: { list: vi.fn() },
    AppConfig: { get: vi.fn() },
    Entitlement: { get: vi.fn() },
  },
  mutations: {
    reserveUpload: vi.fn(),
    createJob: vi.fn(),
    cancelJob: vi.fn(),
    createInvitation: vi.fn(),
    revokeInvitation: vi.fn(),
    setSignupMode: vi.fn(),
    startCheckout: vi.fn(),
    openBillingPortal: vi.fn(),
  },
  queries: { getArtifactUrl: vi.fn() },
};

export function tokens(opts: { groups?: string[]; email?: string } = {}) {
  return {
    tokens: {
      idToken: {
        payload: { sub: "user-1", email: opts.email ?? "user@example.com", email_verified: true },
      },
      accessToken: {
        payload: {
          sub: "user-1",
          exp: 2_000_000_000,
          ...(opts.groups ? { "cognito:groups": opts.groups } : {}),
        },
        toString: () => "access.jwt",
      },
    },
  };
}
