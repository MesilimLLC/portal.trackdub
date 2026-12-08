import { describe, expect, it } from "vitest";
import {
  findGuestAccess,
  findLegacyCustomerFlow,
  findOpenFunctionUrls,
  findPublicBuckets,
  findSecrets,
  findWildcardAllows,
  gitignoreCoversOutputs,
  type Template,
} from "../scripts/ci/amplify-checks";

const policy = (statement: unknown): Template => ({
  Resources: {
    P: { Type: "AWS::IAM::Policy", Properties: { PolicyDocument: { Statement: statement } } },
  },
});

describe("CI smoke checks", () => {
  it("flags Allow statements on * but not named resources or Deny", () => {
    expect(
      findWildcardAllows({ a: policy([{ Effect: "Allow", Action: "s3:*", Resource: "*" }]) }),
    ).toHaveLength(1);
    expect(
      findWildcardAllows({
        a: policy({ Effect: "Allow", Action: "x", Resource: ["arn:aws:sqs:r:1:q", "*"] }),
      }),
    ).toHaveLength(1);
    expect(
      findWildcardAllows({
        a: policy([{ Effect: "Allow", Action: "x", Resource: "arn:aws:sqs:r:1:q" }]),
      }),
    ).toEqual([]);
    expect(
      findWildcardAllows({ a: policy([{ Effect: "Deny", Action: "*", Resource: "*" }]) }),
    ).toEqual([]);
  });

  it("flags identity pools that allow guests", () => {
    const pool = (v: boolean | undefined): Template => ({
      Resources: {
        Pool: {
          Type: "AWS::Cognito::IdentityPool",
          Properties: { AllowUnauthenticatedIdentities: v },
        },
      },
    });
    expect(findGuestAccess({ a: pool(true) })).toHaveLength(1);
    expect(findGuestAccess({ a: pool(undefined) })).toHaveLength(1);
    expect(findGuestAccess({ a: pool(false) })).toEqual([]);
  });

  it("allows exactly one unauthenticated function URL", () => {
    const url = (id: string): Template["Resources"] => ({
      [id]: { Type: "AWS::Lambda::Url", Properties: { AuthType: "NONE" } },
    });
    expect(findOpenFunctionUrls({ a: { Resources: url("One") } })).toEqual([]);
    expect(
      findOpenFunctionUrls({ a: { Resources: { ...url("One"), ...url("Two") } } }),
    ).toHaveLength(2);
  });

  it("flags buckets without a full public access block", () => {
    const bucket = (block?: Record<string, boolean>): Template => ({
      Resources: {
        B: {
          Type: "AWS::S3::Bucket",
          Properties: block ? { PublicAccessBlockConfiguration: block } : {},
        },
      },
    });
    const all = {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    };
    expect(findPublicBuckets({ a: bucket(all) })).toEqual([]);
    expect(findPublicBuckets({ a: bucket({ ...all, RestrictPublicBuckets: false }) })).toHaveLength(
      1,
    );
    expect(findPublicBuckets({ a: bucket() })).toHaveLength(1);
  });

  it("finds secrets in source but not placeholders", () => {
    expect(findSecrets({ "a.ts": 'const k = "sk_live_abcdefghijklmnop";' })).toHaveLength(1);
    expect(findSecrets({ "a.ts": "whsec_ABCDEFGHIJKLMNOP" })).toHaveLength(1);
    expect(findSecrets({ "a.ts": "AKIAABCDEFGHIJKLMNOP" })).toHaveLength(1);
    expect(findSecrets({ "a.ts": "-----BEGIN RSA PRIVATE KEY-----" })).toHaveLength(1);
    expect(findSecrets({ "a.ts": 'secret("STRIPE_SECRET_KEY"); const x = "whsec_test";' })).toEqual(
      [],
    );
  });

  it("finds Better Auth and legacy job calls in the customer flow", () => {
    expect(findLegacyCustomerFlow({ "a.ts": 'fetch("/api/auth/session")' })).toHaveLength(1);
    expect(findLegacyCustomerFlow({ "a.ts": 'fetch("/api/dubs/")' })).toHaveLength(1);
    expect(findLegacyCustomerFlow({ "a.ts": 'fetch(u, { credentials: "include" })' })).toHaveLength(
      1,
    );
    expect(
      findLegacyCustomerFlow({ "a.ts": 'import { x } from "better-auth/client"' }),
    ).toHaveLength(1);
    expect(findLegacyCustomerFlow({ "a.ts": 'legacyFetch("/api/users")' })).toEqual([]);
  });

  it("requires amplify_outputs.json to be ignored", () => {
    expect(gitignoreCoversOutputs("node_modules\namplify_outputs*\n")).toBe(true);
    expect(gitignoreCoversOutputs("node_modules\n")).toBe(false);
  });
});
