/**
 * Pure checks used by the CI smoke run (scripts/ci/amplify-smoke.ts). They work
 * on synthesized CloudFormation templates and on source text, so they can be
 * unit-tested without AWS.
 */
type Json = Record<string, unknown>;
export type Template = { Resources?: Record<string, { Type: string; Properties?: Json }> };

const asArray = <T>(v: T | T[] | undefined): T[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

function policyDocuments(props: Json | undefined): Array<{ Statement?: unknown }> {
  if (!props) return [];
  const docs: Array<{ Statement?: unknown }> = [];
  if (props.PolicyDocument) docs.push(props.PolicyDocument as { Statement?: unknown });
  if (Array.isArray(props.Policies)) {
    for (const p of props.Policies as Array<{ PolicyDocument?: { Statement?: unknown } }>) {
      if (p.PolicyDocument) docs.push(p.PolicyDocument);
    }
  }
  return docs;
}

/** Allow statements whose Resource is `*`. Application policies must name resources. */
export function findWildcardAllows(templates: Record<string, Template>): string[] {
  const hits: string[] = [];
  for (const [file, t] of Object.entries(templates)) {
    for (const [id, r] of Object.entries(t.Resources ?? {})) {
      for (const doc of policyDocuments(r.Properties)) {
        for (const s of asArray(doc.Statement as Json | Json[] | undefined)) {
          if (s.Effect !== "Allow") continue;
          if (asArray(s.Resource as string | string[] | undefined).includes("*")) {
            hits.push(`${file}: ${id} allows ${JSON.stringify(s.Action)} on *`);
          }
        }
      }
    }
  }
  return hits;
}

/** Identity pools must not allow unauthenticated (guest) identities. */
export function findGuestAccess(templates: Record<string, Template>): string[] {
  const hits: string[] = [];
  for (const [file, t] of Object.entries(templates)) {
    for (const [id, r] of Object.entries(t.Resources ?? {})) {
      if (
        r.Type === "AWS::Cognito::IdentityPool" &&
        r.Properties?.AllowUnauthenticatedIdentities !== false
      ) {
        hits.push(`${file}: ${id} allows unauthenticated identities`);
      }
    }
  }
  return hits;
}

/** Only the Stripe webhook may have an unauthenticated function URL. */
export function findOpenFunctionUrls(templates: Record<string, Template>): string[] {
  const open: string[] = [];
  for (const [file, t] of Object.entries(templates)) {
    for (const [id, r] of Object.entries(t.Resources ?? {})) {
      if (r.Type === "AWS::Lambda::Url" && r.Properties?.AuthType === "NONE")
        open.push(`${file}: ${id}`);
    }
  }
  return open.length <= 1
    ? []
    : open.map((o) => `${o}: more than one unauthenticated function URL`);
}

export function findPublicBuckets(templates: Record<string, Template>): string[] {
  const hits: string[] = [];
  for (const [file, t] of Object.entries(templates)) {
    for (const [id, r] of Object.entries(t.Resources ?? {})) {
      if (r.Type !== "AWS::S3::Bucket") continue;
      const block = r.Properties?.PublicAccessBlockConfiguration as
        | Record<string, boolean>
        | undefined;
      const ok =
        block &&
        block.BlockPublicAcls &&
        block.BlockPublicPolicy &&
        block.IgnorePublicAcls &&
        block.RestrictPublicBuckets;
      if (!ok) hits.push(`${file}: ${id} does not block public access`);
    }
  }
  return hits;
}

const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ["Stripe live key", /\b(?:sk|rk)_live_[A-Za-z0-9]{10,}/],
  ["Stripe test key", /\b(?:sk|rk)_test_[A-Za-z0-9]{10,}/],
  ["Stripe webhook secret", /\bwhsec_[A-Za-z0-9]{10,}/],
  ["AWS access key id", /\bAKIA[0-9A-Z]{16}\b/],
  ["private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

export function findSecrets(files: Record<string, string>): string[] {
  const hits: string[] = [];
  for (const [file, text] of Object.entries(files)) {
    for (const [label, re] of SECRET_PATTERNS)
      if (re.test(text)) hits.push(`${file}: looks like a ${label}`);
  }
  return hits;
}

/** The customer flow must not use Better Auth or the legacy /api/dubs job endpoints. */
export function findLegacyCustomerFlow(files: Record<string, string>): string[] {
  const hits: string[] = [];
  const patterns: Array<[string, RegExp]> = [
    ["Better Auth endpoint", /\/api\/auth\//],
    ["better-auth import", /better-auth/i],
    ["legacy job endpoint", /\/api\/dubs/],
    ["cookie session credentials", /credentials:\s*["']include["']/],
  ];
  for (const [file, text] of Object.entries(files)) {
    for (const [label, re] of patterns) if (re.test(text)) hits.push(`${file}: uses ${label}`);
  }
  return hits;
}

export function gitignoreCoversOutputs(gitignore: string): boolean {
  return gitignore.split(/\r?\n/).some((l) => /^\/?amplify_outputs/.test(l.trim()));
}
