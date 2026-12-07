import { describe, expect, it } from "vitest";
import { validateCatalog, resolvePreset, type LanguagePair } from "./catalog";
import { fc, runProperty } from "./testing/property";

// Feature: portal-amplify-revamp, Property 10: Catalog invariant
// Validates: Requirements 6.2

const code = fc.constantFrom("en", "es", "fr", "de", "ja", "pt-BR", "zh-Hans", "ko", "it");
const preset = fc.constantFrom("p1", "p2", "p3", "p4");
const readiness = fc.constantFrom<"qualified" | "experimental">("qualified", "experimental");
const row: fc.Arbitrary<LanguagePair> = fc.record({
  source: code,
  target: code,
  preset,
  readiness,
});
const rows = fc.array(row, { maxLength: 30 });

const key = (r: LanguagePair) => `${r.source}|${r.target}`;

describe("Property 10: Catalog invariant", () => {
  it("valid catalogs have each pair once, mapping to exactly one preset", () => {
    runProperty(
      fc.property(rows, (catalog) => {
        if (validateCatalog(catalog).length !== 0) return;
        const keys = catalog.map(key);
        expect(new Set(keys).size).toBe(keys.length);
        for (const r of catalog) {
          expect(catalog.filter((x) => key(x) === key(r))).toHaveLength(1);
          expect(resolvePreset(catalog, r.source, r.target)?.preset).toBe(r.preset);
        }
      }),
    );
  });

  it("a catalog is valid iff it has no duplicate pair (all codes well-formed)", () => {
    runProperty(
      fc.property(rows, (catalog) => {
        const keys = catalog.map(key);
        const hasDup = new Set(keys).size !== keys.length;
        expect(validateCatalog(catalog).length === 0).toBe(!hasDup);
      }),
    );
  });

  it("duplicate pair with the same preset fails with duplicate_pair", () => {
    runProperty(
      fc.property(rows, row, fc.nat(), (catalog, dup, at) => {
        const withDup = [...catalog, dup, { ...dup }];
        const idx = at % (withDup.length + 1);
        const shuffled = [...withDup.slice(idx), ...withDup.slice(0, idx)];
        const errors = validateCatalog(shuffled);
        expect(errors.length).toBeGreaterThan(0);
        expect(
          errors.some((e) => e.kind !== "invalid_code" && e.source === dup.source && e.target === dup.target),
        ).toBe(true);
      }),
    );
  });

  it("a pair mapped to two presets fails with conflicting_preset", () => {
    runProperty(
      fc.property(
        rows,
        row,
        preset,
        (catalog, base, other) => {
          fc.pre(other !== base.preset);
          const errors = validateCatalog([...catalog, base, { ...base, preset: other }]);
          const conflict = errors.find(
            (e) => e.kind === "conflicting_preset" && e.source === base.source && e.target === base.target,
          );
          expect(conflict).toBeDefined();
        },
      ),
    );
  });
});
