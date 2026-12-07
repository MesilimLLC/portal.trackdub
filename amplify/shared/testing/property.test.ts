import { describe, expect, it } from "vitest";
import { fc, propertyConfig, runProperty, PROPERTY_NUM_RUNS } from "./property";
import { InMemoryStore } from "./fakes";

describe("test tooling", () => {
  it("defaults to at least 100 runs", () => {
    expect(propertyConfig.numRuns).toBeGreaterThanOrEqual(100);
  });

  it("runs a property for the configured iterations", () => {
    let count = 0;
    runProperty(
      fc.property(fc.integer(), () => {
        count++;
      }),
    );
    expect(count).toBeGreaterThanOrEqual(PROPERTY_NUM_RUNS);
  });

  it("in-memory store round-trips values", () => {
    runProperty(
      fc.property(fc.string(), fc.integer(), (k, v) => {
        const s = new InMemoryStore<number>();
        s.put(k, v);
        expect(s.get(k)).toBe(v);
      }),
    );
  });
});
