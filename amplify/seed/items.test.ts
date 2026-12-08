import { describe, expect, it } from "vitest";
import { validateCatalog } from "../shared/catalog";
import { SEED_LANGUAGE_PAIRS, seedItems, toAttributeValue } from "./items";

describe("launch seed", () => {
  const items = seedItems("2026-01-01T00:00:00.000Z");

  it("seeds English to Spanish and English to Chinese as qualified, with their presets", () => {
    expect(SEED_LANGUAGE_PAIRS).toEqual([
      { source: "en", target: "es", preset: "poc-server-v1", readiness: "qualified" },
      { source: "en", target: "zh", preset: "poc-server-zh-v1", readiness: "qualified" },
    ]);
    expect(validateCatalog(SEED_LANGUAGE_PAIRS)).toEqual([]);
  });

  it("starts invite-only with billing off", () => {
    const cfg = items.find((i) => i.model === "AppConfig")!.item;
    expect(cfg).toMatchObject({ id: "global", signupMode: "invite_only", billingEnabled: false });
    expect(cfg.maxActiveJobs).toBe(5);
  });

  it("writes items AppSync can read back", () => {
    for (const { model, item } of items) {
      expect(item.__typename).toBe(model);
      expect(item.createdAt).toBeTruthy();
      expect(item.updatedAt).toBeTruthy();
    }
  });

  it("converts values to DynamoDB attribute values", () => {
    expect(toAttributeValue("a")).toEqual({ S: "a" });
    expect(toAttributeValue(5)).toEqual({ N: "5" });
    expect(toAttributeValue(false)).toEqual({ BOOL: false });
  });
});
