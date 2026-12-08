import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import type { Entitlement } from "../../shared/billing";
import type { LanguagePair } from "../../shared/catalog";
import type { JobStatus } from "../../shared/jobState";
import {
  DEFAULT_CONFIG,
  type AppConfigRecord,
  type ConfigStore,
  type IdempotencyStore,
  type JobRecord,
  type JobStore,
  type UsageRecord,
  type UsageStore,
} from "./types";

/**
 * Direct DynamoDB access to the tables Amplify Data creates. Items carry
 * `__typename`, `createdAt` and `updatedAt` so AppSync can read them back.
 *
 * Table names come from `TABLE_<MODEL>` environment variables, set in
 * `amplify/backend.ts` from the generated table resources.
 */
export const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

export function tableFor(model: string): string {
  const name = process.env[`TABLE_${model.toUpperCase()}`];
  if (!name) throw new Error(`Table for ${model} is not configured`);
  return name;
}

export function isConditionFailure(e: unknown): boolean {
  return (
    e instanceof ConditionalCheckFailedException ||
    (e as { name?: string })?.name === "ConditionalCheckFailedException"
  );
}

const nowIso = () => new Date().toISOString();

/** Create-if-absent. Returns false when the id already exists. */
export async function putNew(
  table: string,
  model: string,
  item: Record<string, unknown> & { id: string },
): Promise<boolean> {
  const ts = nowIso();
  try {
    await doc.send(
      new PutCommand({
        TableName: table,
        Item: { createdAt: ts, ...item, __typename: model, updatedAt: ts },
        ConditionExpression: "attribute_not_exists(id)",
      }),
    );
    return true;
  } catch (e) {
    if (isConditionFailure(e)) return false;
    throw e;
  }
}

export async function getById<T>(table: string, id: string): Promise<T | undefined> {
  const r = await doc.send(new GetCommand({ TableName: table, Key: { id }, ConsistentRead: true }));
  return r.Item as T | undefined;
}

/**
 * Partial update. `undefined` values remove the attribute. Optional
 * `expect` conditions are `attr = value` equalities on top of existence.
 */
export async function updateById<T>(
  table: string,
  id: string,
  patch: Record<string, unknown>,
  expect: Record<string, unknown> = {},
  extraCondition?: { expression: string; names?: Record<string, string> },
): Promise<T | undefined> {
  const names: Record<string, string> = { "#updatedAt": "updatedAt" };
  const values: Record<string, unknown> = { ":updatedAt": nowIso() };
  const sets = ["#updatedAt = :updatedAt"];
  const removes: string[] = [];
  Object.entries(patch).forEach(([k, v], i) => {
    names[`#p${i}`] = k;
    if (v === undefined) removes.push(`#p${i}`);
    else {
      values[`:p${i}`] = v;
      sets.push(`#p${i} = :p${i}`);
    }
  });
  const conds = ["attribute_exists(id)"];
  Object.entries(expect).forEach(([k, v], i) => {
    names[`#e${i}`] = k;
    values[`:e${i}`] = v;
    conds.push(`#e${i} = :e${i}`);
  });
  if (extraCondition) {
    conds.push(extraCondition.expression);
    Object.assign(names, extraCondition.names ?? {});
  }
  try {
    const r = await doc.send(
      new UpdateCommand({
        TableName: table,
        Key: { id },
        UpdateExpression: `SET ${sets.join(", ")}${removes.length ? ` REMOVE ${removes.join(", ")}` : ""}`,
        ConditionExpression: conds.join(" AND "),
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ReturnValues: "ALL_NEW",
      }),
    );
    return r.Attributes as T;
  } catch (e) {
    if (isConditionFailure(e)) return undefined;
    throw e;
  }
}

async function queryAll<T>(input: ConstructorParameters<typeof QueryCommand>[0]): Promise<T[]> {
  const items: T[] = [];
  let key: Record<string, unknown> | undefined;
  do {
    const r = await doc.send(new QueryCommand({ ...input, ExclusiveStartKey: key }));
    items.push(...((r.Items ?? []) as T[]));
    key = r.LastEvaluatedKey;
  } while (key);
  return items;
}

async function countAll(input: ConstructorParameters<typeof QueryCommand>[0]): Promise<number> {
  let total = 0;
  let key: Record<string, unknown> | undefined;
  do {
    const r = await doc.send(
      new QueryCommand({ ...input, Select: "COUNT", ExclusiveStartKey: key }),
    );
    total += r.Count ?? 0;
    key = r.LastEvaluatedKey;
  } while (key);
  return total;
}

// ── Adapters ────────────────────────────────────────────────────────────────

export class DynamoJobStore implements JobStore {
  private readonly table = () => tableFor("Job");

  get(id: string) {
    return getById<JobRecord>(this.table(), id);
  }

  async create(job: JobRecord): Promise<void> {
    if (
      !(await putNew(
        this.table(),
        "Job",
        job as unknown as Record<string, unknown> & { id: string },
      ))
    ) {
      throw new Error("Job already exists");
    }
  }

  update(id: string, patch: Partial<JobRecord>, expectStatus?: JobStatus) {
    return updateById<JobRecord>(
      this.table(),
      id,
      patch,
      expectStatus ? { status: expectStatus } : {},
    );
  }

  countActive(ownerSub: string) {
    return countAll({
      TableName: this.table(),
      IndexName: "byOwner",
      KeyConditionExpression: "ownerSub = :o",
      FilterExpression: "#s IN (:q, :r, :c)",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: {
        ":o": ownerSub,
        ":q": "queued",
        ":r": "running",
        ":c": "cancel_requested",
      },
    });
  }

  countCreatedSince(ownerSub: string, sinceIso: string) {
    return countAll({
      TableName: this.table(),
      IndexName: "byOwner",
      KeyConditionExpression: "ownerSub = :o AND createdAt >= :t",
      ExpressionAttributeValues: { ":o": ownerSub, ":t": sinceIso },
    });
  }

  listByStatus(status: JobStatus) {
    return queryAll<JobRecord>({
      TableName: this.table(),
      IndexName: "byStatus",
      KeyConditionExpression: "#s = :s",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: { ":s": status },
    });
  }
}

export class DynamoIdempotencyStore implements IdempotencyStore {
  private readonly table = () => tableFor("Idempotency");
  get(id: string) {
    return getById<{ jobId: string }>(this.table(), id);
  }
  claim(id: string, jobId: string) {
    return putNew(this.table(), "Idempotency", { id, jobId });
  }
}

export class DynamoConfigStore implements ConfigStore {
  async getConfig(): Promise<AppConfigRecord> {
    const row = await getById<Partial<AppConfigRecord>>(tableFor("AppConfig"), "global");
    return { ...DEFAULT_CONFIG, ...stripUndefined(row ?? {}) };
  }

  async getCatalog(): Promise<LanguagePair[]> {
    const items: LanguagePair[] = [];
    let key: Record<string, unknown> | undefined;
    do {
      const r = await doc.send(
        new ScanCommand({ TableName: tableFor("LanguagePair"), ExclusiveStartKey: key }),
      );
      items.push(...((r.Items ?? []) as LanguagePair[]));
      key = r.LastEvaluatedKey;
    } while (key);
    return items.map(({ source, target, preset, readiness }) => ({
      source,
      target,
      preset,
      readiness,
    }));
  }

  async getEntitlement(sub: string): Promise<Entitlement | undefined> {
    return readEntitlement(await getById<Record<string, unknown>>(tableFor("Entitlement"), sub));
  }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined && v !== null),
  ) as Partial<T>;
}

/** `subscriptions` is an AWSJSON field, which AppSync stores as a JSON string. */
export function readEntitlement(row: Record<string, unknown> | undefined): Entitlement | undefined {
  if (!row) return undefined;
  const subs =
    typeof row.subscriptions === "string"
      ? JSON.parse(row.subscriptions)
      : (row.subscriptions ?? {});
  return {
    plan: String(row.plan ?? "free"),
    allowsJobs: row.allowsJobs === true,
    ...(typeof row.periodEnd === "number" ? { periodEnd: row.periodEnd } : {}),
    lastEventCreated: Number(row.lastEventCreated ?? 0),
    subscriptions: subs,
  };
}

export class DynamoUsageStore implements UsageStore {
  async record(u: UsageRecord): Promise<void> {
    // Created once per job; a replayed terminal event is not an error.
    await putNew(
      tableFor("UsageRecord"),
      "UsageRecord",
      u as unknown as Record<string, unknown> & { id: string },
    );
  }
}
