import { describe, it, expect } from "vitest";
import { fc, runProperty } from "../test-utils/pbt";
import {
  resolvePreset,
  sourcesOf,
  targetsFor,
  validateCatalog,
  type LanguagePair,
} from "./catalog";
import { JOB_MESSAGE_KEYS, buildJobMessage, createJobRequestSchema } from "./jobMessage";

const code = fc.constantFrom("en", "es", "zh", "fr", "de", "ja", "pt-BR", "zh-Hans");
const pairArb: fc.Arbitrary<LanguagePair> = fc.record({
  source: code,
  target: code,
  preset: fc.constantFrom("p1", "p2", "p3"),
  readiness: fc.constantFrom("qualified", "experimental"),
});
/** Catalog with unique pairs, distinct languages and one preset per pair. */
const validCatalogArb = fc
  .uniqueArray(pairArb, { selector: (p) => `${p.source}>${p.target}`, maxLength: 12 })
  .map((rows) => rows.filter((r) => r.source !== r.target));

describe("Feature: portal-amplify-revamp, Property 5: Queue message shape", () => {
  it("builds a message with exactly the fixed key set", () => {
    runProperty(
      fc.property(
        fc.record({
          id: fc.uuid(),
          ownerSub: fc.uuid(),
          uploadKey: fc.string(),
          extra: fc.string(),
        }),
        pairArb,
        (job, pair) => {
          const msg = buildJobMessage(job, pair);
          expect(Object.keys(msg).sort()).toEqual([...JOB_MESSAGE_KEYS].sort());
          expect(msg).toEqual({
            jobId: job.id,
            ownerId: job.ownerSub,
            inputKey: job.uploadKey,
            source: pair.source,
            target: pair.target,
            preset: pair.preset,
          });
        },
      ),
    );
  });

  it("rejects requests that carry unknown fields", () => {
    runProperty(
      fc.property(
        fc
          .string({ minLength: 1 })
          .filter(
            (k) =>
              !["uploadId", "source", "target", "idempotencyKey"].includes(k) && k !== "__proto__",
          ),
        fc.jsonValue(),
        (extraKey, extraVal) => {
          const base = { uploadId: "u1", source: "en", target: "es", idempotencyKey: "idem-1234" };
          expect(createJobRequestSchema.safeParse(base).success).toBe(true);
          expect(createJobRequestSchema.safeParse({ ...base, [extraKey]: extraVal }).success).toBe(
            false,
          );
        },
      ),
    );
  });
});

describe("Feature: portal-amplify-revamp, Property 10: Catalog invariant", () => {
  it("a valid catalog has each pair once; duplicates and conflicts fail validation", () => {
    runProperty(
      fc.property(validCatalogArb, (rows) => {
        expect(validateCatalog(rows)).toEqual([]);
        const keys = rows.map((r) => `${r.source}>${r.target}`);
        expect(new Set(keys).size).toBe(keys.length);
      }),
    );
    runProperty(
      fc.property(
        validCatalogArb.filter((r) => r.length > 0),
        fc.boolean(),
        (rows, conflicting) => {
          const dup = {
            ...rows[0],
            preset: conflicting ? `${rows[0].preset}-other` : rows[0].preset,
          };
          const errs = validateCatalog([...rows, dup]);
          expect(errs.map((e) => e.kind)).toContain(
            conflicting ? "conflicting_preset" : "duplicate_pair",
          );
        },
      ),
    );
  });
});

describe("Feature: portal-amplify-revamp, Property 11: Catalog-driven selectors", () => {
  it("offers the catalog's sources and targets, and a new row adds only its options", () => {
    runProperty(
      fc.property(validCatalogArb, pairArb, (rows, extra) => {
        for (const s of sourcesOf(rows)) {
          expect([...targetsFor(rows, s)].sort()).toEqual(
            rows
              .filter((r) => r.source === s)
              .map((r) => r.target)
              .sort(),
          );
        }
        expect(new Set(sourcesOf(rows))).toEqual(new Set(rows.map((r) => r.source)));

        const exists = rows.some((r) => r.source === extra.source && r.target === extra.target);
        if (exists || extra.source === extra.target) return;
        const next = [...rows, extra];
        expect(targetsFor(next, extra.source)).toContain(extra.target);
        expect(resolvePreset(next, extra.source, extra.target)?.preset).toBe(extra.preset);
        for (const s of sourcesOf(rows).filter((s) => s !== extra.source)) {
          expect(targetsFor(next, s)).toEqual(targetsFor(rows, s));
        }
      }),
    );
  });
});
