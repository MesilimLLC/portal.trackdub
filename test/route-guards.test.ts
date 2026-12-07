import { describe, expect, it } from "vitest";
import {
  decideAccess,
  safeRedirectTarget,
  visibleNavigation,
} from "../src/lib/auth/guards";
import type { Session } from "../src/lib/auth/auth-service";

function session(isAdmin: boolean): Session {
  return {
    user: { id: "u1", email: "a@b.co" },
    groups: isAdmin ? ["admin"] : [],
    isAdmin,
  } as unknown as Session;
}

describe("decideAccess", () => {
  it("redirects unauthenticated visitors to login preserving the target", () => {
    expect(decideAccess(null, { href: "/jobs?x=1" })).toEqual({
      kind: "login",
      redirect: "/jobs?x=1",
    });
  });

  it("drops unsafe redirect targets", () => {
    expect(decideAccess(null, { href: "//evil.example" })).toEqual({
      kind: "login",
      redirect: "/dashboard",
    });
  });

  it("allows signed-in users on normal routes", () => {
    expect(decideAccess(session(false), { href: "/jobs" })).toEqual({ kind: "allow" });
  });

  it("forbids non-admins on admin routes and allows admins", () => {
    expect(decideAccess(session(false), { href: "/admin" }, { requireAdmin: true })).toEqual({
      kind: "forbidden",
    });
    expect(decideAccess(session(true), { href: "/admin" }, { requireAdmin: true })).toEqual({
      kind: "allow",
    });
  });
});

describe("safeRedirectTarget", () => {
  it.each(["https://evil.com", "//evil.com", "/\\evil", "javascript:alert(1)", "", undefined])(
    "rejects %s",
    (v) => expect(safeRedirectTarget(v)).toBe("/dashboard"),
  );
  it("accepts relative paths", () => {
    expect(safeRedirectTarget("/jobs/new?a=b")).toBe("/jobs/new?a=b");
  });
});

describe("visibleNavigation", () => {
  const items = [{ name: "Jobs" }, { name: "Admin", adminOnly: true }];
  it("hides admin entries from non-admins", () => {
    expect(visibleNavigation(items, false).map((i) => i.name)).toEqual(["Jobs"]);
  });
  it("shows admin entries to admins", () => {
    expect(visibleNavigation(items, true).map((i) => i.name)).toEqual(["Jobs", "Admin"]);
  });
});
