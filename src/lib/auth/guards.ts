import type { Session } from "./auth-service";

/**
 * Pure route-guard decisions. UX only: the API authorizes every request
 * independently, so these never replace server-side checks.
 */

/**
 * Accept only same-origin relative paths ("/jobs?x=1"). Rejects absolute
 * URLs, protocol-relative ("//evil"), backslash tricks, and control chars.
 */
export function safeRedirectTarget(target: unknown, fallback = "/dashboard"): string {
  if (typeof target !== "string" || target.length === 0 || target.length > 2048) return fallback;
  if (!target.startsWith("/") || target.startsWith("//") || target.includes("\\")) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(target)) return fallback;
  return target;
}

/** Hide admin-only navigation entries from non-admins (UX only). */
export function visibleNavigation<T extends { adminOnly?: boolean }>(
  items: readonly T[],
  isAdmin: boolean,
): T[] {
  return items.filter((item) => !item.adminOnly || isAdmin);
}

export type GuardDecision =
  | { kind: "allow" }
  | { kind: "login"; redirect: string }
  | { kind: "forbidden" };

/** Decide access for `_authenticated` routes (and `/admin` when requireAdmin). */
export function decideAccess(
  session: Session | null,
  location: { href: string },
  opts: { requireAdmin?: boolean } = {},
): GuardDecision {
  if (!session?.user) {
    return { kind: "login", redirect: safeRedirectTarget(location.href, "/dashboard") };
  }
  if (opts.requireAdmin && !session.isAdmin) return { kind: "forbidden" };
  return { kind: "allow" };
}
