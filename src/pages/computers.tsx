import { useCallback, useMemo } from "react";
import { ComputerInspector, computerActions } from "@/components/computers/computer-inspector";
import { DataTable, Pager, type Column } from "@/components/shared/data-table";
import { ExportButton } from "@/components/shared/export-button";
import { PageHead, SplitPage } from "@/components/shared/page";
import { EmptyState, ErrorState, RefreshFailed } from "@/components/shared/states";
import { SearchField } from "@/components/ui/field";
import { StatusMark, statusOf, StatusText } from "@/components/ui/status";
import { useActions } from "@/hooks/use-actions";
import { useComputerAddresses, useComputers } from "@/hooks/use-ad-computers";
import { useListState } from "@/hooks/use-list-state";
import { useScope } from "@/hooks/use-scope";
import * as ad from "@/lib/tauri-ad";
import type { AdComputer } from "@/lib/types";
import { formatDate, normalizePagedResult, parseAdJson, plural } from "@/lib/utils";

const COLUMNS: Column<AdComputer>[] = [
  {
    key: "Name",
    label: "Name",
    width: 20,
    min: 150,
    sortable: true,
    render: (c) => (
      <span className="flex items-center gap-3">
        <StatusMark status={statusOf(c) ?? "enabled"} />
        <span className="truncate font-semibold">{c.Name}</span>
      </span>
    ),
  },
  { key: "Description", label: "Description", width: 22, sortable: true, hideBelow: 860, render: (c) => <span className="text-soft">{c.Description}</span> },
  { key: "OperatingSystem", label: "Runs", width: 24, min: 150, sortable: true, render: (c) => c.OperatingSystem },
  { key: "IPv4Address", label: "IP address", width: 14, sortable: true, hideBelow: 720, render: (c) => (c.IPv4Address === undefined ? <span className="bone block h-3.5 w-24" /> : <span className="font-mono text-sm">{c.IPv4Address}</span>) },
  { key: "LastLogonDate", label: "Last sign-in", width: 13, min: 104, sortable: true, render: (c) => <span className="text-soft">{formatDate(c.LastLogonDate ?? null)}</span> },
  { key: "Enabled", label: "Status", width: 11, min: 100, sortable: true, hideBelow: 560, render: (c) => <StatusText plain status={statusOf(c)} /> },
];

export default function ComputersPage() {
  const list = useListState("Name");
  const ouScopes = useScope();
  const actions = useActions();
  const search = list.search.trim();
  const computers = useComputers({ search, page: list.page, pageSize: list.pageSize, sortBy: list.sort.by, sortDir: list.sort.dir });
  const addresses = useComputerAddresses(computers.data?.items);
  const rows = computers.data?.items.map((c) => {
    if (c.IPv4Address !== undefined) return c;
    const name = String(c.DNSHostName ?? "");
    return { ...c, IPv4Address: !name || addresses.error ? null : addresses.data && (addresses.data[name] ?? null) };
  });

  const load = useCallback(async () => {
    const raw = await ad.getComputersPage({ search: search || undefined, ouScopes, sortBy: list.sort.by, sortDir: list.sort.dir, fetchAll: true });
    return normalizePagedResult<AdComputer>(parseAdJson(raw)).items;
  }, [search, ouScopes, list.sort]);
  const menu = useMemo(() => (computer: AdComputer) => computerActions(computer, actions), [actions]);

  return (
    <SplitPage panel={list.selected && <ComputerInspector key={list.selected} name={list.selected} onClose={list.close} />}>
      <PageHead title="Computers" count={computers.data?.total.toLocaleString()}>
        <ExportButton name="canopy-computers" load={load} disabled={!computers.data?.total} />
      </PageHead>
      <SearchField value={list.search} onChange={list.setSearch} label="Search computers" placeholder="Name, description, system or IP address" className="mb-4 max-w-md" />
      <RefreshFailed query={computers} />
      {computers.error && !computers.data ? (
        <ErrorState title="Could not load the computers" error={computers.error} onRetry={computers.refetch} />
      ) : (
        <DataTable
          id="computers"
          label="Computers"
          columns={COLUMNS}
          rows={rows}
          rowKey={(c) => c.Name}
          rowName={(c) => c.Name}
          sort={list.sort}
          onSort={list.setSort}
          selected={list.selected}
          onOpen={(c) => list.select(c.Name)}
          actions={menu}
          stale={computers.isPlaceholderData}
          empty={
            <EmptyState title={search ? `No computer matches "${search}"` : "No computers here"}>
              {!search && ouScopes && `Settings limits Canopy to ${plural(ouScopes.length, "folder")}.`}
            </EmptyState>
          }
          footer={
            computers.data && (
              <Pager page={list.page} pageSize={list.pageSize} total={computers.data.total} pageCount={computers.data.pageCount} onPage={list.setPage} onPageSize={list.setPageSize} />
            )
          }
        />
      )}
    </SplitPage>
  );
}
