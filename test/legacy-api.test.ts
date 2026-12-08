import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/auth/auth-service", () => ({
  authService: { getAccessToken: vi.fn().mockResolvedValue("cognito.access.token") },
}));

import {
  ACCESS_DENIED_MESSAGE,
  AccessDeniedError,
  LegacyApiError,
  legacyFetch,
  parseList,
} from "../src/api/legacy/fetch";

const respond = (status: number, body: unknown = {}) =>
  vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe("Legacy_API client", () => {
  it("sends the Cognito access token as a Bearer token and no cookies", async () => {
    const fetchMock = respond(200, { items: [{ id: "1" }] });
    vi.stubGlobal("fetch", fetchMock);
    const out = await legacyFetch<{ items: unknown[] }>("/api/users");
    expect(out.items).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/api\/users$/);
    expect((init.headers as Headers).get("Authorization")).toBe("Bearer cognito.access.token");
    expect(init.credentials).toBeUndefined();
  });

  it.each([401, 403])(
    "maps %i to a fixed access-denied error without server detail",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        respond(status, { error: { message: "stack trace /srv/app.js secret-detail" } }),
      );
      const err = await legacyFetch("/api/licenses").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AccessDeniedError);
      expect((err as Error).message).toBe(ACCESS_DENIED_MESSAGE);
      expect(JSON.stringify(err)).not.toContain("secret-detail");
    },
  );

  it("reports other failures without echoing the response", async () => {
    vi.stubGlobal("fetch", respond(500, { error: { message: "db password leaked" } }));
    const err = await legacyFetch("/api/keys", { errorMessage: "Failed to load keys" }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(LegacyApiError);
    expect((err as Error).message).toBe("Failed to load keys (500).");
  });

  it("reports network failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(legacyFetch("/api/users")).rejects.toMatchObject({ status: 0 });
  });

  it("accepts a bare array or an items envelope", () => {
    expect(parseList([{ a: 1 }])).toHaveLength(1);
    expect(parseList({ items: [{ a: 1 }, { a: 2 }] })).toHaveLength(2);
    expect(parseList({ nope: true })).toEqual([]);
    expect(parseList(null)).toEqual([]);
  });
});
