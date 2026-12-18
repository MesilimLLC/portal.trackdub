import {
  ConditionalCheckFailedException,
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  QueryCommand,
  UpdateItemCommand,
  type AttributeValue,
} from '@aws-sdk/client-dynamodb';
import { loadRuntimeConfig } from '../../shared/runtime-config';
import type { Entitlement } from '../../shared/billing';
import {
  handleWebhook,
  type CustomerLookup,
  type EntitlementStore,
  type ProcessedEventStore,
  type WebhookDeps,
} from './handler-core';

const ddb = new DynamoDBClient({});
const NAMES = [
  'STRIPEEVENT_TABLE',
  'USERPROFILE_TABLE',
  'USERPROFILE_CUSTOMER_INDEX',
  'ENTITLEMENT_TABLE',
] as const;

async function cfg() {
  const prefix = process.env.CONFIG_SSM_PREFIX;
  if (!prefix) throw new Error('missing_env:CONFIG_SSM_PREFIX');
  return loadRuntimeConfig(prefix, NAMES);
}

/** A claimed event whose processing did not finish can be reclaimed after this. */
const CLAIM_LEASE_MS = 2 * 60 * 1000;

const events: ProcessedEventStore = {
  async claim(eventId, processedAtIso) {
    const table = (await cfg()).STRIPEEVENT_TABLE;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await ddb.send(
          new PutItemCommand({
            TableName: table,
            Item: {
              id: { S: eventId },
              processedAt: { S: processedAtIso },
              status: { S: 'claimed' },
            },
            ConditionExpression: 'attribute_not_exists(id)',
          }),
        );
        return true;
      } catch (e) {
        if (!(e instanceof ConditionalCheckFailedException)) throw e;
      }
      const out = await ddb.send(
        new GetItemCommand({
          TableName: table,
          Key: { id: { S: eventId } },
          ConsistentRead: true,
        }),
      );
      const item = out.Item;
      if (!item) continue; // released between put and read; retry the put
      if (item.status?.S === 'done') return false;
      const old = item.processedAt?.S;
      if (!old) return false;
      const age = Date.parse(processedAtIso) - Date.parse(old);
      if (!Number.isFinite(age) || age < CLAIM_LEASE_MS) return false;
      try {
        await ddb.send(
          new UpdateItemCommand({
            TableName: table,
            Key: { id: { S: eventId } },
            UpdateExpression: 'SET processedAt = :now, #st = :claimed',
            ConditionExpression:
              'processedAt = :old AND (attribute_not_exists(#st) OR #st <> :done)',
            ExpressionAttributeNames: { '#st': 'status' },
            ExpressionAttributeValues: {
              ':now': { S: processedAtIso },
              ':old': { S: old },
              ':claimed': { S: 'claimed' },
              ':done': { S: 'done' },
            },
          }),
        );
        return true;
      } catch (e) {
        if (e instanceof ConditionalCheckFailedException) return false;
        throw e;
      }
    }
    return false;
  },
  async markProcessed(eventId) {
    await ddb.send(
      new UpdateItemCommand({
        TableName: (await cfg()).STRIPEEVENT_TABLE,
        Key: { id: { S: eventId } },
        UpdateExpression: 'SET #st = :done',
        ConditionExpression: 'attribute_exists(id)',
        ExpressionAttributeNames: { '#st': 'status' },
        ExpressionAttributeValues: { ':done': { S: 'done' } },
      }),
    );
  },
  async release(eventId) {
    await ddb.send(
      new DeleteItemCommand({
        TableName: (await cfg()).STRIPEEVENT_TABLE,
        Key: { id: { S: eventId } },
      }),
    );
  },
};

const customers: CustomerLookup = {
  async subForCustomer(customerId) {
    const c = await cfg();
    const out = await ddb.send(
      new QueryCommand({
        TableName: c.USERPROFILE_TABLE,
        IndexName: c.USERPROFILE_CUSTOMER_INDEX,
        KeyConditionExpression: 'stripeCustomerId = :c',
        ExpressionAttributeValues: { ':c': { S: customerId } },
        Limit: 1,
      }),
    );
    return out.Items?.[0]?.id?.S;
  },
};

function fromItem(i: Record<string, AttributeValue>): Entitlement {
  const periodIso = i.periodEnd?.S;
  return {
    plan: i.plan?.S ?? '',
    allowsJobs: i.allowsJobs?.BOOL ?? false,
    periodEnd: periodIso ? Math.floor(Date.parse(periodIso) / 1000) : undefined,
    lastEventCreated: Number(i.lastEventCreated?.N ?? 0),
    lastEventId: i.lastEventId?.S ?? '',
    subscriptionId: i.subscriptionId?.S ?? '',
    status: i.status?.S ?? '',
  };
}

const entitlements: EntitlementStore = {
  async get(sub) {
    const out = await ddb.send(
      new GetItemCommand({
        TableName: (await cfg()).ENTITLEMENT_TABLE,
        Key: { id: { S: sub } },
      }),
    );
    return out.Item ? fromItem(out.Item) : undefined;
  },
  async putIfNewer(sub, next) {
    const now = new Date().toISOString();
    const names: Record<string, string> = {
      '#plan': 'plan',
      '#allowsJobs': 'allowsJobs',
      '#lastEventCreated': 'lastEventCreated',
      '#lastEventId': 'lastEventId',
      '#subscriptionId': 'subscriptionId',
      '#status': 'status',
      '#ownerSub': 'ownerSub',
      '#updatedAt': 'updatedAt',
      '#createdAt': 'createdAt',
      '#periodEnd': 'periodEnd',
      '#id': 'id',
    };
    const values: Record<string, AttributeValue> = {
      ':plan': { S: next.plan },
      ':allowsJobs': { BOOL: next.allowsJobs },
      ':c': { N: String(next.lastEventCreated) },
      ':id': { S: next.lastEventId },
      ':sub': { S: next.subscriptionId },
      ':status': { S: next.status },
      ':ownerSub': { S: sub },
      ':now': { S: now },
    };
    const sets = [
      '#plan = :plan',
      '#allowsJobs = :allowsJobs',
      '#lastEventCreated = :c',
      '#lastEventId = :id',
      '#subscriptionId = :sub',
      '#status = :status',
      '#ownerSub = :ownerSub',
      '#updatedAt = :now',
      // Preserve the first write's creation time across renewals/updates.
      '#createdAt = if_not_exists(#createdAt, :now)',
    ];
    const removes: string[] = [];
    if (next.periodEnd !== undefined) {
      values[':periodEnd'] = { S: new Date(next.periodEnd * 1000).toISOString() };
      sets.push('#periodEnd = :periodEnd');
    } else {
      removes.push('#periodEnd');
    }
    const updateExpression = `SET ${sets.join(', ')}${removes.length ? ` REMOVE ${removes.join(', ')}` : ''}`;
    try {
      await ddb.send(
        new UpdateItemCommand({
          TableName: (await cfg()).ENTITLEMENT_TABLE,
          Key: { id: { S: sub } },
          UpdateExpression: updateExpression,
          // Out-of-order guard: only a strictly newer (created, id) may overwrite.
          ConditionExpression:
            'attribute_not_exists(#id) OR #lastEventCreated < :c OR (#lastEventCreated = :c AND #lastEventId < :id)',
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
        }),
      );
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  },
};

function deps(): WebhookDeps {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error('missing_env:STRIPE_WEBHOOK_SECRET');
  return {
    secret,
    events,
    customers,
    entitlements,
    now: () => Math.floor(Date.now() / 1000),
    log: (m) => console.warn(m),
  };
}

type FunctionUrlEvent = {
  body?: string;
  isBase64Encoded?: boolean;
  headers?: Record<string, string | undefined>;
};

export const handler = async (
  event: FunctionUrlEvent,
): Promise<{ statusCode: number; body: string }> => {
  // The signature covers the exact raw bytes, so decode base64 but never re-serialize.
  const rawBody = event.body
    ? event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body
    : '';
  const headers = Object.fromEntries(
    Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const result = await handleWebhook(deps(), {
    rawBody,
    signature: headers['stripe-signature'],
  });
  return { statusCode: result.status, body: result.body };
};
