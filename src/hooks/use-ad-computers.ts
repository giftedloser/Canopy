import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PageRequest } from "@/hooks/use-ad-users";
import { useScope } from "@/hooks/use-scope";
import { QUERY_STALE_TIMES } from "@/lib/query-client";
import { refreshAfter } from "@/lib/refresh";
import * as ad from "@/lib/tauri-ad";
import type { AdComputer, AdGroup } from "@/lib/types";
import { normalizePagedResult, parseAdJson, parseAdJsonArray, type PagedResult } from "@/lib/utils";
import { useCredentialStore } from "@/stores/credential-store";

export function useComputers(request: PageRequest) {
  const connected = useCredentialStore((s) => s.isConnected);
  const ouScopes = useScope();
  const params = { ...request, search: request.search?.trim() || undefined, ouScopes };
  return useQuery({
    queryKey: ["computers-snapshot", params],
    queryFn: async () => normalizePagedResult<AdComputer>(parseAdJson(await ad.getComputersPage(params)), request.pageSize),
    enabled: connected,
    placeholderData: keepPreviousData,
  });
}

/** IP addresses come from DNS, so the list shows first and they follow. */
export function useComputerAddresses(computers: AdComputer[] | undefined) {
  const names = [...new Set((computers ?? []).filter((c) => c.IPv4Address === undefined).map((c) => String(c.DNSHostName ?? "")))].filter(Boolean).sort();
  return useQuery({
    queryKey: ["computer-addresses", names],
    queryFn: () => ad.getComputerAddresses(names),
    enabled: names.length > 0,
    staleTime: 10 * 60 * 1000,
  });
}

export function useComputerDetail(name: string | null) {
  const connected = useCredentialStore((s) => s.isConnected);
  const client = useQueryClient();
  return useQuery({
    queryKey: ["computer-detail", name?.toLowerCase()],
    queryFn: async () => parseAdJson(await ad.getComputerDetail(name!)) as { computer: AdComputer },
    enabled: connected && !!name,
    staleTime: QUERY_STALE_TIMES.detail,
    placeholderData: () => {
      if (!name) return undefined;
      for (const [, page] of client.getQueriesData<PagedResult<AdComputer>>({ queryKey: ["computers-snapshot"] })) {
        const computer = page?.items.find((item) => item.Name?.toLowerCase() === name.toLowerCase());
        if (computer) return { computer };
      }
      return undefined;
    },
  });
}

export function useComputerGroups(name: string | null, enabled = true) {
  const connected = useCredentialStore((s) => s.isConnected);
  return useQuery({
    queryKey: ["computer-groups", name?.toLowerCase()],
    queryFn: async () => parseAdJsonArray(await ad.getComputerGroups(name!)) as AdGroup[],
    enabled: connected && !!name && enabled,
    staleTime: QUERY_STALE_TIMES.detail,
  });
}

export function useToggleComputer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (p: { name: string; enable: boolean }) => ad.toggleComputer(p.name, p.enable),
    onSuccess: () => refreshAfter(client, "computer"),
  });
}

export function useMoveComputer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (p: { name: string; targetOu: string }) => ad.moveComputer(p.name, p.targetOu),
    onSuccess: () => refreshAfter(client, "computer"),
  });
}
