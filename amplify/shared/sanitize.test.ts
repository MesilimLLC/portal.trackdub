import { describe, expect, it } from "vitest";
import { fc, runProperty } from "./testing/property";
import { redactForLog, userSafeMessage } from "./sanitize";

const alnum = "abcdefghijklmnopqrstuvwxyz0123456789".split("");
const seg = fc.array(fc.constantFrom(...alnum), { minLength: 3, maxLength: 10 }).map((a) => a.join(""));
const text = fc
  .array(fc.constantFrom(..."abcdefghij klmnop,.".split("")), { maxLength: 30 })
  .map((a) => a.join(""));
const hex = fc
  .array(fc.constantFrom(..."0123456789abcdef".split("")), { minLength: 16, maxLength: 64 })
  .map((a) => a.join(""));
const b64 = fc
  .array(fc.constantFrom(..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-".split("")), {
    minLength: 8,
    maxLength: 40,
  })
  .map((a) => a.join(""));

const bucket = seg.map((s) => `trackdub-${s}`);
const posixPath = fc.array(seg, { minLength: 2, maxLength: 5 }).map((a) => `/${a.join("/")}/${a[0]}.ts`);
const winPath = fc.array(seg, { minLength: 1, maxLength: 4 }).map((a) => `C:\\${a.join("\\")}\\file.txt`);

/** Unsafe fragment for userSafeMessage; `leaks` are substrings that must not survive. */
const unsafe = fc.oneof(
  posixPath.map((p) => ({ raw: p, leaks: [p] })),
  winPath.map((p) => ({ raw: p, leaks: [p] })),
  fc.tuple(bucket, seg).map(([b, k]) => ({ raw: `arn:aws:s3:::${b}/${k}`, leaks: [b, `arn:aws:s3:::`] })),
  fc.tuple(bucket, seg).map(([b, k]) => ({ raw: `s3://${b}/${k}`, leaks: [b, "s3://"] })),
  bucket.map((b) => ({ raw: `bucket ${b}`, leaks: [b] })),
  fc.tuple(seg, posixPath).map(([fn, p]) => ({ raw: `at ${fn} (${p}:10:5)`, leaks: [`(${p}`, p] })),
);

describe("sanitize", () => {
  // Feature: portal-amplify-revamp, Property 14: Safe strings
  // **Validates: Requirements 7.6, 15.2**
  it("userSafeMessage strips paths, ARNs, bucket names and stack frames", () => {
    runProperty(
      fc.property(text, unsafe, text, (pre, u, post) => {
        const out = userSafeMessage(`${pre} ${u.raw} ${post}`);
        for (const leak of u.leaks) expect(out).not.toContain(leak);
      }),
    );
  });

  // Feature: portal-amplify-revamp, Property 14: Safe strings
  it("redactForLog strips signatures, bearer tokens and JWTs", () => {
    const jwt = fc.tuple(b64, b64, b64).map(([a, b, c]) => `eyJ${a}.${b}.${c}`);
    const secret = fc.oneof(
      hex.map((h) => ({ raw: `https://x.example.com/f?X-Amz-Signature=${h}`, leaks: [h] })),
      hex.map((h) => ({ raw: `https://x.example.com/f?a=1&Signature=${h}`, leaks: [h] })),
      b64.map((t) => ({ raw: `Authorization: Bearer ${t}`, leaks: [t] })),
      jwt.map((j) => ({ raw: `token ${j}`, leaks: [j] })),
    );
    runProperty(
      fc.property(text, secret, text, (pre, s, post) => {
        const out = redactForLog(`${pre} ${s.raw} ${post}`);
        for (const leak of s.leaks) expect(out).not.toContain(leak);
      }),
    );
  });
});
