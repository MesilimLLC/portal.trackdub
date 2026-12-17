# Amplify Hosting setup

`amplify.yml` builds the backend (`ampx pipeline-deploy`) and the Portal (`bun run build`, output `dist/client`) from the same branch.

## One-time app settings (Amplify console or CLI)

These are account changes. Make them only with the owner's go-ahead.

| Setting | Value |
| --- | --- |
| Repository | `MesilimLLC/portal.trackdub` |
| Production branch | `main` (live Stripe mode, `https://portal.trackdub.com`) |
| Staging branch | `staging` (own Cognito, data and storage; Stripe test mode) |
| Pull request previews | On. Each PR gets its own preview deployment and isolated backend, removed when the PR closes. |
| Rewrite rule | Source `</^[^.]+$\|\.(?!(css\|gif\|ico\|jpg\|js\|png\|txt\|svg\|woff\|woff2\|ttf\|map\|json\|webp)$)([^.]+$)/>`, target `/index.html`, type `200 (Rewrite)` |

Amplify Hosting ignores `public/_redirects`, so the rewrite must be set on the app.

## Per-branch environment variables and secrets

- `PORTAL_ORIGINS`: comma-separated portal origins for the storage bucket CORS (production, staging, and the preview URL pattern).
- `PORTAL_URL`: portal origin used by billing return URLs.
- `JOB_QUEUE_ARN`, `STATUS_QUEUE_ARN`, `WORKER_CANCEL_QUEUE_ARN`, `WORKER_CANCEL_QUEUE_URL`: SnapSoft queue values, read at synth time.
- Secrets (Hosting > Secrets, per branch): Google and Microsoft OIDC client IDs and secrets, `STRIPE_SECRET_KEY`, `STRIPE_ALLOWED_PRICE_IDS`, `STRIPE_WEBHOOK_SECRET`. See `amplify/README.md` for the Stripe mode rule: test keys everywhere except production.

Keep the billing flag off until billing is approved.
