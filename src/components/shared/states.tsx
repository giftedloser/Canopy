import type { ReactNode } from "react";
import { AlertTriangle, Loader2, WifiOff, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/* One look for every empty, loading, error and not-connected state. */

export function NotConnectedState({ message }: { message: string }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <EmptyState icon={WifiOff} title="Not connected" description={message} />
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 py-12 text-center", className)}>
      <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-secondary">
        <Icon aria-hidden className="h-4 w-4 text-muted-foreground" />
      </div>
      <div className="space-y-0.5">
        <p className="text-sm font-medium text-foreground">{title}</p>
        {description && <p className="max-w-sm text-xs text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function LoadingState({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <div role="status" className={cn("flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground", className)}>
      <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorState({
  title,
  message,
  action,
  className,
}: {
  title: string;
  message?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn("m-4 flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/[0.06] px-4 py-3", className)}
    >
      <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{title}</p>
        {message && <p className="mt-0.5 break-words text-xs text-muted-foreground">{message}</p>}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </div>
  );
}
