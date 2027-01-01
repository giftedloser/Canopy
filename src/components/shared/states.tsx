import type { ReactNode } from "react";
import { AgeRings, RingWait } from "@/components/rings/marks";
import { Button } from "@/components/ui/button";
import { formatErrorMessage } from "@/lib/feedback";
import { cn } from "@/lib/utils";
import { useConnectionStore } from "@/stores/connection-dialog-store";

export function LoadingState({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <div role="status" className={cn("flex items-center justify-center gap-3 py-14 text-soft", className)}>
      <RingWait size={22} />
      {label}
    </div>
  );
}

export function EmptyState({ title, children, className }: { title: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("mx-auto max-w-[44ch] px-4 py-14 text-center", className)}>
      <p className="text-lg font-semibold">{title}</p>
      {children && <div className="mt-1.5 text-soft">{children}</div>}
    </div>
  );
}

export function ErrorState({
  title,
  error,
  onRetry,
  className,
}: {
  title: string;
  error: unknown;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div role="alert" className={cn("rounded-lg bg-knot-soft px-5 py-4", className)}>
      <p className="font-semibold text-knot-ink">{title}</p>
      <p className="select-text mt-1 break-words text-ink">{formatErrorMessage(error, "Active Directory gave no reason.")}</p>
      {onRetry && (
        <Button small className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Says that what is on screen is old, when reading it again failed. */
export function RefreshFailed({ query, className }: { query: { isRefetchError: boolean; error: unknown; refetch: () => unknown }; className?: string }) {
  if (!query.isRefetchError) return null;
  return <ErrorState className={cn("mb-4 shrink-0", className)} title="Could not refresh, so this may be out of date" error={query.error} onRetry={() => void query.refetch()} />;
}

export function NotConnected() {
  const { connecting, open } = useConnectionStore();
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 pb-16 text-center">
      <AgeRings id="canopy-tree" created="2012-01-01" size={180} off={!connecting} />
      <h1 className="mt-7 text-2xl">{connecting ? "Finding your domain" : "Not connected to a domain"}</h1>
      <p className="mt-2.5 max-w-[46ch] text-soft">
        {connecting
          ? "Canopy signs in with your Windows account."
          : "Canopy needs to reach a domain controller. Check your network or VPN, then connect."}
      </p>
      {!connecting && (
        <Button look="primary" className="mt-6" onClick={open}>
          Connect
        </Button>
      )}
    </div>
  );
}
