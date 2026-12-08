const FALLBACK = "The job could not be completed.";
const MAX_LEN = 300;

/** Repeat until no replacement changes the string (replacements can join text). */
function stable(input: string, step: (s: string) => string): string {
  let cur = input;
  for (let i = 0; i < 8; i++) {
    const next = step(cur);
    if (next === cur) return next;
    cur = next;
  }
  return cur;
}

// ── user-facing ──────────────────────────────────────────────────────────────
const STACK_FRAME = /^[ \t]*at\s.*$/gim;
const URL_LIKE = /\b[a-z][a-z0-9+.-]*:\/\/\S*/gi;
const ARN = /\barn:[a-z0-9-]*:\S*/gi;
const BUCKET_HOST = /\b[a-z0-9][a-z0-9.-]*\.s3[a-z0-9.-]*\.amazonaws\.com\S*/gi;
const BUCKET_NAMED = /\bbucket\b[\s:='"]*[a-z0-9][a-z0-9._-]{2,62}/gi;
const WIN_PATH = /[a-z]:\\\S*/gi;
const UNIX_PATH = /(?:^|[\s("'=:])(?:\.{0,2}\/)?[\w.@~-]+(?:\/[\w.@~-]+)+\/?/g;
const ABS_PATH = /(?:^|[\s("'=:])\/[\w.@~-]+/g;

/** Strips paths, ARNs, bucket names, URLs and stack frames from worker text. */
export function userSafeMessage(raw: string): string {
  const cleaned = stable(raw, (s) =>
    s
      .replace(STACK_FRAME, " ")
      .replace(URL_LIKE, " ")
      .replace(ARN, " ")
      .replace(BUCKET_HOST, " ")
      .replace(BUCKET_NAMED, " ")
      .replace(WIN_PATH, " ")
      .replace(UNIX_PATH, " ")
      .replace(ABS_PATH, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  if (!cleaned) return FALLBACK;
  return cleaned.length > MAX_LEN ? `${cleaned.slice(0, MAX_LEN - 1).trimEnd()}…` : cleaned;
}

// ── log redaction ────────────────────────────────────────────────────────────
export const SIGNED_QUERY_PARAM =
  /[?&]?\b(?:X-Amz-[A-Za-z-]+|Signature|AWSAccessKeyId|Key-Pair-Id|Policy|sig)=[^&\s"'<>]*/gi;
export const BEARER_TOKEN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
export const JWT = /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*/g;

/** Removes presigned query strings, bearer tokens and JWTs before logging. */
export function redactForLog(raw: string): string {
  return stable(raw, (s) =>
    s
      .replace(SIGNED_QUERY_PARAM, "[redacted]")
      .replace(BEARER_TOKEN, "Bearer [redacted]")
      .replace(JWT, "[redacted-jwt]"),
  );
}
