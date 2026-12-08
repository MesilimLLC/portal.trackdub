import { admit } from "../../shared/admission";
import { ServiceError } from "./errors";
import type { AppConfigRecord, Caller, Clock, ConfigStore, JobStore } from "./types";

export function startOfUtcDay(now: Date): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  ).toISOString();
}

/** Runs admission control for a caller; throws a typed error on rejection. */
export async function enforceAdmission(
  deps: { jobs: JobStore; config: ConfigStore; clock: Clock },
  caller: Caller,
): Promise<AppConfigRecord> {
  const cfg = await deps.config.getConfig();
  const [active, createdToday, entitlement] = await Promise.all([
    deps.jobs.countActive(caller.sub),
    deps.jobs.countCreatedSince(caller.sub, startOfUtcDay(deps.clock.now())),
    cfg.billingEnabled ? deps.config.getEntitlement(caller.sub) : Promise.resolve(undefined),
  ]);
  const result = admit({
    emailVerified: caller.emailVerified,
    active,
    createdToday,
    limits: { maxActive: cfg.maxActiveJobs, maxPerDay: cfg.maxJobsPerDay },
    billing: {
      enabled: cfg.billingEnabled,
      entitlement: entitlement
        ? { allowsJobs: entitlement.allowsJobs, plan: entitlement.plan }
        : undefined,
    },
  });
  if (!result.allow) throw new ServiceError(result.reason, result.plan);
  return cfg;
}
