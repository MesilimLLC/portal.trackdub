# Amplify backend

The Portal's sign-in, jobs, uploads, invitations and (disabled) billing run on an AWS Amplify Gen2
backend defined in `amplify/`. Admin screens for users, licenses and keys still call
`api.trackdub.com` with the Cognito access token as a Bearer token.

## Layout

| Path | Purpose |
| --- | --- |
| `amplify/backend.ts` | Combines resources; IAM grants, hardening, seed, alarms |
| `amplify/shared/` | Pure rule modules (sign-up, invitations, job state machine, admission, catalog, sanitizing, Stripe). No AWS imports. Used by Lambdas and the Portal. |
| `amplify/functions/*/core.ts` | Handler logic behind ports (`JobStore`, `JobQueuePort`, ...). Tested with in-memory fakes. |
| `amplify/functions/*/handler.ts` | Thin AWS wiring (DynamoDB, S3, SQS, SES, Stripe) |
| `amplify/functions/_lib/aws.ts` | The only code that touches the SnapSoft queue and cancel signal |
| `amplify/auth/` | Cognito, pre-sign-up and post-confirmation triggers |
| `amplify/seed/` | Launch rows written once at environment creation |

## Local development

```bash
bun install
npx ampx sandbox            # deploys an isolated backend, writes amplify_outputs.json (git-ignored)
bun run dev
```

Without `amplify_outputs.json` the Portal builds and runs, and shows "backend not configured".

## Secrets (Amplify secrets, never source)

Set with `npx ampx sandbox secret set NAME` or in the Amplify console per branch:

`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APPLE_CLIENT_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`,
`APPLE_TEAM_ID`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`.

Stripe keys must be test-mode keys on every branch except production (`STRIPE_LIVE_ALLOWED` is only
`true` on `PRODUCTION_BRANCH`, default `main`). The `STRIPE_*` secrets must exist even while billing
is off because the functions reference them.

## Build-time configuration (plain environment variables)

| Variable | Used for |
| --- | --- |
| `PORTAL_ORIGIN` | Override the Portal origin (default: Amplify preview/branch domain, `localhost:5173` in a sandbox) |
| `MICROSOFT_TENANT_ID` | Cognito validates the OIDC `iss`, so the multi-tenant `common` endpoint does not work. Default is the consumer-account tenant. |
| `TRUSTED_EMAIL_PROVIDERS` | Providers whose email is trusted without an `email_verified` claim. Default `microsoft` when no tenant is set. |
| `JOB_QUEUE_ARN` | SnapSoft job queue. Unset: job submission fails with a user-safe reason. |
| `WORKER_SIGNAL_QUEUE_ARN` | Queue the GPU worker reports status on. Unset: status is not ingested. |
| `WORKER_CANCEL_QUEUE_ARN` | Queue for cancel signals. Unset: cancel requests are logged and the job ends by deadline. |
| `ARTIFACT_BUCKET`, `ARTIFACT_PREFIX` | Worker bucket for artifacts (default: the Portal bucket, `runs/`) |
| `SES_FROM_ADDRESS` | Verified SES sender for invitations |
| `STRIPE_ALLOWED_PRICES`, `STRIPE_PLANS` | Allowed checkout price IDs, and a `{"price_...":"Plan name"}` map |
| `ALARM_EMAIL`, `ALARM_FAILED_JOBS`, `ALARM_QUEUE_DEPTH` | Alarm subscription and thresholds |
| `VITE_STRIPE_PLANS` (Portal) | Public plan list for the plan picker |

## Operating notes

- **Signup mode and billing flag** live in the `AppConfig` row (`global`). Launch values: `invite_only`,
  billing off. Admins change sign-up mode in the Portal; the billing flag is changed in the data table.
- **First admin**: add the user to the Cognito `admin` group by hand (console or
  `aws cognito-idp admin-add-user-to-group`). Admins are never assigned automatically.
- **Add a language pair**: add a `LanguagePair` row (`id` = `source-target`). No Portal change needed.
- **Legacy_API**: set `COGNITO_ISSUER` (`https://cognito-idp.<region>.amazonaws.com/<userPoolId>`) and
  `COGNITO_CLIENT_ID` on the Worker. It already verifies signature, issuer, client, and the `admin` group.
- **Hosting**: `amplify.yml` deploys the backend, then builds the Portal. Apply the single-page-app
  rewrite from `amplify/hosting/rewrites.json` (`aws amplify update-app --app-id ... --custom-rules
  file://amplify/hosting/rewrites.json`) and `customHttp.yml` headers. Enable pull request previews on
  the app so each PR gets its own backend; Amplify removes it when the PR closes.
- **Stripe webhook URL** is the `stripeWebhookUrl` output in `amplify_outputs.json` (`custom`).

## Known limits and decisions to confirm

- **Status updates poll.** Lambdas write `Job` rows straight to DynamoDB, which does not publish AppSync
  subscription events. The list polls every 5 s while a job is active (30 s otherwise), the detail page
  every 3 s. Live push needs the writes to go through AppSync mutations.
- **SnapSoft interface is not final.** Message shape (`JobMessage`), the status event shape
  (`workerEventSchema`) and the cancel message are assumptions. Only `_lib/aws.ts` and
  `status-ingest/core.ts` change when it is fixed. Sender authentication for status events is the queue
  resource policy on the SnapSoft side.
- **Auth triggers** reach tables through SSM parameters to avoid a stack cycle, so their DynamoDB
  permission uses a table-name prefix (`table/Invitation-*`) in the account and region instead of one ARN.
  Federated-user linking uses `userpool/*` for the same reason.
- **Needs sandbox verification** (cannot be checked offline): Microsoft OIDC issuer acceptance, federated
  identity linking in the pre-sign-up trigger, presigned PUT with checksum binding, and the Stripe webhook
  with the Stripe CLI.
- **Bundling** was skipped in the offline synth check (`bun run ci:smoke`); templates are inspected, not
  deployed.
