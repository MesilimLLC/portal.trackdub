import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

/**
 * Auth triggers cannot take table ARNs from the data stack (the data stack
 * depends on the user pool, so that would be a circular reference). The data
 * stack publishes table names to SSM; triggers resolve them at runtime.
 */
const ssm = new SSMClient({});
const cache = new Map<string, string>();

export async function resolveTable(model: string): Promise<string> {
  const hit = cache.get(model);
  if (hit) return hit;
  const prefix = process.env.TABLE_PARAM_PREFIX;
  if (!prefix) throw new Error("TABLE_PARAM_PREFIX is not configured");
  const r = await ssm.send(new GetParameterCommand({ Name: `${prefix}/table/${model}` }));
  const name = r.Parameter?.Value;
  if (!name) throw new Error(`Table for ${model} is not published`);
  cache.set(model, name);
  return name;
}
