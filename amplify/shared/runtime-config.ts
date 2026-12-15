import { GetParametersCommand, SSMClient } from '@aws-sdk/client-ssm';

/**
 * Trigger Lambdas live in the auth stack, which cannot reference data-stack
 * resources (the data stack already depends on auth). backend.ts publishes the
 * table names as SSM parameters under `${prefix}/<NAME>` in a third stack; the
 * handler reads them once per container.
 */
const ssm = new SSMClient({});
// Keyed by prefix + requested names: different functions in the same process
// (or tests) must not receive a previous call's result set.
const cache = new Map<string, Promise<Record<string, string>>>();

export function loadRuntimeConfig(
  prefix: string,
  names: readonly string[],
): Promise<Record<string, string>> {
  const key = `${prefix}\u0000${[...names].sort().join('\u0000')}`;
  const existing = cache.get(key);
  if (existing) return existing;
  const pending = (async () => {
    const out = await ssm.send(
      new GetParametersCommand({ Names: names.map((n) => `${prefix}/${n}`) }),
    );
    const values: Record<string, string> = {};
    for (const p of out.Parameters ?? []) {
      if (p.Name && p.Value) values[p.Name.slice(prefix.length + 1)] = p.Value;
    }
    const missing = names.filter((n) => !values[n]);
    if (missing.length > 0) throw new Error(`missing_config:${missing.join(',')}`);
    return values;
  })().catch((e) => {
    cache.delete(key); // do not cache a failure
    throw e;
  });
  cache.set(key, pending);
  return pending;
}
