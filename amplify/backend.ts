import { defineBackend } from "@aws-amplify/backend";
import { Duration, Stack } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subs from "aws-cdk-lib/aws-sns-subscriptions";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as ssm from "aws-cdk-lib/aws-ssm";
import * as cr from "aws-cdk-lib/custom-resources";
import { auth } from "./auth/resource";
import { postConfirmation } from "./auth/post-confirmation/resource";
import { preSignUp } from "./auth/pre-sign-up/resource";
import { corsOrigins, isProduction, portalOrigin, ssmPrefix } from "./environment";
import { data } from "./data/resource";
import { artifactUrl } from "./functions/artifact-url/resource";
import { billing } from "./functions/billing/resource";
import { cancelJob } from "./functions/cancel-job/resource";
import { createJob } from "./functions/create-job/resource";
import { invitations } from "./functions/invitations/resource";
import { reconcile } from "./functions/reconcile/resource";
import { reserveUpload } from "./functions/reserve-upload/resource";
import { statusIngest } from "./functions/status-ingest/resource";
import { stripeWebhook } from "./functions/stripe-webhook/resource";
import { seedItems, toAttributeValue } from "./seed/items";
import { storage } from "./storage/resource";

export const backend = defineBackend({
  auth,
  data,
  storage,
  preSignUp,
  postConfirmation,
  reserveUpload,
  createJob,
  cancelJob,
  artifactUrl,
  invitations,
  billing,
  statusIngest,
  reconcile,
  stripeWebhook,
});

const env = process.env;
const origin = portalOrigin();
const tables = backend.data.resources.tables;
const bucket = backend.storage.resources.bucket;
const dataStack = backend.data.stack;

type Fn = {
  addEnvironment: (k: string, v: string) => void;
  resources: { lambda: lambda.IFunction };
};

// ── Auth hardening ───────────────────────────────────────────────────────────
const { cfnIdentityPool, cfnUserPool, cfnUserPoolClient } = backend.auth.resources.cfnResources;
cfnIdentityPool.allowUnauthenticatedIdentities = false; // no guest access anywhere
cfnUserPool.policies = {
  passwordPolicy: {
    minimumLength: 12,
    requireLowercase: true,
    requireUppercase: true,
    requireNumbers: true,
    requireSymbols: false,
    temporaryPasswordValidityDays: 3,
  },
};
cfnUserPoolClient.preventUserExistenceErrors = "ENABLED";

// ── Storage hardening ────────────────────────────────────────────────────────
const cfnBucket = backend.storage.resources.cfnResources.cfnBucket;
cfnBucket.publicAccessBlockConfiguration = {
  blockPublicAcls: true,
  blockPublicPolicy: true,
  ignorePublicAcls: true,
  restrictPublicBuckets: true,
};
cfnBucket.bucketEncryption = {
  serverSideEncryptionConfiguration: [
    { serverSideEncryptionByDefault: { sseAlgorithm: "AES256" } },
  ],
};
cfnBucket.versioningConfiguration = { status: "Enabled" };
cfnBucket.corsConfiguration = {
  corsRules: [
    {
      allowedMethods: ["PUT", "GET", "HEAD"],
      allowedOrigins: corsOrigins(),
      allowedHeaders: ["*"],
      exposedHeaders: ["ETag"],
      maxAge: 3000,
    },
  ],
};

// ── Wiring helpers ───────────────────────────────────────────────────────────
type Access = "r" | "rw";
function grantTables(fn: Fn, grants: Record<string, Access>): void {
  for (const [model, mode] of Object.entries(grants)) {
    const table = tables[model];
    fn.addEnvironment(`TABLE_${model.toUpperCase()}`, table.tableName);
    if (mode === "rw") table.grantReadWriteData(fn.resources.lambda);
    else table.grantReadData(fn.resources.lambda);
  }
}

const sqsUrlFromArn = (arn: string): string => {
  const [, , , region, account, name] = arn.split(":");
  return `https://sqs.${region}.amazonaws.com/${account}/${name}`;
};
const JOB_QUEUE_ARN = env.JOB_QUEUE_ARN;
const WORKER_SIGNAL_QUEUE_ARN = env.WORKER_SIGNAL_QUEUE_ARN;
const WORKER_CANCEL_QUEUE_ARN = env.WORKER_CANCEL_QUEUE_ARN;

/** Grants `sqs:SendMessage` on exactly one named queue ARN. */
function allowSend(fn: Fn, arn: string | undefined, urlVar: string): void {
  if (!arn) return;
  fn.addEnvironment(urlVar, sqsUrlFromArn(arn));
  fn.resources.lambda.addToRolePolicy(
    new iam.PolicyStatement({ actions: ["sqs:SendMessage"], resources: [arn] }),
  );
}

// ── Job functions ────────────────────────────────────────────────────────────
for (const fn of [backend.reserveUpload, backend.createJob, backend.artifactUrl]) {
  fn.addEnvironment("UPLOAD_BUCKET", bucket.bucketName);
}
grantTables(backend.reserveUpload, { Job: "r", AppConfig: "r", Entitlement: "r" });
bucket.grantPut(backend.reserveUpload.resources.lambda, "uploads/*");

grantTables(backend.createJob, {
  Job: "rw",
  Idempotency: "rw",
  AppConfig: "r",
  LanguagePair: "r",
  Entitlement: "r",
});
bucket.grantRead(backend.createJob.resources.lambda, "uploads/*");
allowSend(backend.createJob, JOB_QUEUE_ARN, "JOB_QUEUE_URL");

grantTables(backend.cancelJob, { Job: "rw", UsageRecord: "rw" });
allowSend(backend.cancelJob, WORKER_CANCEL_QUEUE_ARN, "WORKER_CANCEL_QUEUE_URL");

grantTables(backend.artifactUrl, { Job: "r" });
if (env.ARTIFACT_BUCKET) {
  backend.artifactUrl.addEnvironment("ARTIFACT_BUCKET", env.ARTIFACT_BUCKET);
  backend.artifactUrl.resources.lambda.addToRolePolicy(
    new iam.PolicyStatement({
      actions: ["s3:GetObject"],
      resources: [`arn:aws:s3:::${env.ARTIFACT_BUCKET}/${env.ARTIFACT_PREFIX ?? "runs/"}*`],
    }),
  );
} else {
  bucket.grantRead(backend.artifactUrl.resources.lambda, "runs/*");
}

grantTables(backend.statusIngest, { Job: "rw", UsageRecord: "rw" });
if (WORKER_SIGNAL_QUEUE_ARN) {
  const signalQueue = sqs.Queue.fromQueueArn(
    Stack.of(backend.statusIngest.resources.lambda),
    "WorkerSignalQueue",
    WORKER_SIGNAL_QUEUE_ARN,
  );
  backend.statusIngest.resources.lambda.addEventSource(
    new SqsEventSource(signalQueue, { batchSize: 10, reportBatchItemFailures: true }),
  );
}

grantTables(backend.reconcile, { Job: "rw", AppConfig: "r", UsageRecord: "rw" });
allowSend(backend.reconcile, JOB_QUEUE_ARN, "JOB_QUEUE_URL");

// ── Invitations (SES) ────────────────────────────────────────────────────────
grantTables(backend.invitations, { Invitation: "rw", AppConfig: "rw", AuditEvent: "rw" });
backend.invitations.addEnvironment("PORTAL_ORIGIN", origin);
if (env.SES_FROM_ADDRESS) {
  backend.invitations.addEnvironment("SES_FROM_ADDRESS", env.SES_FROM_ADDRESS);
  const identity = env.SES_FROM_ADDRESS.split("@")[1] ?? env.SES_FROM_ADDRESS;
  const sesStack = Stack.of(backend.invitations.resources.lambda);
  backend.invitations.resources.lambda.addToRolePolicy(
    new iam.PolicyStatement({
      actions: ["ses:SendEmail"],
      resources: [`arn:aws:ses:${sesStack.region}:${sesStack.account}:identity/${identity}`],
    }),
  );
}

// ── Billing (stays disabled by the AppConfig flag) ───────────────────────────
grantTables(backend.billing, { UserProfile: "rw", AppConfig: "r" });
backend.billing.addEnvironment("PORTAL_ORIGIN", origin);
backend.billing.addEnvironment("STRIPE_ALLOWED_PRICES", env.STRIPE_ALLOWED_PRICES ?? "");
backend.billing.addEnvironment("STRIPE_LIVE_ALLOWED", isProduction() ? "true" : "false");

grantTables(backend.stripeWebhook, { StripeEvent: "rw", UserProfile: "r", Entitlement: "rw" });
backend.stripeWebhook.addEnvironment("STRIPE_PLANS", env.STRIPE_PLANS ?? "{}");
const webhookUrl = (backend.stripeWebhook.resources.lambda as lambda.Function).addFunctionUrl({
  // Stripe cannot sign with IAM; the handler verifies Stripe's HMAC signature first.
  authType: lambda.FunctionUrlAuthType.NONE,
});

// ── Auth triggers: publish table names through SSM (avoids a stack cycle) ────
const prefix = ssmPrefix();
for (const model of ["AppConfig", "Invitation", "UserProfile"]) {
  new ssm.StringParameter(dataStack, `TableParam${model}`, {
    parameterName: `${prefix}/table/${model}`,
    stringValue: tables[model].tableName,
  });
}
const triggers: Array<[Fn, string[], string[]]> = [
  [
    backend.preSignUp,
    ["AppConfig", "Invitation"],
    ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:UpdateItem"],
  ],
  [backend.postConfirmation, ["UserProfile"], ["dynamodb:PutItem"]],
];
for (const [fn, models, actions] of triggers) {
  const s = Stack.of(fn.resources.lambda);
  fn.addEnvironment("TABLE_PARAM_PREFIX", prefix);
  fn.resources.lambda.addToRolePolicy(
    new iam.PolicyStatement({
      actions: ["ssm:GetParameter"],
      resources: [`arn:aws:ssm:${s.region}:${s.account}:parameter${prefix}/table/*`],
    }),
  );
  fn.resources.lambda.addToRolePolicy(
    new iam.PolicyStatement({
      actions,
      // Amplify names tables <Model>-<apiId>-<env>; the API id is not known here.
      resources: models.flatMap((m) => [
        `arn:aws:dynamodb:${s.region}:${s.account}:table/${m}-*`,
        `arn:aws:dynamodb:${s.region}:${s.account}:table/${m}-*/index/*`,
      ]),
    }),
  );
}
// Link federated identities to an existing account (no new account is created).
{
  const s = Stack.of(backend.preSignUp.resources.lambda);
  backend.preSignUp.resources.lambda.addToRolePolicy(
    new iam.PolicyStatement({
      actions: ["cognito-idp:AdminLinkProviderForUser"],
      // The pool is the trigger target, so its ARN cannot be referenced here.
      resources: [`arn:aws:cognito-idp:${s.region}:${s.account}:userpool/*`],
    }),
  );
}
// Microsoft consumer accounts are verified by Microsoft; work tenants are not trusted by default.
backend.preSignUp.addEnvironment(
  "TRUSTED_EMAIL_PROVIDERS",
  env.TRUSTED_EMAIL_PROVIDERS ?? (env.MICROSOFT_TENANT_ID ? "" : "microsoft"),
);

// ── Launch seed: written once at environment creation, never overwritten ─────
const seedStack = backend.createStack("seed");
const seedNow = new Date().toISOString();
for (const { model, item } of seedItems(seedNow)) {
  const table = tables[model];
  const call: cr.AwsSdkCall = {
    service: "DynamoDB",
    action: "putItem",
    parameters: {
      TableName: table.tableName,
      Item: Object.fromEntries(Object.entries(item).map(([k, v]) => [k, toAttributeValue(v)])),
      ConditionExpression: "attribute_not_exists(id)",
    },
    physicalResourceId: cr.PhysicalResourceId.of(`seed-${model}-${item.id}`),
    ignoreErrorCodesMatching: "ConditionalCheckFailedException",
  };
  new cr.AwsCustomResource(seedStack, `Seed${model}${item.id}`.replace(/[^A-Za-z0-9]/g, ""), {
    onCreate: call,
    policy: cr.AwsCustomResourcePolicy.fromStatements([
      new iam.PolicyStatement({ actions: ["dynamodb:PutItem"], resources: [table.tableArn] }),
    ]),
  });
}

// ── Alarms: queue depth and job failures ─────────────────────────────────────
const opsStack = backend.createStack("ops");
const alarmTopic = new sns.Topic(opsStack, "AlarmTopic");
if (env.ALARM_EMAIL) alarmTopic.addSubscription(new subs.EmailSubscription(env.ALARM_EMAIL));
const alarmAction = new cwActions.SnsAction(alarmTopic);
const atOrAbove = cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD;

new cloudwatch.Alarm(opsStack, "JobFailures", {
  alarmDescription: "Job failure count crossed the configured threshold",
  // Emitted as an embedded-metric log line by `logTransition` (functions/_lib/log.ts).
  metric: new cloudwatch.Metric({
    namespace: "Trackdub/Jobs",
    metricName: "JobFailed",
    statistic: "Sum",
    period: Duration.minutes(5),
  }),
  threshold: Number(env.ALARM_FAILED_JOBS ?? 5),
  evaluationPeriods: 1,
  comparisonOperator: atOrAbove,
  treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
}).addAlarmAction(alarmAction);

if (JOB_QUEUE_ARN) {
  const jobQueue = sqs.Queue.fromQueueArn(opsStack, "JobQueue", JOB_QUEUE_ARN);
  new cloudwatch.Alarm(opsStack, "QueueDepth", {
    alarmDescription: "Job queue message count crossed the configured threshold",
    metric: jobQueue.metricApproximateNumberOfMessagesVisible({
      period: Duration.minutes(5),
      statistic: "Maximum",
    }),
    threshold: Number(env.ALARM_QUEUE_DEPTH ?? 50),
    evaluationPeriods: 1,
    comparisonOperator: atOrAbove,
    treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
  }).addAlarmAction(alarmAction);
}

backend.addOutput({ custom: { stripeWebhookUrl: webhookUrl.url, portalOrigin: origin } });
