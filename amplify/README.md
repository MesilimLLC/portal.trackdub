# Amplify backend

## Usage records and admission

- A `UsageRecord` (id = job id) is created with a conditional put when a job reaches a terminal status.
  `status-ingest` writes it for worker outcomes. `reconcile` writes it for timeout and enqueue failures.
  Both use the same conditional create, so a job has at most one record.
- `createJob` and `reserveUpload` load the AppConfig `billingEnabled` flag and the caller's `Entitlement`
  and pass both to `admit()`. When billing is disabled no entitlement is needed.

## Stripe environments

Stripe mode follows the environment, through Amplify secrets (separate per sandbox and per hosting branch).
Set these three secrets in every environment:

| Secret | Non-production (sandbox, PR preview, staging) | Production |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` (billing) | `sk_test_...` | live key |
| `STRIPE_ALLOWED_PRICE_IDS` (billing) | test-mode price IDs | live price IDs |
| `STRIPE_WEBHOOK_SECRET` (stripe-webhook) | `whsec_...` of the test-mode endpoint | `whsec_...` of the live endpoint |

Sandbox: `npx ampx sandbox secret set STRIPE_SECRET_KEY` (and the other two).
Hosted branches: Amplify console, Hosting > Secrets, per branch.
Never set a live key outside production. The code does not inspect the key.
