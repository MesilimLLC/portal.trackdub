import { describe, expect, it } from "vitest";
import { foldEvents, reduceEntitlement, type StripeEventLite } from "./billing";
import { fc, runProperty } from "./testing/property";

// Feature: portal-amplify-revamp, Property 21: Webhook idempotence and entitlement reduction
// Validates: Requirements 13.8, 13.9

const TYPES = [
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
];
const STATUSES = ["active", "trialing", "past_due", "canceled", "unpaid"];

// Unique ids; small `created` range forces ties.
const uniqueEvents = fc
  .uniqueArray(
    fc.record({
      id: fc.string({ minLength: 1, maxLength: 6 }).map((s) => `evt_${s}`),
      created: fc.integer({ min: 1, max: 6 }),
      type: fc.constantFrom(...TYPES),
      subscriptionId: fc.constant("sub_1"),
      status: fc.constantFrom(...STATUSES),
      plan: fc.constantFrom("free", "pro", "team"),
      periodEnd: fc.option(fc.integer({ min: 1, max: 1_000_000 }), { nil: undefined }),
    }),
    { selector: (e) => e.id, minLength: 1, maxLength: 12 },
  );

/** Unique events plus a shuffled arrangement containing duplicate copies. */
const scenario = uniqueEvents.chain((events) =>
  fc
    .tuple(
      fc.array(fc.nat({ max: events.length - 1 }), { maxLength: 10 }),
      fc.shuffledSubarray(events, { minLength: events.length, maxLength: events.length }),
    )
    .chain(([dupIdx, base]) =>
      fc
        .shuffledSubarray([...base, ...dupIdx.map((i) => events[i])], {
          minLength: base.length + dupIdx.length,
          maxLength: base.length + dupIdx.length,
        })
        .map((arranged) => ({ events, arranged })),
    ),
);

function latest(events: readonly StripeEventLite[]): StripeEventLite {
  return events.reduce((a, b) =>
    b.created > a.created || (b.created === a.created && b.id > a.id) ? b : a,
  );
}

describe("Property 21: webhook idempotence and entitlement reduction", () => {
  it("equals the state derived from the latest event, regardless of order and duplicates", () => {
    runProperty(
      fc.property(scenario, ({ events, arranged }) => {
        const result = foldEvents(arranged);
        const top = latest(events);
        expect(result).toEqual(reduceEntitlement(undefined, top));
        expect(result).toEqual(foldEvents(events));
        expect(result?.lastEventId).toBe(top.id);
        expect(result?.lastEventCreated).toBe(top.created);
      }),
    );
  });

  it("applies each event id once: replaying is a no-op", () => {
    runProperty(
      fc.property(scenario, ({ arranged }) => {
        const once = foldEvents(arranged);
        expect(foldEvents(arranged, once)).toEqual(once);
        expect(foldEvents([...arranged, ...arranged])).toEqual(once);
        for (const ev of arranged) {
          expect(reduceEntitlement(once, ev)).toBe(once);
        }
      }),
    );
  });
});
