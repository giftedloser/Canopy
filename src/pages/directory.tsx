import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Monitor, Plus, UserPlus, UserRound, UsersRound } from "lucide-react";
import { ComputerInspector } from "@/components/computers/computer-inspector";
import { GroupInspector } from "@/components/groups/group-inspector";
import { DataTable, type Column, type Sort } from "@/components/shared/data-table";
import { DirectoryTrunk } from "@/components/rings/directory-trunk";
import { ExportButton } from "@/components/shared/export-button";
import { FolderTree } from "@/components/shared/folder-tree";
import { PathText } from "@/components/shared/pickers";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { UserInspector } from "@/components/users/user-detail-sheet";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/field";
import { StatusText, type Status } from "@/components/ui/status";
import { useOuContents, useOuTree } from "@/hooks/use-ad-directory";
import { useDashboardStats } from "@/hooks/use-ad-reports";
import { useScope } from "@/hooks/use-scope";
import type { CsvRow } from "@/lib/csv";
import { dnName, isWithin, ownPath, parentDn } from "@/lib/dn";
import { filterTree, type OuTreeNode } from "@/lib/ou-tree";
import type { FolderItem } from "@/lib/types";
import { plural } from "@/lib/utils";
import { openAction } from "@/stores/action-store";

const KINDS = {
  user: { icon: UserRound, label: "Person" },
  computer: { icon: Monitor, label: "Computer" },
  group: { icon: UsersRound, label: "Group" },
};

const status = (item: FolderItem): Status | null => (item.enabled === null ? null : item.locked ? "locked" : item.enabled ? "enabled" : "disabled");
const itemKey = (item: FolderItem) => `${item.type}:${item.sam}`;

const COLUMNS: Column<FolderItem>[] = [
  {
    key: "name",
    label: "Name",
    width: 30,
    min: 150,
    sortable: true,
    render: (item) => {
      const Icon = KINDS[item.type]?.icon ?? UserRound;
      return (
        <span className="flex items-center gap-3">
          <Icon aria-hidden size={17} className="shrink-0 text-soft" />
          <span className="truncate font-semibold">{item.name}</span>
        </span>
      );
    },
  },
  { key: "sam", label: "Account", width: 20, sortable: true, hideBelow: 420, render: (item) => <span className="font-mono text-sm">{item.sam}</span> },
  { key: "description", label: "Description", width: 26, sortable: true, hideBelow: 760, render: (item) => <span className="text-soft">{item.description}</span> },
  { key: "type", label: "Kind", width: 12, sortable: true, hideBelow: 600, render: (item) => KINDS[item.type]?.label },
  { key: "status", label: "Status", width: 13, min: 104, sortable: true, render: (item) => <StatusText status={status(item)} /> },
];

/** Keeps folders Settings shows, plus the folders above them. */
function inScope(nodes: OuTreeNode[], scopes?: string[]): OuTreeNode[] {
  if (!scopes) return nodes;
  return nodes.flatMap((node) => {
    if (scopes.some((scope) => isWithin(node.dn, scope))) return [node];
    const children = inScope(node.children, scopes);
    return children.length ? [{ ...node, children }] : [];
  });
}

export default function DirectoryPage() {
  const [params, setParams] = useSearchParams();
  const folder = params.get("folder");
  const opened = params.get("open");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>({ by: "name", dir: "asc" });
  const scopes = useScope();
  const ous = useOuTree();
  const contents = useOuContents(folder);
  const stats = useDashboardStats();
  const [pointed, setPointed] = useState<string | null>(null);

  const scoped = useMemo(() => inScope(ous.tree, scopes), [ous.tree, scopes]);
  const tree = useMemo(() => filterTree(scoped, search), [scoped, search]);
  const rows = useMemo(() => {
    if (!contents.data) return undefined;
    const value = (item: FolderItem) => (sort.by === "status" ? (status(item) ?? "") : String(item[sort.by as keyof FolderItem] ?? ""));
    const turn = sort.dir === "asc" ? 1 : -1;
    return [...contents.data].sort((a, b) => turn * value(a).localeCompare(value(b), undefined, { numeric: true }) || a.name.localeCompare(b.name));
  }, [contents.data, sort]);

  const show = useCallback((next: { folder?: string | null; open?: string }) => {
    const query = new URLSearchParams();
    if (next.folder) query.set("folder", next.folder);
    if (next.open) query.set("open", next.open);
    setParams(query, { replace: !next.folder });
  }, [setParams]);
  const close = useCallback(() => show({ folder }), [show, folder]);

  const [kind, sam] = opened ? [opened.slice(0, opened.indexOf(":")), opened.slice(opened.indexOf(":") + 1)] : [];
  const panel =
    kind === "user" ? <UserInspector key={opened} sam={sam!} onClose={close} />
    : kind === "computer" ? <ComputerInspector key={opened} name={sam!.replace(/\$$/, "")} onClose={close} />
    : kind === "group" ? <GroupInspector key={opened} sam={sam!} onClose={close} />
    : null;
  const counts = contents.data && (["user", "computer", "group"] as const).map((type) => ({ type, n: contents.data.filter((i) => i.type === type).length })).filter((c) => c.n);
  const above = folder && parentDn(folder);

  return (
    <div className="relative flex h-full">
      <div className="flex w-[304px] shrink-0 flex-col border-r pl-8 max-[1080px]:w-[236px] max-[1080px]:pl-4">
        <div className="pr-5 pt-8">
          <h1 className="pb-5 pl-2 text-2xl">Directory</h1>
          <SearchField value={search} onChange={setSearch} label="Find a folder" placeholder="Find a folder" />
        </div>
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto pb-6 pr-3">
          {ous.error ? (
            <ErrorState title="Could not load the folders" error={ous.error} onRetry={ous.refetch} />
          ) : ous.isPending ? (
            <LoadingState label="Loading folders" />
          ) : tree.length === 0 ? (
            <p className="px-2 py-6 text-soft">{search ? `No folder matches "${search}"` : "This domain has no folders (OUs)."}</p>
          ) : (
            <FolderTree nodes={tree} label="Folders" selected={folder} expandAll={!!search.trim()} onSelect={(node) => show({ folder: node.dn })} />
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col pl-8 pr-7 max-[1080px]:pl-5 max-[1080px]:pr-4">
        {!folder ? (
          <div className="my-auto flex flex-col items-center py-8 text-center">
            {stats.data && stats.data.folders.length > 0 && (
              <DirectoryTrunk
                className="w-full max-w-[460px]"
                folders={stats.data.folders}
                locked={stats.data.locked_accounts}
                active={pointed}
                onActive={setPointed}
                onOpenUser={(sam) => show({ open: `user:${sam}` })}
                onOpenFolder={(dn) => show({ folder: dn })}
              />
            )}
            <p className="mt-4 text-lg font-semibold">Pick a folder from the list or the rings</p>
          </div>
        ) : (
          <>
            <div className="flex items-end gap-4 pb-5 pt-8">
              <div className="min-w-0">
                {above && ownPath(above) !== "Top of the domain" && <p className="text-soft"><PathText path={ownPath(above)} /></p>}
                <h2 className="truncate text-xl">{dnName(folder)}</h2>
                <p className="mt-0.5 min-h-5.5 text-soft">
                  {counts?.map((c) => plural(c.n, KINDS[c.type].label.toLowerCase(), c.type === "user" ? "people" : undefined)).join(", ")}
                </p>
              </div>
              <div className="ml-auto flex shrink-0 gap-2">
                <ExportButton name={`canopy-${dnName(folder).replace(/[^\w-]+/g, "-").toLowerCase()}`} disabled={!rows?.length} load={async () => (rows ?? []) as unknown as CsvRow[]} />
                <Button icon={Plus} onClick={() => openAction({ kind: "create-group", ou: folder })} className="max-[1280px]:hidden">New group</Button>
                <Button icon={UserPlus} onClick={() => openAction({ kind: "create-user", ou: folder })} className="max-[1080px]:hidden">New user</Button>
              </div>
            </div>
            {contents.error ? (
              <ErrorState title="Could not open this folder" error={contents.error} onRetry={contents.refetch} />
            ) : (
              <DataTable
                id="directory"
                label={`In ${dnName(folder)}`}
                columns={COLUMNS}
                rows={rows}
                rowKey={itemKey}
                rowName={(item) => item.name}
                sort={sort}
                onSort={setSort}
                selected={opened}
                onOpen={(item) => show({ folder, open: itemKey(item) })}
                empty={<EmptyState title="This folder is empty">It may still have folders inside it.</EmptyState>}
              />
            )}
          </>
        )}
      </div>
      {panel}
    </div>
  );
}
