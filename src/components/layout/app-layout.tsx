import { Suspense, useCallback, useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { toast, Toaster } from "sonner";
import { CredentialDialog } from "@/components/credentials/credential-dialog";
import { ElevationDialog } from "@/components/credentials/elevation-dialog";
import { ErrorBoundary } from "@/components/layout/error-boundary";
import { PAGES, TopBar } from "@/components/layout/top-bar";
import { ActionDialogs } from "@/components/shared/object-action-dialogs";
import { SearchCommand } from "@/components/shared/search-command";
import { LoadingState, NotConnected } from "@/components/shared/states";
import { useDirectoryPulse } from "@/hooks/use-directory-pulse";
import { formatErrorMessage } from "@/lib/feedback";
import { refreshDirectory } from "@/lib/tauri-ad";
import { useConnectionStore } from "@/stores/connection-dialog-store";
import { useCredentialStore } from "@/stores/credential-store";

/** What F5 reloads on each page. */
const PAGE_QUERIES: Record<string, string[]> = {
  "/": ["dashboard-stats", "computer-os-breakdown", "group-members"],
  "/users": ["users-snapshot", "user-detail", "user-groups"],
  "/computers": ["computers-snapshot", "computer-detail", "computer-groups", "computer-addresses"],
  "/groups": ["groups", "group-members", "group-member-counts"],
  "/directory": ["ou-tree", "ou-contents", "user-detail", "computer-detail"],
  "/reports": ["report", "user-detail", "computer-detail"],
};

export function AppLayout() {
  const [searching, setSearching] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const connected = useCredentialStore((s) => s.isConnected);
  const connectAtStart = useConnectionStore((s) => s.connectAtStart);
  const client = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const fetching = useIsFetching({ predicate: (q) => (PAGE_QUERIES[pathname] ?? []).includes(String(q.queryKey[0])) });

  useEffect(() => void connectAtStart(), [connectAtStart]);
  useDirectoryPulse();

  // Reads the directory again, then asks for what is on screen.
  const refresh = useCallback(async () => {
    const keys = PAGE_QUERIES[pathname];
    if (!connected || !keys) return;
    setRefreshing(true);
    try {
      await refreshDirectory();
      await client.refetchQueries({ queryKey: ["directory-pulse"] });
      await Promise.all(keys.map((key) => client.invalidateQueries({ queryKey: [key] }, { throwOnError: true })));
    } catch (error) {
      toast.error(`Could not refresh. ${formatErrorMessage(error, "")}`);
    } finally {
      setRefreshing(false);
    }
  }, [client, connected, pathname]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const ctrl = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (ctrl && key === "k") {
        event.preventDefault();
        setSearching(true);
      } else if (event.key === "F5" || (ctrl && key === "r")) {
        // A real reload would drop the connection.
        event.preventDefault();
        void refresh();
      } else if (ctrl && !event.shiftKey && !event.altKey && PAGES[Number(key) - 1]) {
        event.preventDefault();
        navigate(PAGES[Number(key) - 1].to);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, refresh]);

  return (
    <Tooltip.Provider delayDuration={450} skipDelayDuration={200}>
      <div className="flex h-full flex-col">
        <TopBar onSearch={() => setSearching(true)} onRefresh={refresh} refreshing={refreshing || (fetching > 0 && connected)} />
        <main className="relative min-h-0 flex-1">
          <ErrorBoundary key={pathname}>
            <Suspense fallback={<LoadingState className="h-full" />}>
              {connected || pathname === "/settings" ? <Outlet /> : <NotConnected />}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <SearchCommand open={searching} onClose={() => setSearching(false)} />
      <ActionDialogs />
      <CredentialDialog />
      <ElevationDialog />
      <Toaster
        position="bottom-center"
        offset={28}
        visibleToasts={1}
        toastOptions={{
          unstyled: true,
          classNames: {
            toast: "flex items-center gap-2.5 rounded-full bg-primary px-5 py-3 text-on-primary shadow-lift",
            title: "font-medium",
            error: "!rounded-lg !bg-knot-soft !text-knot-ink",
          },
        }}
      />
    </Tooltip.Provider>
  );
}
