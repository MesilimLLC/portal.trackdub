import { GetParametersCommand, SSMClient } from '@aws-sdk/client-ssm';

/**
 * Trigger Lambdas live in the auth stack, which cannot reference data-stack
 * resources (the data stack already depends on auth). backend.ts publishes the
 * table names as SSM parameters under `${prefix}/<NAME>` in a third stack; the
 * handler reads them once per container.
 */
const ssm = new SSMClient({});
let cache: Promise<Record<string, string>> | undefined;

export function loadRuntimeConfig(
  prefix: string,
  names: readonly string[],
): Promise<Record<string, string>> {
  cache ??= (async () => {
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
    cache = undefined; // do not cache a failure
    throw e;
  });
  return cache;
}
