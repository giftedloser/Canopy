import { cn } from "@/lib/utils";

export type Status = "enabled" | "disabled" | "locked";

const words: Record<Status, string> = { enabled: "Enabled", disabled: "Disabled", locked: "Locked out" };

export function statusOf(row: { Enabled?: unknown; LockedOut?: unknown }): Status | null {
  if (row.LockedOut === true) return "locked";
  if (row.Enabled === true) return "enabled";
  if (row.Enabled === false) return "disabled";
  return null;
}

/** Shape as well as colour: a ring with a core, a broken ring, a solid knot. */
export function StatusMark({ status, size = 14 }: { status: Status; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden className="shrink-0">
      {status === "locked" ? (
        <circle cx={7} cy={7} r={5.5} fill="var(--knot)" />
      ) : (
        <>
          <circle
            cx={7}
            cy={7}
            r={5.4}
            fill="none"
            stroke={status === "enabled" ? "var(--accent)" : "var(--soft)"}
            strokeWidth={1.6}
            strokeDasharray={status === "disabled" ? "2.6 1.65" : undefined}
          />
          {status === "enabled" && <circle cx={7} cy={7} r={2.2} fill="var(--accent)" />}
        </>
      )}
    </svg>
  );
}

export function StatusText({ status, className, plain }: { status: Status | null; className?: string; plain?: boolean }) {
  if (!status) return null;
  return (
    <span className={cn("inline-flex items-center gap-2 whitespace-nowrap", status === "locked" ? "font-semibold text-knot-ink" : status === "disabled" && "text-soft", className)}>
      {!plain && <StatusMark status={status} />}
      {words[status]}
    </span>
  );
}
