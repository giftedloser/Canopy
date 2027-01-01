import { useQuery, useQueryClient } from "@tanstack/react-query";
import { refreshLists } from "@/lib/refresh";
import * as ad from "@/lib/tauri-ad";
import { useCredentialStore } from "@/stores/credential-store";

const EVERY = 30_000;
const pulseKey = (server?: string) => ["directory-pulse", server];

/**
 * Keeps the copy of the directory that Canopy holds in memory fresh. Every half
 * minute it checks who is locked out, and every few minutes it reads everything
 * again. The lists are only asked again when something changed. Use it once.
 */
export function useDirectoryPulse() {
  const client = useQueryClient();
  const server = useCredentialStore((s) => s.connectionInfo?.activeServer);
  return useQuery({
    queryKey: pulseKey(server),
    queryFn: async () => {
      const pulse = await ad.directoryPulse();
      if (pulse.changed) refreshLists(client);
      return pulse.readAt;
    },
    enabled: !!server,
    retry: false,
    staleTime: EVERY,
    refetchInterval: EVERY,
    // Nothing is read while Canopy is out of sight, so catch up on return.
    refetchOnWindowFocus: true,
  });
}

/** When the copy was read, or undefined when Canopy reads through PowerShell. */
export function useReadAt(): number | undefined {
  const server = useCredentialStore((s) => s.connectionInfo?.activeServer);
  return useQuery<number>({ queryKey: pulseKey(server), queryFn: () => Promise.reject(new Error("Read elsewhere")), enabled: false }).data;
}

/** How long to wait while someone types. Searching the copy takes no time. */
export function useTypingDelay(withoutCopy: number): number {
  return useReadAt() === undefined ? withoutCopy : 30;
}
