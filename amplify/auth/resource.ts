import { defineAuth, secret } from "@aws-amplify/backend";
import { authRedirectUrls, microsoftIssuerUrl } from "../environment";
import { postConfirmation } from "./post-confirmation/resource";
import { preSignUp } from "./pre-sign-up/resource";

const { callbackUrls, logoutUrls } = authRedirectUrls();

/**
 * Sign-in methods: email + password, Google, Apple, and Microsoft through
 * Cognito's generic OIDC entry (Amplify has no first-class Microsoft provider).
 *
 * Microsoft: Cognito checks the ID token `iss` against `issuerUrl`, so the
 * multi-tenant `common` endpoint does not work; a concrete tenant does. See
 * `microsoftIssuerUrl` and docs/amplify-backend.md. If Cognito rejects the
 * issuer in your tenant, replace this entry with a `CfnUserPoolIdentityProvider`
 * override in backend.ts.
 */
export const auth = defineAuth({
  loginWith: {
    email: true,
    externalProviders: {
      google: {
        clientId: secret("GOOGLE_CLIENT_ID"),
        clientSecret: secret("GOOGLE_CLIENT_SECRET"),
        scopes: ["email", "profile", "openid"],
        attributeMapping: { email: "email", emailVerified: "email_verified" },
      },
      signInWithApple: {
        clientId: secret("APPLE_CLIENT_ID"),
        keyId: secret("APPLE_KEY_ID"),
        privateKey: secret("APPLE_PRIVATE_KEY"),
        teamId: secret("APPLE_TEAM_ID"),
        scopes: ["email", "name"],
        attributeMapping: { email: "email", emailVerified: "email_verified" },
      },
      oidc: [
        {
          name: "Microsoft",
          clientId: secret("MICROSOFT_CLIENT_ID"),
          clientSecret: secret("MICROSOFT_CLIENT_SECRET"),
          issuerUrl: microsoftIssuerUrl(),
          scopes: ["openid", "email", "profile"],
          attributeMapping: { email: "email" },
        },
      ],
      scopes: ["OPENID", "EMAIL", "PROFILE"],
      callbackUrls,
      logoutUrls,
    },
  },
  groups: ["admin"],
  triggers: { preSignUp, postConfirmation },
  access: (allow) => [allow.resource(preSignUp).to(["listUsers"])],
});
