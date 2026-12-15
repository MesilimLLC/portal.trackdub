import {
  confirmResetPassword,
  confirmSignUp,
  fetchAuthSession,
  getCurrentUser,
  resendSignUpCode,
  resetPassword,
  signIn,
  signInWithRedirect,
  signOut,
  signUp,
} from "aws-amplify/auth";
import "../amplify";
import { isNetworkError, mapAuthError, type MappedAuthError } from "./auth-errors";

export const ADMIN_GROUP = "admin";

export type SessionUser = {
  id: string;
  email: string;
  name?: string | null;
  emailVerified?: boolean;
  image?: string | null;
};

export type Session = {
  user: SessionUser;
  /** Cognito groups from the access token claim `cognito:groups`. */
  groups: string[];
  isAdmin: boolean;
  expiresAt?: string;
};

export type AuthResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      status: number;
      code?: string;
      message: string;
      kind?: MappedAuthError["kind"];
      reason?: MappedAuthError["reason"];
    };

// Apple is deferred until there is an Apple Developer Program membership.
export type SocialProvider = "Google" | "Microsoft";

export class SessionTransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionTransientError";
  }
}

function fail<T>(error: unknown): AuthResult<T> {
  const m = mapAuthError(error);
  return {
    ok: false,
    status: m.status,
    code: m.code,
    message: m.message,
    kind: m.kind,
    reason: m.reason,
  };
}

function ok<T>(data: T, status = 200): AuthResult<T> {
  return { ok: true, status, data };
}

async function guarded<T>(fn: () => Promise<T>): Promise<AuthResult<T>> {
  try {
    return ok(await fn());
  } catch (error) {
    return fail<T>(error);
  }
}

function groupsFromClaim(claim: unknown): string[] {
  return Array.isArray(claim) ? claim.filter((g): g is string => typeof g === "string") : [];
}

/** User-facing text for a sign-in that stopped at a legitimate challenge step. */
function incompleteSignInMessage(step: string | undefined): string {
  switch (step) {
    case "CONFIRM_SIGN_UP":
      return "Confirm your email address before signing in.";
    case "NEW_PASSWORD_REQUIRED":
    case "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED":
      return "You must set a new password before signing in.";
    case "CONFIRM_SIGN_IN_WITH_TOTP_CODE":
    case "CONFIRM_SIGN_IN_WITH_SMS_CODE":
    case "CONFIRM_SIGN_IN_WITH_EMAIL_CODE":
      return "Additional verification is required to finish signing in.";
    case "RESET_PASSWORD":
      return "Reset your password to continue signing in.";
    default:
      return "Additional steps are required to finish signing in.";
  }
}

export const authService = {
  /** Returns the current session, or `null` when unauthenticated. */
  async getSession(_signal?: AbortSignal): Promise<Session | null> {
    let tokens;
    try {
      ({ tokens } = await fetchAuthSession());
    } catch (error) {
      if (isNetworkError(error))
        throw new SessionTransientError("Network error while checking session");
      const name = (error as { name?: string } | null)?.name;
      // Expired/revoked refresh token or signed out: no session.
      if (name === "NotAuthorizedException" || name === "UserUnAuthenticatedException") return null;
      throw new SessionTransientError("Session check failed");
    }
    if (!tokens?.accessToken) return null;
    let userId: string;
    try {
      userId = (await getCurrentUser()).userId;
    } catch (error) {
      if (isNetworkError(error))
        throw new SessionTransientError("Network error while checking session");
      return null;
    }
    const idPayload = tokens.idToken?.payload ?? {};
    const groups = groupsFromClaim(tokens.accessToken.payload["cognito:groups"]);
    const exp = tokens.accessToken.payload.exp;
    return {
      user: {
        id: userId,
        email: typeof idPayload.email === "string" ? idPayload.email : "",
        name: typeof idPayload.name === "string" ? idPayload.name : null,
        emailVerified: idPayload.email_verified === true || idPayload.email_verified === "true",
      },
      groups,
      isAdmin: groups.includes(ADMIN_GROUP),
      expiresAt: typeof exp === "number" ? new Date(exp * 1000).toISOString() : undefined,
    };
  },

  signIn(input: { email: string; password: string }) {
    return guarded(async () => {
      const attempt = () => signIn({ username: input.email, password: input.password });
      let res: Awaited<ReturnType<typeof signIn>>;
      try {
        res = await attempt();
      } catch (error) {
        if ((error as { name?: string })?.name !== "UserAlreadyAuthenticatedException") throw error;
        // A session for a different account is already active. Sign it out so
        // the requested account (not the stale one) is what ends up signed in.
        await signOut().catch(() => undefined);
        res = await attempt();
      }
      if (!res.isSignedIn) {
        // A legitimate challenge (unconfirmed, new password, MFA) is not a
        // credential failure; surface a step-specific message instead.
        const e = new Error(incompleteSignInMessage(res.nextStep?.signInStep));
        e.name = "IncompleteSignInException";
        throw e;
      }
      return {};
    });
  },

  signInWithProvider(provider: SocialProvider) {
    return guarded(() =>
      signInWithRedirect({
        provider: provider === "Microsoft" ? { custom: "Microsoft" } : provider,
      }),
    );
  },

  signUp(input: { email: string; password: string }) {
    return guarded(async () => {
      const res = await signUp({
        username: input.email,
        password: input.password,
        options: { userAttributes: { email: input.email } },
      });
      return { nextStep: res.nextStep.signUpStep };
    });
  },

  confirmSignUp(input: { email: string; code: string }) {
    return guarded(async () => {
      await confirmSignUp({ username: input.email, confirmationCode: input.code });
      return {};
    });
  },

  resendSignUpCode(input: { email: string }) {
    return guarded(async () => {
      await resendSignUpCode({ username: input.email });
      return {};
    });
  },

  signOut() {
    return guarded(async () => {
      await signOut();
      return { ok: true as const };
    });
  },

  forgotPassword(input: { email: string; redirectTo?: string }) {
    return guarded(async () => {
      try {
        await resetPassword({ username: input.email });
      } catch (error) {
        // Never reveal whether the account exists.
        if ((error as { name?: string })?.name !== "UserNotFoundException") throw error;
      }
      return { ok: true as const };
    });
  },

  resetPassword(input: { email: string; code: string; newPassword: string }) {
    return guarded(async () => {
      await confirmResetPassword({
        username: input.email,
        confirmationCode: input.code,
        newPassword: input.newPassword,
      });
      return { ok: true as const };
    });
  },
};
