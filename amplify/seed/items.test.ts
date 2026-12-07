import { describe, expect, it } from 'vitest';
import { validateCatalog, type LanguagePair } from '../shared/catalog';
import {
  LAUNCH_PAIRS,
  buildAppConfigItem,
  buildLanguagePairItems,
  marshalItem,
} from './items';

describe('seed items', () => {
  it('launch pairs pass catalog validation', () => {
    expect(validateCatalog([...LAUNCH_PAIRS])).toEqual([]);
  });

  it('builds en-es and en-zh rows with Amplify attributes', () => {
    const items = buildLanguagePairItems();
    expect(items.map((i) => [i.id, i.preset, i.readiness])).toEqual([
      ['en-es', 'poc-server-v1', 'qualified'],
      ['en-zh', 'poc-server-zh-v1', 'qualified'],
    ]);
    const rows = items as unknown as LanguagePair[];
    expect(validateCatalog(rows)).toEqual([]);
    for (const i of items) {
      expect(i.__typename).toBe('LanguagePair');
      expect(i.createdAt).toBeTruthy();
      expect(i.updatedAt).toBeTruthy();
    }
  });

  it('builds the AppConfig singleton with launch defaults', () => {
    const c = buildAppConfigItem();
    expect(c).toMatchObject({
      id: 'global',
      __typename: 'AppConfig',
      signupMode: 'invite_only',
      billingEnabled: false,
      limits: { maxActive: 5, maxPerDay: 20 },
      deadlines: { queuedMaxMs: 3_600_000, runningMaxMs: 7_200_000 },
      changedBy: 'seed',
    });
    expect(c.changedAt).toBeTruthy();
  });

  it('marshals to DynamoDB JSON', () => {
    const m = marshalItem(buildAppConfigItem());
    expect(m.billingEnabled).toEqual({ BOOL: false });
    expect(m.limits).toEqual({ M: { maxActive: { N: '5' }, maxPerDay: { N: '20' } } });
    expect(m.id).toEqual({ S: 'global' });
  });
});
