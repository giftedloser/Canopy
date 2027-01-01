import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useScope } from "@/hooks/use-scope";
import { QUERY_STALE_TIMES } from "@/lib/query-client";
import { patchUser, refreshAfter } from "@/lib/refresh";
import * as ad from "@/lib/tauri-ad";
import type { AdGroup, AdUser } from "@/lib/types";
import { normalizePagedResult, parseAdJson, parseAdJsonArray, type PagedResult } from "@/lib/utils";
import { useCredentialStore } from "@/stores/credential-store";

export type UserStatusFilter = "all" | "enabled" | "disabled" | "locked";

export interface PageRequest {
  search?: string;
  page: number;
  pageSize: number;
  sortBy: string;
  sortDir: "asc" | "desc";
}

const same = (a: unknown, b: string) => String(a ?? "").trim().toLowerCase() === b.trim().toLowerCase();

export function useUsers({ status, ...request }: PageRequest & { status: UserStatusFilter }) {
  const connected = useCredentialStore((s) => s.isConnected);
  const ouScopes = useScope();
  const params = { ...request, search: request.search?.trim() || undefined, filter: status === "all" ? undefined : status, ouScopes };
  return useQuery({
    queryKey: ["users-snapshot", params],
    queryFn: async () => normalizePagedResult<AdUser>(parseAdJson(await ad.getUsersPage(params)), request.pageSize),
    enabled: connected,
    placeholderData: keepPreviousData,
  });
}

/** Finds people anywhere in the domain, whatever folders Settings shows. */
export function useUserLookup(search: string) {
  const connected = useCredentialStore((s) => s.isConnected);
  const term = search.trim();
  return useQuery({
    queryKey: ["users-snapshot", "lookup", term.toLowerCase()],
    queryFn: async () =>
      normalizePagedResult<AdUser>(parseAdJson(await ad.getUsersPage({ search: term, page: 1, pageSize: 25, lookupMode: true }))),
    enabled: connected && term.length >= 2,
    placeholderData: keepPreviousData,
  });
}

export function useUserDetail(sam: string | null) {
  const connected = useCredentialStore((s) => s.isConnected);
  const client = useQueryClient();
  return useQuery({
    queryKey: ["user-detail", sam?.toLowerCase()],
    queryFn: async () => parseAdJson(await ad.getUserDetail(sam!)) as { user: AdUser },
    enabled: connected && !!sam,
    staleTime: QUERY_STALE_TIMES.detail,
    // Show what the list already knows while the rest loads.
    placeholderData: () => {
      if (!sam) return undefined;
      for (const [, page] of client.getQueriesData<PagedResult<AdUser>>({ queryKey: ["users-snapshot"] })) {
        const user = page?.items.find((item) => same(item.SamAccountName, sam));
        if (user) return { user };
      }
      return undefined;
    },
  });
}

export function useUserGroups(sam: string | null, enabled = true) {
  const connected = useCredentialStore((s) => s.isConnected);
  return useQuery({
    queryKey: ["user-groups", sam?.toLowerCase()],
    queryFn: async () => parseAdJsonArray(await ad.getUserGroups(sam!)) as AdGroup[],
    enabled: connected && !!sam && enabled,
    staleTime: QUERY_STALE_TIMES.detail,
  });
}

export function useResetPassword() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (p: { sam: string; password: string; changeAtNextSignIn: boolean }) =>
      ad.resetUserPassword(p.sam, p.password, p.changeAtNextSignIn),
    onSuccess: () => refreshAfter(client, "user"),
  });
}

export function useUnlockUser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (sam: string) => ad.unlockUser(sam),
    onSuccess: (_, sam) => {
      patchUser(client, sam, { LockedOut: false, AccountLockoutTime: null });
      refreshAfter(client, "user");
    },
  });
}

export function useToggleUser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (p: { sam: string; enable: boolean }) => ad.toggleUser(p.sam, p.enable),
    onSuccess: (_, p) => {
      patchUser(client, p.sam, { Enabled: p.enable });
      refreshAfter(client, "user");
    },
  });
}

export function useCreateUser() {
  const client = useQueryClient();
  return useMutation({ mutationFn: ad.createUser, onSuccess: () => refreshAfter(client, "user") });
}

export function useMoveUser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (p: { sam: string; targetOu: string }) => ad.moveUser(p.sam, p.targetOu),
    onSuccess: () => refreshAfter(client, "user"),
  });
}
