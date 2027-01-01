import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PageRequest } from "@/hooks/use-ad-users";
import { useScope } from "@/hooks/use-scope";
import { QUERY_STALE_TIMES } from "@/lib/query-client";
import { refreshAfter } from "@/lib/refresh";
import * as ad from "@/lib/tauri-ad";
import type { AdGroup, GroupMember } from "@/lib/types";
import { normalizePagedResult, parseAdJson, parseAdJsonArray } from "@/lib/utils";
import { useCredentialStore } from "@/stores/credential-store";

export function useGroups(request: PageRequest & { includeMemberCounts: boolean }) {
  const connected = useCredentialStore((s) => s.isConnected);
  const ouScopes = useScope();
  const params = { ...request, search: request.search?.trim() || undefined, ouScopes };
  return useQuery({
    queryKey: ["groups", params],
    queryFn: async () => normalizePagedResult<AdGroup>(parseAdJson(await ad.getGroupsPage(params)), request.pageSize),
    enabled: connected,
    placeholderData: keepPreviousData,
  });
}

export function useGroupLookup(search: string) {
  const connected = useCredentialStore((s) => s.isConnected);
  const term = search.trim();
  return useQuery({
    queryKey: ["groups-lookup", term.toLowerCase()],
    queryFn: async () =>
      normalizePagedResult<AdGroup>(
        parseAdJson(await ad.getGroupsPage({ search: term, page: 1, pageSize: 25, sortBy: "Name", sortDir: "asc", includeMemberCounts: false, lookupMode: true }))
      ).items,
    enabled: connected && term.length >= 2,
  });
}

/** One group by account name, for links that open a group not on the current page. */
export function useGroup(sam: string | null) {
  const lookup = useGroupLookup(sam ?? "");
  const group = lookup.data?.find((g) => (g.SamAccountName || g.Name).toLowerCase() === sam?.toLowerCase());
  return { ...lookup, group };
}

export function useGroupMemberCounts(groupDns: string[], enabled = true) {
  const connected = useCredentialStore((s) => s.isConnected);
  const dns = [...new Set(groupDns.filter(Boolean))].sort();
  return useQuery({
    queryKey: ["group-member-counts", dns],
    queryFn: async () => {
      const counts: Record<string, number | null> = {};
      for (const row of parseAdJsonArray(await ad.getGroupMemberCounts(dns))) {
        counts[row.DistinguishedName] = typeof row.MemberCount === "number" ? row.MemberCount : null;
      }
      return counts;
    },
    enabled: connected && enabled && dns.length > 0,
    staleTime: QUERY_STALE_TIMES.detail,
  });
}

export function useGroupMembers(sam: string | null) {
  const connected = useCredentialStore((s) => s.isConnected);
  return useQuery({
    queryKey: ["group-members", sam?.toLowerCase()],
    queryFn: async () => parseAdJsonArray(await ad.getGroupMembers(sam!)) as GroupMember[],
    enabled: connected && !!sam,
    staleTime: QUERY_STALE_TIMES.detail,
  });
}

export function useAddGroupMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (p: { group: string; member: string }) => ad.addGroupMember(p.group, p.member),
    onSuccess: () => refreshAfter(client, "membership"),
  });
}

export function useRemoveGroupMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (p: { group: string; member: string }) => ad.removeGroupMember(p.group, p.member),
    onSuccess: () => refreshAfter(client, "membership"),
  });
}

export function useCreateGroup() {
  const client = useQueryClient();
  return useMutation({ mutationFn: ad.createGroup, onSuccess: () => refreshAfter(client, "group") });
}
