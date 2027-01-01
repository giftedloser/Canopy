import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useScope } from "@/hooks/use-scope";
import type { CsvRow } from "@/lib/csv";
import { QUERY_STALE_TIMES } from "@/lib/query-client";
import { isLiveReport } from "@/lib/reports";
import * as ad from "@/lib/tauri-ad";
import type { DashboardStats } from "@/lib/types";
import { asList, parseAdJson, parseAdJsonArray } from "@/lib/utils";
import { useCredentialStore } from "@/stores/credential-store";

export function useComputerOsBreakdown() {
  const connected = useCredentialStore((s) => s.isConnected);
  const ouScopes = useScope();
  return useQuery({
    queryKey: ["computer-os-breakdown", ouScopes],
    queryFn: async () =>
      parseAdJsonArray(await ad.getComputerOsBreakdown(ouScopes)).map((row) => ({
        os: String(row.os || row.Os || "Unknown"),
        count: Number(row.Count ?? row.count ?? 0),
      })),
    enabled: connected,
    staleTime: QUERY_STALE_TIMES.aggregate,
    placeholderData: keepPreviousData,
  });
}

export const reportQuery = (id: string, ouScopes?: string[]) => ({
  queryKey: ["report", id, ouScopes],
  queryFn: async () => parseAdJsonArray(await ad.runReport(id, ouScopes)) as CsvRow[],
  staleTime: QUERY_STALE_TIMES.reports,
  // A report that reads AD does not run by itself when the network is back.
  refetchOnReconnect: !isLiveReport(id),
});

export function useReport(id: string | null) {
  const connected = useCredentialStore((s) => s.isConnected);
  const ouScopes = useScope();
  return useQuery({ ...reportQuery(id ?? "", ouScopes), enabled: connected && !!id });
}

export function useDashboardStats() {
  const connected = useCredentialStore((s) => s.isConnected);
  const ouScopes = useScope();
  return useQuery({
    queryKey: ["dashboard-stats", ouScopes],
    queryFn: async () => {
      const stats = parseAdJson(await ad.getDashboardStats(ouScopes));
      return {
        ...stats,
        locked_accounts: asList(stats.locked_accounts),
        folders: asList(stats.folders),
      } as DashboardStats;
    },
    enabled: connected,
    staleTime: QUERY_STALE_TIMES.aggregate,
    placeholderData: keepPreviousData,
  });
}
