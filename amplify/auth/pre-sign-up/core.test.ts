import { describe, expect, it } from "vitest";
import type { InvitationView } from "../../shared/invitation";
import type { SignupMode } from "../../shared/signup";
import {
  pickInvitation,
  providerOf,
  runPreSignUp,
  SignupDenied,
  type PreSignUpPorts,
} from "./core";

const NOW = new Date("2026-03-01T00:00:00Z");
const day = 24 * 3600 * 1000;

function fakePorts(
  opts: { mode?: SignupMode; invitations?: InvitationView[]; existing?: string } = {},
) {
  const linked: unknown[] = [];
  const consumed: string[] = [];
  const ports: PreSignUpPorts = {
    getSignupMode: async () => opts.mode ?? "invite_only",
    findInvitations: async () => opts.invitations ?? [],
    consumeInvitation: async (id) => (consumed.includes(id) ? false : (consumed.push(id), true)),
    findExistingUser: async () => (opts.existing ? { username: opts.existing } : undefined),
    linkFederatedIdentity: async (a) => void linked.push(a),
  };
  return { ports, linked, consumed };
}

const input = (over: Partial<Parameters<typeof runPreSignUp>[1]> = {}) => ({
  triggerSource: "PreSignUp_SignUp",
  userName: "abc",
  email: "New@Example.com",
  emailVerifiedAttr: undefined,
  now: NOW,
  trustedProviders: [] as string[],
  ...over,
});

const inv = (over: Partial<InvitationView> = {}): InvitationView => ({
  id: "i1",
  emailNormalized: "new@example.com",
  createdAt: new Date(NOW.getTime() - day),
  ...over,
});

const denial = async (p: Promise<unknown>) =>
  (await p.then(
    () => undefined,
    (e: unknown) => e,
  )) as SignupDenied;

describe("pre-sign-up trigger", () => {
  it("consumes a pending invitation and allows the sign-up", async () => {
    const f = fakePorts({ invitations: [inv()] });
    await expect(runPreSignUp(f.ports, input())).resolves.toEqual({
      autoConfirm: false,
      autoVerifyEmail: false,
    });
    expect(f.consumed).toEqual(["i1"]);
  });

  it("denies with the matching reason in invite-only mode", async () => {
    expect((await denial(runPreSignUp(fakePorts().ports, input()))).message).toBe(
      "SIGNUP_DENIED:invitation_required",
    );
    const expired = fakePorts({
      invitations: [inv({ createdAt: new Date(NOW.getTime() - 8 * day) })],
    });
    expect((await denial(runPreSignUp(expired.ports, input()))).reason).toBe("invitation_expired");
    const used = fakePorts({ invitations: [inv({ usedAt: NOW })] });
    expect((await denial(runPreSignUp(used.ports, input()))).reason).toBe("invitation_used");
    const revoked = fakePorts({ invitations: [inv({ revokedAt: NOW })] });
    expect((await denial(runPreSignUp(revoked.ports, input()))).reason).toBe("invitation_revoked");
  });

  it("denies when the invitation is consumed by a concurrent sign-up", async () => {
    const f = fakePorts({ invitations: [inv()] });
    f.consumed.push("i1");
    expect((await denial(runPreSignUp(f.ports, input()))).reason).toBe("invitation_used");
  });

  it("allows anyone in open mode without touching invitations", async () => {
    const f = fakePorts({ mode: "open" });
    await runPreSignUp(f.ports, input());
    expect(f.consumed).toEqual([]);
  });

  it("rejects social sign-in without a verified email, and a missing email", async () => {
    const social = input({
      triggerSource: "PreSignUp_ExternalProvider",
      userName: "Google_123",
      emailVerifiedAttr: "false",
    });
    expect((await denial(runPreSignUp(fakePorts({ mode: "open" }).ports, social))).reason).toBe(
      "email_unverified",
    );
    expect(
      (await denial(runPreSignUp(fakePorts().ports, input({ email: undefined })))).reason,
    ).toBe("email_missing");
  });

  it("auto-confirms a verified social sign-in that has an invitation", async () => {
    const f = fakePorts({ invitations: [inv()] });
    const out = await runPreSignUp(
      f.ports,
      input({
        triggerSource: "PreSignUp_ExternalProvider",
        userName: "Google_123",
        emailVerifiedAttr: "true",
      }),
    );
    expect(out).toEqual({ autoConfirm: true, autoVerifyEmail: true });
  });

  it("denies a social sign-in without an invitation in invite-only mode", async () => {
    const social = input({
      triggerSource: "PreSignUp_ExternalProvider",
      userName: "Google_123",
      emailVerifiedAttr: "true",
    });
    expect((await denial(runPreSignUp(fakePorts().ports, social))).reason).toBe(
      "invitation_required",
    );
  });

  it("links a verified social identity to the existing account without an invitation or a new account", async () => {
    const f = fakePorts({ existing: "native-user" });
    await runPreSignUp(
      f.ports,
      input({
        triggerSource: "PreSignUp_ExternalProvider",
        userName: "SignInWithApple_001.x",
        emailVerifiedAttr: "true",
      }),
    );
    expect(f.linked).toEqual([
      {
        existingUsername: "native-user",
        providerName: "SignInWithApple",
        providerSubject: "001.x",
      },
    ]);
    expect(f.consumed).toEqual([]);
  });

  it("never links an unverified identity to an existing account", async () => {
    const f = fakePorts({ existing: "native-user" });
    const social = input({
      triggerSource: "PreSignUp_ExternalProvider",
      userName: "Google_9",
      emailVerifiedAttr: "false",
    });
    expect((await denial(runPreSignUp(f.ports, social))).reason).toBe("email_unverified");
    expect(f.linked).toEqual([]);
  });

  it("trusts Microsoft consumer accounts only when configured", async () => {
    const ms = input({ triggerSource: "PreSignUp_ExternalProvider", userName: "Microsoft_1" });
    expect((await denial(runPreSignUp(fakePorts({ mode: "open" }).ports, ms))).reason).toBe(
      "email_unverified",
    );
    await expect(
      runPreSignUp(fakePorts({ mode: "open" }).ports, { ...ms, trustedProviders: ["microsoft"] }),
    ).resolves.toBeDefined();
  });

  it("maps provider names from the Cognito user name", () => {
    expect(providerOf("PreSignUp_SignUp", "x")).toBe("password");
    expect(providerOf("PreSignUp_ExternalProvider", "Google_1")).toBe("google");
    expect(providerOf("PreSignUp_ExternalProvider", "SignInWithApple_1")).toBe("apple");
    expect(providerOf("PreSignUp_ExternalProvider", "Microsoft_1")).toBe("microsoft");
    expect(providerOf("PreSignUp_ExternalProvider", "Other_1")).toBe("oidc");
  });

  it("prefers a pending invitation over newer unusable ones", () => {
    const pending = inv({ id: "old" });
    const revokedNewer = inv({
      id: "new",
      createdAt: new Date(NOW.getTime() - 1000),
      revokedAt: NOW,
    });
    expect(pickInvitation([revokedNewer, pending], NOW)?.id).toBe("old");
    expect(pickInvitation([], NOW)).toBeUndefined();
  });
});
