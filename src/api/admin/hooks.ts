import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invitationState, type InvitationState } from "../../../amplify/shared/invitation";
import type { SignupMode } from "../../../amplify/shared/signup";
import { legacyFetch, parseList } from "@/api/legacy/fetch";
import { dataClient, JobsApiError } from "@/api/jobs/client";
import { unwrap } from "@/api/jobs/hooks";

// ── Legacy_API lists (users, licenses) ───────────────────────────────────────
export type Row = Record<string, unknown>;

function useLegacyList(key: string, path: string) {
  return useQuery({
    queryKey: ["legacy", key],
    queryFn: async () =>
      parseList<Row>(await legacyFetch<unknown>(path, { errorMessage: `Failed to load ${key}` })),
    // An access-denied answer will not change on retry.
    retry: false,
  });
}

export const useUsers = () => useLegacyList("users", "/api/users");
export const useLicenses = () => useLegacyList("licenses", "/api/licenses");

// ── Invitations and sign-up mode (Amplify backend) ───────────────────────────
export type InvitationRow = {
  id: string;
  email: string;
  createdAt: string;
  state: InvitationState;
};

export const adminKeys = {
  invitations: ["admin", "invitations"] as const,
  config: ["admin", "app-config"] as const,
};

export function useInvitations() {
  return useQuery({
    queryKey: adminKeys.invitations,
    queryFn: async (): Promise<InvitationRow[]> => {
      const out: InvitationRow[] = [];
      let nextToken: string | null | undefined;
      const now = new Date();
      do {
        const res = await dataClient().models.Invitation.list({ limit: 100, nextToken });
        if (res.errors?.length)
          throw new JobsApiError("request_failed", "Could not load invitations.");
        for (const i of res.data) {
          out.push({
            id: i.id,
            email: i.emailNormalized,
            createdAt: i.createdAt,
            state: invitationState(
              {
                createdAt: new Date(i.createdAt),
                usedAt: i.usedAt ? new Date(i.usedAt) : undefined,
                revokedAt: i.revokedAt ? new Date(i.revokedAt) : undefined,
              },
              now,
            ),
          });
        }
        nextToken = res.nextToken;
      } while (nextToken);
      return out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    },
  });
}

export function useCreateInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (email: string) =>
      unwrap(await dataClient().mutations.createInvitation({ email })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: adminKeys.invitations }),
  });
}

export function useRevokeInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await dataClient().mutations.revokeInvitation({ id })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: adminKeys.invitations }),
  });
}

export type AppConfigView = {
  signupMode: SignupMode;
  billingEnabled: boolean;
  changedBy?: string;
  changedAt?: string;
};

/** Signed-in users can read the config row; admins change it through `setSignupMode`. */
export function useAppConfig() {
  return useQuery({
    queryKey: adminKeys.config,
    queryFn: async (): Promise<AppConfigView> => {
      const res = await dataClient().models.AppConfig.get({ id: "global" });
      if (res.errors?.length) throw new JobsApiError("request_failed", "Could not load settings.");
      return {
        signupMode: res.data?.signupMode === "open" ? "open" : "invite_only",
        billingEnabled: res.data?.billingEnabled === true,
        ...(res.data?.changedBy ? { changedBy: res.data.changedBy } : {}),
        ...(res.data?.changedAt ? { changedAt: res.data.changedAt } : {}),
      };
    },
    staleTime: 60_000,
  });
}

export function useSetSignupMode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (mode: SignupMode) =>
      unwrap(await dataClient().mutations.setSignupMode({ mode })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: adminKeys.config }),
  });
}
