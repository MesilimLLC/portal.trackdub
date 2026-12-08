import { describe, it, expect } from "vitest";
import { fc, runProperty } from "../test-utils/pbt";
import { BEARER_TOKEN, JWT, SIGNED_QUERY_PARAM, redactForLog, userSafeMessage } from "./sanitize";

const word = fc.stringMatching(/^[A-Za-z ]{0,20}$/);
const seg = fc.stringMatching(/^[a-z0-9]{1,10}$/);

const sensitive = fc.oneof(
  fc.tuple(seg, seg, seg).map(([a, b, c]) => `/home/${a}/${b}/${c}.py`),
  fc.tuple(seg, seg).map(([a, b]) => `C:\\Users\\${a}\\${b}.log`),
  fc.tuple(seg, seg).map(([a, b]) => `arn:aws:s3:::${a}/${b}`),
  fc.tuple(seg, seg).map(([a, b]) => `arn:aws:iam::123456789012:role/${a}-${b}`),
  seg.map((b) => `s3://trackdub-${b}/runs/x/input.mp4`),
  seg.map((b) => `trackdub-${b}.s3.us-east-1.amazonaws.com/key`),
  seg.map((b) => `bucket trackdub-${b}`),
  fc.tuple(seg, seg).map(([a, b]) => `    at ${a} (/app/${b}.js:10:5)`),
);

describe("Feature: portal-amplify-revamp, Property 14: Safe strings", () => {
  it("userSafeMessage removes paths, ARNs, bucket names and stack frames", () => {
    runProperty(
      fc.property(word, sensitive, word, (pre, token, post) => {
        const out = userSafeMessage(`${pre} ${token}\n${post}`);
        for (const needle of token.split(/[\s]+/).filter((t) => /[/\\:]/.test(t))) {
          expect(out).not.toContain(needle);
        }
        expect(out).not.toMatch(/arn:/i);
        expect(out).not.toMatch(/s3:\/\//i);
        expect(out).not.toMatch(/amazonaws\.com/i);
        expect(out).not.toMatch(/^\s*at\s/m);
        expect(out).not.toMatch(/[A-Za-z]:\\/);
        expect(out).not.toMatch(/\/[\w.-]+\/[\w.-]+/);
        expect(out.length).toBeGreaterThan(0);
        expect(out.length).toBeLessThanOrEqual(300);
      }),
    );
  });

  it("userSafeMessage never leaks on arbitrary input", () => {
    runProperty(
      fc.property(fc.string({ maxLength: 200 }), (raw) => {
        const out = userSafeMessage(raw);
        expect(out).not.toMatch(/arn:[a-z0-9-]*:/i);
        expect(out).not.toMatch(/\b[a-z][a-z0-9+.-]*:\/\//i);
        expect(out.length).toBeGreaterThan(0);
      }),
    );
  });

  it("redactForLog removes presigned signatures, bearer tokens and JWTs", () => {
    const b64 = fc.stringMatching(/^[A-Za-z0-9_-]{4,30}$/);
    const hex = fc.stringMatching(/^[0-9a-f]{16,64}$/);
    runProperty(
      fc.property(word, hex, b64, b64, b64, b64, (pre, sig, tokA, jwtA, jwtB, jwtC) => {
        const jwt = `eyJ${jwtA}.${jwtB}.${jwtC}`;
        const raw = `${pre} https://b.s3.amazonaws.com/k?X-Amz-Algorithm=AWS4&X-Amz-Signature=${sig} Authorization: Bearer ${tokA} token=${jwt}`;
        const out = redactForLog(raw);
        expect(out).not.toContain(sig);
        expect(out).not.toContain(jwt);
        expect(out).not.toContain(tokA);
        expect(out.match(SIGNED_QUERY_PARAM)).toBeNull();
        expect(out.match(JWT)).toBeNull();
        expect(out.replace(/Bearer \[redacted\]/g, "").match(BEARER_TOKEN)).toBeNull();
      }),
    );
  });
});
