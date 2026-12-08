import { useState, type FormEvent } from "react";
import { canRevoke } from "../../../amplify/shared/invitation";
import {
  useAppConfig,
  useCreateInvitation,
  useInvitations,
  useLicenses,
  useRevokeInvitation,
  useSetSignupMode,
  useUsers,
} from "@/api/admin/hooks";
import { Button, Card, ConfirmDialog, ErrorState, LoadingSpinner } from "@/components/portal";
import { ApiKeysSection } from "@/features/settings/ApiKeysSection";
import { WebhooksSection } from "@/features/settings/WebhooksSection";
import { AdminTable } from "./AdminTable";

export function AdminUsersPage() {
  return (
    <AdminTable
      title="Users"
      query={useUsers()}
      columns={[
        { key: "email", label: "Email" },
        { key: "name", label: "Name" },
        { key: "role", label: "Role" },
        { key: "createdAt", label: "Created" },
      ]}
    />
  );
}

export function AdminLicensesPage() {
  return (
    <AdminTable
      title="Licenses"
      query={useLicenses()}
      columns={[
        { key: "buyerEmail", label: "Buyer" },
        { key: "tier", label: "Tier" },
        { key: "status", label: "Status" },
        { key: "maxMachines", label: "Max machines" },
        { key: "createdAt", label: "Created" },
      ]}
    />
  );
}

export function AdminKeysPage() {
  return (
    <div className="space-y-8">
      <ApiKeysSection />
      <WebhooksSection />
    </div>
  );
}

const STATE_STYLE: Record<string, string> = {
  pending: "text-amber-700",
  used: "text-green-700",
  expired: "text-gray-500",
  revoked: "text-red-700",
};

export function AdminInvitationsPage() {
  const invitations = useInvitations();
  const create = useCreateInvitation();
  const revoke = useRevokeInvitation();
  const config = useAppConfig();
  const setMode = useSetSignupMode();
  const [email, setEmail] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function onInvite(e: FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    try {
      await create.mutateAsync(email.trim());
      setEmail("");
    } catch {
      /* surfaced through create.error */
    }
  }

  const mode = config.data?.signupMode;
  const nextMode = mode === "open" ? "invite_only" : "open";

  function changeMode() {
    // Opening sign-up to everyone needs confirmation; closing it does not.
    if (nextMode === "open") setConfirmOpen(true);
    else setMode.mutate(nextMode);
  }

  return (
    <div className="space-y-6">
      <Card title="Sign-up">
        {config.isLoading && <LoadingSpinner message="Loading settings…" />}
        {config.isError && (
          <ErrorState
            message="Could not load sign-up settings."
            onRetry={() => void config.refetch()}
          />
        )}
        {config.data && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-gray-700">
              Sign-up is currently{" "}
              <strong>
                {mode === "open" ? "open to anyone with a verified email" : "by invitation only"}
              </strong>
              .
            </p>
            <Button
              size="sm"
              variant={nextMode === "open" ? "danger" : "secondary"}
              onClick={changeMode}
              loading={setMode.isPending}
            >
              {nextMode === "open" ? "Open sign-up…" : "Switch to invitation only"}
            </Button>
          </div>
        )}
        {setMode.isError && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {setMode.error instanceof Error
              ? setMode.error.message
              : "Could not change sign-up mode."}
          </p>
        )}
        <ConfirmDialog
          open={confirmOpen}
          title="Open sign-up to everyone?"
          message="Anyone with a verified email address or social identity will be able to create an account and use GPU capacity."
          confirmLabel="Open sign-up"
          onConfirm={() => {
            setConfirmOpen(false);
            setMode.mutate("open");
          }}
          onCancel={() => setConfirmOpen(false)}
        />
      </Card>

      <Card title="Invite someone">
        <form onSubmit={onInvite} className="flex flex-wrap items-end gap-3">
          <div className="flex-1">
            <label htmlFor="invite-email" className="block text-sm font-medium text-gray-700">
              Email address
            </label>
            <input
              id="invite-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <Button type="submit" loading={create.isPending}>
            Send invitation
          </Button>
        </form>
        {create.isError && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {create.error instanceof Error
              ? create.error.message
              : "Could not send the invitation."}
          </p>
        )}
      </Card>

      <Card title="Invitations">
        {invitations.isLoading && <LoadingSpinner message="Loading invitations…" />}
        {invitations.isError && (
          <ErrorState
            message="Could not load invitations."
            onRetry={() => void invitations.refetch()}
          />
        )}
        {invitations.data && (
          <table className="min-w-full text-sm" aria-label="Invitations">
            <thead>
              <tr
                className="text-left text-[10px] uppercase tracking-widest"
                style={{ color: "#8a8a82" }}
              >
                <th scope="col" className="pb-2 pr-4">
                  Email
                </th>
                <th scope="col" className="pb-2 pr-4">
                  Sent
                </th>
                <th scope="col" className="pb-2 pr-4">
                  State
                </th>
                <th scope="col" className="pb-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {invitations.data.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-4 text-center text-xs text-gray-500">
                    No invitations yet.
                  </td>
                </tr>
              )}
              {invitations.data.map((i) => (
                <tr key={i.id} className="border-t border-gray-100">
                  <td className="py-2 pr-4">{i.email}</td>
                  <td className="py-2 pr-4">{new Date(i.createdAt).toLocaleString()}</td>
                  <td className={`py-2 pr-4 font-medium capitalize ${STATE_STYLE[i.state]}`}>
                    {i.state}
                  </td>
                  <td className="py-2 text-right">
                    {canRevoke(i.state) && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => revoke.mutate(i.id)}
                        loading={revoke.isPending && revoke.variables === i.id}
                      >
                        Revoke
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
