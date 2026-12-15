import {
  AdminLinkProviderForUserCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  GetItemCommand,
  QueryCommand,
  UpdateItemCommand,
  type AttributeValue,
} from '@aws-sdk/client-dynamodb';
import type { InvitationView } from '../../shared/invitation';
import { loadRuntimeConfig } from '../../shared/runtime-config';
import {
  handlePreSignUp,
  type DataPort,
  type PreSignUpEvent,
  type SignupMode,
  type UserDirectoryPort,
} from './handler-core';

const ddb = new DynamoDBClient({});
const cognito = new CognitoIdentityProviderClient({});

const CONFIG_NAMES = [
  'APPCONFIG_TABLE',
  'APPCONFIG_ID',
  'INVITATION_TABLE',
  'INVITATION_EMAIL_INDEX',
] as const;

// Table names come from SSM (see shared/runtime-config.ts); CONFIG_SSM_PREFIX
// is set in backend.ts.
async function cfg(name: (typeof CONFIG_NAMES)[number]): Promise<string> {
  const prefix = process.env.CONFIG_SSM_PREFIX;
  if (!prefix) throw new Error('missing_env:CONFIG_SSM_PREFIX');
  return (await loadRuntimeConfig(prefix, CONFIG_NAMES))[name];
}

const str = (a: AttributeValue | undefined) => (a && 'S' in a ? a.S : undefined);
const date = (a: AttributeValue | undefined) => {
  const s = str(a);
  return s ? new Date(s) : undefined;
};

const dataPort: DataPort = {
  async getSignupMode(): Promise<SignupMode | undefined> {
    const out = await ddb.send(
      new GetItemCommand({
        TableName: await cfg('APPCONFIG_TABLE'),
        Key: { id: { S: await cfg('APPCONFIG_ID') } },
      }),
    );
    const mode = str(out.Item?.signupMode);
    return mode === 'open' || mode === 'invite_only' ? mode : undefined;
  },

  async findInvitationByEmail(emailNormalized): Promise<InvitationView | undefined> {
    const out = await ddb.send(
      new QueryCommand({
        TableName: await cfg('INVITATION_TABLE'),
        IndexName: await cfg('INVITATION_EMAIL_INDEX'),
        KeyConditionExpression: 'emailNormalized = :e',
        ExpressionAttributeValues: { ':e': { S: emailNormalized } },
      }),
    );
    const views: InvitationView[] = (out.Items ?? []).flatMap((it) => {
      const id = str(it.id);
      const createdAt = date(it.createdAt);
      if (!id || !createdAt) return [];
      return [
        {
          id,
          emailNormalized,
          createdAt,
          usedAt: date(it.usedAt),
          revokedAt: date(it.revokedAt),
        },
      ];
    });
    // Prefer a usable invitation, then the newest, so an old used one cannot
    // hide a fresh one.
    const rank = (v: InvitationView) => (v.revokedAt ? 0 : v.usedAt ? 1 : 2);
    views.sort((a, b) => rank(b) - rank(a) || b.createdAt.getTime() - a.createdAt.getTime());
    return views[0];
  },

  async markInvitationUsed(id, usedAt): Promise<boolean> {
    try {
      await ddb.send(
        new UpdateItemCommand({
          TableName: await cfg('INVITATION_TABLE'),
          Key: { id: { S: id } },
          UpdateExpression: 'SET usedAt = :u',
          ConditionExpression: 'attribute_exists(id) AND attribute_not_exists(usedAt) AND attribute_not_exists(revokedAt)',
          ExpressionAttributeValues: { ':u': { S: usedAt.toISOString() } },
        }),
      );
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  },
};

const usersPort = (userPoolId: string): UserDirectoryPort => ({
  async findNativeUserByEmail(email) {
    const out = await cognito.send(
      new ListUsersCommand({
        UserPoolId: userPoolId,
        Filter: `email = "${email.replace(/["\\]/g, '')}"`,
        Limit: 10,
      }),
    );
    // Only link into an account that already proved it owns the address.
    // Matching an UNCONFIRMED native user would let an attacker who signed up
    // with the victim's email (without confirming) capture the victim's first
    // federated sign-in.
    const native = (out.Users ?? []).find(
      (u) =>
        u.UserStatus === 'CONFIRMED' &&
        u.Attributes?.some((a) => a.Name === 'email_verified' && a.Value === 'true'),
    );
    return native?.Username ? { username: native.Username } : undefined;
  },
  async linkProvider(destinationUsername, providerName, providerUserId) {
    await cognito.send(
      new AdminLinkProviderForUserCommand({
        UserPoolId: userPoolId,
        DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: destinationUsername },
        SourceUser: {
          ProviderName: providerName,
          ProviderAttributeName: 'Cognito_Subject',
          ProviderAttributeValue: providerUserId,
        },
      }),
    );
  },
});

export const handler = async (event: PreSignUpEvent): Promise<PreSignUpEvent> =>
  handlePreSignUp(event, { data: dataPort, users: usersPort(event.userPoolId) });
