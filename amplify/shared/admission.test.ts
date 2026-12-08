import { describe, it, expect } from "vitest";
import { fc, runProperty } from "../test-utils/pbt";
import { admit } from "./admission";

describe("Feature: portal-amplify-revamp, Property 17: Admission control", () => {
  it("rejects unverified, over-limit and (when billing is on) unentitled users, otherwise allows", () => {
    runProperty(
      fc.property(
        fc.boolean(),
        fc.nat(10),
        fc.nat(50),
        fc.record({
          maxActive: fc.integer({ min: 1, max: 10 }),
          maxPerDay: fc.integer({ min: 1, max: 50 }),
        }),
        fc.boolean(),
        fc.option(fc.record({ allowsJobs: fc.boolean(), plan: fc.string({ minLength: 1 }) }), {
          nil: undefined,
        }),
        (emailVerified, active, createdToday, limits, enabled, entitlement) => {
          const r = admit({
            emailVerified,
            active,
            createdToday,
            limits,
            billing: { enabled, entitlement },
          });
          const expected = !emailVerified
            ? "email_unverified"
            : active >= limits.maxActive
              ? "active_limit"
              : createdToday >= limits.maxPerDay
                ? "daily_limit"
                : enabled && !entitlement?.allowsJobs
                  ? "entitlement_required"
                  : undefined;
          if (expected === undefined) expect(r).toEqual({ allow: true });
          else {
            expect(r.allow).toBe(false);
            if (!r.allow) {
              expect(r.reason).toBe(expected);
              if (expected === "entitlement_required") expect(r.plan).toBe(entitlement?.plan);
            }
          }
          if (!enabled && !r.allow) expect(r.reason).not.toBe("entitlement_required");
        },
      ),
    );
  });
});
