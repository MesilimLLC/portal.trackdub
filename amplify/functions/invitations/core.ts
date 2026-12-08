import { randomUUID } from "node:crypto";
import { z } from "zod";
import { canRevoke, invitationState, normalizeEmail } from "../../shared/invitation";
import type { SignupMode } from "../../shared/signup";
import { requireAdmin } from "../_lib/caller";
import { ServiceError } from "../_lib/errors";
import type { Caller, Clock, InvitationRecord, Logger } from "../_lib/types";

export interface InvitationStore {
  get(id: string): Promise<InvitationRecord | undefined>;
  put(inv: InvitationRecord): Promise<void>;
  update(id: string, patch: Partial<InvitationRecord>): Promise<void>;
}
export interface Mailer {
  sendInvitation(to: string, signUpUrl: string): Promise<void>;
}
export interface SignupModeStore {
  set(mode: SignupMode, changedBy: string, changedAt: string): Promise<void>;
}
export interface AuditStore {
  record(e: {
    id: string;
    actorSub: string;
    action: string;
    target: string;
    createdAt: string;
  }): Promise<void>;
}

export type InvitationDeps = {
  invites: InvitationStore;
  mailer: Mailer;
  mode: SignupModeStore;
  audit: AuditStore;
  clock: Clock;
  log: Logger;
  portalOrigin: string;
  newId?: () => string;
};

const emailSchema = z.string().trim().email().max(254);

async function audit(
  deps: InvitationDeps,
  caller: Caller,
  action: string,
  target: string,
): Promise<void> {
  const createdAt = deps.clock.now().toISOString();
  await deps.audit.record({
    id: (deps.newId ?? randomUUID)(),
    actorSub: caller.sub,
    action,
    target,
    createdAt,
  });
  deps.log.info("admin_action", { actor: caller.sub, action, target, at: createdAt });
}

export async function createInvitation(
  deps: InvitationDeps,
  caller: Caller,
  email: string,
): Promise<InvitationRecord> {
  requireAdmin(caller);
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) throw new ServiceError("invalid_request", "email");

  const inv: InvitationRecord = {
    id: (deps.newId ?? randomUUID)(),
    emailNormalized: normalizeEmail(parsed.data),
    createdBy: caller.sub,
    createdAt: deps.clock.now(),
  };
  await deps.invites.put(inv);
  const url = `${deps.portalOrigin}/sign-up?email=${encodeURIComponent(inv.emailNormalized)}`;
  await deps.mailer.sendInvitation(inv.emailNormalized, url);
  await audit(deps, caller, "invitation.create", inv.id);
  return inv;
}

export async function revokeInvitation(
  deps: InvitationDeps,
  caller: Caller,
  id: string,
): Promise<void> {
  requireAdmin(caller);
  const inv = await deps.invites.get(id);
  if (!inv) throw new ServiceError("not_found");
  const state = invitationState(inv, deps.clock.now());
  if (!canRevoke(state)) throw new ServiceError("invalid_transition", state);
  await deps.invites.update(id, { revokedAt: deps.clock.now() });
  await audit(deps, caller, "invitation.revoke", id);
}

export async function setSignupMode(
  deps: InvitationDeps,
  caller: Caller,
  mode: string,
): Promise<SignupMode> {
  requireAdmin(caller);
  if (mode !== "invite_only" && mode !== "open") throw new ServiceError("invalid_request", "mode");
  await deps.mode.set(mode, caller.sub, deps.clock.now().toISOString());
  await audit(deps, caller, "signup_mode.set", mode);
  return mode;
}
