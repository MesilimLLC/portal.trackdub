import { useMutation, useQuery } from "@tanstack/react-query";
import { dataClient, JobsApiError } from "@/api/jobs/client";
import { unwrap } from "@/api/jobs/hooks";
import { useAuth } from "@/lib/auth";

/** Public plan list (price IDs are not secret): `[{"priceId":"price_…","name":"Pro","description":"…"}]`. */
export type PlanOption = { priceId: string; name: string; description?: string };

export function parsePlans(raw: string | undefined): PlanOption[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is PlanOption => !!p && typeof p.priceId === "string" && typeof p.name === "string",
    );
  } catch {
    return [];
  }
}

export const PLANS: PlanOption[] = parsePlans(
  import.meta.env.VITE_STRIPE_PLANS as string | undefined,
);

export type EntitlementView = { plan: string; allowsJobs: boolean; periodEnd?: number };

export function useEntitlement() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["entitlement", user?.id],
    enabled: Boolean(user?.id),
    queryFn: async (): Promise<EntitlementView | null> => {
      const res = await dataClient().models.Entitlement.get({ id: user!.id });
      if (res.errors?.length) throw new JobsApiError("request_failed", "Could not load your plan.");
      if (!res.data) return null;
      return {
        plan: res.data.plan,
        allowsJobs: res.data.allowsJobs,
        ...(typeof res.data.periodEnd === "number" ? { periodEnd: res.data.periodEnd } : {}),
      };
    },
  });
}

export function useStartCheckout() {
  return useMutation({
    mutationFn: async (priceId: string) =>
      unwrap(await dataClient().mutations.startCheckout({ priceId })).url,
  });
}

export function useOpenBillingPortal() {
  return useMutation({
    mutationFn: async () => unwrap(await dataClient().mutations.openBillingPortal()).url,
  });
}
