import { a, defineData, type ClientSchema } from "@aws-amplify/backend";
import { artifactUrl } from "../functions/artifact-url/resource";
import { billing } from "../functions/billing/resource";
import { cancelJob } from "../functions/cancel-job/resource";
import { createJob } from "../functions/create-job/resource";
import { invitations } from "../functions/invitations/resource";
import { reserveUpload } from "../functions/reserve-upload/resource";

const JOB_STATUSES = [
  "uploading",
  "queued",
  "running",
  "cancel_requested",
  "canceled",
  "succeeded",
  "failed",
] as const;

/**
 * Every write comes from a Lambda writing straight to DynamoDB (see
 * functions/_lib/dynamo.ts). Clients get read access only, scoped to their own
 * rows; there are no guest rules anywhere. Models that no client should read
 * (Idempotency, StripeEvent) are readable by the admin group for diagnostics.
 */
const schema = a.schema({
  Artifact: a.customType({
    name: a.string().required(),
    key: a.string().required(),
    sizeBytes: a.integer(),
  }),

  Job: a
    .model({
      ownerSub: a.string().required(),
      source: a.string().required(),
      target: a.string().required(),
      preset: a.string().required(),
      status: a.enum([...JOB_STATUSES]),
      failedByTimeout: a.boolean().default(false),
      failureReason: a.string(),
      uploadKey: a.string().required(),
      createdAt: a.datetime().required(),
      queuedAt: a.datetime().required(),
      enqueuedAt: a.datetime(),
      startedAt: a.datetime(),
      finishedAt: a.datetime(),
      artifacts: a.ref("Artifact").array(),
    })
    .secondaryIndexes((index) => [
      index("ownerSub").sortKeys(["createdAt"]).name("byOwner"),
      index("status").sortKeys(["queuedAt"]).name("byStatus"),
    ])
    .disableOperations(["mutations"])
    .authorization((allow) => [allow.ownerDefinedIn("ownerSub").identityClaim("sub").to(["read"])]),

  Idempotency: a
    .model({ jobId: a.string().required() })
    .disableOperations(["mutations"])
    .authorization((allow) => [allow.group("admin").to(["read"])]),

  Invitation: a
    .model({
      emailNormalized: a.string().required(),
      createdBy: a.string().required(),
      usedAt: a.datetime(),
      revokedAt: a.datetime(),
    })
    .secondaryIndexes((index) => [index("emailNormalized").name("byEmail")])
    .disableOperations(["mutations"])
    .authorization((allow) => [allow.group("admin").to(["read"])]),

  UserProfile: a
    .model({
      ownerSub: a.string().required(),
      email: a.string().required(),
      stripeCustomerId: a.string(),
    })
    .secondaryIndexes((index) => [index("stripeCustomerId").name("byStripeCustomer")])
    .disableOperations(["mutations"])
    .authorization((allow) => [allow.ownerDefinedIn("ownerSub").identityClaim("sub").to(["read"])]),

  LanguagePair: a
    .model({
      source: a.string().required(),
      target: a.string().required(),
      preset: a.string().required(),
      readiness: a.enum(["qualified", "experimental"]),
    })
    .disableOperations(["mutations"])
    .authorization((allow) => [allow.authenticated().to(["read"])]),

  AppConfig: a
    .model({
      signupMode: a.enum(["invite_only", "open"]),
      billingEnabled: a.boolean().default(false),
      maxActiveJobs: a.integer().required(),
      maxJobsPerDay: a.integer().required(),
      queuedDeadlineSec: a.integer().required(),
      runningDeadlineSec: a.integer().required(),
      changedBy: a.string(),
      changedAt: a.datetime(),
    })
    .disableOperations(["mutations"])
    .authorization((allow) => [allow.authenticated().to(["read"])]),

  Entitlement: a
    .model({
      ownerSub: a.string().required(),
      plan: a.string().required(),
      allowsJobs: a.boolean().required(),
      periodEnd: a.integer(),
      lastEventCreated: a.integer().required(),
      subscriptions: a.json(),
    })
    .disableOperations(["mutations"])
    .authorization((allow) => [allow.ownerDefinedIn("ownerSub").identityClaim("sub").to(["read"])]),

  UsageRecord: a
    .model({
      ownerSub: a.string().required(),
      source: a.string().required(),
      target: a.string().required(),
      inputSeconds: a.float(),
      finalStatus: a.enum([...JOB_STATUSES]),
    })
    .disableOperations(["mutations"])
    .authorization((allow) => [allow.ownerDefinedIn("ownerSub").identityClaim("sub").to(["read"])]),

  StripeEvent: a
    .model({ processedAt: a.datetime().required() })
    .disableOperations(["mutations"])
    .authorization((allow) => [allow.group("admin").to(["read"])]),

  AuditEvent: a
    .model({
      actorSub: a.string().required(),
      action: a.string().required(),
      target: a.string().required(),
    })
    .disableOperations(["mutations"])
    .authorization((allow) => [allow.group("admin").to(["read"])]),

  // ── Custom operations (all handled by Lambdas) ────────────────────────────
  UploadReservation: a.customType({
    uploadId: a.string().required(),
    url: a.string().required(),
    headers: a.json().required(),
    expiresInSec: a.integer().required(),
  }),
  JobRef: a.customType({
    id: a.string().required(),
    status: a.string().required(),
    failureReason: a.string(),
  }),
  ArtifactLink: a.customType({ url: a.string().required(), expiresInSec: a.integer().required() }),
  InvitationRef: a.customType({
    id: a.string().required(),
    emailNormalized: a.string().required(),
  }),
  UrlResult: a.customType({ url: a.string().required() }),

  reserveUpload: a
    .mutation()
    .arguments({
      contentType: a.string().required(),
      sizeBytes: a.integer().required(),
      sha256: a.string().required(),
    })
    .returns(a.ref("UploadReservation"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(reserveUpload)),

  createJob: a
    .mutation()
    .arguments({
      uploadId: a.string().required(),
      source: a.string().required(),
      target: a.string().required(),
      idempotencyKey: a.string().required(),
    })
    .returns(a.ref("JobRef"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(createJob)),

  cancelJob: a
    .mutation()
    .arguments({ jobId: a.string().required() })
    .returns(a.ref("JobRef"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(cancelJob)),

  getArtifactUrl: a
    .query()
    .arguments({ jobId: a.string().required(), name: a.string().required() })
    .returns(a.ref("ArtifactLink"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(artifactUrl)),

  createInvitation: a
    .mutation()
    .arguments({ email: a.string().required() })
    .returns(a.ref("InvitationRef"))
    .authorization((allow) => [allow.group("admin")])
    .handler(a.handler.function(invitations)),

  revokeInvitation: a
    .mutation()
    .arguments({ id: a.string().required() })
    .returns(a.boolean())
    .authorization((allow) => [allow.group("admin")])
    .handler(a.handler.function(invitations)),

  setSignupMode: a
    .mutation()
    .arguments({ mode: a.string().required() })
    .returns(a.string())
    .authorization((allow) => [allow.group("admin")])
    .handler(a.handler.function(invitations)),

  startCheckout: a
    .mutation()
    .arguments({ priceId: a.string().required() })
    .returns(a.ref("UrlResult"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(billing)),

  openBillingPortal: a
    .mutation()
    .returns(a.ref("UrlResult"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(billing)),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: { defaultAuthorizationMode: "userPool" },
});
