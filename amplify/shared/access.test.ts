import { describe, it, expect } from "vitest";
import { fc, runProperty } from "../test-utils/pbt";
import { authorizeJobAccess } from "./authz";
import { MAX_UPLOAD_BYTES, ownsUploadKey, uploadKey, validateUpload } from "./upload";

describe("Feature: portal-amplify-revamp, Property 3: Job ownership authorization", () => {
  it("allows exactly the owner and hides the job from everyone else", () => {
    runProperty(
      fc.property(fc.string(), fc.string(), (caller, owner) => {
        const r = authorizeJobAccess(caller, { ownerSub: owner });
        expect(r).toBe(caller === owner && caller.length > 0 ? "allow" : "not_found");
      }),
    );
  });
});

describe("Feature: portal-amplify-revamp, Property 4: Upload validation", () => {
  it("accepts exactly MP4 files with 0 < size <= 1 GiB and gives a reason otherwise", () => {
    runProperty(
      fc.property(
        fc.oneof(
          fc.constant("video/mp4"),
          fc.constant("VIDEO/MP4"),
          fc.string(),
          fc.constant("video/webm"),
        ),
        fc.oneof(
          fc.integer({ min: -5, max: 5 }),
          fc.integer({ min: MAX_UPLOAD_BYTES - 5, max: MAX_UPLOAD_BYTES + 5 }),
          fc.nat(MAX_UPLOAD_BYTES * 2),
        ),
        (contentType, sizeBytes) => {
          const r = validateUpload({ contentType, sizeBytes });
          const isMp4 = contentType.trim().toLowerCase() === "video/mp4";
          const ok = isMp4 && sizeBytes > 0 && sizeBytes <= MAX_UPLOAD_BYTES;
          expect(r.ok).toBe(ok);
          if (!r.ok) expect(["type", "size", "empty"]).toContain(r.reason);
        },
      ),
    );
  });
});

describe("upload keys", () => {
  it("only the owner owns a server-built key", () => {
    runProperty(
      fc.property(fc.uuid(), fc.uuid(), fc.uuid(), (owner, other, id) => {
        const key = uploadKey(owner, id);
        expect(ownsUploadKey(owner, key)).toBe(true);
        expect(ownsUploadKey(other, key)).toBe(owner === other);
      }),
    );
  });
  it("rejects traversal and foreign shapes", () => {
    expect(ownsUploadKey("u1", "uploads/u1/../u2/input.mp4")).toBe(false);
    expect(ownsUploadKey("u1", "uploads/u1/x/input.mp4/extra")).toBe(false);
    expect(ownsUploadKey("u1", "runs/u1/x/input.mp4")).toBe(false);
    expect(ownsUploadKey("", "uploads//x/input.mp4")).toBe(false);
  });
});
