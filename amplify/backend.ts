import { defineBackend } from '@aws-amplify/backend';
import { Stack } from 'aws-cdk-lib';
import { AnyPrincipal, Effect, Policy, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Function as LambdaFunction, FunctionUrlAuthType } from 'aws-cdk-lib/aws-lambda';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { auth } from './auth/resource';
import { postAuthentication } from './auth/post-authentication/resource';
import { postConfirmation } from './auth/post-confirmation/resource';
import { preSignUp } from './auth/pre-sign-up/resource';
import { data, INVITATION_EMAIL_INDEX, USERPROFILE_CUSTOMER_INDEX } from './data/resource';
import { storage } from './storage/resource';
import { artifactUrl } from './functions/artifact-url/resource';
import { cancelJob } from './functions/cancel-job/resource';
import { reconcile } from './functions/reconcile/resource';
import { seedLaunchConfig } from './seed/seed';
import { statusIngest } from './functions/status-ingest/resource';
import { createJob } from './functions/create-job/resource';
import { reserveUpload } from './functions/reserve-upload/resource';
import { billing } from './functions/billing/resource';
import { stripeWebhook } from './functions/stripe-webhook/resource';

const backend = defineBackend({ auth, data, storage, preSignUp, postConfirmation, postAuthentication, statusIngest, reconcile, createJob, reserveUpload, cancelJob, artifactUrl, billing, stripeWebhook });

const { cfnUserPool, cfnUserPoolClient, cfnIdentityPool } = backend.auth.resources.cfnResources;

// defineAuth has no password policy option: enforce a 12-character minimum.
cfnUserPool.policies = {
    passwordPolicy: {
        minimumLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireNumbers: true,
        requireSymbols: true,
    },
};

// Return the same error for unknown users and wrong passwords.
cfnUserPoolClient.preventUserExistenceErrors = 'ENABLED';

// No guest access: every identity must be authenticated.
cfnIdentityPool.allowUnauthenticatedIdentities = false;

// ---- Storage hardening ----
// The bucket is private; browsers reach it only through presigned PUT/GET, so it
// needs CORS for the portal origins. Block public access, encrypt at rest, keep
// versions, and reject non-TLS requests.
{
    const { cfnBucket } = backend.storage.resources.cfnResources;
    // Required per environment: shipping a shared localhost/production default
    // would let production and preview deployments accept each other's origins.
    const rawPortalOrigins = process.env.PORTAL_ORIGINS?.trim();
    if (!rawPortalOrigins) throw new Error('missing_env:PORTAL_ORIGINS');
    const portalOrigins = rawPortalOrigins
        .split(',')
        .map((origin) => origin.trim().replace(/\/$/, ''))
        .filter(Boolean);
    if (portalOrigins.length === 0) throw new Error('invalid_env:PORTAL_ORIGINS');

    cfnBucket.publicAccessBlockConfiguration = {
        blockPublicAcls: true,
        blockPublicPolicy: true,
        ignorePublicAcls: true,
        restrictPublicBuckets: true,
    };
    cfnBucket.bucketEncryption = {
        serverSideEncryptionConfiguration: [
            { serverSideEncryptionByDefault: { sseAlgorithm: 'AES256' } },
        ],
    };
    cfnBucket.versioningConfiguration = { status: 'Enabled' };
    cfnBucket.corsConfiguration = {
        corsRules: [
            {
                allowedMethods: ['GET', 'PUT', 'HEAD'],
                allowedOrigins: portalOrigins,
                allowedHeaders: ['*'],
                exposedHeaders: ['ETag', 'x-amz-request-id', 'x-amz-id-2'],
                maxAge: 3000,
            },
        ],
    };

    // Merge into the bucket's own policy (a bucket allows only one).
    const bucket = backend.storage.resources.bucket;
    bucket.addToResourcePolicy(
        new PolicyStatement({
            sid: 'DenyInsecureTransport',
            effect: Effect.DENY,
            principals: [new AnyPrincipal()],
            actions: ['s3:*'],
            resources: [bucket.bucketArn, bucket.arnForObjects('*')],
            conditions: { Bool: { 'aws:SecureTransport': 'false' } },
        }),
    );
}

// ---- Trigger wiring (least privilege, no "*" resources) ----
//
// The trigger Lambdas live in the auth stack, and the data stack already
// depends on auth (it needs the user pool). Referencing a table from the auth
// stack would make the two stacks depend on each other, so table names and
// table-scoped grants live in a third stack. The Lambdas read the names from
// SSM parameters under CONFIG_SSM_PREFIX (see shared/runtime-config.ts).

const { Invitation, AppConfig, UserProfile } = backend.data.resources.tables;
const userPoolArn = backend.auth.resources.userPool.userPoolArn;

/** The AppConfig singleton row id (design: "global"). */
const APPCONFIG_ID = 'global';

// Worker-owned artifact prefix; the worker writes here, users never get direct
// access (they download through getArtifactUrl). Shared with status-ingest for
// job-scoped key validation.
const ARTIFACT_PREFIX = process.env.ARTIFACT_PREFIX ?? 'runs/';

const wiring = backend.createStack('trigger-wiring');
// stackName of the root stack is a plain string, so the prefix is known to the
// auth stack without referencing the data stack.
const CONFIG_SSM_PREFIX = `/${backend.stack.stackName}/trigger-config`;
// Idempotent: several functions share names (JOB_TABLE etc.), so each
// parameter and its construct ID is created exactly once.
const configParam = (name: string, value: string) => {
    const id = `Config${name}`;
    const existing = wiring.node.tryFindChild(id);
    if (existing) return existing as StringParameter;
    return new StringParameter(wiring, id, {
        parameterName: `${CONFIG_SSM_PREFIX}/${name}`,
        stringValue: value,
    });
};
configParam('APPCONFIG_TABLE', AppConfig.tableName);
configParam('APPCONFIG_ID', APPCONFIG_ID);
configParam('INVITATION_TABLE', Invitation.tableName);
configParam('INVITATION_EMAIL_INDEX', INVITATION_EMAIL_INDEX);
configParam('USERPROFILE_TABLE', UserProfile.tableName);

const allow = (actions: string[], resources: string[]) =>
    new PolicyStatement({ effect: Effect.ALLOW, actions, resources });

const configParamsArn = (names: string[]) =>
    names.map((n) =>
        Stack.of(backend.stack).formatArn({
            service: 'ssm',
            resource: 'parameter',
            resourceName: `${CONFIG_SSM_PREFIX}/${n}`.replace(/^\//, ''),
        }),
    );

function wire(
    fn: LambdaFunction,
    id: string,
    configNames: string[],
    tableStatements: PolicyStatement[],
    authStatements: PolicyStatement[] = [],
) {
    fn.addEnvironment('CONFIG_SSM_PREFIX', CONFIG_SSM_PREFIX);
    // Scoped to this function's own parameters.
    fn.addToRolePolicy(allow(['ssm:GetParameters'], configParamsArn(configNames)));
    for (const st of authStatements) fn.addToRolePolicy(st);
    // Table grants reference the data stack, so they are attached from the
    // third stack.
    new Policy(wiring, `${id}TableAccess`, { statements: tableStatements }).attachToRole(fn.role!);
}

// Launch configuration seed (language pairs + AppConfig), create-if-absent.
seedLaunchConfig(wiring, {
    LanguagePair: backend.data.resources.tables.LanguagePair,
    AppConfig,
});

// Pre-sign-up: invitation lookup/consume, signup mode, native account linking.
wire(
    backend.preSignUp.resources.lambda as LambdaFunction,
    'PreSignUp',
    ['APPCONFIG_TABLE', 'APPCONFIG_ID', 'INVITATION_TABLE', 'INVITATION_EMAIL_INDEX'],
    [
        allow(
            ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:UpdateItem'],
            [Invitation.tableArn, `${Invitation.tableArn}/index/${INVITATION_EMAIL_INDEX}`],
        ),
        allow(['dynamodb:GetItem'], [AppConfig.tableArn]),
    ],
    [allow(['cognito-idp:ListUsers', 'cognito-idp:AdminLinkProviderForUser'], [userPoolArn])],
);

// Post-confirmation: create the UserProfile row.
wire(
    backend.postConfirmation.resources.lambda as LambdaFunction,
    'PostConfirmation',
    ['USERPROFILE_TABLE', 'INVITATION_TABLE', 'INVITATION_EMAIL_INDEX'],
    [
        allow(['dynamodb:PutItem'], [UserProfile.tableArn]),
        // Native invite consumption is deferred to confirmation.
        allow(
            ['dynamodb:Query', 'dynamodb:UpdateItem'],
            [Invitation.tableArn, `${Invitation.tableArn}/index/${INVITATION_EMAIL_INDEX}`],
        ),
    ],
);
// Post-authentication: lazily provision profiles for federated/admin-created
// users, which never run post-confirmation.
wire(
    backend.postAuthentication.resources.lambda as LambdaFunction,
    'PostAuthentication',
    ['USERPROFILE_TABLE'],
    [allow(['dynamodb:PutItem'], [UserProfile.tableArn])],
);
// ---- cancel-job / artifact-url (task 6.8) ----
{
    const { Job, UsageRecord: Usage } = backend.data.resources.tables;
    const bucket = backend.storage.resources.bucket;
    const ensureParam = configParam;
    ensureParam('JOB_TABLE', Job.tableName);
    ensureParam('ARTIFACT_BUCKET', bucket.bucketName);
    ensureParam('USAGE_TABLE', Usage.tableName);

    // Open item (SnapSoft): the cancel queue is supplied at synth time.
    const cancelQueueArn = process.env.WORKER_CANCEL_QUEUE_ARN;
    const cancelQueueUrl = process.env.WORKER_CANCEL_QUEUE_URL;

    const cancelFn = backend.cancelJob.resources.lambda as LambdaFunction;
    if (cancelQueueUrl) cancelFn.addEnvironment('WORKER_CANCEL_QUEUE_URL', cancelQueueUrl);
    wire(
        cancelFn,
        'CancelJob',
        ['JOB_TABLE', 'USAGE_TABLE'],
        [
            allow(['dynamodb:GetItem', 'dynamodb:UpdateItem'], [Job.tableArn]),
            // Usage record when canceling a queued job makes it terminal.
            allow(['dynamodb:PutItem'], [Usage.tableArn]),
            ...(cancelQueueArn ? [allow(['sqs:SendMessage'], [cancelQueueArn])] : []),
        ],
    );
    const artifactFn = backend.artifactUrl.resources.lambda as LambdaFunction;
    artifactFn.addEnvironment('ARTIFACT_PREFIX', ARTIFACT_PREFIX);
    wire(
        artifactFn,
        'ArtifactUrl',
        ['JOB_TABLE', 'ARTIFACT_BUCKET'],
        [
            allow(['dynamodb:GetItem'], [Job.tableArn]),
            allow(['s3:GetObject'], [`${bucket.bucketArn}/${ARTIFACT_PREFIX}*`]),
        ],
    );
}

// ---- status-ingest (task 6.9) ----
//
// Consumes the SnapSoft-owned worker status queue. That queue's resource
// policy (owned by SnapSoft) must allow SendMessage only from the GPU worker
// role principal. Here we define the event-source mapping and the consumer IAM;
// the handler also rejects records whose eventSourceARN is not the configured
// queue. The queue ARN comes from CDK context `statusQueueArn` or the
// STATUS_QUEUE_ARN environment variable at synth time.
{
    const statusQueueArn =
        (backend.stack.node.tryGetContext('statusQueueArn') as string | undefined) ??
        process.env.STATUS_QUEUE_ARN;
    const { Job: JobTable, UsageRecord: UsageTable } = backend.data.resources.tables;
    const statusFn = backend.statusIngest.resources.lambda as LambdaFunction;
    statusFn.addEnvironment('ARTIFACT_PREFIX', ARTIFACT_PREFIX);
    const names = ['STATUS_INGEST_JOB_TABLE', 'STATUS_INGEST_USAGE_TABLE'];
    configParam('STATUS_INGEST_JOB_TABLE', JobTable.tableName);
    configParam('STATUS_INGEST_USAGE_TABLE', UsageTable.tableName);
    const sqsStatements: PolicyStatement[] = [];
    if (statusQueueArn) {
        names.push('STATUS_INGEST_QUEUE_ARN');
        configParam('STATUS_INGEST_QUEUE_ARN', statusQueueArn);
        sqsStatements.push(
            allow(['sqs:ReceiveMessage', 'sqs:DeleteMessage', 'sqs:GetQueueAttributes'], [statusQueueArn]),
        );
        statusFn.addEventSource(
            new SqsEventSource(Queue.fromQueueArn(wiring, 'WorkerStatusQueue', statusQueueArn), {
                batchSize: 10,
                reportBatchItemFailures: true,
            }),
        );
    }
    wire(
        statusFn,
        'StatusIngest',
        names,
        [
            allow(['dynamodb:GetItem', 'dynamodb:UpdateItem'], [JobTable.tableArn]),
            allow(['dynamodb:PutItem', 'dynamodb:UpdateItem'], [UsageTable.tableArn]),
        ],
        sqsStatements,
    );
}

// ---- create-job (task 6.3) ----
{
    const { Job, Idempotency, LanguagePair, Entitlement, UsageRecord: Usage } =
        backend.data.resources.tables;
    const bucket = backend.storage.resources.bucket;
    const ensureParam = configParam;
    ensureParam('JOB_TABLE', Job.tableName);
    ensureParam('IDEMPOTENCY_TABLE', Idempotency.tableName);
    ensureParam('LANGUAGEPAIR_TABLE', LanguagePair.tableName);
    ensureParam('APPCONFIG_TABLE', AppConfig.tableName);
    ensureParam('APPCONFIG_ID', APPCONFIG_ID);
    ensureParam('ENTITLEMENT_TABLE', Entitlement.tableName);
    ensureParam('UPLOAD_BUCKET', bucket.bucketName);
    ensureParam('USAGE_TABLE', Usage.tableName);

    // Open item (SnapSoft): the job queue ARN is supplied at synth time. The
    // queue URL is derived from it (arn:aws:sqs:<region>:<account>:<name>).
    // Without it the function has no send permission and every submission is
    // failed with a user-safe reason rather than left queued.
    const jobQueueArn = process.env.JOB_QUEUE_ARN;
    const createFn = backend.createJob.resources.lambda as LambdaFunction;
    if (jobQueueArn) {
        const [, , , region, account, name] = jobQueueArn.split(':');
        createFn.addEnvironment(
            'JOB_QUEUE_URL',
            `https://sqs.${region}.amazonaws.com/${account}/${name}`,
        );
    }
    wire(
        createFn,
        'CreateJob',
        [
            'JOB_TABLE',
            'IDEMPOTENCY_TABLE',
            'LANGUAGEPAIR_TABLE',
            'APPCONFIG_TABLE',
            'APPCONFIG_ID',
            'ENTITLEMENT_TABLE',
            'UPLOAD_BUCKET',
            'USAGE_TABLE',
        ],
        [
            allow(
                ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
                [Job.tableArn],
            ),
            allow(['dynamodb:Query'], [`${Job.tableArn}/index/byOwnerSub`]),
            allow(
                ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem'],
                [Idempotency.tableArn],
            ),
            allow(['dynamodb:Scan'], [LanguagePair.tableArn]),
            allow(['dynamodb:GetItem'], [AppConfig.tableArn, Entitlement.tableArn]),
            // Usage record when a queue rejection makes the job terminal.
            allow(['dynamodb:PutItem'], [Usage.tableArn]),
            // Existence check on server-chosen upload keys only.
            allow(['s3:GetObject'], [`${bucket.bucketArn}/uploads/*`]),
            ...(jobQueueArn ? [allow(['sqs:SendMessage'], [jobQueueArn])] : []),
        ],
    );
}

// ---- reserve-upload (task 6.2) ----
//
// Presigns a PUT for uploads/{sub}/{uploadId}/input.mp4. Least privilege:
// s3:PutObject on uploads/* of the storage bucket only, and DynamoDB reads
// (Job owner index, AppConfig, Entitlement) scoped to those table ARNs.
{
    const { Job, Entitlement } = backend.data.resources.tables;
    const bucket = backend.storage.resources.bucket;
    const ensureParam = configParam;
    ensureParam('JOB_TABLE', Job.tableName);
    ensureParam('ENTITLEMENT_TABLE', Entitlement.tableName);
    ensureParam('UPLOAD_BUCKET', bucket.bucketName);
    wire(
        backend.reserveUpload.resources.lambda as LambdaFunction,
        'ReserveUpload',
        ['APPCONFIG_TABLE', 'APPCONFIG_ID', 'JOB_TABLE', 'ENTITLEMENT_TABLE', 'UPLOAD_BUCKET'],
        [
            allow(['dynamodb:Query'], [`${Job.tableArn}/index/byOwnerSub`]),
            allow(['dynamodb:GetItem'], [AppConfig.tableArn, Entitlement.tableArn]),
            allow(['s3:PutObject'], [`${bucket.bucketArn}/uploads/*`]),
        ],
    );
}

// ---- reconcile (task 6.10) ----
{
    const { Job, LanguagePair, UsageRecord: Usage } = backend.data.resources.tables;
    const ensureParam = configParam;
    ensureParam('JOB_TABLE', Job.tableName);
    ensureParam('LANGUAGEPAIR_TABLE', LanguagePair.tableName);
    ensureParam('APPCONFIG_TABLE', AppConfig.tableName);
    ensureParam('APPCONFIG_ID', APPCONFIG_ID);
    ensureParam('USAGE_TABLE', Usage.tableName);

    // Open item (SnapSoft): the job queue ARN is supplied at synth time; the
    // URL is derived from it. Without it, re-sends are rejected and the
    // affected jobs are failed with a user-safe reason.
    const jobQueueArn = process.env.JOB_QUEUE_ARN;
    const reconcileFn = backend.reconcile.resources.lambda as LambdaFunction;
    if (jobQueueArn) {
        const [, , , region, account, name] = jobQueueArn.split(':');
        reconcileFn.addEnvironment(
            'JOB_QUEUE_URL',
            `https://sqs.${region}.amazonaws.com/${account}/${name}`,
        );
    }
    wire(
        reconcileFn,
        'Reconcile',
        ['JOB_TABLE', 'LANGUAGEPAIR_TABLE', 'APPCONFIG_TABLE', 'APPCONFIG_ID', 'USAGE_TABLE'],
        [
            // listActive scans; transitions are conditional updates.
            allow(['dynamodb:Scan', 'dynamodb:UpdateItem'], [Job.tableArn]),
            // Conditional create of the job's UsageRecord on a timeout/enqueue failure.
            allow(['dynamodb:PutItem'], [Usage.tableArn]),
            allow(['dynamodb:Scan'], [LanguagePair.tableArn]),
            allow(['dynamodb:GetItem'], [AppConfig.tableArn]),
            ...(jobQueueArn ? [allow(['sqs:SendMessage'], [jobQueueArn])] : []),
        ],
    );
}

// ---- billing (task 11.1) ----
// Least privilege: read/update UserProfile (stripeCustomerId), read AppConfig
// (billing flag). No other table or action.
{
    const { UserProfile: Profiles } = backend.data.resources.tables;
    configParam('USERPROFILE_TABLE', Profiles.tableName);
    configParam('APPCONFIG_TABLE', AppConfig.tableName);
    configParam('APPCONFIG_ID', APPCONFIG_ID);
    const billingFn = backend.billing.resources.lambda as LambdaFunction;
    if (process.env.PORTAL_URL) billingFn.addEnvironment('PORTAL_URL', process.env.PORTAL_URL);
    wire(
        billingFn,
        'Billing',
        ['USERPROFILE_TABLE', 'APPCONFIG_TABLE', 'APPCONFIG_ID'],
        [
            allow(['dynamodb:GetItem', 'dynamodb:UpdateItem'], [Profiles.tableArn]),
            allow(['dynamodb:GetItem'], [AppConfig.tableArn]),
        ],
    );
}

// ---- stripe-webhook (task 11.3) ----
//
// Public Function URL (authType NONE): Stripe cannot sign AWS requests, so the
// Stripe signature (verified first in the handler) is the only gate. The
// function talks to DynamoDB directly, so it is not in the schema-level
// allow.resource list. Least privilege: claim/release StripeEvent rows,
// Query the UserProfile customer index only, and read/write Entitlement rows.
{
    const { UserProfile: Profiles, Entitlement, StripeEvent } = backend.data.resources.tables;
    configParam('STRIPEEVENT_TABLE', StripeEvent.tableName);
    configParam('USERPROFILE_TABLE', Profiles.tableName);
    configParam('USERPROFILE_CUSTOMER_INDEX', USERPROFILE_CUSTOMER_INDEX);
    configParam('ENTITLEMENT_TABLE', Entitlement.tableName);
    const webhookFn = backend.stripeWebhook.resources.lambda as LambdaFunction;
    wire(
        webhookFn,
        'StripeWebhook',
        ['STRIPEEVENT_TABLE', 'USERPROFILE_TABLE', 'USERPROFILE_CUSTOMER_INDEX', 'ENTITLEMENT_TABLE'],
        [
            // Claim/release/lease: PutItem claims, DeleteItem releases on
            // failure, GetItem/UpdateItem read and reclaim stale leases or mark done.
            allow(
                ['dynamodb:PutItem', 'dynamodb:DeleteItem', 'dynamodb:GetItem', 'dynamodb:UpdateItem'],
                [StripeEvent.tableArn],
            ),
            allow(['dynamodb:Query'], [`${Profiles.tableArn}/index/${USERPROFILE_CUSTOMER_INDEX}`]),
            allow(
                ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
                [Entitlement.tableArn],
            ),
        ],
    );
    const webhookUrl = webhookFn.addFunctionUrl({ authType: FunctionUrlAuthType.NONE });
    backend.addOutput({ custom: { stripeWebhookUrl: webhookUrl.url } });
}
