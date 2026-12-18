import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Entitlement } from '../../shared/billing';
import {
  handleWebhook,
  type EntitlementStore,
  type WebhookDeps,
} from './handler-core';

const SECRET = 'whsec_test';
const NOW = 1_700_000_000;

function sign(payload: string, t = NOW, secret = SECRET): string {
  const v1 = createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

function subEvent(id: string, created: number, status: string, type = 'customer.subscription.updated') {
  return JSON.stringify({
    id,
    type,
    created,
    data: {
      object: {
        id: 'sub_1',
        customer: 'cus_1',
        status,
        current_period_end: created + 1000,
        items: { data: [{ price: { id: 'price_pro' } }] },
      },
    },
  });
}

function fakes() {
  const claimed = new Set<string>();
  const processed = new Set<string>();
  const rows = new Map<string, Entitlement>();
  let writes = 0;
  const entitlements: EntitlementStore = {
    async get(sub) {
      return rows.get(sub);
    },
    async putIfNewer(sub, next) {
      const cur = rows.get(sub);
      const newer =
        !cur ||
        next.lastEventCreated > cur.lastEventCreated ||
        (next.lastEventCreated === cur.lastEventCreated && next.lastEventId > cur.lastEventId);
      if (!newer) return false;
      rows.set(sub, next);
      writes++;
      return true;
    },
  };
  const deps: WebhookDeps = {
    secret: SECRET,
    now: () => NOW,
    events: {
      async claim(id) {
        if (claimed.has(id)) return false;
        claimed.add(id);
        return true;
      },
      async release(id) {
        claimed.delete(id);
      },
      async markProcessed(id) {
        processed.add(id);
      },
    },
    customers: {
      async subForCustomer(c) {
        return c === 'cus_1' ? 'user-1' : undefined;
      },
    },
    entitlements,
  };
  return { deps, rows, claimed, processed, writes: () => writes };
}

const post = (deps: WebhookDeps, body: string, signature: string | undefined = sign(body)) =>
  handleWebhook(deps, { rawBody: body, signature });

describe('stripe-webhook core', () => {
  it('rejects a bad or missing signature with 400 and changes nothing', async () => {
    const f = fakes();
    const body = subEvent('evt_1', NOW, 'active');
    expect((await post(f.deps, body, sign(body, NOW, 'wrong'))).status).toBe(400);
    expect((await handleWebhook(f.deps, { rawBody: body, signature: undefined })).status).toBe(400);
    expect((await post(f.deps, body + ' ')).status).toBe(200); // re-signed body is valid
    expect((await post(f.deps, body, sign(body, NOW - 301))).status).toBe(400);
    const tampered = body.replace('active', 'trialing');
    expect((await post(f.deps, tampered, sign(body))).status).toBe(400);
    expect(f.claimed.size).toBe(1); // only the one valid request claimed anything
  });

  it('applies an event once and treats a duplicate as 200 with no effect', async () => {
    const f = fakes();
    const body = subEvent('evt_1', NOW, 'active');
    expect((await post(f.deps, body)).body).toBe('ok');
    expect((await post(f.deps, body)).body).toBe('duplicate');
    expect(f.writes()).toBe(1);
    expect(f.rows.get('user-1')).toMatchObject({ allowsJobs: true, plan: 'price_pro' });
    expect(f.processed.has('evt_1')).toBe(true);
  });

  it('ignores invoice.paid so a paid invoice cannot restore a canceled entitlement', async () => {
    const f = fakes();
    await post(f.deps, subEvent('evt_1', NOW, 'canceled', 'customer.subscription.deleted'));
    const inv = JSON.stringify({
      id: 'evt_2',
      type: 'invoice.paid',
      created: NOW + 10,
      data: {
        object: {
          customer: 'cus_1',
          subscription: 'sub_1',
          lines: { data: [] },
        },
      },
    });
    const r = await post(f.deps, inv);
    expect(r.body).toBe('ignored');
    expect(f.rows.get('user-1')).toMatchObject({ allowsJobs: false, lastEventId: 'evt_1' });
  });

  it('does not let out-of-order events regress state', async () => {
    const f = fakes();
    await post(f.deps, subEvent('evt_2', NOW, 'canceled', 'customer.subscription.deleted'));
    // An older "active" event arrives afterwards.
    const late = await post(f.deps, subEvent('evt_1', NOW - 100, 'active'));
    expect(late.status).toBe(200);
    expect(f.rows.get('user-1')).toMatchObject({ allowsJobs: false, lastEventId: 'evt_2' });
    expect(f.writes()).toBe(1);
  });

  it('ignores unrelated event types without claiming them', async () => {
    const f = fakes();
    const body = JSON.stringify({ id: 'evt_x', type: 'charge.succeeded', created: NOW, data: { object: {} } });
    expect((await post(f.deps, body)).body).toBe('ignored');
    expect(f.claimed.size).toBe(0);
  });

  it('releases the claim and returns 500 for an unknown customer so Stripe retries', async () => {
    const f = fakes();
    const body = subEvent('evt_1', NOW, 'active').replace('cus_1', 'cus_unknown');
    expect((await post(f.deps, body)).status).toBe(500);
    expect(f.claimed.size).toBe(0);
  });

  it('ignores invoice.payment_failed so an invoice cannot revoke an active entitlement', async () => {
    const f = fakes();
    await post(f.deps, subEvent('evt_1', NOW - 10, 'active'));
    const inv = JSON.stringify({
      id: 'evt_2',
      type: 'invoice.payment_failed',
      created: NOW,
      data: { object: { customer: 'cus_1', subscription: 'sub_1', lines: { data: [] } } },
    });
    const r = await post(f.deps, inv);
    expect(r.body).toBe('ignored');
    expect(f.rows.get('user-1')).toMatchObject({
      status: 'active',
      allowsJobs: true,
      lastEventId: 'evt_1',
      plan: 'price_pro',
    });
  });
});
