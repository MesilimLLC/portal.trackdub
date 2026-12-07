// Launch-configuration seed items. Pure module: no AWS imports.
// Items carry __typename, createdAt and updatedAt as Amplify Data expects.
import type { LanguagePair } from '../shared/catalog';

/**
 * Fixed timestamp so the synthesized template is stable across deploys and
 * the custom resource does not re-run on every deployment.
 */
export const SEED_TIMESTAMP = '2025-01-01T00:00:00.000Z';

/** Bump to force the seed to re-run (existing rows are still never overwritten). */
export const SEED_VERSION = 1;

export const APPCONFIG_ID = 'global';

export const LAUNCH_PAIRS: ReadonlyArray<LanguagePair> = [
  { source: 'en', target: 'es', preset: 'poc-server-v1', readiness: 'qualified' },
  { source: 'en', target: 'zh', preset: 'poc-server-zh-v1', readiness: 'qualified' },
];

export type SeedItem = Record<string, unknown>;

const base = (typename: string) => ({
  __typename: typename,
  createdAt: SEED_TIMESTAMP,
  updatedAt: SEED_TIMESTAMP,
});

export const pairId = (p: Pick<LanguagePair, 'source' | 'target'>): string =>
  `${p.source}-${p.target}`;

export function buildLanguagePairItems(
  pairs: ReadonlyArray<LanguagePair> = LAUNCH_PAIRS,
): SeedItem[] {
  return pairs.map((p) => ({
    id: pairId(p),
    source: p.source,
    target: p.target,
    preset: p.preset,
    readiness: p.readiness,
    ...base('LanguagePair'),
  }));
}

export function buildAppConfigItem(): SeedItem {
  return {
    id: APPCONFIG_ID,
    signupMode: 'invite_only',
    billingEnabled: false,
    limits: { maxActive: 5, maxPerDay: 20 },
    deadlines: { queuedMaxMs: 3_600_000, runningMaxMs: 7_200_000 },
    changedBy: 'seed',
    changedAt: SEED_TIMESTAMP,
    ...base('AppConfig'),
  };
}

type AttributeValue =
  | { S: string }
  | { N: string }
  | { BOOL: boolean }
  | { M: Record<string, AttributeValue> };

/** Minimal DynamoDB JSON marshaller for the value shapes used by seed items. */
export function marshal(value: unknown): AttributeValue {
  if (typeof value === 'string') return { S: value };
  if (typeof value === 'number') return { N: String(value) };
  if (typeof value === 'boolean') return { BOOL: value };
  if (value && typeof value === 'object') {
    return {
      M: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, marshal(v)])),
    };
  }
  throw new Error(`Unsupported seed value: ${String(value)}`);
}

export const marshalItem = (item: SeedItem): Record<string, AttributeValue> =>
  (marshal(item) as { M: Record<string, AttributeValue> }).M;
