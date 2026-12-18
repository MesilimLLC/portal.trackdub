import {
  DynamoDBClient,
  GetItemCommand,
  UpdateItemCommand,
  ConditionalCheckFailedException,
} from '@aws-sdk/client-dynamodb';
import { loadRuntimeConfig } from '../../shared/runtime-config';
import { StripeSdkAdapter } from '../../shared/ports/stripe';
import { openBillingPortal, startCheckout, type BillingDeps, type ProfileStore } from './handler-core';

const ddb = new DynamoDBClient({});
const NAMES = ['USERPROFILE_TABLE', 'APPCONFIG_TABLE', 'APPCONFIG_ID'] as const;

async function cfg() {
  const prefix = process.env.CONFIG_SSM_PREFIX;
  if (!prefix) throw new Error('missing_env:CONFIG_SSM_PREFIX');
  return loadRuntimeConfig(prefix, NAMES);
}

const profiles: ProfileStore = {
  async get(sub) {
    const out = await ddb.send(
      new GetItemCommand({
        TableName: (await cfg()).USERPROFILE_TABLE,
        Key: { id: { S: sub } },
        // ensureCustomer re-reads after losing the conditional write; an
        // eventually consistent read could miss the winner and report a
        // spurious customer_conflict.
        ConsistentRead: true,
      }),
    );
    if (!out.Item) return undefined;
    return {
      email: out.Item.email?.S ?? '',
      stripeCustomerId: out.Item.stripeCustomerId?.S,
    };
  },
  async setCustomerIdIfAbsent(sub, customerId) {
    try {
      await ddb.send(
        new UpdateItemCommand({
          TableName: (await cfg()).USERPROFILE_TABLE,
          Key: { id: { S: sub } },
          ConditionExpression: 'attribute_exists(id) AND attribute_not_exists(stripeCustomerId)',
          UpdateExpression: 'SET stripeCustomerId = :c',
          ExpressionAttributeValues: { ':c': { S: customerId } },
        }),
      );
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  },
};

async function billingEnabled(): Promise<boolean> {
  const c = await cfg();
  const out = await ddb.send(
    new GetItemCommand({ TableName: c.APPCONFIG_TABLE, Key: { id: { S: c.APPCONFIG_ID } } }),
  );
  return out.Item?.billingEnabled?.BOOL === true;
}

function deps(): BillingDeps {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('missing_env:STRIPE_SECRET_KEY');
  // Stripe rejects relative success/cancel/return URLs, so a missing or
  // non-absolute PORTAL_URL must fail fast rather than silently produce ''.
  const portalUrl = process.env.PORTAL_URL;
  if (!portalUrl) throw new Error('missing_env:PORTAL_URL');
  let parsed: URL;
  try {
    parsed = new URL(portalUrl.trim());
  } catch {
    throw new Error('invalid_env:PORTAL_URL');
  }
  if (
    (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    throw new Error('invalid_env:PORTAL_URL');
  }
  // Build from normalized components so whitespace, query or fragment cannot
  // leak into the redirect URLs Stripe receives.
  const base = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  return {
    stripe: new StripeSdkAdapter(key),
    profiles,
    billingEnabled,
    allowedPriceIds: (process.env.STRIPE_ALLOWED_PRICE_IDS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    successUrl: `${base}/billing?checkout=success`,
    cancelUrl: `${base}/billing?checkout=canceled`,
    returnUrl: `${base}/billing`,
  };
}

type AppSyncEvent = {
  info?: { fieldName?: string };
  arguments?: { priceId?: string };
  identity?: { sub?: string; claims?: { email?: string } };
};

/** Returns the Stripe Checkout or billing portal URL. */
export const handler = async (event: AppSyncEvent): Promise<string> => {
  const sub = event.identity?.sub;
  if (!sub) throw new Error('unauthorized');
  const caller = { sub, email: event.identity?.claims?.email };
  switch (event.info?.fieldName) {
    case 'startCheckout':
      return startCheckout(deps(), caller, event.arguments?.priceId ?? '');
    case 'openBillingPortal':
      return openBillingPortal(deps(), caller);
    default:
      throw new Error('unknown_operation');
  }
};
