import { createHash } from "node:crypto";
import { redactForLog } from "../../shared/sanitize";
import type { Logger } from "./types";

export function hashOwner(ownerSub: string): string {
  return createHash("sha256").update(ownerSub).digest("hex").slice(0, 12);
}

/** Structured logs. Free-form text is redacted; owner IDs are hashed by callers. */
export const consoleLogger: Logger = {
  info(event, fields) {
    const safe = Object.fromEntries(
      Object.entries(fields).map(([k, v]) => [k, typeof v === "string" ? redactForLog(v) : v]),
    );
    console.log(JSON.stringify({ event, ...safe }));
  },
};

/** CloudWatch Embedded Metric Format line: becomes the Trackdub/Jobs JobFailed metric. */
export function metricLine(name: string): string {
  return JSON.stringify({
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [
        { Namespace: "Trackdub/Jobs", Dimensions: [[]], Metrics: [{ Name: name, Unit: "Count" }] },
      ],
    },
    [name]: 1,
  });
}

export function logTransition(
  log: Logger,
  job: { id: string; ownerSub: string },
  from: string,
  to: string,
  at: Date,
): void {
  log.info("job_transition", {
    jobId: job.id,
    owner: hashOwner(job.ownerSub),
    from,
    to,
    at: at.toISOString(),
  });
  if (to === "failed") console.log(metricLine("JobFailed"));
}
