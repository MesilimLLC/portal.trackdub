import { describe, it, expect } from "vitest";
import { fc, runProperty } from "./testing/property";
import { resolvePreset, sourcesOf, targetsFor, type LanguagePair } from "./catalog";

// Feature: portal-amplify-revamp, Property 11: Catalog-driven selectors
// **Validates: Requirements 5.1, 6.3, 6.6**

const code = fc.constantFrom("en", "es", "fr", "de", "ja", "pt-BR", "zh-Hans", "ko");

const rowArb: fc.Arbitrary<LanguagePair> = fc.record({
  source: code,
  target: code,
  preset: fc.constantFrom("p1", "p2", "p3"),
  readiness: fc.constantFrom("qualified" as const, "experimental" as const),
});

// Valid catalog: unique (source, target) pairs.
const catalogArb = fc
  .array(rowArb, { maxLength: 25 })
  .map((rows) => {
    const seen = new Set<string>();
    return rows.filter((r) => {
      const k = `${r.source}|${r.target}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  });

const sortedArr = (xs: string[]) => [...xs].sort();

describe("Property 11: Catalog-driven selectors", () => {
  it("targetsFor and sourcesOf equal the catalog's targets/sources", () => {
    runProperty(
      fc.property(catalogArb, code, (rows, source) => {
        const expectedTargets = rows.filter((r) => r.source === source).map((r) => r.target);
        expect(sortedArr(targetsFor(rows, source))).toEqual(sortedArr([...new Set(expectedTargets)]));
        expect(sortedArr(sourcesOf(rows))).toEqual(sortedArr([...new Set(rows.map((r) => r.source))]));
      }),
    );
  });

  it("adding a row adds its options with no other change", () => {
    runProperty(
      fc.property(catalogArb, rowArb, code, (rows, extra, probe) => {
        fc.pre(!rows.some((r) => r.source === extra.source && r.target === extra.target));
        const next = [...rows, extra];

        const beforeSources = new Set(sourcesOf(rows));
        expect(new Set(sourcesOf(next))).toEqual(new Set([...beforeSources, extra.source]));

        const beforeTargets = new Set(targetsFor(rows, probe));
        const expected = probe === extra.source ? new Set([...beforeTargets, extra.target]) : beforeTargets;
        expect(new Set(targetsFor(next, probe))).toEqual(expected);
      }),
    );
  });

  it("resolvePreset returns the catalog row for contained pairs, undefined otherwise", () => {
    runProperty(
      fc.property(catalogArb, code, code, (rows, source, target) => {
        const found = rows.find((r) => r.source === source && r.target === target);
        const result = resolvePreset(rows, source, target);
        if (found) {
          expect(result).toEqual(found);
          expect(result?.preset).toBe(found.preset);
        } else {
          expect(result).toBeUndefined();
        }
      }),
    );
  });
});
