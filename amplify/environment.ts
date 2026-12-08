/**
 * Per-environment values read at synth time (build env in Amplify Hosting,
 * shell env in a sandbox). Pure so it can be unit-tested.
 */
type Env = Record<string, string | undefined>;

const LOCAL_ORIGIN = "http://localhost:5173";

/** The Portal origin for this deployment, without a trailing slash. */
export function portalOrigin(env: Env = process.env): string {
  const strip = (s: string) => s.replace(/\/+$/, "");
  if (env.PORTAL_ORIGIN) return strip(env.PORTAL_ORIGIN);
  const app = env.AWS_APP_ID;
  if (app && env.AWS_PULL_REQUEST_ID)
    return `https://pr-${env.AWS_PULL_REQUEST_ID}.${app}.amplifyapp.com`;
  if (app && env.AWS_BRANCH) {
    return `https://${env.AWS_BRANCH.replace(/[^A-Za-z0-9-]/g, "-")}.${app}.amplifyapp.com`;
  }
  return LOCAL_ORIGIN;
}

/** Origins allowed to call the storage bucket: this deployment, plus localhost in sandboxes. */
export function corsOrigins(env: Env = process.env): string[] {
  const origins = [portalOrigin(env)];
  const isSandbox = !env.AWS_BRANCH && !env.PORTAL_ORIGIN;
  if (isSandbox && !origins.includes(LOCAL_ORIGIN)) origins.push(LOCAL_ORIGIN);
  return origins;
}

/**
 * Cognito redirect URLs. Both land on /login: it finishes the OAuth exchange,
 * forwards signed-in users to the dashboard, and shows sign-up denials.
 */
export function authRedirectUrls(env: Env = process.env): {
  callbackUrls: string[];
  logoutUrls: string[];
} {
  const urls = corsOrigins(env).map((o) => `${o}/login`);
  return { callbackUrls: urls, logoutUrls: urls };
}

/**
 * Microsoft v2.0 issuer. Cognito validates the `iss` claim against the issuer
 * URL, so the multi-tenant `common`/`organizations` endpoints do not work; a
 * concrete tenant ID does. Defaults to the Microsoft consumer-account tenant.
 */
export const MICROSOFT_CONSUMERS_TENANT = "9188040d-6c67-4c3b-b117-d3d2e5b49f8a";
export function microsoftIssuerUrl(env: Env = process.env): string {
  return `https://login.microsoftonline.com/${env.MICROSOFT_TENANT_ID ?? MICROSOFT_CONSUMERS_TENANT}/v2.0`;
}

/** Stripe runs in test mode everywhere except the production branch. */
export function isProduction(env: Env = process.env): boolean {
  return env.AWS_BRANCH === (env.PRODUCTION_BRANCH ?? "main") && !env.AWS_PULL_REQUEST_ID;
}

/** Prefix for SSM parameters that publish table names to the auth triggers. */
export function ssmPrefix(env: Env = process.env): string {
  const slug = `${env.AWS_APP_ID ?? "local"}-${env.AWS_BRANCH ?? "sandbox"}`.replace(
    /[^A-Za-z0-9._-]/g,
    "-",
  );
  return `/trackdub/${slug}`;
}
