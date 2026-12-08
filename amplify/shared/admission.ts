export type AdmissionInput = {
  emailVerified: boolean;
  active: number;
  createdToday: number;
  limits: { maxActive: number; maxPerDay: number };
  billing: { enabled: boolean; entitlement?: { allowsJobs: boolean; plan: string } };
};

export type Admission =
  | { allow: true }
  | {
      allow: false;
      reason: "email_unverified" | "active_limit" | "daily_limit" | "entitlement_required";
      plan?: string;
    };

export function admit(i: AdmissionInput): Admission {
  if (!i.emailVerified) return { allow: false, reason: "email_unverified" };
  if (i.active >= i.limits.maxActive) return { allow: false, reason: "active_limit" };
  if (i.createdToday >= i.limits.maxPerDay) return { allow: false, reason: "daily_limit" };
  if (i.billing.enabled && !i.billing.entitlement?.allowsJobs) {
    return {
      allow: false,
      reason: "entitlement_required",
      ...(i.billing.entitlement?.plan ? { plan: i.billing.entitlement.plan } : {}),
    };
  }
  return { allow: true };
}
