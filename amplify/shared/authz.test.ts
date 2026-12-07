import { describe, it, expect } from "vitest";
import { authorizeJobAccess } from "./authz";
import { fc, runProperty } from "./testing/property";

// Feature: portal-amplify-revamp, Property 3: Job ownership authorization
// **Validates: Requirements 3.2, 3.3, 9.3**
describe("authorizeJobAccess", () => {
  it("allows exactly when caller is the non-empty owner, else not_found", () => {
    // Small alphabet makes caller === owner collisions frequent.
    const sub = fc.string({ unit: fc.constantFrom("a", "b", "-"), maxLength: 3 });
    runProperty(
      fc.property(sub, sub, (caller, owner) => {
        const expected = caller !== "" && caller === owner ? "allow" : "not_found";
        expect(authorizeJobAccess(caller, { ownerSub: owner })).toBe(expected);
      }),
    );
  });

  it("allows an arbitrary non-empty owner accessing own job", () => {
    runProperty(
      fc.property(fc.string({ minLength: 1 }), (s) => {
        expect(authorizeJobAccess(s, { ownerSub: s })).toBe("allow");
      }),
    );
  });

  it("denies empty caller even when owner is empty", () => {
    expect(authorizeJobAccess("", { ownerSub: "" })).toBe("not_found");
  });
});
