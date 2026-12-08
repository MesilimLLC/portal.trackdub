import { getById, putNew, tableFor, updateById } from "../_lib/dynamo";
import { SesMailer } from "../_lib/aws";
import { handle, type AppSyncEvent } from "../_lib/appsync";
import { ServiceError } from "../_lib/errors";
import { consoleLogger } from "../_lib/log";
import type { InvitationRecord } from "../_lib/types";
import { createInvitation, revokeInvitation, setSignupMode, type InvitationDeps } from "./core";

type Stored = Omit<InvitationRecord, "createdAt" | "usedAt" | "revokedAt"> & {
  createdAt: string;
  usedAt?: string;
  revokedAt?: string;
};

const fromStored = (s: Stored): InvitationRecord => ({
  ...s,
  createdAt: new Date(s.createdAt),
  usedAt: s.usedAt ? new Date(s.usedAt) : undefined,
  revokedAt: s.revokedAt ? new Date(s.revokedAt) : undefined,
});

const deps: InvitationDeps = {
  invites: {
    async get(id) {
      const s = await getById<Stored>(tableFor("Invitation"), id);
      return s ? fromStored(s) : undefined;
    },
    async put(inv) {
      await putNew(tableFor("Invitation"), "Invitation", {
        id: inv.id,
        emailNormalized: inv.emailNormalized,
        createdBy: inv.createdBy,
        createdAt: inv.createdAt.toISOString(),
      });
    },
    async update(id, patch) {
      await updateById(tableFor("Invitation"), id, {
        ...(patch.revokedAt ? { revokedAt: patch.revokedAt.toISOString() } : {}),
      });
    },
  },
  mailer: new SesMailer(),
  mode: {
    async set(mode, changedBy, changedAt) {
      await updateById(tableFor("AppConfig"), "global", {
        signupMode: mode,
        changedBy,
        changedAt,
      }).then(async (r) => {
        if (!r) {
          await putNew(tableFor("AppConfig"), "AppConfig", {
            id: "global",
            signupMode: mode,
            changedBy,
            changedAt,
          });
        }
      });
    },
  },
  audit: {
    async record(e) {
      await putNew(tableFor("AuditEvent"), "AuditEvent", e);
    },
  },
  clock: { now: () => new Date() },
  log: consoleLogger,
  portalOrigin: process.env.PORTAL_ORIGIN ?? "",
};

export const handler = (event: AppSyncEvent<Record<string, string>>) =>
  handle(event, async (caller, args, field) => {
    switch (field) {
      case "createInvitation": {
        const inv = await createInvitation(deps, caller, args.email);
        return { id: inv.id, emailNormalized: inv.emailNormalized };
      }
      case "revokeInvitation":
        await revokeInvitation(deps, caller, args.id);
        return true;
      case "setSignupMode":
        return setSignupMode(deps, caller, args.mode);
      default:
        throw new ServiceError("invalid_request", "operation");
    }
  });
