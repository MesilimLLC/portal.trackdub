import { a, defineData, type ClientSchema } from '@aws-amplify/backend';
import { billing } from '../functions/billing/resource';
import { artifactUrl } from '../functions/artifact-url/resource';
import { cancelJob } from '../functions/cancel-job/resource';
import { statusIngest } from '../functions/status-ingest/resource';
import { createJob } from '../functions/create-job/resource';
import { reconcile } from '../functions/reconcile/resource';
import { reserveUpload } from '../functions/reserve-upload/resource';

/**
 * Functions that write to the models below (tasks 6.x). Add each function
 * here once it exists, e.g.:
 *
 *   import { createJob } from '../functions/create-job/resource';
 *   const functionsAccess = [createJob, statusIngest, ...];
 *
 * Then append `...functionsAccess.map((fn) => allow.resource(fn))` to the
 * rules of every model that function writes. Until then the models have no
 * client write rules and no function rules, so nothing can write to them.
 *
 * Also pending (add with their handlers, tasks 6.x): custom operations
 * reserveUpload, createJob, cancelJob, getArtifactUrl, createInvitation,
 * revokeInvitation, setSignupMode, startCheckout, openBillingPortal.
 */
// const functionsAccess = [] as const; // TODO(6.x): fill in with defineFunction resources.

// Amplify rejects a model with no rules, so models with no client access are
// tied to a group that is never defined in defineAuth: nobody can use it.
// Writes come only from Lambdas via allow.resource(fn) (tasks 6.x).
const NO_CLIENT_GROUP = 'internal-no-client-access';

/** Explicit GSI name so backend.ts can pass it to the pre-sign-up function. */
export const INVITATION_EMAIL_INDEX = 'byEmailNormalized';

/** Job GSI on ownerSub, used by create-job to count a caller's jobs. */
export const JOB_OWNER_INDEX = 'byOwnerSub';

/** UserProfile GSI on stripeCustomerId, used by stripe-webhook to resolve a user. */
export const USERPROFILE_CUSTOMER_INDEX = 'byStripeCustomerId';

// Duplicate detection: create on an existing id fails, which
// Idempotency and StripeEvent rely on.
const schema = a.schema({
  JobStatus: a.enum([
    'uploading',
    'queued',
    'running',
    'cancel_requested',
    'canceled',
    'succeeded',
    'failed',
  ]),
  Readiness: a.enum(['qualified', 'experimental']),
  SignupMode: a.enum(['invite_only', 'open']),

  Artifact: a.customType({
    name: a.string().required(),
    key: a.string().required(),
    // GraphQL Int is 32-bit; artifacts can exceed 2 GiB. Float is 64-bit-safe
    // for byte counts well past Number.MAX_SAFE_INTEGER.
    sizeBytes: a.float().required(),
  }),
  ReserveUploadResult: a.customType({
    uploadId: a.string().required(),
    uploadKey: a.string().required(),
    url: a.string().required(),
    expiresAt: a.datetime().required(),
    // JSON object of headers the browser must send with the PUT.
    headers: a.json().required(),
  }),
  Limits: a.customType({
    maxActive: a.integer().required(),
    maxPerDay: a.integer().required(),
  }),
  Deadlines: a.customType({
    queuedMaxMs: a.integer().required(),
    runningMaxMs: a.integer().required(),
  }),

  Job: a
    .model({
      id: a.id().required(),
      ownerSub: a.string().required(),
      source: a.string().required(),
      target: a.string().required(),
      preset: a.string().required(),
      projectName: a.string(),
      status: a.ref('JobStatus').required(),
      failureReason: a.string(),
      failedByTimeout: a.boolean().required(),
      uploadKey: a.string().required(),
      queuedAt: a.datetime().required(),
      enqueuedAt: a.datetime(),
      startedAt: a.datetime(),
      finishedAt: a.datetime(),
      artifacts: a.ref('Artifact').array(),
      createdAt: a.datetime().required(),
    })
    // create-job counts a caller's jobs through this index.
    .secondaryIndexes((i) => [i('ownerSub').name(JOB_OWNER_INDEX)])
    .authorization((allow) => [
      allow.ownerDefinedIn('ownerSub').identityClaim('sub').to(['read']),
    ]),

  Idempotency: a
    .model({
      id: a.id().required(),
      jobId: a.id().required(),
    })
    .authorization((allow) => [allow.group(NO_CLIENT_GROUP).to(['read'])]),

  Invitation: a
    .model({
      id: a.id().required(),
      emailNormalized: a.string().required(),
      createdBy: a.string().required(),
      createdAt: a.datetime().required(),
      usedAt: a.datetime(),
      revokedAt: a.datetime(),
    })
    // Pre-sign-up looks invitations up by email through this index.
    .secondaryIndexes((i) => [i('emailNormalized').name(INVITATION_EMAIL_INDEX)])
    .authorization((allow) => [allow.group('admin').to(['read'])]),

  UserProfile: a
    .model({
      id: a.id().required(),
      // Equals id (the Cognito sub); owner rules need a separate field.
      ownerSub: a.string().required(),
      email: a.string().required(),
      stripeCustomerId: a.string(),
      createdAt: a.datetime().required(),
    })
    // stripe-webhook resolves the user from the Stripe customer id.
    .secondaryIndexes((i) => [i('stripeCustomerId').name(USERPROFILE_CUSTOMER_INDEX)])
    .authorization((allow) => [
      allow.ownerDefinedIn('ownerSub').identityClaim('sub').to(['read']),
    ]),

  LanguagePair: a
    .model({
      id: a.id().required(),
      source: a.string().required(),
      target: a.string().required(),
      preset: a.string().required(),
      readiness: a.ref('Readiness').required(),
    })
    .authorization((allow) => [allow.authenticated().to(['read'])]),

  AppConfig: a
    .model({
      id: a.id().required(),
      signupMode: a.ref('SignupMode').required(),
      billingEnabled: a.boolean().required(),
      limits: a.ref('Limits').required(),
      deadlines: a.ref('Deadlines').required(),
      changedBy: a.string().required(),
      changedAt: a.datetime().required(),
    })
    .authorization((allow) => [allow.authenticated().to(['read'])]),

  Entitlement: a
    .model({
      id: a.id().required(),
      // Equals id (the Cognito sub); owner rules need a separate field.
      ownerSub: a.string().required(),
      plan: a.string().required(),
      allowsJobs: a.boolean().required(),
      periodEnd: a.datetime(),
      lastEventCreated: a.integer().required(),
      lastEventId: a.string().required(),
      subscriptionId: a.string().required(),
      status: a.string().required(),
    })
    .authorization((allow) => [
      allow.ownerDefinedIn('ownerSub').identityClaim('sub').to(['read']),
    ]),

  UsageRecord: a
    .model({
      id: a.id().required(),
      ownerSub: a.string().required(),
      source: a.string().required(),
      target: a.string().required(),
      inputSeconds: a.float(),
      finalStatus: a.string().required(),
    })
    .authorization((allow) => [
      allow.ownerDefinedIn('ownerSub').identityClaim('sub').to(['read']),
    ]),

  StripeEvent: a
    .model({
      id: a.id().required(),
      processedAt: a.datetime().required(),
    })
    .authorization((allow) => [allow.group(NO_CLIENT_GROUP).to(['read'])]),
  // Idempotent job submission; a reused key returns the original job.
  createJob: a
    .mutation()
    .arguments({
      uploadId: a.string().required(),
      source: a.string().required(),
      target: a.string().required(),
      idempotencyKey: a.string().required(),
      projectName: a.string(),
    })
    .returns(a.ref('Job'))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(createJob)),
  // Returns a presigned PUT (15 minutes) bound to length and SHA-256.
  reserveUpload: a
    .mutation()
    .arguments({
      contentType: a.string().required(),
      sizeBytes: a.integer().required(),
      sha256: a.string().required(),
    })
    .returns(a.ref('ReserveUploadResult').required())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(reserveUpload)),
  // Returns the job's new status.
  cancelJob: a
    .mutation()
    .arguments({ jobId: a.string().required() })
    .returns(a.string().required())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(cancelJob)),
  // Returns a presigned download URL (5 minutes).
  getArtifactUrl: a
    .query()
    .arguments({ jobId: a.string().required(), name: a.string().required() })
    .returns(a.string().required())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(artifactUrl)),
  // Returns a Stripe Checkout URL for an allowed price (billing flag must be on).
  startCheckout: a
    .mutation()
    .arguments({ priceId: a.string().required() })
    .returns(a.string().required())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(billing)),
  // Returns a Stripe billing portal URL.
  openBillingPortal: a
    .mutation()
    .returns(a.string().required())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(billing)),
})
  // Schema-level function access (model-level rules cannot use allow.resource).
  // reconcile reads/updates Job, reads AppConfig and LanguagePair. Its IAM is
  // scoped per table in backend.ts.
  .authorization((allow) => [
    allow.resource(createJob),
    allow.resource(cancelJob),
    allow.resource(reconcile).to(['query', 'mutate']),
    // status-ingest writes Job/UsageRecord directly through DynamoDB (grants in backend.ts).
    allow.resource(statusIngest),
  ]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: { defaultAuthorizationMode: 'userPool' },
});
