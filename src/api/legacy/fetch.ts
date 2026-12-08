import { API_BASE_URL } from "@/lib/config";
import { authService } from "@/lib/auth/auth-service";

/**
 * Legacy_API access (api.trackdub.com): admin screens only.
 *
 * Requests carry the Cognito access token as a Bearer token. The Legacy_API
 * verifies the token (signature, issuer, client, `admin` group) on its own, so
 * the Portal's route guards are never the only check.
 */
export const ACCESS_DENIED_MESSAGE = "You do not have access to this area.";

export class AccessDeniedError extends Error {
  constructor() {
    // Fixed text: nothing from the server response is exposed (Requirement 10.4).
    super(ACCESS_DENIED_MESSAGE);
    this.name = "AccessDeniedError";
  }
}

export class LegacyApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "LegacyApiError";
  }
}

export function isAccessDenied(status: number): boolean {
  return status === 401 || status === 403;
}

export async function legacyHeaders(extra?: HeadersInit): Promise<Headers> {
  const headers = new Headers(extra);
  headers.set("Accept", "application/json");
  const token = await authService.getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return headers;
}

export async function legacyFetch<T>(
  path: string,
  init: RequestInit & { errorMessage?: string } = {},
): Promise<T> {
  const { errorMessage = "Request failed", ...rest } = init;
  const headers = await legacyHeaders(rest.headers);
  if (rest.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { ...rest, headers });
  } catch {
    throw new LegacyApiError("Network error. Check your connection and retry.", 0);
  }
  if (isAccessDenied(res.status)) throw new AccessDeniedError();
  if (!res.ok) throw new LegacyApiError(`${errorMessage} (${res.status}).`, res.status);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Accepts `[...]` or `{ items: [...] }`. */
export function parseList<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  const items = (raw as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? (items as T[]) : [];
}
