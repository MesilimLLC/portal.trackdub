import {
  AdminLinkProviderForUserCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import type { PreSignUpTriggerHandler } from "aws-lambda";
import type { InvitationView } from "../../shared/invitation";
import { resolveTable } from "../table-names";
import { runPreSignUp, SignupDenied, type PreSignUpPorts } from "./core";

const cognito = new CognitoIdentityProviderClient({});
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

type StoredInvitation = {
  id: string;
  emailNormalized: string;
  createdAt: string;
  usedAt?: string;
  revokedAt?: string;
};

function ports(userPoolId: string): PreSignUpPorts {
  return {
    async getSignupMode() {
      const r = await doc.send(
        new GetCommand({
          TableName: await resolveTable("AppConfig"),
          Key: { id: "global" },
          ConsistentRead: true,
        }),
      );
      // Fail closed: anything but an explicit `open` is invite-only.
      return r.Item?.signupMode === "open" ? "open" : "invite_only";
    },

    async findInvitations(emailNormalized): Promise<InvitationView[]> {
      const r = await doc.send(
        new QueryCommand({
          TableName: await resolveTable("Invitation"),
          IndexName: "byEmail",
          KeyConditionExpression: "emailNormalized = :e",
          ExpressionAttributeValues: { ":e": emailNormalized },
        }),
      );
      return ((r.Items ?? []) as StoredInvitation[]).map((i) => ({
        id: i.id,
        emailNormalized: i.emailNormalized,
        createdAt: new Date(i.createdAt),
        usedAt: i.usedAt ? new Date(i.usedAt) : undefined,
        revokedAt: i.revokedAt ? new Date(i.revokedAt) : undefined,
      }));
    },

    async consumeInvitation(id, at) {
      try {
        await doc.send(
          new UpdateCommand({
            TableName: await resolveTable("Invitation"),
            Key: { id },
            UpdateExpression: "SET usedAt = :t, updatedAt = :t",
            ConditionExpression:
              "attribute_exists(id) AND attribute_not_exists(usedAt) AND attribute_not_exists(revokedAt)",
            ExpressionAttributeValues: { ":t": at.toISOString() },
          }),
        );
        return true;
      } catch (e) {
        if (e instanceof ConditionalCheckFailedException) return false;
        throw e;
      }
    },

    async findExistingUser(emailNormalized) {
      // Cognito filter strings use double quotes; refuse anything that could break out.
      if (/["\\]/.test(emailNormalized)) return undefined;
      const r = await cognito.send(
        new ListUsersCommand({
          UserPoolId: userPoolId,
          Filter: `email = "${emailNormalized}"`,
          Limit: 10,
        }),
      );
      const native = (r.Users ?? []).find(
        (u) => u.UserStatus !== "EXTERNAL_PROVIDER" && u.Username,
      );
      return native?.Username ? { username: native.Username } : undefined;
    },

    async linkFederatedIdentity({ existingUsername, providerName, providerSubject }) {
      await cognito.send(
        new AdminLinkProviderForUserCommand({
          UserPoolId: userPoolId,
          DestinationUser: { ProviderName: "Cognito", ProviderAttributeValue: existingUsername },
          SourceUser: {
            ProviderName: providerName,
            ProviderAttributeName: "Cognito_Subject",
            ProviderAttributeValue: providerSubject,
          },
        }),
      );
    },
  };
}

export const handler: PreSignUpTriggerHandler = async (event) => {
  try {
    const outcome = await runPreSignUp(ports(event.userPoolId), {
      triggerSource: event.triggerSource,
      userName: event.userName,
      email: event.request.userAttributes.email,
      emailVerifiedAttr: event.request.userAttributes.email_verified,
      now: new Date(),
      trustedProviders: (process.env.TRUSTED_EMAIL_PROVIDERS ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    });
    event.response.autoConfirmUser = outcome.autoConfirm;
    event.response.autoVerifyEmail = outcome.autoVerifyEmail;
    return event;
  } catch (e) {
    // Denials carry a stable code the Portal maps to a message.
    if (e instanceof SignupDenied) throw e;
    console.error("pre-sign-up failed", e instanceof Error ? e.name : "unknown");
    throw new Error("SIGNUP_DENIED:unavailable");
  }
};
