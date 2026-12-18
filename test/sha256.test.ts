import { describe, expect, it } from "vitest";
import { Sha256, sha256File } from "../src/api/amplify-upload";

function hexOf(data: string | Uint8Array): string {
  const hasher = new Sha256();
  hasher.update(typeof data === "string" ? new TextEncoder().encode(data) : data);
  return hasher.digestHex();
}

describe("Sha256", () => {
  it("matches known vectors", () => {
    expect(hexOf("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(hexOf("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(hexOf("hello world")).toBe(
      "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9",
    );
    // Multi-block known-answer vectors.
    expect(hexOf("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
    expect(hexOf("a".repeat(1_000_000))).toBe(
      "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
    );
  });

  it("is independent of chunking", () => {
    const data = new TextEncoder().encode("a".repeat(1000) + "b");
    const one = new Sha256();
    one.update(data);
    const chunked = new Sha256();
    for (let i = 0; i < data.length; i += 7) chunked.update(data.subarray(i, i + 7));
    expect(chunked.digestHex()).toBe(one.digestHex());
  });

  it("hashes a Blob", async () => {
    await expect(sha256File(new Blob(["abc"]))).resolves.toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("digestHex is idempotent", () => {
    const hasher = new Sha256();
    hasher.update(new TextEncoder().encode("abc"));
    expect(hasher.digestHex()).toBe(hasher.digestHex());
  });
});
