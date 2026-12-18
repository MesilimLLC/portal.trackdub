import { describe, expect, it } from 'vitest';
import { handlePostAuthentication, type UserProfileRecord } from './handler-core';

describe('post-authentication profile provisioning', () => {
  it('creates the UserProfile for a federated/admin-created user', async () => {
    const created: UserProfileRecord[] = [];
    const event = {
      triggerSource: 'PostAuthentication_Authentication',
      request: { userAttributes: { sub: 's1', email: ' A@B.CO ' } },
      response: {},
    };
    await handlePostAuthentication(
      event,
      {
        async createIfAbsent(p) {
          created.push(p);
          return true;
        },
      },
      () => new Date('2025-01-01T00:00:00Z'),
    );
    expect(created).toEqual([
      {
        id: 's1',
        ownerSub: 's1',
        email: 'a@b.co',
        createdAt: '2025-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('does not fail sign-in when the profile store is unavailable', async () => {
    const event = {
      triggerSource: 'PostAuthentication_Authentication',
      request: { userAttributes: { sub: 's2', email: 'b@c.co' } },
      response: {},
    };
    const logs: string[] = [];
    await expect(
      handlePostAuthentication(
        event,
        {
          async createIfAbsent() {
            throw new Error('dynamodb down');
          },
        },
        () => new Date('2025-01-01T00:00:00Z'),
        (line) => logs.push(line),
      ),
    ).resolves.toBe(event);
    expect(logs).toEqual(['post-authentication: profile_provision_failed']);
    expect(logs.join('\n')).not.toContain('b@c.co');
    expect(logs.join('\n')).not.toContain('s2');
  });
});
