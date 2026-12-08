import { callerFrom } from "./caller";
import type { Caller } from "./types";

/** Minimal shape of the AppSync Lambda resolver event. */
export type AppSyncEvent<A> = {
  arguments: A;
  identity?: { sub?: string; groups?: string[] | null; claims?: Record<string, unknown> } | null;
  info?: { fieldName?: string };
};

/** Resolves the caller and runs `fn`; all failures reach the client as `CODE[: detail]`. */
export async function handle<A, R>(
  event: AppSyncEvent<A>,
  fn: (caller: Caller, args: A, field: string) => Promise<R>,
): Promise<R> {
  const caller = callerFrom(event.identity);
  return fn(caller, event.arguments, event.info?.fieldName ?? "");
}

/** The AppSync payload for a job (only the fields the Portal needs from a mutation). */
export function jobRef(job: { id: string; status: string; failureReason?: string }) {
  return { id: job.id, status: job.status, failureReason: job.failureReason ?? null };
}
