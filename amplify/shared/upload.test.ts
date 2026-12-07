import { describe, expect, it } from "vitest";
import { fc, runProperty } from "./testing/property";
import { MAX_UPLOAD_BYTES, ownsUploadKey, uploadKey, validateUpload } from "./upload";

const GIB = 2 ** 30;
const segment = fc.stringMatching(/^[A-Za-z0-9_-]{1,40}$/);

// Feature: portal-amplify-revamp, Property 4: Upload validation
// Validates: Requirements 4.1, 4.2
describe("Property 4: Upload validation", () => {
  it("accepts exactly video/mp4 with 0 < size <= 1 GiB, and every rejection has a reason", () => {
    const sizes = fc.oneof(
      fc.constantFrom(0, 1, GIB - 1, GIB, GIB + 1, -1, Number.NaN, Infinity, -Infinity),
      fc.integer({ min: -10, max: 2 * GIB }),
      fc.double({ noNaN: false }),
    );
    const types = fc.oneof(
      fc.constantFrom("video/mp4", "video/quicktime", "video/webm", "application/octet-stream", "", "video/mp4x"),
      fc.string(),
    );
    runProperty(
      fc.property(types, sizes, (contentType, sizeBytes) => {
        const r = validateUpload({ contentType, sizeBytes });
        const shouldAccept =
          contentType === "video/mp4" && Number.isFinite(sizeBytes) && sizeBytes > 0 && sizeBytes <= GIB;
        expect(r.ok).toBe(shouldAccept);
        if (!r.ok) expect(["type", "size", "empty"]).toContain(r.reason);
      }),
    );
  });

  it.each([
    [0, false],
    [1, true],
    [GIB, true],
    [GIB + 1, false],
  ])("boundary size %d => ok=%s for video/mp4", (sizeBytes, ok) => {
    expect(MAX_UPLOAD_BYTES).toBe(GIB);
    const r = validateUpload({ contentType: "video/mp4", sizeBytes });
    expect(r.ok).toBe(ok);
    if (!r.ok) expect(r.reason).toBe(sizeBytes === 0 ? "empty" : "size");
  });
});

// Feature: portal-amplify-revamp, Property 8: Input ownership
// Validates: Requirements 4.1, 4.2
describe("Property 8: upload key ownership", () => {
  it("uploadKey(owner, id) is owned by owner and by no other sub", () => {
    runProperty(
      fc.property(segment, segment, segment, (owner, other, id) => {
        const key = uploadKey(owner, id);
        expect(ownsUploadKey(owner, key)).toBe(true);
        if (other !== owner) expect(ownsUploadKey(other, key)).toBe(false);
      }),
    );
  });

  it("rejects keys outside the exact uploads/{sub}/{id}/input.mp4 shape", () => {
    runProperty(
      fc.property(segment, fc.string(), (owner, tail) => {
        const key = `uploads/${owner}/${tail}`;
        const wellFormed = /^[^/]+\/input\.mp4$/.test(tail) && !tail.startsWith("./") && !tail.startsWith("../");
        expect(ownsUploadKey(owner, key)).toBe(wellFormed);
      }),
    );
    expect(ownsUploadKey("a", "uploads/a/../input.mp4")).toBe(false);
    expect(ownsUploadKey("a", "uploads/a/x/y/input.mp4")).toBe(false);
    expect(ownsUploadKey("", "uploads//x/input.mp4")).toBe(false);
  });
});
