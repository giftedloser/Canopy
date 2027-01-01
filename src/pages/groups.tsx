import { useCallback } from "react";
import { Plus, UserPlus } from "lucide-react";
import { GroupInspector, groupAccount } from "@/components/groups/group-inspector";
import { DataTable, Pager, type Column } from "@/components/shared/data-table";
import { ExportButton } from "@/components/shared/export-button";
import { PageHead, SplitPage } from "@/components/shared/page";
import { EmptyState, ErrorState, RefreshFailed } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/field";
import { useGroupMemberCounts, useGroups } from "@/hooks/use-ad-groups";
import { useListState } from "@/hooks/use-list-state";
import { useScope } from "@/hooks/use-scope";
import * as ad from "@/lib/tauri-ad";
import type { AdGroup } from "@/lib/types";
import { normalizePagedResult, parseAdJson, plural } from "@/lib/utils";
import { openAction } from "@/stores/action-store";

const scopeName = (scope?: string | null) => (scope === "DomainLocal" ? "Domain local" : scope);

const COLUMNS: Column<AdGroup>[] = [
  { key: "Name", label: "Name", width: 28, min: 160, sortable: true, render: (g) => <span className="font-semibold">{g.Name}</span> },
  { key: "Description", label: "Description", width: 34, sortable: true, hideBelow: 760, render: (g) => <span className="text-soft">{g.Description}</span> },
  { key: "GroupCategory", label: "Type", width: 13, sortable: true, render: (g) => g.GroupCategory },
  { key: "GroupScope", label: "Scope", width: 13, sortable: true, hideBelow: 560, render: (g) => scopeName(g.GroupScope) },
  {
    key: "MemberCount",
    label: "Members",
    width: 10,
    sortable: true,
    align: "right",
    render: (g) =>
      g.MemberCount === undefined ? <span className="bone ml-auto block h-3.5 w-7" /> : g.MemberCount === null ? <span className="text-soft">Unknown</span> : g.MemberCount.toLocaleString(),
  },
];

export default function GroupsPage() {
  const list = useListState("Name");
  const ouScopes = useScope();
  const search = list.search.trim();
  // Without the copy in memory counting is slow, so the counts follow the list.
  const byCount = list.sort.by === "MemberCount";
  const groups = useGroups({ search, page: list.page, pageSize: list.pageSize, sortBy: list.sort.by, sortDir: list.sort.dir, includeMemberCounts: byCount });
  const counts = useGroupMemberCounts(groups.data?.items.filter((g) => g.MemberCount == null).map((g) => g.DistinguishedName ?? "") ?? [], !byCount);
  const rows = groups.data?.items.map((g) => ({
    ...g,
    MemberCount: byCount || g.MemberCount != null ? g.MemberCount : counts.error ? null : counts.data ? (counts.data[g.DistinguishedName ?? ""] ?? null) : undefined,
  }));

  const load = useCallback(async () => {
    const all: AdGroup[] = [];
    for (let page = 1; ; page++) {
      const raw = await ad.getGroupsPage({ search: search || undefined, ouScopes, page, pageSize: 200, sortBy: list.sort.by, sortDir: list.sort.dir, includeMemberCounts: true });
      const result = normalizePagedResult<AdGroup>(parseAdJson(raw), 200);
      all.push(...result.items);
      if (page >= result.pageCount || result.items.length === 0) return all;
    }
  }, [search, ouScopes, list.sort]);

  return (
    <SplitPage
      panel={
        list.selected && (
          <GroupInspector
            key={list.selected}
            sam={list.selected}
            known={rows?.find((g) => groupAccount(g).toLowerCase() === list.selected!.toLowerCase())}
            onClose={list.close}
          />
        )
      }
    >
      <PageHead title="Groups" count={groups.data?.total.toLocaleString()}>
        <ExportButton name="canopy-groups" load={load} disabled={!groups.data?.total} />
        <Button look="primary" icon={Plus} onClick={() => openAction({ kind: "create-group" })}>
          New group
        </Button>
      </PageHead>
      <SearchField value={list.search} onChange={list.setSearch} label="Search groups" placeholder="Name or description" className="mb-4 max-w-md" />
      <RefreshFailed query={groups} />
      {groups.error && !groups.data ? (
        <ErrorState title="Could not load the groups" error={groups.error} onRetry={groups.refetch} />
      ) : (
        <DataTable
          id="groups"
          label="Groups"
          columns={COLUMNS}
          rows={rows}
          rowKey={groupAccount}
          rowName={(g) => g.Name}
          sort={list.sort}
          onSort={list.setSort}
          selected={list.selected}
          onOpen={(g) => list.select(groupAccount(g))}
          actions={(g) => [{ label: "Add member", icon: UserPlus, run: () => openAction({ kind: "add-member", group: groupAccount(g), name: g.Name }) }]}
          stale={groups.isPlaceholderData}
          empty={
            <EmptyState title={search ? `No group matches "${search}"` : "No groups here"}>
              {!search && ouScopes && `Settings limits Canopy to ${plural(ouScopes.length, "folder")}.`}
            </EmptyState>
          }
          footer={
            groups.data && (
              <Pager page={list.page} pageSize={list.pageSize} total={groups.data.total} pageCount={groups.data.pageCount} onPage={list.setPage} onPageSize={list.setPageSize} />
            )
          }
        />
      )}
    </SplitPage>
  );
}
