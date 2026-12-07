# Requirements Document

## Introduction

The Trackdub Portal (`portal.trackdub`) is a client-rendered TanStack Start SPA. Today it authenticates against Better Auth on the Cloudflare Worker at `api.trackdub.com` and submits dubbing jobs through that Worker's `/api/jobs` endpoints.

The SnapSoft proof of concept produced an AWS GPU job path: a queue feeds an EC2 GPU Worker that reads input from and writes artifacts to S3. This revamp lets the Portal use that path. An AWS Amplify Gen2 backend provides sign-in (Amazon Cognito), file upload (S3), and job submission and status for the SnapSoft job path. Admin features for users, licenses and keys keep calling the existing `api.trackdub.com` API. License activation stays on Cloudflare.

Assumptions to confirm during design:

- The POC repository documents state that the POC success criteria were not yet met as of 2026-11-28, and that Cloudflare job-status wiring is out of scope for the POC. This spec assumes SnapSoft delivers a stable queue and bucket interface (message format, run and artifact layout, status signal) that the Amplify backend can consume. The exact interface is a design input, not a requirement here.
- The cloud presets approved today cover only English to Spanish (`poc-server-v1`) and English to Chinese (`poc-server-zh-v1`), but the Trackdub translation router and model catalog already handle many more languages. The Portal therefore treats the supported language set as data from a Language_Catalog, not as a hardcoded list, so new pairs appear when a preset is approved and qualified for the GPU_Worker.
- Sign-in offers email and password plus Google and Microsoft. Apple sign-in is deferred until there is an Apple Developer Program membership; the pre-sign-up trigger keeps its Apple handling so it can be added back with configuration only. SAML or OIDC federation is configurable for later enterprise customers.
- Sign-up is invite-only at launch. The design supports opening sign-up to anyone with a verified email address or verified social identity by changing one configuration setting, without a code change. Admins are always assigned manually.
- Stripe billing is planned, not launched. This spec builds the integration points (customer mapping, webhook intake, entitlement checks) behind a disabled feature flag. Pricing models, Stripe prices and the choice between subscriptions, prepaid credits or usage-based billing are decisions for design. Creating or archiving live Stripe prices needs explicit approval from the product owner.
- The SnapSoft POC lists billing as out of scope for the GPU_Worker, so metering data for billing must come from Job records created by the Job_Service, not from the GPU_Worker.

## Glossary

- **Portal**: The `portal.trackdub` web application delivered to browsers.
- **Amplify_Backend**: The AWS Amplify Gen2 backend defined in TypeScript under `amplify/`, including auth, data, storage and function resources.
- **Auth_Service**: The Amazon Cognito user pool and identity configuration defined by the Amplify_Backend.
- **Job_Service**: The Amplify_Backend data model and functions that create, track, cancel and list dubbing jobs.
- **Storage_Service**: The private S3 bucket managed by the Amplify_Backend for input media and output artifacts.
- **Job_Queue**: The SQS queue consumed by the SnapSoft GPU Worker.
- **GPU_Worker**: The SnapSoft EC2 GPU process that consumes the Job_Queue, runs the Trackdub pipeline, and writes artifacts to S3.
- **Legacy_API**: The Cloudflare Worker at `api.trackdub.com` (Better Auth, D1) that serves `/api/users`, `/api/licenses`, `/api/keys` and license activation.
- **Language_Catalog**: The versioned list of source languages, target languages and approved presets that the Job_Service exposes. Each entry has a BCP-47 code, a display name, and a readiness level of `qualified` or `experimental`.
- **Job**: One dubbing request owned by a single signed-in user, with a source language, a target language, an input media reference and a status.
- **Job_Status**: One of `uploading`, `queued`, `running`, `cancel_requested`, `canceled`, `succeeded`, `failed`.
- **Artifact**: A file produced by a succeeded Job, such as the dubbed video, subtitles or the result manifest.
- **Admin_User**: A signed-in user that belongs to the `admin` group in the Auth_Service.
- **Signup_Mode**: A backend configuration setting with value `invite_only` or `open`. The launch value is `invite_only`.
- **Invitation**: A single-use, expiring record created by an Admin_User that lets one email address create an account while Signup_Mode is `invite_only`.
- **Billing_Service**: The Amplify_Backend functions and data that integrate with Stripe.
- **Billing_Flag**: A backend configuration setting that enables or disables Billing_Service behavior. The launch value is disabled.
- **Entitlement**: A record of what a user may do, such as the remaining job allowance or plan tier, derived from Stripe state.
- **Hosting**: AWS Amplify Hosting for the Portal.
- **Sandbox**: A per-developer Amplify Gen2 cloud sandbox environment started with `npx ampx sandbox`.

## Requirements

### Requirement 1: Amplify Gen2 backend foundation

**User Story:** As a developer, I want the Portal backend defined as Amplify Gen2 code, so that auth, data, storage and functions are versioned and reproducible.

#### Acceptance Criteria

1. THE Amplify_Backend SHALL define auth, data, storage and function resources in TypeScript under `amplify/` and combine them in `amplify/backend.ts`.
2. THE Portal SHALL read backend configuration from the generated `amplify_outputs.json` and SHALL NOT commit that file to version control.
3. WHEN a developer runs `npx ampx sandbox`, THE Amplify_Backend SHALL deploy an isolated Sandbox that the local Portal can use.
4. THE Amplify_Backend SHALL store every credential and API key as an Amplify secret and SHALL NOT place secrets in source files or logs.
5. THE Amplify_Backend SHALL scope IAM permissions to named resource ARNs and SHALL NOT grant `*` resource access in production.

### Requirement 2: Sign-in with Cognito

**User Story:** As a customer, I want to create an account and sign in with email and password, Google or Microsoft, so that I can use the Portal with the identity I already have.

#### Acceptance Criteria

1. THE Auth_Service SHALL support email and password sign-in.
2. THE Auth_Service SHALL support Google and Microsoft as social sign-in providers.
3. WHERE a SAML or OIDC identity provider is configured, THE Auth_Service SHALL accept sign-in through that provider.
4. WHILE Signup_Mode is `invite_only`, THE Auth_Service SHALL create an account only for an email address that has an unexpired, unused Invitation.
5. IF Signup_Mode is `invite_only` and a visitor signs up or signs in with a social provider without a valid Invitation for the verified email, THEN THE Auth_Service SHALL NOT create an account and THE Portal SHALL tell the visitor that sign-up is by invitation.
6. WHILE Signup_Mode is `open`, THE Auth_Service SHALL create an account for any visitor with a verified email address.
7. WHEN an Admin_User changes Signup_Mode, THE Amplify_Backend SHALL apply the change without a code deployment and SHALL record who changed it and when.
8. WHEN a visitor signs up with email and password, THE Auth_Service SHALL require the visitor to verify the email address with a one-time code before the account can create Jobs.
9. WHEN a user signs in with a social provider whose verified email matches an existing account, THE Auth_Service SHALL link the identity to that account and SHALL NOT create a duplicate account.
10. IF a social provider does not return a verified email address, THEN THE Auth_Service SHALL reject the sign-in and THE Portal SHALL tell the user to use another method.
11. WHEN a user signs in successfully, THE Portal SHALL route the user to the dashboard.
12. IF a user enters invalid credentials, THEN THE Portal SHALL show an error message that does not reveal whether the email address exists.
13. WHEN a user requests a password reset, THE Portal SHALL start the Cognito reset flow and accept the emailed code and a new password.
14. THE Auth_Service SHALL enforce a minimum password length of 12 characters.
15. WHEN a user signs out, THE Portal SHALL clear the local session and route the user to the sign-in page.
16. IF an unauthenticated visitor requests a route under `_authenticated`, THEN THE Portal SHALL redirect the visitor to the sign-in page.

### Requirement 3: Authorization and roles

**User Story:** As an operator, I want users limited to their own data and admins separated from customers, so that customer media and jobs stay private.

#### Acceptance Criteria

1. THE Auth_Service SHALL define an `admin` group.
2. THE Job_Service SHALL authorize every Job read and write so that only the owning user can access that Job.
3. IF a user requests a Job owned by another user, THEN THE Job_Service SHALL return a not-found response.
4. THE Storage_Service SHALL authorize object access by owner identity so that a user can read and write only that user's own objects.
5. THE Amplify_Backend SHALL NOT enable guest (unauthenticated) access to the Job_Service.
6. WHILE a user is not an Admin_User, THE Portal SHALL hide admin navigation and routes.
7. THE Amplify_Backend SHALL NOT enable guest (unauthenticated) access to the Storage_Service, independently of the Job_Service setting.

### Requirement 4: Media upload

**User Story:** As a customer, I want to upload a source video securely from the browser, so that I can create a dubbing job.

#### Acceptance Criteria

1. WHEN a user selects a file, THE Portal SHALL accept only MP4 audio or video files of at most 1 GiB.
2. IF a selected file is not MP4 or exceeds 1 GiB, THEN THE Portal SHALL reject the file and show the reason before any upload starts.
3. WHEN a user starts an upload, THE Job_Service SHALL issue a short-lived presigned upload URL for a server-chosen object key and THE Portal SHALL upload the file directly to the Storage_Service with that URL.
4. WHILE an upload is in progress, THE Portal SHALL show upload progress and allow the user to cancel the upload.
5. WHILE a draft Job is in `uploading` state, including after an upload fails, is canceled or a file is rejected, THE Portal SHALL allow the user to retry the upload or discard the draft.
6. THE Storage_Service SHALL block public access, enable server-side encryption, and place each user's objects under a path scoped to that user's identity.

### Requirement 5: Job creation

**User Story:** As a customer, I want to start a dub from an uploaded video, so that the GPU Worker processes it.

#### Acceptance Criteria

1. THE Portal SHALL populate the source and target language selectors from the Language_Catalog and SHALL NOT contain a hardcoded list of language pairs.
2. WHEN a user submits a Job whose upload has completed, THE Job_Service SHALL create the Job record and enqueue one message to the Job_Queue.
3. THE Job_Service SHALL send in the Job_Queue message only the Job ID, the owner ID, the input object reference, the source language code, the target language code, and an approved preset name.
4. THE Job_Service SHALL NOT accept client-supplied commands, model identifiers, file paths or bucket names.
5. WHEN a user submits the same Job twice with the same idempotency key, THE Job_Service SHALL create exactly one Job and one queue message.
6. WHEN a user submits a request with an idempotency key that was already used by that user, THE Job_Service SHALL return the original Job unchanged, even if the language pair or input reference in the new request differs.
7. IF the Job_Queue rejects the message, THEN THE Job_Service SHALL set the Job to `failed` with a reason and SHALL NOT leave the Job in `queued`.
8. IF the input object does not exist or does not belong to the user, THEN THE Job_Service SHALL reject the submission with a validation error.
9. IF the submitted language pair is not in the Language_Catalog, THEN THE Job_Service SHALL reject the submission with a validation error naming the unsupported pair.

### Requirement 6: Language catalog and full language support

**User Story:** As a customer, I want to pick from every language Trackdub can dub, so that I am not limited to the first two proof-of-concept pairs.

#### Acceptance Criteria

1. THE Job_Service SHALL serve the Language_Catalog to signed-in users.
2. THE Language_Catalog SHALL map each supported language pair to exactly one approved preset name.
3. WHEN an operator adds an approved preset to the Language_Catalog, THE Portal SHALL offer the new language pair without a Portal code change.
4. THE Language_Catalog SHALL include English to Spanish and English to Chinese as `qualified` pairs at launch.
5. WHERE a language pair has readiness level `experimental`, THE Portal SHALL label the pair as experimental and show that audio quality is not verified.
6. WHERE a language pair has readiness level `experimental`, THE Portal SHALL allow Job submission while the quality-not-verified warning is shown.
7. WHEN a user chooses a source language, THE Portal SHALL limit the target language selector to targets that the Language_Catalog supports for that source.
8. IF the Language_Catalog cannot be loaded, THEN THE Portal SHALL show an error state with a retry action and SHALL NOT allow Job submission.
9. THE Portal SHALL display language names in the user's locale and submit BCP-47 codes.
10. THE Portal SHALL support right-to-left and non-Latin language names in selectors and Job lists.

### Requirement 7: Job status and history

**User Story:** As a customer, I want to see where my jobs are, so that I know when a dub is ready.

#### Acceptance Criteria

1. THE Portal SHALL list the signed-in user's Jobs ordered by creation time, newest first.
2. THE Portal SHALL show each Job's source language, target language, Job_Status and timestamps.
3. WHEN the GPU Worker reports a status change, THE Job_Service SHALL update the Job record to the corresponding Job_Status.
4. WHILE a Job detail page is open, THE Portal SHALL display status changes without a manual page reload.
5. IF the GPU Worker reports a failure, THEN THE Job_Service SHALL store a user-safe failure reason and THE Portal SHALL display it.
6. THE Job_Service SHALL NOT include stack traces, file paths, bucket names or credentials in any value shown to the user.
7. IF a Job stays in `queued` or `running` longer than its configured deadline, THEN THE Job_Service SHALL set the Job to `failed` with a timeout reason.
8. WHEN the GPU_Worker reports a status for a Job that the Job_Service set to `failed` because of a timeout, THE Job_Service SHALL apply the reported status and replace the timeout reason.
9. THE Job_Service SHALL accept status updates only from the GPU Worker's authenticated identity.

### Requirement 8: Cancel a job

**User Story:** As a customer, I want to cancel a job I no longer need, so that I do not wait for or keep unwanted output.

#### Acceptance Criteria

1. WHEN a user cancels a `queued` Job, THE Job_Service SHALL set the Job to `canceled`.
2. WHEN a user cancels a `running` Job, THE Job_Service SHALL set the Job to `cancel_requested` and signal the GPU Worker.
3. WHEN the GPU Worker confirms that processing stopped, THE Job_Service SHALL set the Job to `canceled`.
4. IF a Job is already `succeeded`, `failed` or `canceled`, THEN THE Job_Service SHALL reject a cancel request with a state error.

### Requirement 9: Artifact download

**User Story:** As a customer, I want to download my finished dub and subtitles, so that I can publish them.

#### Acceptance Criteria

1. WHEN a Job is `succeeded`, THE Portal SHALL list the Job's Artifacts with name and size.
2. WHEN a user selects an Artifact, THE Portal SHALL download it through a short-lived signed URL that expires within five minutes.
3. THE Job_Service SHALL issue a signed URL only to the owner of the Job.
4. IF a signed URL has expired, THEN THE Portal SHALL request a new URL when the user selects the Artifact again.
5. WHILE a Job is not `succeeded`, THE Portal SHALL NOT show Artifact download actions.
6. WHILE a Job is `succeeded`, THE Portal SHALL show Artifact download actions.

### Requirement 10: Admin features through the Legacy_API

**User Story:** As an Admin_User, I want to keep managing users, licenses and keys, so that existing operations are not interrupted.

#### Acceptance Criteria

1. WHILE a user is an Admin_User, THE Portal SHALL provide the existing users, licenses and keys screens.
2. WHEN an admin screen needs data, THE Portal SHALL call the Legacy_API for `/api/users`, `/api/licenses` and `/api/keys`.
3. THE Portal SHALL authenticate admin requests to the Legacy_API with a method that the Legacy_API verifies independently of the Portal's route guards.
4. IF the Legacy_API rejects a request as unauthorized, THEN THE Portal SHALL show an access-denied message and SHALL NOT expose Legacy_API error details.
5. THE Portal SHALL NOT change license activation behavior, which remains on the Legacy_API.

### Requirement 11: Hosting, environments and delivery

**User Story:** As a developer, I want the Portal built and deployed with the backend, so that releases are repeatable.

#### Acceptance Criteria

1. THE Hosting SHALL build the Portal and deploy the Amplify_Backend from the same repository branch.
2. WHEN a commit is pushed to the production branch, THE Hosting SHALL deploy the backend and the Portal for that commit.
3. THE Amplify_Backend SHALL provide separate Sandbox, staging and production environments with separate Cognito, data and storage resources.
4. THE Storage_Service SHALL configure CORS to allow only the Portal origin of its environment.
5. WHEN a pull request is opened, THE Hosting SHALL create a preview deployment with its own isolated, non-production backend.
6. WHEN a pull request is closed, THE Hosting SHALL remove that pull request's preview deployment and backend.
7. THE Portal SHALL keep `bun run build` and `bun run typecheck` passing in the delivery pipeline.

### Requirement 12: Invitations and sign-up control

**User Story:** As an Admin_User, I want to invite people and control when sign-up opens, so that I can onboard customers at a pace the GPU capacity supports.

#### Acceptance Criteria

1. WHILE a user is an Admin_User, THE Portal SHALL let the user create an Invitation for an email address.
2. WHEN an Admin_User creates an Invitation, THE Amplify_Backend SHALL send the invited address an email with a sign-up link.
3. THE Amplify_Backend SHALL expire an Invitation after seven days and SHALL mark it used after one successful sign-up.
4. IF a sign-up completes at the same instant that an Invitation's seven-day window ends, THEN THE Amplify_Backend SHALL accept the sign-up and mark the Invitation used.
5. WHILE a user is an Admin_User, THE Portal SHALL list Invitations with their state (`pending`, `used`, `expired`, `revoked`) and allow revoking a `pending` Invitation.
6. IF a visitor uses an expired, used or revoked Invitation, THEN THE Portal SHALL tell the visitor to request a new invitation.
7. THE Amplify_Backend SHALL set Signup_Mode to `invite_only` in every environment at first deployment.
8. WHEN an Admin_User sets Signup_Mode to `open`, THE Portal SHALL require the Admin_User to confirm the change.

### Requirement 13: Stripe billing integration (planned, disabled at launch)

**User Story:** As a product owner, I want the Portal ready to charge customers through Stripe, so that billing can be switched on later without re-architecting the job flow.

#### Acceptance Criteria

1. WHILE the Billing_Flag is disabled, THE Job_Service SHALL NOT require an Entitlement to create a Job.
2. WHILE the Billing_Flag is enabled, THE Job_Service SHALL reject Job creation when the user has no Entitlement that allows it, with an error that names the required plan.
3. WHEN a user first needs billing, THE Billing_Service SHALL create exactly one Stripe customer for that user and store the Stripe customer ID on the user's account record.
4. WHEN the Billing_Service needs a Stripe customer for a user, THE Billing_Service SHALL check for a stored Stripe customer ID first and reuse it if present, including on retried or concurrent requests.
5. WHEN a user chooses a plan, THE Billing_Service SHALL create a Stripe Checkout session for the selected approved price and return its URL to the Portal.
6. THE Portal SHALL let a billed user open the Stripe customer portal to manage payment methods and subscriptions.
7. WHEN Stripe sends a webhook event, THE Billing_Service SHALL verify the Stripe signature before processing the event.
8. IF a webhook signature is invalid, THEN THE Billing_Service SHALL reject the request and SHALL NOT change any Entitlement.
9. WHEN the Billing_Service receives the same Stripe event ID more than once, THE Billing_Service SHALL apply its effect exactly once.
10. WHEN a verified Stripe event changes a subscription or payment state, THE Billing_Service SHALL update the user's Entitlement to match.
11. THE Billing_Service SHALL record per-Job usage (Job ID, owner, language pair, input duration, final Job_Status) from the Job_Service records so that usage-based or credit-based pricing can be added.
12. THE Billing_Service SHALL NOT store card numbers or other raw payment details and SHALL keep Stripe API keys and webhook secrets as Amplify secrets.
13. THE Billing_Service SHALL read plan and price identifiers from configuration and SHALL NOT create or archive live Stripe prices without explicit approval from the product owner.
14. THE Amplify_Backend SHALL support Stripe test mode in Sandbox, preview and staging environments and live mode only in production.

### Requirement 14: Revamped Portal experience

**User Story:** As a customer, I want a clear Portal that focuses on creating and tracking dubs, so that I can finish a task without guidance.

#### Acceptance Criteria

1. THE Portal SHALL present the dashboard, new-job, job-detail and job-list screens as the primary navigation for non-admin users.
2. THE Portal SHALL use literal, task-focused wording on all screens.
3. WHEN a screen waits for data, THE Portal SHALL show a loading state, and WHEN a request fails, THE Portal SHALL show an error state with a retry action.
4. THE Portal SHALL meet WCAG 2.1 AA for keyboard operation and color contrast on the sign-in, new-job and job-detail screens.
5. THE Portal SHALL remove Better Auth client code and cookie-session code from the non-admin job flow after the Cognito flow replaces it.

### Requirement 15: Observability and operational safety

**User Story:** As an operator, I want to see failures and limit abuse, so that I can run the job path safely.

#### Acceptance Criteria

1. THE Job_Service SHALL log each Job state transition with Job ID, owner ID hash and timestamp.
2. THE Job_Service SHALL NOT log signed URLs, tokens or media content.
3. THE Job_Service SHALL limit each user to at most five Jobs in `queued` or `running` state at one time.
4. THE Job_Service SHALL limit each user to a configured number of new Jobs per day to bound GPU cost, including after Signup_Mode changes to `open`.
5. WHILE a user's email address is unverified, THE Job_Service SHALL reject Job creation and upload requests from that user.
6. IF a user exceeds the active-Job limit, THEN THE Job_Service SHALL reject the new submission with a limit error.
7. WHEN the Job_Queue message count or Job failure count crosses a configured threshold, THE Amplify_Backend SHALL raise an alarm.
