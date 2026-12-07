import { defineAuth, secret } from '@aws-amplify/backend';
import { postConfirmation } from './post-confirmation/resource';
import { preSignUp } from './pre-sign-up/resource';

// Portal origins allowed to receive the OAuth redirect. Preview deployments
// use the Amplify-generated branch domains and are added per environment.
const callbackUrls = [
  'http://localhost:3000/',
  'http://localhost:5173/',
  'https://portal.trackdub.com/',
];
const logoutUrls = callbackUrls;

/**
 * Microsoft sign-in has no dedicated defineAuth entry, so it uses the generic
 * OIDC provider. The issuer must be a tenant-specific URL that Cognito can
 * resolve through OIDC discovery. See ./MICROSOFT.md for the check and the
 * CDK fallback. Credentials come from secrets only.
 */
const MICROSOFT_ISSUER_URL = 'https://login.microsoftonline.com/common/v2.0';

export const auth = defineAuth({
  loginWith: {
    email: true,
    externalProviders: {
      google: {
        clientId: secret('GOOGLE_CLIENT_ID'),
        clientSecret: secret('GOOGLE_CLIENT_SECRET'),
        scopes: ['email', 'profile', 'openid'],
      },
      signInWithApple: {
        clientId: secret('APPLE_CLIENT_ID'),
        keyId: secret('APPLE_KEY_ID'),
        privateKey: secret('APPLE_PRIVATE_KEY'),
        teamId: secret('APPLE_TEAM_ID'),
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
  triggers: { preSignUp, postConfirmation },
});
