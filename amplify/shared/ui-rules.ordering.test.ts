import { describe, it, expect } from "vitest";
import { fc, runProperty } from "./testing/property";
import { sortJobsNewestFirst } from "./ui-rules";

// Feature: portal-amplify-revamp, Property 12: Job list ordering
// **Validates: Requirements 7.1**
describe("sortJobsNewestFirst", () => {
  const jobArb = fc.record({
    id: fc.uuid(),
    createdAt: fc
      .date({ min: new Date("2000-01-01"), max: new Date("2100-01-01"), noInvalidDate: true })
      .map((d) => d.toISOString()),
  });

  it("returns the same jobs ordered newest first without mutating input", () => {
    runProperty(
      fc.property(fc.array(jobArb, { maxLength: 50 }), (jobs) => {
        const snapshot = jobs.map((j) => ({ ...j }));
        const result = sortJobsNewestFirst(jobs);

        expect(jobs).toEqual(snapshot);
        expect(result).toHaveLength(jobs.length);

        const key = (j: { id: string; createdAt: string }) => `${j.id}|${j.createdAt}`;
        expect(result.map(key).sort()).toEqual(jobs.map(key).sort());

        for (let i = 1; i < result.length; i++) {
          expect(Date.parse(result[i - 1].createdAt)).toBeGreaterThanOrEqual(
            Date.parse(result[i].createdAt),
          );
        }
      }),
    );
  });
});
