import { describe, it } from "vitest";
import { expect } from "vitest";
import { fc, runProperty } from "./testing/property";
import type { JobStatus } from "./jobState";
import { downloadActionsVisible } from "./ui-rules";
// Feature: portal-amplify-revamp, Property 16: Download actions visibility
// **Validates: Requirements 9.5, 9.6**
describe("downloadActionsVisible", () => {
  const statusArb = fc.constantFrom<JobStatus>(
    "uploading",
    "queued",
    "running",
    "cancel_requested",
    "canceled",
    "succeeded",
    "failed",
  );

  it("is true exactly when status is 'succeeded'", () => {
    runProperty(
      fc.property(statusArb, (status) => {
        expect(downloadActionsVisible(status)).toBe(status === "succeeded");
      }),
    );
  });
});
