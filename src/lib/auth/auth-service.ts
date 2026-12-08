import {
  confirmResetPassword,
  confirmSignUp,
  fetchAuthSession,
  resendSignUpCode,
  resetPassword,
  signIn,
  signInWithRedirect,
  signOut,
  signUp,
} from "aws-amplify/auth";
import { backendConfigured } from "../amplify";
import { mapAuthError, type MappedAuthError } from "./messages";

export type SessionUser = {
  id: string;
  email: string;
  emailVerified: boolean;
  groups: string[];
  /** Member of the Cognito `admin` group. UX only: the backend authorizes independently. */
  isAdmin: boolean;
};

export type Session = {
  user: SessionUser;
  expiresAt?: string;
};

export type AuthResult<T = void> = { ok: true; data: T } | ({ ok: false } & MappedAuthError);

export type SocialProvider = "google" | "microsoft" | "apple";

export class SessionTransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionTransientError";
  }
}

const NOT_CONFIGURED: MappedAuthError = {
  code: "not_configured",
  message:
    "The Portal backend is not configured. Run the Amplify sandbox or set up amplify_outputs.json.",
};

async function attempt<T>(fn: () => Promise<T>): Promise<AuthResult<T>> {
  if (!backendConfigured) return { ok: false, ...NOT_CONFIGURED };
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    return { ok: false, ...mapAuthError(err) };
  }
}

const isTrue = (v: unknown) => v === true || v === "true";

function toSession(
  tokens: NonNullable<Awaited<ReturnType<typeof fetchAuthSession>>["tokens"]>,
): Session {
  const id = tokens.idToken?.payload ?? {};
  const access = tokens.accessToken.payload;
  const rawGroups = access["cognito:groups"] ?? id["cognito:groups"];
  const groups = Array.isArray(rawGroups) ? rawGroups.map(String) : [];
  const exp = access.exp;
  return {
    user: {
      id: String(access.sub ?? id.sub ?? ""),
      email: String(id.email ?? ""),
      emailVerified: isTrue(id.email_verified),
      groups,
      isAdmin: groups.includes("admin"),
    },
    ...(typeof exp === "number" ? { expiresAt: new Date(exp * 1000).toISOString() } : {}),
  };
}

export const authService = {
  /** The current session, or `null` when signed out. Network failures throw `SessionTransientError`. */
  async getSession(): Promise<Session | null> {
    if (!backendConfigured) return null;
    try {
      const { tokens } = await fetchAuthSession();
      return tokens ? toSession(tokens) : null;
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name === "NotAuthorizedException" || name === "UserUnAuthenticatedException") return null;
      throw new SessionTransientError("Could not verify your session. Retry shortly.");
    }
  },

  /** Bearer token for the Legacy_API. Never stored by the Portal. */
  async getAccessToken(): Promise<string | null> {
    if (!backendConfigured) return null;
    try {
      return (await fetchAuthSession()).tokens?.accessToken.toString() ?? null;
    } catch {
      return null;
    }
  },

  signIn(input: { email: string; password: string }) {
    return attempt(async () => {
      const r = await signIn({
        username: input.email.trim().toLowerCase(),
        password: input.password,
      });
      return { done: r.isSignedIn, nextStep: r.nextStep.signInStep };
    });
  },

  signInWithProvider(provider: SocialProvider) {
    return attempt(() =>
      signInWithRedirect({
        provider:
          provider === "microsoft"
            ? { custom: "Microsoft" }
            : provider === "google"
              ? "Google"
              : "Apple",
      }),
    );
  },

  signUp(input: { email: string; password: string }) {
    return attempt(async () => {
      const email = input.email.trim().toLowerCase();
      const r = await signUp({
        username: email,
        password: input.password,
        options: { userAttributes: { email } },
      });
      return { needsConfirmation: r.nextStep.signUpStep === "CONFIRM_SIGN_UP" };
    });
  },

  confirmSignUp(input: { email: string; code: string }) {
    return attempt(() =>
      confirmSignUp({
        username: input.email.trim().toLowerCase(),
        confirmationCode: input.code.trim(),
      }),
    );
  },

  resendSignUpCode(email: string) {
    return attempt(() => resendSignUpCode({ username: email.trim().toLowerCase() }));
  },

  forgotPassword(input: { email: string }) {
    return attempt(() => resetPassword({ username: input.email.trim().toLowerCase() }));
  },

  resetPassword(input: { email: string; code: string; newPassword: string }) {
    return attempt(() =>
      confirmResetPassword({
        username: input.email.trim().toLowerCase(),
        confirmationCode: input.code.trim(),
        newPassword: input.newPassword,
      }),
    );
  },

  signOut() {
    return attempt(() => signOut());
  },
};
