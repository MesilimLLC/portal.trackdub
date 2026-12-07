import createClient, { type Middleware } from "openapi-fetch";
import type { paths } from "./schema";
import { API_BASE_URL } from "@/lib/config";
import { getAccessToken } from "@/lib/auth/access-token";
import { notifyUnauthorized } from "@/lib/auth/ensure-session";
import { AccessDeniedError } from "./access-denied";

/**
 * Legacy_API client for the Trackdub Worker at `api.trackdub.com`.
 *
 * Scope: ADMIN endpoints only (`/api/users`, `/api/licenses`, `/api/keys`).
 * Customer job flow uses Amplify Data, not this client.
 *
 * Auth: every request carries `Authorization: Bearer <Cognito access token>`.
 * Better Auth cookies are not sent. 401/403 responses throw a generic
 * `AccessDeniedError` with no server detail.
 */
export const legacyAuthMiddleware: Middleware = {
  async onRequest({ request }) {
    const token = await getAccessToken();
    if (token) request.headers.set("Authorization", `Bearer ${token}`);
    return request;
  },
  async onResponse({ response }) {
    if (response.status === 401 || response.status === 403) {
      if (response.status === 401) notifyUnauthorized();
      throw new AccessDeniedError(response.status);
    }
    return response;
  },
};

const client = createClient<paths>({
  baseUrl: API_BASE_URL,
  credentials: "omit",
});

client.use(legacyAuthMiddleware);

export const adminApi = client;

/** @deprecated Retained for legacy customer hooks being removed; use `adminApi` for admin routes. */
export const api = client;
