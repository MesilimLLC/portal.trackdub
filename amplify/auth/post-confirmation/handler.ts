import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { PostConfirmationTriggerHandler } from "aws-lambda";
import { resolveTable } from "../table-names";

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

/** Creates the UserProfile row (id = Cognito sub) once per account. */
export const handler: PostConfirmationTriggerHandler = async (event) => {
  const attrs = event.request.userAttributes;
  const now = new Date().toISOString();
  try {
    await doc.send(
      new PutCommand({
        TableName: await resolveTable("UserProfile"),
        Item: {
          id: attrs.sub,
          ownerSub: attrs.sub,
          email: (attrs.email ?? "").trim().toLowerCase(),
          createdAt: now,
          updatedAt: now,
          __typename: "UserProfile",
        },
        ConditionExpression: "attribute_not_exists(id)",
      }),
    );
  } catch (e) {
    // A repeated confirmation event is not an error.
    if (!(e instanceof ConditionalCheckFailedException)) throw e;
  }
  return event;
};
