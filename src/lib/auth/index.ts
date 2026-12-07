export { authClient } from "./auth-client";
export {
  authService,
  ADMIN_GROUP,
  SessionTransientError,
  type Session,
  type SessionUser,
  type SocialProvider,
} from "./auth-service";
export {
  mapAuthError,
  parseSignupDenied,
  INVALID_CREDENTIALS_MESSAGE,
  type MappedAuthError,
  type SignupDeniedReason,
} from "./auth-errors";
export {
  MIN_PASSWORD_LENGTH,
  PASSWORD_TOO_SHORT_MESSAGE,
  authFailureMessage,
  signupDeniedMessage,
  socialDenialMessage,
} from "./auth-messages";
export {
  ensureSession,
  getSessionStatus,
  invalidateSession,
  setSession,
  onUnauthorized,
  notifyUnauthorized,
} from "./ensure-session";
export { getAccessToken } from "./access-token";
export { decideAccess, safeRedirectTarget, visibleNavigation, type GuardDecision } from "./guards";
export { AuthProvider, useAuth } from "./use-auth";
