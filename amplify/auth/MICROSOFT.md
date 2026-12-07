# Microsoft sign-in

`defineAuth` has no Microsoft provider, so `resource.ts` registers Microsoft through the generic `oidc` entry named `Microsoft`.

## Issuer check

Cognito OIDC discovery fetches `{issuerUrl}/.well-known/openid-configuration` and requires the `issuer` value in that document to equal `issuerUrl` exactly. For the multi-tenant `https://login.microsoftonline.com/common/v2.0` endpoint, the discovery document's `issuer` contains the placeholder `{tenantid}`, and ID tokens carry the signing user's real tenant ID. Cognito may therefore reject the `common` issuer at deploy time or at token validation.

Before the first production deploy, in a sandbox:

1. Deploy with `https://login.microsoftonline.com/common/v2.0` and sign in with a work account and a personal Microsoft account.
2. If the identity provider fails to create or sign-in fails with an issuer or token validation error, switch to a tenant-specific issuer: `https://login.microsoftonline.com/<tenant-id>/v2.0`. This limits sign-in to that tenant (or to personal accounts with tenant `9188040d-6c67-4c5b-b112-36a304b66dad`).

## Fallback: CDK `CfnUserPoolIdentityProvider`

If a tenant-specific OIDC issuer does not meet the need (for example both work and personal accounts are required), remove the `oidc` entry and create the provider in `backend.ts` with explicit endpoints, which skips discovery:

```ts
import { CfnUserPoolIdentityProvider } from 'aws-cdk-lib/aws-cognito';

const { cfnUserPool } = backend.auth.resources.cfnResources;
new CfnUserPoolIdentityProvider(backend.auth.stack, 'MicrosoftIdp', {
  userPoolId: cfnUserPool.ref,
  providerName: 'Microsoft',
  providerType: 'OIDC',
  providerDetails: {
    client_id: process.env.MICROSOFT_CLIENT_ID, // read via secret() resolution in the stack
    client_secret: '<secret>',
    oidc_issuer: 'https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0',
    authorize_scopes: 'openid email profile',
    attributes_request_method: 'GET',
    authorize_url: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token_url: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    attributes_url: 'https://graph.microsoft.com/oidc/userinfo',
    jwks_uri: 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
  },
  attributeMapping: { email: 'email', username: 'sub' },
});
```

Pass the client ID and secret from `secret()` values (for example `backend.auth.resources.userPool`-scoped `SecretValue` via `secret('MICROSOFT_CLIENT_ID')` resolved with `.unsafeUnwrap()` only inside the stack), never as literals. The provider must also be added to the user pool client's supported identity providers and depend on the user pool.
