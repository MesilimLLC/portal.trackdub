import { Button, Card, ErrorState, LoadingSpinner } from "@/components/portal";
import { useAppConfig } from "@/api/admin/hooks";
import { PLANS, useEntitlement, useOpenBillingPortal, useStartCheckout } from "@/api/billing/hooks";

function go(url: string) {
  window.location.assign(url);
}

/**
 * Plan picker and "Manage billing". Both render only while the backend's
 * Billing_Flag is on; with the flag off the page explains that billing is not
 * available and offers nothing to click.
 */
export function BillingPage() {
  const config = useAppConfig();
  const entitlement = useEntitlement();
  const checkout = useStartCheckout();
  const portal = useOpenBillingPortal();

  if (config.isLoading) return <LoadingSpinner message="Loading billing…" />;
  if (config.isError)
    return (
      <ErrorState
        message="Could not load billing settings."
        onRetry={() => void config.refetch()}
      />
    );

  return (
    <div className="space-y-6">
      <h1
        className="text-lg font-semibold tracking-tight"
        style={{ color: "#1c1c1a", borderBottom: "1px solid #e0dbd2", paddingBottom: "16px" }}
      >
        Billing
      </h1>

      {!config.data?.billingEnabled ? (
        <Card>
          <p className="text-sm text-gray-700">
            Billing is not available yet. Nothing is charged while you use the Portal.
          </p>
        </Card>
      ) : (
        <>
          <Card title="Your plan">
            {entitlement.isLoading ? (
              <LoadingSpinner message="Loading your plan…" />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-gray-700">
                  Current plan: <strong>{entitlement.data?.plan ?? "free"}</strong>
                  {entitlement.data?.periodEnd
                    ? ` · renews ${new Date(entitlement.data.periodEnd * 1000).toLocaleDateString()}`
                    : ""}
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => portal.mutate(undefined, { onSuccess: go })}
                  loading={portal.isPending}
                >
                  Manage billing
                </Button>
              </div>
            )}
          </Card>

          <Card title="Plans">
            {PLANS.length === 0 ? (
              <p className="text-sm text-gray-600">No plans are available to choose yet.</p>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2">
                {PLANS.map((p) => (
                  <li key={p.priceId} className="rounded-md border border-gray-200 p-4">
                    <h3 className="font-medium text-gray-900">{p.name}</h3>
                    {p.description && <p className="mt-1 text-sm text-gray-600">{p.description}</p>}
                    <Button
                      className="mt-3"
                      size="sm"
                      onClick={() => checkout.mutate(p.priceId, { onSuccess: go })}
                      loading={checkout.isPending && checkout.variables === p.priceId}
                    >
                      Choose {p.name}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {(checkout.isError || portal.isError) && (
            <p role="alert" className="text-sm text-red-700">
              {(checkout.error ?? portal.error) instanceof Error
                ? (checkout.error ?? portal.error)!.message
                : "Something went wrong."}
            </p>
          )}
        </>
      )}
    </div>
  );
}
