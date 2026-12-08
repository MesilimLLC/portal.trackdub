import type { LanguagePair } from "../shared/catalog";
import { DEFAULT_CONFIG } from "../functions/_lib/types";

/**
 * Launch configuration written once when the environment is first created.
 * Later changes (new pairs, limits, mode) are made through the admin tools or
 * the console and are never overwritten by a deployment.
 */
export const SEED_LANGUAGE_PAIRS: LanguagePair[] = [
  { source: "en", target: "es", preset: "poc-server-v1", readiness: "qualified" },
  { source: "en", target: "zh", preset: "poc-server-zh-v1", readiness: "qualified" },
];

export type SeedItem = {
  model: string;
  item: Record<string, string | number | boolean> & { id: string };
};

export function seedItems(nowIso: string): SeedItem[] {
  const stamp = { createdAt: nowIso, updatedAt: nowIso };
  return [
    ...SEED_LANGUAGE_PAIRS.map((p) => ({
      model: "LanguagePair",
      item: { id: `${p.source}-${p.target}`, ...p, ...stamp, __typename: "LanguagePair" },
    })),
    {
      model: "AppConfig",
      item: {
        id: "global",
        signupMode: "invite_only",
        billingEnabled: false,
        maxActiveJobs: DEFAULT_CONFIG.maxActiveJobs,
        maxJobsPerDay: DEFAULT_CONFIG.maxJobsPerDay,
        queuedDeadlineSec: DEFAULT_CONFIG.queuedDeadlineSec,
        runningDeadlineSec: DEFAULT_CONFIG.runningDeadlineSec,
        changedBy: "seed",
        changedAt: nowIso,
        ...stamp,
        __typename: "AppConfig",
      },
    },
  ];
}

/** Plain values to DynamoDB attribute values (for the PutItem custom resource). */
export function toAttributeValue(
  v: string | number | boolean,
): { S: string } | { N: string } | { BOOL: boolean } {
  if (typeof v === "string") return { S: v };
  if (typeof v === "number") return { N: String(v) };
  return { BOOL: v };
}
