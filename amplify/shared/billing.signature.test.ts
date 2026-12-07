import { createHmac } from "node:crypto";
import { describe, it, expect } from "vitest";
import { fc, runProperty } from "./testing/property";
import { verifyStripeSignature } from "./billing";

// Feature: portal-amplify-revamp, Property 20: Webhook signature verification
// **Validates: Requirements 13.6, 13.7**
const sign = (secret: string, t: number, payload: string) =>
  createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");

const secretArb = fc.string({ minLength: 1, maxLength: 40 });
const payloadArb = fc.string({ maxLength: 200 });
const tsArb = fc.integer({ min: 1_000_000_000, max: 4_000_000_000 });
const tolArb = fc.integer({ min: 0, max: 3600 });

describe("Property 20: Webhook signature verification", () => {
  it("accepts a correctly signed payload within tolerance", () => {
    runProperty(
      fc.property(secretArb, payloadArb, tsArb, tolArb, fc.integer({ min: -3600, max: 3600 }), (secret, payload, t, tol, d) => {
        const offset = Math.max(-tol, Math.min(tol, d));
        const header = `t=${t},v1=${sign(secret, t, payload)}`;
        expect(verifyStripeSignature(payload, header, secret, t + offset, tol)).toBe(true);
      }),
    );
  });

  it("rejects tampered payloads", () => {
    runProperty(
      fc.property(secretArb, payloadArb, fc.string({ minLength: 1, maxLength: 10 }), tsArb, (secret, payload, extra, t) => {
        const header = `t=${t},v1=${sign(secret, t, payload)}`;
        expect(verifyStripeSignature(payload + extra, header, secret, t, 300)).toBe(false);
      }),
    );
  });

  it("rejects a wrong secret", () => {
    runProperty(
      fc.property(secretArb, secretArb, payloadArb, tsArb, (secret, other, payload, t) => {
        fc.pre(secret !== other);
        const header = `t=${t},v1=${sign(other, t, payload)}`;
        expect(verifyStripeSignature(payload, header, secret, t, 300)).toBe(false);
      }),
    );
  });

  it("rejects stale or future timestamps beyond tolerance", () => {
    runProperty(
      fc.property(
        secretArb, payloadArb, tsArb, tolArb, fc.integer({ min: 1, max: 100000 }), fc.boolean(),
        (secret, payload, t, tol, extra, future) => {
          const header = `t=${t},v1=${sign(secret, t, payload)}`;
          const now = future ? t - tol - extra : t + tol + extra;
          expect(verifyStripeSignature(payload, header, secret, now, tol)).toBe(false);
        },
      ),
    );
  });

  it("rejects malformed headers", () => {
    runProperty(
      fc.property(secretArb, payloadArb, tsArb, fc.string({ maxLength: 60 }), (secret, payload, t, junk) => {
        const sig = sign(secret, t, payload);
        const bad = [
          "",
          junk.replace(/[=,]/g, ""),
          `v1=${sig}`,
          `t=${t}`,
          `t=${t},v1=`,
          `t=${t},v1=${sig.slice(0, 63)}`,
          `t=${t},v1=${"z".repeat(64)}`,
          `t=abc,v1=${sig}`,
          `t=-${t},v1=${sig}`,
        ];
        for (const h of bad) expect(verifyStripeSignature(payload, h, secret, t, 300)).toBe(false);
        expect(verifyStripeSignature(payload, `t=${t},v1=${sig}`, "", t, 300)).toBe(false);
      }),
    );
  });

  it("accepts when any one of several v1 signatures matches", () => {
    const t = 1_700_000_000;
    const good = sign("s", t, "p");
    expect(verifyStripeSignature("p", `t=${t},v1=${"0".repeat(64)},v1=${good}`, "s", t, 300)).toBe(true);
  });
});
