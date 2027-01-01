import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { buildOuTree, type FlatOu } from "@/lib/ou-tree";
import { QUERY_STALE_TIMES } from "@/lib/query-client";
import * as ad from "@/lib/tauri-ad";
import type { FolderItem } from "@/lib/types";
import { parseAdJsonArray } from "@/lib/utils";
import { useCredentialStore } from "@/stores/credential-store";

export function useOuTree() {
  const connected = useCredentialStore((s) => s.isConnected);
  const query = useQuery({
    queryKey: ["ou-tree"],
    queryFn: async () => parseAdJsonArray(await ad.getOuTree()) as FlatOu[],
    enabled: connected,
    staleTime: QUERY_STALE_TIMES.directoryTree,
  });
  const tree = useMemo(() => buildOuTree(query.data ?? []), [query.data]);
  return { ...query, tree };
}

export function useOuContents(dn: string | null) {
  const connected = useCredentialStore((s) => s.isConnected);
  return useQuery({
    queryKey: ["ou-contents", dn],
    queryFn: async () => parseAdJsonArray(await ad.getOuContents(dn!)) as FolderItem[],
    enabled: connected && !!dn,
    staleTime: QUERY_STALE_TIMES.directoryContents,
  });
}
