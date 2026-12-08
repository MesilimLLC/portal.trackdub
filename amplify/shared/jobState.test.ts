import { describe, it, expect } from "vitest";
import { fc, runProperty } from "../test-utils/pbt";
import {
  applyEvent,
  evaluateDeadline,
  isTerminal,
  type JobEvent,
  type JobState,
  type JobStatus,
} from "./jobState";
import { downloadActionsVisible, sortJobsNewestFirst } from "./ui-rules";

const statuses: JobStatus[] = [
  "uploading",
  "queued",
  "running",
  "cancel_requested",
  "canceled",
  "succeeded",
  "failed",
];
const events: JobEvent[] = [
  "enqueued",
  "enqueue_failed",
  "worker_started",
  "worker_succeeded",
  "worker_failed",
  "user_cancel",
  "worker_stopped",
  "deadline_exceeded",
];
const statusArb = fc.constantFrom(...statuses);
const eventArb = fc.constantFrom(...events);
const stateArb: fc.Arbitrary<JobState> = fc
  .record({ status: statusArb, failedByTimeout: fc.boolean() })
  .map((s) => ({
    status: s.status,
    failedByTimeout: s.status === "failed" && s.failedByTimeout,
  }));

describe("Feature: portal-amplify-revamp, Property 12: Job list ordering", () => {
  it("returns the same jobs newest first", () => {
    runProperty(
      fc.property(
        fc.array(
          fc.record({
            id: fc.uuid(),
            createdAt: fc
              .date({
                min: new Date("2020-01-01"),
                max: new Date("2030-01-01"),
                noInvalidDate: true,
              })
              .map((d) => d.toISOString()),
          }),
        ),
        (jobs) => {
          const out = sortJobsNewestFirst(jobs);
          expect(out).toHaveLength(jobs.length);
          expect([...out].map((j) => j.id).sort()).toEqual([...jobs].map((j) => j.id).sort());
          for (let i = 1; i < out.length; i++) {
            expect(Date.parse(out[i - 1].createdAt)).toBeGreaterThanOrEqual(
              Date.parse(out[i].createdAt),
            );
          }
        },
      ),
    );
  });
});

describe("Feature: portal-amplify-revamp, Property 13: Job status state machine", () => {
  it("terminal states accept nothing, except a timeout failure taking a worker report", () => {
    runProperty(
      fc.property(stateArb, eventArb, (s, e) => {
        const r = applyEvent(s, e);
        if (s.status === "failed" && s.failedByTimeout) {
          const map: Partial<Record<JobEvent, JobStatus>> = {
            worker_succeeded: "succeeded",
            worker_failed: "failed",
            worker_stopped: "canceled",
          };
          const want = map[e];
          if (want) {
            expect(r).toEqual({ ok: true, next: { status: want, failedByTimeout: false } });
          } else expect(r.ok).toBe(false);
        } else if (isTerminal(s.status)) {
          expect(r.ok).toBe(false);
        }
        if (e === "user_cancel" && !(s.status === "failed" && s.failedByTimeout)) {
          if (s.status === "queued")
            expect(r).toEqual({ ok: true, next: { status: "canceled", failedByTimeout: false } });
          else if (s.status === "running")
            expect(r).toEqual({
              ok: true,
              next: { status: "cancel_requested", failedByTimeout: false },
            });
          else expect(r).toEqual({ ok: false, error: "invalid_transition" });
        }
        if (e === "worker_stopped" && s.status === "cancel_requested") {
          expect(r).toEqual({ ok: true, next: { status: "canceled", failedByTimeout: false } });
        }
        if (e === "deadline_exceeded" && r.ok)
          expect(r.next).toEqual({ status: "failed", failedByTimeout: true });
      }),
    );
  });

  it("no event sequence leaves a terminal status except by replacing a timeout failure", () => {
    runProperty(
      fc.property(fc.array(eventArb, { maxLength: 20 }), (seq) => {
        let s: JobState = { status: "uploading", failedByTimeout: false };
        for (const e of seq) {
          const r = applyEvent(s, e);
          if (!r.ok) continue;
          if (isTerminal(s.status)) {
            expect(s.status === "failed" && s.failedByTimeout).toBe(true);
          }
          s = r.next;
        }
      }),
    );
  });
});

describe("Feature: portal-amplify-revamp, Property 15: Deadline evaluation", () => {
  it("times out exactly when an active job is past its deadline", () => {
    const base = new Date("2026-01-01T00:00:00Z").getTime();
    runProperty(
      fc.property(
        statusArb,
        fc.nat(100_000),
        fc.option(fc.nat(100_000), { nil: undefined }),
        fc.nat(200_000),
        fc.record({ queuedMs: fc.nat(100_000), runningMs: fc.nat(100_000) }),
        (status, queuedOff, startedOff, nowOff, cfg) => {
          const queuedAt = new Date(base + queuedOff);
          const startedAt = startedOff === undefined ? undefined : new Date(base + startedOff);
          const now = new Date(base + nowOff);
          const r = evaluateDeadline({ status, queuedAt, startedAt }, now, cfg);
          if (status === "queued") {
            expect(r).toBe(now.getTime() - queuedAt.getTime() > cfg.queuedMs ? "timeout" : "ok");
          } else if (status === "running" || status === "cancel_requested") {
            const from = (startedAt ?? queuedAt).getTime();
            expect(r).toBe(now.getTime() - from > cfg.runningMs ? "timeout" : "ok");
          } else expect(r).toBe("ok");
        },
      ),
    );
  });
});

describe("Feature: portal-amplify-revamp, Property 16: Download actions visibility", () => {
  it("is visible exactly when the status is succeeded", () => {
    runProperty(
      fc.property(statusArb, (s) => {
        expect(downloadActionsVisible(s)).toBe(s === "succeeded");
      }),
    );
  });
});
