import type { JobStatus } from "@/api/jobs/types";
import { STATUS_LABEL } from "@/api/jobs/types";

export interface JobStatusBadgeProps {
  status: JobStatus;
  className?: string;
}

export const statusColors: Record<JobStatus, { dot: string; color: string }> = {
  uploading: { dot: "#6b7280", color: "#4b5563" },
  queued: { dot: "#b8860b", color: "#7a5c00" },
  running: { dot: "#2563eb", color: "#1d4ed8" },
  cancel_requested: { dot: "#b8860b", color: "#7a5c00" },
  canceled: { dot: "#9ca3af", color: "#6b7280" },
  succeeded: { dot: "#16a34a", color: "#15803d" },
  failed: { dot: "#dc2626", color: "#b91c1c" },
};

export function JobStatusBadge({ status, className = "" }: JobStatusBadgeProps) {
  const cfg = statusColors[status] ?? statusColors.queued;
  const label = STATUS_LABEL[status] ?? status;
  return (
    <span
      className={`inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-widest ${className}`}
      style={{ color: cfg.color }}
    >
      <span
        className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ background: cfg.dot }}
        aria-hidden="true"
      />
      <span className="sr-only">Status: </span>
      {label}
    </span>
  );
}
