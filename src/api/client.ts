import createClient from "openapi-fetch";
import type { paths } from "./schema";
import { API_BASE_URL } from "@/lib/config";
import { AccessDeniedError, isAccessDenied, legacyHeaders } from "./legacy/fetch";

/**
 * Type-safe client for the Legacy_API at `api.trackdub.com` (admin screens).
 *
 * Auth: `Authorization: Bearer <Cognito access token>`, verified by the
 * Legacy_API independently of the Portal's route guards. No cookies are sent.
 * A 401/403 becomes a fixed access-denied error with no server detail.
 */
const client = createClient<paths>({ baseUrl: API_BASE_URL });

client.use({
  async onRequest({ request }) {
    const headers = await legacyHeaders(request.headers);
    headers.forEach((value, key) => request.headers.set(key, value));
    return request;
  },
  async onResponse({ response }) {
    if (isAccessDenied(response.status)) throw new AccessDeniedError();
    return response;
  },
});

export const api = client;
