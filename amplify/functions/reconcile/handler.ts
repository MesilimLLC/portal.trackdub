import type { EventBridgeHandler } from 'aws-lambda';
import { SqsJobQueue } from '../../shared/ports/jobQueue';
import { systemClock } from '../../shared/ports/clock';
import { loadRuntimeConfig } from '../../shared/runtime-config';
import { dynamoUsagePort } from '../../shared/usageDynamo';
import { DynamoJobStore, readDeadlines, scanCatalog } from './adapters';
import { reconcile } from './handler-core';

const CONFIG_NAMES = [
  'JOB_TABLE',
  'LANGUAGEPAIR_TABLE',
  'APPCONFIG_TABLE',
  'APPCONFIG_ID',
  'USAGE_TABLE',
] as const;

// Table names come from SSM (see shared/runtime-config.ts); CONFIG_SSM_PREFIX
// is set in backend.ts, JOB_QUEUE_URL is read by SqsJobQueue.
async function config(): Promise<Record<string, string>> {
  const prefix = process.env.CONFIG_SSM_PREFIX;
  if (!prefix) throw new Error('missing_env:CONFIG_SSM_PREFIX');
  return loadRuntimeConfig(prefix, CONFIG_NAMES);
}

export const handler: EventBridgeHandler<'Scheduled Event', unknown, void> = async () => {
  const cfg = await config();
  const summary = await reconcile({
    jobs: new DynamoJobStore(cfg.JOB_TABLE),
    queue: new SqsJobQueue(),
    clock: systemClock,
    usage: dynamoUsagePort(async () => cfg.USAGE_TABLE),
    loadDeadlines: () => readDeadlines(cfg.APPCONFIG_TABLE, cfg.APPCONFIG_ID),
    loadCatalog: () => scanCatalog(cfg.LANGUAGEPAIR_TABLE),
    log: (line) => console.log(line),
  });
  console.log(JSON.stringify({ fn: 'reconcile', summary }));
};
