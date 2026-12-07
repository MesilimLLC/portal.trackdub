import { describe, it, expect } from "vitest";
import { admit, type AdmissionInput } from "./admission";
import { fc, runProperty } from "./testing/property";

const inputArb: fc.Arbitrary<AdmissionInput> = fc.record({
  emailVerified: fc.boolean(),
  active: fc.integer({ min: 0, max: 20 }),
  createdToday: fc.integer({ min: 0, max: 50 }),
  limits: fc.record({
    maxActive: fc.integer({ min: 1, max: 20 }),
    maxPerDay: fc.integer({ min: 1, max: 50 }),
  }),
  billing: fc.record({
    enabled: fc.boolean(),
    entitlement: fc.option(
      fc.record({ allowsJobs: fc.boolean(), plan: fc.constantFrom("free", "pro", "team") }),
      { nil: undefined },
    ),
  }),
});

describe("admission control", () => {
  // Feature: portal-amplify-revamp, Property 17: Admission control
  // Validates: Requirements 2.8, 13.1, 13.2, 15.3, 15.4, 15.5, 15.6
  it("rejects/allows per verification, limits and entitlement rules", () => {
    runProperty(
      fc.property(inputArb, (i) => {
        const r = admit(i);
        const needsEntitlement = i.billing.enabled && !i.billing.entitlement?.allowsJobs;
        if (!i.emailVerified) {
          expect(r).toEqual({ allow: false, reason: "email_unverified" });
        } else if (i.active >= i.limits.maxActive) {
          expect(r).toMatchObject({ allow: false, reason: "active_limit" });
        } else if (i.createdToday >= i.limits.maxPerDay) {
          expect(r).toMatchObject({ allow: false, reason: "daily_limit" });
        } else if (needsEntitlement) {
          expect(r).toMatchObject({ allow: false, reason: "entitlement_required" });
        } else {
          expect(r).toEqual({ allow: true });
        }
        if (!i.billing.enabled && i.emailVerified && i.active < i.limits.maxActive && i.createdToday < i.limits.maxPerDay) {
          expect(r.allow).toBe(true);
        }
      }),
    );
  });
});
