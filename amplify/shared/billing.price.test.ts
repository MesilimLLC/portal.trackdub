import { describe, it } from "vitest";
import { checkoutPriceAllowed } from "./billing";
import { fc, runProperty } from "./testing/property";

// Feature: portal-amplify-revamp, Property 19: Checkout price allowlist
describe("checkoutPriceAllowed", () => {
  it("is true only if the price ID is non-empty and in the allowed list", () => {
    // Validates: Requirements 13.4
    runProperty(
      fc.property(fc.string(), fc.array(fc.string()), (priceId, allowed) => {
        const expected = priceId.length > 0 && allowed.includes(priceId);
        return checkoutPriceAllowed(priceId, allowed) === expected;
      }),
    );
  });

  it("accepts any non-empty member and rejects non-members", () => {
    // Validates: Requirements 13.4
    runProperty(
      fc.property(
        fc.array(fc.string({ minLength: 1 }), { minLength: 1 }),
        fc.string({ minLength: 1 }),
        (allowed, other) => {
          const member = allowed[0];
          if (!checkoutPriceAllowed(member, allowed)) return false;
          return allowed.includes(other) || !checkoutPriceAllowed(other, allowed);
        },
      ),
    );
  });
});
