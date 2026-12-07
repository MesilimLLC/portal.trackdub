# Design Document

## Overview

The Portal stays a client-rendered TanStack Start SPA. It gains an AWS Amplify Gen2 backend that handles sign-in (Cognito), job submission, job status, artifact download, invitations and (later) Stripe billing. The backend talks to the SnapSoft GPU path through an SQS queue and S3. Admin screens for users, licenses and keys keep calling `api.trackdub.com`.

### Key decisions

1. **Business rules are pure TypeScript modules** in `amplify/shared/` (no AWS imports). Lambdas and the Portal both import them. This keeps the rules property-testable and keeps handlers thin.
2. **The GPU path sits behind two ports**: `JobQueuePort` (send a job message) and `WorkerSignalPort` (cancel, status ingest). The SnapSoft interface contract (message shape, status signal, cancel signal) is not final, so the adapters are the only code that changes when it is.
3. **Server-chosen upload keys with presigned PUT.** A `reserveUpload` mutation returns a presigned URL for `uploads/{sub}/{uploadId}/input.mp4`. Amplify Storage's identity-scoped paths are keyed by Cognito identity ID, which a user-pool-authorized Lambda cannot verify, so a client-supplied key could not be proven to belong to the caller. A server-chosen key can. This follows the POC contract (`POST /uploads`, one PUT, bound length and checksum).
4. **Mutations that change job state run in Lambdas.** Clients can read their own `Job` rows and subscribe to them, but cannot write them. Writers are `allow.resource(fn)`.
5. **Admin API auth moves to Cognito JWTs.** The Portal sends the Cognito access token as a Bearer token to the Legacy_API. This needs a JWT verification middleware in `api.trackdub` (cross-repo, see Open Items). Better Auth stays in place for the Legacy_API's own users until that lands.
6. **Signup_Mode and Billing_Flag are data, not code.** One `AppConfig` row, read by the pre-sign-up trigger and the admission function. Launch values: `invite_only`, billing off.
7. **Language support is data.** `LanguagePair` rows are the Language_Catalog. Launch rows: `en→es` (`poc-server-v1`) and `en→zh` (`poc-server-zh-v1`), both `qualified`. The Trackdub translation router supports more languages than the cloud presets approve today; a row is added when a preset is approved and qualified for the GPU_Worker.

### Open items (not decided here)

| Item | Needed from | Effect on this design |
| --- | --- | --- |
| Queue URL/ARN, message schema, status signal, cancel signal | SnapSoft | Fills in the two port adapters only |
| Whether the SnapSoft bucket/queue are in the same AWS account as Amplify | Mesilim / SnapSoft | If not, cross-account IAM and bucket policy on the adapters |
| JWT verification in `api.trackdub` | api.trackdub repo | Required before admin screens work on Cognito sessions |
| Microsoft sign-in | Verification during implementation | `defineAuth` has no Microsoft provider. Use the OIDC provider entry and confirm Cognito accepts the chosen Microsoft issuer URL. If it does not, use a CDK `CfnUserPoolIdentityProvider` override. |
| SAML | Enterprise demand | `defineAuth` has no SAML support. Needs a CDK escape hatch. Out of launch scope. |
| Pricing model (subscription, credits, usage) and Stripe prices | Product owner | Billing stays behind the flag. Live prices need explicit approval. |
| Input duration/resolution limits | Trackdub core (`CloudLimits`: 1 GiB, 600 s, 1080p) | Enforced by the GPU_Worker. Portal checks size and type only; worker rejections surface as a user-safe `failed` reason. |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    P[Portal SPA]
  end
  subgraph Amplify[Amplify Gen2 backend]
    C[Cognito user pool + groups]
    PS[pre-sign-up trigger]
    PC[post-confirmation trigger]
    D[(AppSync + DynamoDB: Job, Invitation, UserProfile, LanguagePair, AppConfig, Entitlement, UsageRecord, StripeEvent, Idempotency)]
    F1[reserve-upload]
    F2[create-job]
    F3[cancel-job]
    F4[artifact-url]
    F5[status-ingest]
    F6[reconcile - scheduled]
    F7[invite-admin]
    F8[billing-checkout / billing-portal]
    F9[stripe-webhook - function URL]
    S[(S3 bucket)]
  end
  subgraph SnapSoft[SnapSoft POC path]
    Q[[SQS job queue]]
    W[EC2 GPU worker]
    SQ[[status / cancel signal]]
    WS[(S3 runs/artifacts)]
  end
  Legacy[api.trackdub.com - admin only]
  Stripe[Stripe]

  P -->|sign-in| C
  C --> PS
  C --> PC
  P -->|GraphQL| D
  P -->|custom mutations| F1 & F2 & F3 & F4 & F7 & F8
  P -->|presigned PUT| S
  F2 --> Q
  Q --> W
  W --> WS
  W --> SQ
  SQ --> F5 --> D
  F6 --> D
  F6 --> Q
  F4 --> WS
  P -->|Bearer Cognito token, admin only| Legacy
  F8 --> Stripe
  Stripe -->|webhook| F9 --> D
```

### Job lifecycle

```mermaid
stateDiagram-v2
  [*] --> uploading
  uploading --> queued: create-job (enqueue ok)
  uploading --> failed: enqueue rejected
  queued --> running: worker started
  queued --> canceled: user cancel
  queued --> failed: worker error / deadline
  running --> succeeded: worker done
  running --> failed: worker error / deadline
  running --> cancel_requested: user cancel
  cancel_requested --> canceled: worker confirms stop
  cancel_requested --> succeeded: completion committed first
  cancel_requested --> failed: worker error / deadline
  succeeded --> [*]
  failed --> [*]
  canceled --> [*]
  failed --> succeeded: late worker report (only if failed by timeout)
  failed --> failed: late worker failure (replaces timeout reason)
  failed --> canceled: late worker stop (only if failed by timeout)
```

A `failed` job records `failedByTimeout: true` when `reconcile` set it. Only a job with that flag accepts late worker events; the worker's status then replaces the timeout status and reason. All other terminal statuses accept no events.

`create-job` writes the `Job` row as `queued` with `enqueuedAt` unset, sends the message, then sets `enqueuedAt`. If the send is rejected the row becomes `failed`. If the Lambda dies between the two steps, `reconcile` finds `queued` jobs with no `enqueuedAt` older than two minutes and re-sends (the message carries the job ID, so the worker claim dedupes) or fails them.

### Hosting

The existing `vite.sites.config.ts` build already produces a static SPA in `dist/client`. Amplify Hosting builds from `amplify.yml` with `baseDirectory: dist/client` and a single-page-app rewrite to `/index.html`. Backend and frontend deploy from the same branch (`amplify.yml` runs `npx ampx pipeline-deploy` then `bun run build`). Each pull request gets its own preview deployment with an isolated, sandbox-like backend in Stripe test mode, removed when the pull request closes.

## Components and Interfaces

### Backend (`amplify/`)

| Path | Purpose |
| --- | --- |
| `amplify/backend.ts` | `defineBackend`, IAM grants, guest-access disable override, outputs |
| `amplify/auth/resource.ts` | Email sign-in, Google, Microsoft (OIDC); Apple deferred, `admin` group, 12-char password policy, triggers |
| `amplify/auth/pre-sign-up/` | Calls `decideSignup`; links federated identity to an existing account; consumes the Invitation |
| `amplify/auth/post-confirmation/` | Creates `UserProfile` |
| `amplify/data/resource.ts` | Models and custom mutations/queries |
| `amplify/storage/resource.ts` | Private bucket, CORS limited to the environment's Portal origin, SSE, block public access |
| `amplify/functions/*` | One folder per Lambda listed in the architecture |
| `amplify/shared/*` | Pure rule modules (below) |

### Pure rule modules (`amplify/shared/`)

```ts
// signup.ts
type SignupInput = {
  mode: 'invite_only' | 'open';
  email: string | undefined;
  emailVerified: boolean;
  provider: 'password' | 'google' | 'apple' | 'microsoft' | 'oidc';
  invitation: InvitationView | undefined;   // looked up by normalized email
  now: Date;
};
type SignupDecision =
  | { allow: true; consumeInvitationId?: string }
  | { allow: false; reason: 'invitation_required' | 'invitation_expired' | 'invitation_used'
        | 'invitation_revoked' | 'email_unverified' | 'email_missing' };
function decideSignup(i: SignupInput): SignupDecision;

// invitation.ts
type InvitationState = 'pending' | 'used' | 'expired' | 'revoked';
function invitationState(inv: { createdAt: Date; usedAt?: Date; revokedAt?: Date }, now: Date): InvitationState;
function canRevoke(state: InvitationState): boolean;           // pending only

// authz.ts
function authorizeJobAccess(callerSub: string, job: { ownerSub: string }): 'allow' | 'not_found';

// upload.ts
function validateUpload(f: { contentType: string; sizeBytes: number }): { ok: true } | { ok: false; reason: 'type' | 'size' | 'empty' };
function uploadKey(ownerSub: string, uploadId: string): string;       // uploads/{sub}/{id}/input.mp4
function ownsUploadKey(ownerSub: string, key: string): boolean;

// catalog.ts
type LanguagePair = { source: string; target: string; preset: string; readiness: 'qualified' | 'experimental' };
function validateCatalog(rows: LanguagePair[]): CatalogError[];       // unique (source,target); one preset per pair; BCP-47 codes
function targetsFor(rows: LanguagePair[], source: string): string[];
function sourcesOf(rows: LanguagePair[]): string[];
function resolvePreset(rows: LanguagePair[], source: string, target: string): LanguagePair | undefined;

// jobMessage.ts
type JobMessage = { jobId: string; ownerId: string; inputKey: string; source: string; target: string; preset: string };
function buildJobMessage(job: JobRecord, pair: LanguagePair): JobMessage;   // fixed key set only

// jobState.ts
type JobStatus = 'uploading'|'queued'|'running'|'cancel_requested'|'canceled'|'succeeded'|'failed';
type JobEvent = 'enqueued'|'enqueue_failed'|'worker_started'|'worker_succeeded'|'worker_failed'
              | 'user_cancel'|'worker_stopped'|'deadline_exceeded';
type JobState = { status: JobStatus; failedByTimeout: boolean };
function applyEvent(s: JobState, e: JobEvent): { ok: true; next: JobState } | { ok: false; error: 'invalid_transition' };
function isTerminal(s: JobStatus): boolean;
function evaluateDeadline(j: { status: JobStatus; queuedAt: Date; startedAt?: Date }, now: Date, cfg: Deadlines): 'ok' | 'timeout';

// admission.ts
type AdmissionInput = {
  emailVerified: boolean; active: number; createdToday: number;
  limits: { maxActive: number; maxPerDay: number };
  billing: { enabled: boolean; entitlement?: { allowsJobs: boolean; plan: string } };
};
type Admission = { allow: true } | { allow: false; reason: 'email_unverified'|'active_limit'|'daily_limit'|'entitlement_required'; plan?: string };
function admit(i: AdmissionInput): Admission;

// sanitize.ts
function userSafeMessage(raw: string): string;     // strips paths, ARNs, bucket names, stack frames
function redactForLog(raw: string): string;         // strips presigned query strings, bearer tokens, JWTs

// billing.ts
function verifyStripeSignature(payload: string, header: string, secret: string, now: number, toleranceSec: number): boolean;
function reduceEntitlement(prev: Entitlement | undefined, ev: StripeEventLite): Entitlement;
function checkoutPriceAllowed(priceId: string, allowed: readonly string[]): boolean;

// ui-rules.ts (also used by Portal)
function downloadActionsVisible(status: JobStatus): boolean;       // true only for 'succeeded'
function sortJobsNewestFirst<T extends { createdAt: string }>(jobs: T[]): T[];
```

### Custom operations (AppSync)

| Operation | Auth | Handler behavior |
| --- | --- | --- |
| `reserveUpload(contentType, sizeBytes, sha256)` | user pool | `validateUpload`, `admit`, create `uploadId`, return presigned PUT bound to length and checksum, 15 min expiry |
| `createJob(uploadId, source, target, idempotencyKey)` | user pool | `admit`; verify the upload object exists and `ownsUploadKey`; `resolvePreset`; create `Idempotency` row (conditional); create `Job`; `buildJobMessage`; send to SQS; set `enqueuedAt`. Unknown fields in the request are rejected. |
| `cancelJob(jobId)` | user pool | `authorizeJobAccess`; `applyEvent(user_cancel)`; if `running`, send cancel signal |
| `getArtifactUrl(jobId, name)` | user pool | `authorizeJobAccess`; job must be `succeeded`; presigned GET, 5 min |
| `createInvitation(email)` / `revokeInvitation(id)` / `setSignupMode(mode)` | `admin` group | Writes `Invitation` / `AppConfig`; sends email (SES); audit record |
| `startCheckout(priceId)` / `openBillingPortal()` | user pool | Billing flag must be on; `checkoutPriceAllowed`; ensures one Stripe customer |

### Ports

```ts
interface JobQueuePort { send(msg: JobMessage): Promise<void> }          // SQS SendMessage on one ARN
interface WorkerSignalPort {
  requestCancel(jobId: string): Promise<void>;
  // inbound: status-ingest receives { jobId, event, reason?, artifacts? } from the SnapSoft signal
}
interface StripePort { ensureCustomer(sub: string, email: string): Promise<string>; createCheckout(...): Promise<string>; createPortalSession(...): Promise<string> }
```

The status-ingest Lambda accepts events only from the GPU_Worker's role (resource policy on the signal queue).

### Portal (`src/`)

| Area | Change |
| --- | --- |
| `src/lib/auth/*` | Replace Better Auth client with `aws-amplify/auth` (`signIn`, `signInWithRedirect`, `fetchAuthSession`, `resetPassword`, `signOut`). Keep the awaitable, memoized `ensureSession` guard shape. |
| `src/lib/amplify.ts` | `Amplify.configure(outputs)` once at startup |
| `src/api/jobs/*` | Typed Amplify Data client hooks over TanStack Query. Detail page uses `observeQuery` / `onUpdate` for live status. |
| `src/api/legacy/*` | Existing `openapi-fetch` client, now sends `Authorization: Bearer <access token>`; used only under `/admin` |
| `src/features/jobs/*` | `CreateJobPage` reads the catalog; `FileDropZone` calls `validateUpload`, then XHR PUT with progress and abort |
| `src/features/admin/*` | Users, licenses, keys (moved) plus Invitations and Sign-up settings |
| `src/features/billing/*` | Plan picker and "Manage billing"; rendered only when the billing flag is on |
| Routes | `_authenticated/admin/*` guarded by the `admin` group claim (UX only; backend authorizes independently) |

Removed after the Cognito flow lands: Better Auth client, cookie-session code and `/api/jobs` calls in the customer job flow.

## Data Models

All `Job`, `Invitation`, `UserProfile`, `Entitlement`, `UsageRecord`, `StripeEvent`, `Idempotency` writes come from Lambdas (`allow.resource`). Clients only read, and only their own rows, except admins.

| Model | Key fields | Client access |
| --- | --- | --- |
| `Job` | `id`, `ownerSub`, `source`, `target`, `preset`, `status`, `failureReason?`, `uploadKey`, `queuedAt`, `enqueuedAt?`, `startedAt?`, `finishedAt?`, `artifacts[]` (`name`, `key`, `sizeBytes`), `createdAt` | owner: read, subscribe |
| `Idempotency` | `id` = hash(ownerSub + key), `jobId` | none |
| `Invitation` | `id`, `emailNormalized`, `createdBy`, `createdAt`, `usedAt?`, `revokedAt?` | admin: read |
| `UserProfile` | `id` = sub, `email`, `stripeCustomerId?`, `createdAt` | owner: read |
| `LanguagePair` | `id` = `source-target`, `source`, `target`, `preset`, `readiness` | authenticated: read; admin: via Lambda |
| `AppConfig` | `id` = `global`, `signupMode`, `billingEnabled`, `limits`, `deadlines`, `changedBy`, `changedAt` | authenticated: read of non-sensitive fields; admin: via Lambda |
| `Entitlement` | `id` = sub, `plan`, `allowsJobs`, `periodEnd?`, `lastEventCreated` | owner: read |
| `UsageRecord` | `id` = jobId, `ownerSub`, `source`, `target`, `inputSeconds?`, `finalStatus` | owner: read |
| `StripeEvent` | `id` = Stripe event ID, `processedAt` | none |

The `Idempotency` and `StripeEvent` rows rely on Amplify Data's create-if-absent behavior: a second create with the same `id` fails, which is how duplicates are detected.

Object layout (S3): `uploads/{ownerSub}/{uploadId}/input.mp4` (written by the browser via presigned PUT, read by the worker); artifacts are written by the worker under a worker-owned prefix and recorded on the `Job` row by `status-ingest`. Users never get direct bucket access; they download through `getArtifactUrl`.

## Error Handling

| Condition | Behavior |
| --- | --- |
| Invalid credentials | One generic message; Cognito `PreventUserExistenceErrors` enabled |
| Sign-up denied | Portal shows the matching message (invitation required / expired / used / revoked / use another method) |
| Upload type or size invalid | Rejected in the Portal before upload; `reserveUpload` rechecks |
| Upload fails or is canceled | Draft stays in `uploading`; retry reuses `reserveUpload`; discard deletes the draft |
| `createJob` rejected by `admit` | Typed error (`limit`, `entitlement_required` with plan name, `email_unverified`) mapped to a Portal message |
| Language pair not in catalog | Validation error naming the pair |
| Queue rejects message | Job set to `failed` with a user-safe reason, never left `queued` |
| Worker failure | `status-ingest` stores `userSafeMessage(reason)`; raw detail goes to logs only after `redactForLog` |
| Job exceeds deadline | `reconcile` applies `deadline_exceeded` → `failed` with timeout reason |
| Invalid state transition (for example cancel on a terminal job) | `invalid_transition` returned as a state error |
| Late worker report after a timeout failure | Applied; the worker's status and reason replace the timeout |
| Reused idempotency key with different parameters | Original job returned unchanged; nothing created |
| Foreign job ID | `not_found` |
| Expired artifact URL | Portal requests a new URL on the next click |
| Catalog fails to load | Error state with retry; submit disabled |
| Legacy_API 401/403 | Access-denied message, no server detail |
| Stripe webhook with bad signature | 400, no state change |
| Duplicate Stripe event | 200, no state change |

Logs record job ID, hashed owner ID and transition. They never contain presigned URLs, tokens or media.

## Testing Strategy

- **Property-based tests** with `fast-check` under Vitest (already configured), minimum 100 iterations each, for the pure modules in `amplify/shared/`. Each test carries a comment `Feature: portal-amplify-revamp, Property N: <title>`. Fake ports (in-memory queue, in-memory store, fake Stripe) cover the idempotency, failure and customer-uniqueness properties.
- **Unit and example tests** for UI behavior (redirects, admin hiding, error and loading states, experimental label), invalid-credential message mapping, seed catalog content, and usage-record shape. Use React Testing Library, and `axe` for the WCAG checks on sign-in, new-job and job-detail.
- **Integration tests** in an Amplify Sandbox: Cognito flows (password reset, federated linking, trigger behavior), presigned PUT with length/checksum binding, AppSync subscriptions, SQS send, status ingest, owner-scoped access, and the Stripe webhook with Stripe CLI in test mode. SnapSoft-side behavior is tested against a stub worker until the interface is final.
- **Smoke checks** in CI: `ampx` synth succeeds; no `Resource: "*"` on application policies; guest access disabled; no secrets in source; `.gitignore` covers `amplify_outputs.json`; Better Auth removed from the customer flow; `bun run typecheck` and `bun run build` pass.
- Requirements covered by smoke or integration only (no property test): 1.x, 2.1–2.3, 2.7, 2.9, 2.13–2.16, 3.1, 3.4–3.6, 4.3–4.6, 5.2, 6.1, 6.4, 7.4, 7.8, 10.x, 11.x, 12.1–12.2, 13.5, 13.11–13.13, 14.x, 15.1, 15.7.

## Correctness Properties

*A property is a statement that should hold for every valid input. Each property below maps to one property-based test.*

### Property 1: Sign-up decision

*For any* Signup_Mode, email, verification flag, provider and invitation, `decideSignup` allows sign-up only if: the email is present and verified, and either the mode is `open` or the invitation matches the email and is `pending`; otherwise it denies with the reason matching the invitation's state (`invitation_required` when none exists).

**Validates: Requirements 2.4, 2.5, 2.6, 2.10, 12.3, 12.5**

### Property 2: Invitation lifecycle

*For any* invitation and time, `invitationState` is `revoked` if revoked, else `used` if used, else `expired` if more than seven days have passed since creation (at exactly seven days it is still `pending`), else `pending`; a successful sign-up makes it `used`, and `canRevoke` is true only for `pending`.

**Validates: Requirements 12.3, 12.4, 12.8**

### Property 3: Job ownership authorization

*For any* caller and job, access to the job, its cancel action and its artifact URLs is `allow` exactly when the caller is the owner, and `not_found` otherwise.

**Validates: Requirements 3.2, 3.3, 9.3**

### Property 4: Upload validation

*For any* content type and size, `validateUpload` accepts exactly MP4 files with size greater than zero and at most 1 GiB, and every rejection carries a reason.

**Validates: Requirements 4.1, 4.2**

### Property 5: Queue message shape

*For any* job and catalog pair, `buildJobMessage` returns an object whose keys are exactly `jobId`, `ownerId`, `inputKey`, `source`, `target` and `preset`, and `createJob` rejects any request containing other fields.

**Validates: Requirements 5.3, 5.4**

### Property 6: Idempotent submission

*For any* owner and idempotency key, submitting any number of requests with that key, with the same or different language pair or input reference, yields exactly one `Job` and one queue message, and every call returns the original job unchanged.

**Validates: Requirements 5.5, 5.9**

### Property 7: Queue failure never leaves a queued job

*For any* submission where the queue send fails, the resulting job status is `failed` with a reason, and never `queued`.

**Validates: Requirements 5.6**

### Property 8: Input ownership

*For any* caller and object key, `createJob` accepts the key only if the object exists and `ownsUploadKey(caller, key)` is true.

**Validates: Requirements 5.7**

### Property 9: Language pair validation

*For any* source and target and any catalog, `createJob` accepts the pair exactly when the catalog contains it, and the preset used is the one the catalog maps to that pair.

**Validates: Requirements 5.8, 6.2**

### Property 10: Catalog invariant

*For any* catalog that passes `validateCatalog`, every `(source, target)` appears once and maps to exactly one preset; any catalog with a duplicate pair or a pair mapped to two presets fails validation.

**Validates: Requirements 6.2**

### Property 11: Catalog-driven selectors

*For any* catalog and source language, the target options offered equal the catalog's targets for that source, and the source options equal the catalog's sources; adding a row adds its options with no other change.

**Validates: Requirements 5.1, 6.3, 6.6**

### Property 12: Job list ordering

*For any* set of jobs, `sortJobsNewestFirst` returns the same jobs ordered by creation time, newest first.

**Validates: Requirements 7.1**

### Property 13: Job status state machine

*For any* state and event, `applyEvent` follows the transition table: terminal statuses accept no events, except that a `failed` job with `failedByTimeout` accepts `worker_succeeded`, `worker_failed` and `worker_stopped` and takes the worker's status; `user_cancel` on `queued` gives `canceled`, on `running` gives `cancel_requested`, and on a terminal status is an `invalid_transition`; `worker_stopped` moves `cancel_requested` to `canceled`; and no sequence of events leaves a terminal status other than a timeout failure being replaced by a worker report.

**Validates: Requirements 7.3, 7.9, 8.1, 8.2, 8.3, 8.4**

### Property 14: Safe strings

*For any* input string, `userSafeMessage` output contains no file path, ARN, bucket name or stack frame, and `redactForLog` output contains no presigned query signature, bearer token or JWT.

**Validates: Requirements 7.6, 15.2**

### Property 15: Deadline evaluation

*For any* job and time, `evaluateDeadline` returns `timeout` exactly when the job is `queued` or `running` and the relevant deadline has passed, and `ok` for terminal jobs.

**Validates: Requirements 7.7**

### Property 16: Download actions visibility

*For any* job status, `downloadActionsVisible` is true exactly when the status is `succeeded`, including when the artifact list is empty.

**Validates: Requirements 9.5, 9.6**

### Property 17: Admission control

*For any* admission input, `admit` rejects when the email is unverified, when active jobs are at or above the limit, or when today's jobs are at or above the daily limit; when billing is enabled it also rejects without an entitlement that allows jobs; when billing is disabled it never requires an entitlement; otherwise it allows.

**Validates: Requirements 2.8, 13.1, 13.2, 15.3, 15.4, 15.5, 15.6**

### Property 18: One Stripe customer per user

*For any* user and any number of concurrent or repeated `ensureCustomer` calls, the stored customer ID is checked first, exactly one Stripe customer is created, and the same ID is returned.

**Validates: Requirements 13.3, 13.14**

### Property 19: Checkout price allowlist

*For any* price ID, a checkout session is created only if the ID is in the configured allowed set.

**Validates: Requirements 13.4**

### Property 20: Webhook signature verification

*For any* payload, secret and timestamp, `verifyStripeSignature` accepts a correctly signed payload within tolerance and rejects any tampered payload, wrong secret or stale timestamp; a rejected request changes no Entitlement.

**Validates: Requirements 13.6, 13.7**

### Property 21: Webhook idempotence and entitlement reduction

*For any* sequence of verified Stripe events with duplicates and reordering, the resulting Entitlement equals the one derived from the latest event (by `created`) per subscription, and each event ID takes effect once.

**Validates: Requirements 13.8, 13.9**
