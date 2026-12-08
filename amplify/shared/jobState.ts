export type JobStatus =
  | "uploading"
  | "queued"
  | "running"
  | "cancel_requested"
  | "canceled"
  | "succeeded"
  | "failed";

export type JobEvent =
  | "enqueued"
  | "enqueue_failed"
  | "worker_started"
  | "worker_succeeded"
  | "worker_failed"
  | "user_cancel"
  | "worker_stopped"
  | "deadline_exceeded";

export type JobState = { status: JobStatus; failedByTimeout: boolean };

export type Deadlines = { queuedMs: number; runningMs: number };

export type TransitionResult =
  | { ok: true; next: JobState }
  | { ok: false; error: "invalid_transition" };

const TERMINAL: ReadonlySet<JobStatus> = new Set(["canceled", "succeeded", "failed"]);

export function isTerminal(s: JobStatus): boolean {
  return TERMINAL.has(s);
}

const to = (status: JobStatus, failedByTimeout = false): TransitionResult => ({
  ok: true,
  next: { status, failedByTimeout },
});
const invalid: TransitionResult = { ok: false, error: "invalid_transition" };

export function applyEvent(s: JobState, e: JobEvent): TransitionResult {
  // A job failed by the reconcile timeout accepts the worker's late report,
  // which replaces the timeout status and reason (Requirement 7.9).
  if (s.status === "failed" && s.failedByTimeout) {
    if (e === "worker_succeeded") return to("succeeded");
    if (e === "worker_failed") return to("failed");
    if (e === "worker_stopped") return to("canceled");
    return invalid;
  }
  if (isTerminal(s.status)) return invalid;

  switch (e) {
    case "enqueued":
      return s.status === "uploading" ? to("queued") : invalid;
    case "enqueue_failed":
      return s.status === "uploading" || s.status === "queued" ? to("failed") : invalid;
    case "worker_started":
      return s.status === "queued" ? to("running") : invalid;
    case "worker_succeeded":
      return s.status === "running" || s.status === "cancel_requested" ? to("succeeded") : invalid;
    case "worker_failed":
      return s.status === "queued" || s.status === "running" || s.status === "cancel_requested"
        ? to("failed")
        : invalid;
    case "user_cancel":
      if (s.status === "queued") return to("canceled");
      if (s.status === "running") return to("cancel_requested");
      return invalid;
    case "worker_stopped":
      return s.status === "cancel_requested" ? to("canceled") : invalid;
    case "deadline_exceeded":
      return s.status === "queued" || s.status === "running" || s.status === "cancel_requested"
        ? to("failed", true)
        : invalid;
  }
}

/**
 * `timeout` only for non-terminal, post-upload jobs past their deadline.
 * A `queued` job is measured from `queuedAt`; a running (or cancel-requested)
 * job from `startedAt`, falling back to `queuedAt`.
 */
export function evaluateDeadline(
  j: { status: JobStatus; queuedAt: Date; startedAt?: Date },
  now: Date,
  cfg: Deadlines,
): "ok" | "timeout" {
  if (j.status === "queued") {
    return now.getTime() - j.queuedAt.getTime() > cfg.queuedMs ? "timeout" : "ok";
  }
  if (j.status === "running" || j.status === "cancel_requested") {
    const from = (j.startedAt ?? j.queuedAt).getTime();
    return now.getTime() - from > cfg.runningMs ? "timeout" : "ok";
  }
  return "ok";
}
