# Implementation Plan: portal-amplify-revamp

## Overview

Implementation is in TypeScript. Work starts with the pure rule modules (testable without AWS), then builds the Amplify auth, data, storage and Lambda layers on top of them, then migrates the Portal, then adds admin, billing (behind a disabled flag) and hosting. The SnapSoft queue and status signal are reached only through the adapters in task 6.1, so those stay replaceable until the interface is final.

Optional tasks (`*`) are tests. Each property test runs at least 100 iterations with `fast-check` and carries the comment `Feature: portal-amplify-revamp, Property N: <title>`.

## Tasks

- [x] 1. Scaffold the Amplify backend and test tooling
  - [x] 1.1 Add the Amplify Gen2 backend skeleton
    - Add `@aws-amplify/backend`, `@aws-amplify/backend-cli`, `aws-cdk-lib`, `constructs`, `aws-amplify` and `@aws-sdk/*` clients (SQS, S3, SES, S3 presigner) with Bun
    - Create `amplify/backend.ts`, empty `auth`, `data`, `storage` resources, and `amplify/shared/`
    - Add `amplify_outputs.json` to `.gitignore`; add `amplify/tsconfig.json`
    - _Requirements: 1.1, 1.2_
  - [x] 1.2 Configure test tooling for the shared modules
    - Add `fast-check`; extend `vitest.config.ts` to include `amplify/**/*.test.ts`
    - Add a shared test helper for 100-iteration property runs and in-memory fakes
    - _Requirements: 1.1_

- [x] 2. Implement the pure rule modules in `amplify/shared/`
  - [x] 2.1 Implement `signup.ts` and `invitation.ts`
    - `decideSignup`, `invitationState`, `canRevoke`; seven-day expiry; email normalization
    - _Requirements: 2.4, 2.5, 2.6, 2.10, 12.3, 12.4, 12.5, 12.8_
  - [x] 2.2 Write property test for sign-up decision
    - **Property 1: Sign-up decision**
    - **Validates: Requirements 2.4, 2.5, 2.6, 2.10, 12.3, 12.5**
  - [x] 2.3 Write property test for invitation lifecycle
    - **Property 2: Invitation lifecycle**
    - **Validates: Requirements 12.3, 12.4, 12.8**
  - [x] 2.4 Implement `authz.ts` and `upload.ts`
    - `authorizeJobAccess`, `validateUpload` (MP4, > 0 bytes, ≤ 1 GiB), `uploadKey`, `ownsUploadKey`
    - _Requirements: 3.2, 3.3, 4.1, 4.2, 5.7, 9.3_
  - [x] 2.5 Write property test for job ownership authorization
    - **Property 3: Job ownership authorization**
    - **Validates: Requirements 3.2, 3.3, 9.3**
  - [x] 2.6 Write property test for upload validation
    - **Property 4: Upload validation**
    - **Validates: Requirements 4.1, 4.2**
  - [x] 2.7 Implement `catalog.ts` and `jobMessage.ts`
    - `validateCatalog`, `targetsFor`, `sourcesOf`, `resolvePreset`, `buildJobMessage` with a fixed key set and a strict request schema (zod) that rejects unknown fields
    - _Requirements: 5.3, 5.4, 5.8, 6.2, 6.3, 6.6_
  - [x] 2.8 Write property test for queue message shape
    - **Property 5: Queue message shape**
    - **Validates: Requirements 5.3, 5.4**
  - [x] 2.9 Write property test for catalog invariant
    - **Property 10: Catalog invariant**
    - **Validates: Requirements 6.2**
  - [x] 2.10 Write property test for catalog-driven selectors
    - **Property 11: Catalog-driven selectors**
    - **Validates: Requirements 5.1, 6.3, 6.6**
  - [x] 2.11 Implement `jobState.ts` and `ui-rules.ts`
    - `applyEvent` over `{status, failedByTimeout}` (late worker events replace a timeout failure), `isTerminal`, `evaluateDeadline`, `downloadActionsVisible`, `sortJobsNewestFirst`
    - _Requirements: 7.1, 7.3, 7.7, 7.9, 8.1, 8.2, 8.3, 8.4, 9.5, 9.6_
  - [x] 2.12 Write property test for job list ordering
    - **Property 12: Job list ordering**
    - **Validates: Requirements 7.1**
  - [x] 2.13 Write property test for the job status state machine
    - **Property 13: Job status state machine**
    - **Validates: Requirements 7.3, 7.9, 8.1, 8.2, 8.3, 8.4**
  - [x] 2.14 Write property test for deadline evaluation
    - **Property 15: Deadline evaluation**
    - **Validates: Requirements 7.7**
  - [x] 2.15 Write property test for download actions visibility
    - **Property 16: Download actions visibility**
    - **Validates: Requirements 9.5, 9.6**
  - [x] 2.16 Implement `sanitize.ts`
    - `userSafeMessage` and `redactForLog`
    - _Requirements: 7.6, 15.2_
  - [x] 2.17 Write property test for safe strings
    - **Property 14: Safe strings**
    - **Validates: Requirements 7.6, 15.2**
  - [x] 2.18 Implement `admission.ts`
    - `admit` covering email verification, active limit, daily limit and the billing-flag entitlement rule
    - _Requirements: 2.8, 13.1, 13.2, 15.3, 15.4, 15.5, 15.6_
  - [x] 2.19 Write property test for admission control
    - **Property 17: Admission control**
    - **Validates: Requirements 2.8, 13.1, 13.2, 15.3, 15.4, 15.5, 15.6**
  - [x] 2.20 Implement `billing.ts`
    - `verifyStripeSignature`, `reduceEntitlement`, `checkoutPriceAllowed`
    - _Requirements: 13.4, 13.6, 13.7, 13.8, 13.9_
  - [x] 2.21 Write property test for checkout price allowlist
    - **Property 19: Checkout price allowlist**
    - **Validates: Requirements 13.4**
  - [x] 2.22 Write property test for webhook signature verification
    - **Property 20: Webhook signature verification**
    - **Validates: Requirements 13.6, 13.7**
  - [x] 2.23 Write property test for webhook idempotence and entitlement reduction
    - **Property 21: Webhook idempotence and entitlement reduction**
    - **Validates: Requirements 13.8, 13.9**

- [x] 3. Checkpoint - pure modules
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. Implement authentication
  - [x] 4.1 Define the auth resource
    - Email sign-in, Google and Apple providers, Microsoft through the OIDC provider entry (verify the issuer URL works with Cognito; fall back to a CDK `CfnUserPoolIdentityProvider` override), `admin` group, 12-character password policy, `PreventUserExistenceErrors`, secrets via `secret()`
    - _Requirements: 1.4, 2.1, 2.2, 2.3, 2.14, 3.1_
  - [x] 4.2 Implement the pre-sign-up trigger
    - Read `AppConfig` and the matching `Invitation`; call `decideSignup`; consume the Invitation on success; link a federated identity to an existing account with the same verified email; deny with the decision's reason
    - Register the trigger in `defineAuth`
    - _Requirements: 2.4, 2.5, 2.6, 2.9, 2.10, 12.3_
  - [x] 4.3 Implement the post-confirmation trigger
    - Create the `UserProfile` row
    - _Requirements: 2.8_
  - [x] 4.4 Harden `backend.ts`
    - Disable unauthenticated identities; scope every grant to a named resource ARN; define Portal-origin callback and logout URLs per environment
    - _Requirements: 1.5, 3.5, 3.7_

- [x] 5. Implement data and storage
  - [x] 5.1 Define data models and authorization
    - Models: `Job`, `Idempotency`, `Invitation`, `UserProfile`, `LanguagePair`, `AppConfig`, `Entitlement`, `UsageRecord`, `StripeEvent`
    - Owner-only reads and subscriptions on `Job`; Lambda-only writes via `allow.resource`; admin-group reads on `Invitation`; no guest rules
    - _Requirements: 3.2, 3.3, 3.5, 6.1, 7.9_
  - [x] 5.2 Seed launch configuration
    - Seed `LanguagePair` rows `en→es` (`poc-server-v1`) and `en→zh` (`poc-server-zh-v1`) as `qualified`; seed `AppConfig` with `signupMode: invite_only`, billing disabled, job limits and deadlines
    - _Requirements: 6.4, 12.6, 13.1_
  - [x] 5.3 Define the storage resource
    - Private bucket, block public access, SSE, versioning, CORS limited to the environment's Portal origin
    - _Requirements: 4.6, 11.4_

- [x] 6. Implement the job flow functions
  - [x] 6.1 Define the ports, fakes and adapters
    - `JobQueuePort` (SQS `SendMessage` on one ARN), `WorkerSignalPort`, in-memory fakes for tests, queue ARN and signal source read from configuration
    - _Requirements: 5.2, 7.8, 7.3_
  - [x] 6.2 Implement `reserve-upload`
    - Validate with `validateUpload`; call `admit`; return a presigned PUT bound to length and checksum for a server-chosen key, 15-minute expiry
    - _Requirements: 4.1, 4.3, 15.5_
  - [x] 6.3 Implement `create-job`
    - Strict request schema; `admit`; verify the upload object exists and `ownsUploadKey`; `resolvePreset`; conditional `Idempotency` create; create `Job` as `queued`; send the message; set `enqueuedAt`; on send failure set `failed`
    - _Requirements: 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 15.3, 15.4_
  - [x] 6.4 Write property test for idempotent submission
    - **Property 6: Idempotent submission**
    - **Validates: Requirements 5.5, 5.9**
  - [x] 6.5 Write property test for queue failure handling
    - **Property 7: Queue failure never leaves a queued job**
    - **Validates: Requirements 5.6**
  - [x] 6.6 Write property test for input ownership
    - **Property 8: Input ownership**
    - **Validates: Requirements 5.7**
  - [x] 6.7 Write property test for language pair validation in `create-job`
    - **Property 9: Language pair validation**
    - **Validates: Requirements 5.8, 6.2**
  - [x] 6.8 Implement `cancel-job` and `artifact-url`
    - Ownership check; `applyEvent(user_cancel)`; cancel signal for running jobs; presigned GET with a five-minute expiry only for `succeeded` jobs
    - _Requirements: 3.3, 7.1, 8.1, 8.2, 8.4, 9.2, 9.3_
  - [x] 6.9 Implement `status-ingest`
    - Accept worker events from the worker's identity only; apply `applyEvent`; store `userSafeMessage` failure reasons and artifact references; handle `cancel_requested` → `canceled`; accept late worker events for jobs failed by timeout and replace the timeout reason
    - _Requirements: 7.3, 7.5, 7.6, 7.8, 7.9, 8.3_
  - [x] 6.10 Implement the scheduled `reconcile` function
    - Apply `deadline_exceeded` and set `failedByTimeout`; re-send or fail `queued` jobs with no `enqueuedAt` after two minutes; log transitions with job ID, hashed owner ID and timestamp
    - _Requirements: 5.6, 7.7, 15.1, 15.2_

- [x] 7. Checkpoint - backend job flow
  - Ensure all tests pass, ask the user if questions arise.

- [x] 8. Migrate Portal authentication
  - [x] 8.1 Configure Amplify and replace the auth service
    - `src/lib/amplify.ts`; rewrite `src/lib/auth/*` on `aws-amplify/auth`; keep the memoized `ensureSession` shape; read the `admin` group from the access token
    - _Requirements: 1.2, 2.11, 2.15_
  - [x] 8.2 Build the sign-in, social sign-in, sign-up and reset screens
    - Email and password, Google, Microsoft and Apple buttons, invitation-aware sign-up, forgot and reset password, one generic invalid-credentials message, messages for each sign-up denial reason
    - _Requirements: 2.1, 2.2, 2.5, 2.10, 2.12, 2.13, 12.5_
  - [x] 8.3 Update route guards
    - Redirect unauthenticated visitors from `_authenticated`; hide admin navigation and routes for non-admins
    - _Requirements: 2.16, 3.6_
  - [x] 8.4 Write example tests for the auth UI
    - Redirect, sign-out, generic error message, admin hiding
    - _Requirements: 2.12, 2.15, 2.16, 3.6_

- [x] 9. Build the job screens
  - [x] 9.1 Implement job data hooks
    - TanStack Query hooks over the Amplify Data client; `observeQuery` subscriptions for list and detail; newest-first ordering
    - _Requirements: 7.1, 7.2, 7.4_
  - [x] 9.2 Implement the upload component
    - `FileDropZone` validates with `validateUpload`, calls `reserveUpload`, uploads with XHR (progress, abort), keeps the draft in `uploading` on failure with retry and discard
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5_
  - [x] 9.3 Implement `CreateJobPage` on the Language_Catalog
    - Source and target selectors from the catalog with locale display names and BCP-47 codes, experimental label (submission still allowed), error state with retry that disables submit, idempotency key per submit
    - _Requirements: 5.1, 6.3, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10_
  - [x] 9.4 Implement job list, detail, cancel and download
    - Status, languages and timestamps; failure reason; cancel action; artifact list with signed-URL download and refresh on expiry; no download actions unless `succeeded`
    - _Requirements: 7.2, 7.5, 8.1, 8.2, 9.1, 9.4, 9.5, 9.6, 14.1, 14.3_
  - [x] 9.5 Remove Better Auth and the legacy job flow from the customer path
    - Delete Better Auth client and cookie-session code and `/api/jobs` usage outside admin
    - _Requirements: 14.5_
  - [x] 9.6 Write UI example and accessibility tests
    - Loading and error states, experimental label, WCAG 2.1 AA checks (axe) on sign-in, new-job and job-detail
    - _Requirements: 14.3, 14.4, 6.5, 6.7_

- [x] 10. Implement admin, invitations and the Legacy_API bridge
  - [x] 10.1 Update the Legacy_API client
    - Send the Cognito access token as a Bearer token; map 401/403 to an access-denied message without server detail
    - _Requirements: 10.2, 10.3, 10.4_
  - [x] 10.2 Move admin screens under `_authenticated/admin`
    - Users, licenses and keys screens, shown only to `admin` group members; no change to license activation
    - _Requirements: 10.1, 10.2, 10.5_
  - [x] 10.3 Implement invitations and sign-up settings
    - Functions `createInvitation`, `revokeInvitation`, `setSignupMode` (admin group only, audited, SES email); admin screens to create, list and revoke invitations and to change Signup_Mode with a confirmation
    - _Requirements: 2.7, 12.1, 12.2, 12.4, 12.7_
  - [x] 10.4 Add Cognito JWT verification to `api.trackdub`
    - In the `api.trackdub` repository: verify Cognito signature, issuer, audience and `cognito:groups` on admin routes, independent of Better Auth sessions
    - _Requirements: 10.3_

- [x] 11. Implement Stripe billing behind the Billing_Flag
  - [x] 11.1 Implement customer, checkout and billing portal functions
    - `ensureCustomer` that checks the stored ID first and uses a conditional write of `stripeCustomerId`; `startCheckout` with `checkoutPriceAllowed`; `openBillingPortal`; Stripe keys and prices from secrets and configuration only
    - _Requirements: 13.3, 13.4, 13.5, 13.11, 13.12, 13.14_
  - [x] 11.2 Write property test for one Stripe customer per user
    - **Property 18: One Stripe customer per user**
    - **Validates: Requirements 13.3, 13.14**
  - [x] 11.3 Implement the `stripe-webhook` function
    - Function URL; verify the signature first; dedupe by event ID through `StripeEvent`; update `Entitlement` through `reduceEntitlement`
    - _Requirements: 13.6, 13.7, 13.8, 13.9_
  - [x] 11.4 Add billing UI behind the flag
    - Plan picker and manage-billing link rendered only when billing is enabled; entitlement-required error shows the plan name
    - _Requirements: 13.2, 13.4, 13.5_
  - [x] 11.5 Record usage and wire admission to entitlement
    - Create a `UsageRecord` when a job reaches a terminal status; pass the user's `Entitlement` and the flag into `admit`; use Stripe test mode outside production
    - _Requirements: 13.1, 13.2, 13.10, 13.13_

- [x] 12. Hosting, delivery and operations
  - [x] 12.1 Add Amplify Hosting configuration
    - `amplify.yml` with `pipeline-deploy`, `bun run build`, `baseDirectory: dist/client`, SPA rewrite; staging, production and per-PR preview environments, each with its own isolated backend removed when the PR closes
    - _Requirements: 11.1, 11.2, 11.3, 11.5, 11.7_
  - [x] 12.2 Add CI smoke checks
    - `ampx` synth, no `Resource: "*"` on application policies, guest access disabled, no secrets in source, `amplify_outputs.json` ignored, `bun run typecheck` and `bun run build`
    - _Requirements: 1.2, 1.4, 1.5, 3.5, 11.6, 14.5_
  - [x] 12.3 Add alarms
    - CloudWatch alarms on queue depth and job failure count with configured thresholds
    - _Requirements: 15.7_

- [x] 13. Final checkpoint
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Task 10.4 changes the `api.trackdub` repository. The admin screens in task 10.2 need it before they work against Cognito sessions.
- Task 6.1 adapters, and tasks 6.9 and 6.10, depend on the final SnapSoft queue, status and cancel interface. Build against the fakes first.
- Task 11 must keep the Billing_Flag off. Do not create or archive live Stripe prices without explicit approval.
- Task 4.1 includes a check that Cognito accepts the Microsoft OIDC issuer URL.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "2.4", "2.7", "2.11", "2.16", "2.18", "2.20", "4.1", "5.3"] },
    { "id": 3, "tasks": ["2.2", "2.3", "2.5", "2.6", "2.8", "2.9", "2.10", "2.12", "2.13", "2.14", "2.15", "2.17", "2.19", "2.21", "2.22", "2.23", "4.2", "5.1"] },
    { "id": 4, "tasks": ["3", "4.3", "4.4", "5.2", "6.1"] },
    { "id": 5, "tasks": ["6.2", "6.3", "6.8", "6.9", "6.10", "8.1", "11.1", "11.3"] },
    { "id": 6, "tasks": ["6.4", "6.5", "6.6", "6.7", "8.2", "8.3", "10.1", "10.4", "11.2", "11.5"] },
    { "id": 7, "tasks": ["7", "8.4", "9.1", "9.2", "10.2", "10.3"] },
    { "id": 8, "tasks": ["9.3", "9.4", "11.4", "12.3"] },
    { "id": 9, "tasks": ["9.5", "9.6", "12.1"] },
    { "id": 10, "tasks": ["12.2"] },
    { "id": 11, "tasks": ["13"] }
  ]
}
```
