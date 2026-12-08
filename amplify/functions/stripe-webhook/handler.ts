import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import type { Entitlement } from "../../shared/billing";
import { doc, getById, putNew, readEntitlement, tableFor, updateById } from "../_lib/dynamo";
import { QueryCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { consoleLogger } from "../_lib/log";
import { handleStripeWebhook, type WebhookStores } from "./core";

function planFor(priceId: string): string {
  try {
    const map = JSON.parse(process.env.STRIPE_PLANS ?? "{}") as Record<string, string>;
    return map[priceId] ?? priceId;
  } catch {
    return priceId;
  }
}

const stores: WebhookStores = {
  claimEvent: (id) =>
    putNew(tableFor("StripeEvent"), "StripeEvent", { id, processedAt: new Date().toISOString() }),
  async releaseEvent(id) {
    await doc.send(new DeleteCommand({ TableName: tableFor("StripeEvent"), Key: { id } }));
  },
  async findSubByCustomer(customerId) {
    const r = await doc.send(
      new QueryCommand({
        TableName: tableFor("UserProfile"),
        IndexName: "byStripeCustomer",
        KeyConditionExpression: "stripeCustomerId = :c",
        ExpressionAttributeValues: { ":c": customerId },
        Limit: 1,
      }),
    );
    return (r.Items?.[0] as { id?: string } | undefined)?.id;
  },
  async getEntitlement(sub) {
    return readEntitlement(await getById<Record<string, unknown>>(tableFor("Entitlement"), sub));
  },
  async putEntitlement(sub, e: Entitlement) {
    const row = {
      ownerSub: sub,
      plan: e.plan,
      allowsJobs: e.allowsJobs,
      periodEnd: e.periodEnd,
      lastEventCreated: e.lastEventCreated,
      // AWSJSON fields are stored as JSON strings.
      subscriptions: JSON.stringify(e.subscriptions),
    };
    if (!(await putNew(tableFor("Entitlement"), "Entitlement", { id: sub, ...row }))) {
      await updateById(tableFor("Entitlement"), sub, row);
    }
  },
};

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body ?? "", "base64").toString("utf8")
    : (event.body ?? "");
  const headers = Object.fromEntries(
    Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const result = await handleStripeWebhook(
    {
      stores,
      secret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
      nowSec: Math.floor(Date.now() / 1000),
      planFor,
      log: consoleLogger,
    },
    raw,
    headers["stripe-signature"],
  );
  return { statusCode: result.statusCode, body: result.body };
};
