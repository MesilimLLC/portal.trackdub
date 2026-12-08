import { describe, expect, it } from "vitest";
import {
  authRedirectUrls,
  corsOrigins,
  isProduction,
  microsoftIssuerUrl,
  portalOrigin,
  ssmPrefix,
} from "./environment";

describe("environment helpers", () => {
  it("defaults to localhost for sandboxes and adds it to the redirect URLs", () => {
    expect(portalOrigin({})).toBe("http://localhost:5173");
    expect(authRedirectUrls({}).callbackUrls).toEqual(["http://localhost:5173/login"]);
  });
  it("uses a per-PR preview origin", () => {
    const env = { AWS_APP_ID: "d123", AWS_BRANCH: "pr-7", AWS_PULL_REQUEST_ID: "7" };
    expect(portalOrigin(env)).toBe("https://pr-7.d123.amplifyapp.com");
    expect(authRedirectUrls(env).logoutUrls).toEqual(["https://pr-7.d123.amplifyapp.com/login"]);
  });
  it("limits CORS to the environment origin (localhost only in sandboxes)", () => {
    expect(corsOrigins({})).toEqual(["http://localhost:5173"]);
    expect(corsOrigins({ AWS_APP_ID: "d1", AWS_BRANCH: "main" })).toEqual([
      "https://main.d1.amplifyapp.com",
    ]);
  });
  it("prefers an explicit origin and strips the trailing slash", () => {
    expect(portalOrigin({ PORTAL_ORIGIN: "https://portal.trackdub.com/" })).toBe(
      "https://portal.trackdub.com",
    );
  });
  it("uses a concrete Microsoft tenant issuer", () => {
    expect(microsoftIssuerUrl({})).toMatch(
      /^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/,
    );
    expect(microsoftIssuerUrl({ MICROSOFT_TENANT_ID: "abc" })).toContain("/abc/v2.0");
  });
  it("detects production only on the production branch", () => {
    expect(isProduction({ AWS_BRANCH: "main" })).toBe(true);
    expect(isProduction({ AWS_BRANCH: "main", AWS_PULL_REQUEST_ID: "3" })).toBe(false);
    expect(isProduction({})).toBe(false);
  });
  it("namespaces SSM parameters per app and branch", () => {
    expect(ssmPrefix({ AWS_APP_ID: "d1", AWS_BRANCH: "main" })).toBe("/trackdub/d1-main");
  });
});
