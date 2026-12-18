import { defineAuth, secret } from '@aws-amplify/backend';
import { postAuthentication } from './post-authentication/resource';
import { postConfirmation } from './post-confirmation/resource';
import { preSignUp } from './pre-sign-up/resource';

// Portal origins allowed to receive the OAuth redirect. Preview/branch
// deployments add their own origins through PORTAL_CALLBACK_URLS
// (comma-separated), so social sign-in is not rejected for an invalid redirect.
const baseCallbackUrls = [
  'http://localhost:3000/',
  'http://localhost:5173/',
  'https://portal.trackdub.com/',
];
const extraCallbackUrls = (process.env.PORTAL_CALLBACK_URLS ?? '')
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean);
const callbackUrls = [...new Set([...baseCallbackUrls, ...extraCallbackUrls])];
const logoutUrls = callbackUrls;

/**
 * Microsoft sign-in has no dedicated defineAuth entry, so it uses the generic
 * OIDC provider. The issuer must be a tenant-specific URL that Cognito can
 * resolve through OIDC discovery. See ./MICROSOFT.md for the check and the
 * CDK fallback. Credentials come from secrets only.
 */
// `common` (multi-tenant) leaves a `{tenantid}` placeholder in the discovery
// document, which Cognito's exact issuer check can reject. Set
// MICROSOFT_TENANT_ID to pin a tenant-specific issuer for production.
const MICROSOFT_TENANT_ID = process.env.MICROSOFT_TENANT_ID?.trim();
const MICROSOFT_ISSUER_URL = MICROSOFT_TENANT_ID
  ? `https://login.microsoftonline.com/${MICROSOFT_TENANT_ID}/v2.0`
  : 'https://login.microsoftonline.com/common/v2.0';

export const auth = defineAuth({
  loginWith: {
    email: true,
    externalProviders: {
      google: {
        clientId: secret('GOOGLE_CLIENT_ID'),
        clientSecret: secret('GOOGLE_CLIENT_SECRET'),
        scopes: ['email', 'profile', 'openid'],
      },
      oidc: [
        {
          name: 'Microsoft',
          clientId: secret('MICROSOFT_CLIENT_ID'),
          clientSecret: secret('MICROSOFT_CLIENT_SECRET'),
          issuerUrl: MICROSOFT_ISSUER_URL,
          scopes: ['openid', 'email', 'profile'],
        },
      ],
      scopes: ['EMAIL', 'OPENID', 'PROFILE'],
      callbackUrls,
      logoutUrls,
    },
  },
  groups: ['admin'],
  triggers: { preSignUp, postConfirmation, postAuthentication },
});
