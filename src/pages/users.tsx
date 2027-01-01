import { useCallback, useMemo } from "react";
import { LockKeyholeOpen, UserPlus } from "lucide-react";
import { DataTable, Pager, type Column } from "@/components/shared/data-table";
import { ExportButton } from "@/components/shared/export-button";
import { PageHead, SplitPage } from "@/components/shared/page";
import { EmptyState, ErrorState, RefreshFailed } from "@/components/shared/states";
import { UserInspector, userActions } from "@/components/users/user-detail-sheet";
import { Button } from "@/components/ui/button";
import { Choices, SearchField } from "@/components/ui/field";
import { StatusMark, statusOf, StatusText } from "@/components/ui/status";
import { useActions } from "@/hooks/use-actions";
import { useUsers, type UserStatusFilter } from "@/hooks/use-ad-users";
import { useListState } from "@/hooks/use-list-state";
import { useScope } from "@/hooks/use-scope";
import { folderPath } from "@/lib/dn";
import { searchTerm } from "@/lib/sign-in";
import * as ad from "@/lib/tauri-ad";
import { userName, type AdUser } from "@/lib/types";
import { formatDate, normalizePagedResult, parseAdJson, plural } from "@/lib/utils";
import { openAction, useBusy } from "@/stores/action-store";

const FILTERS: Array<{ value: UserStatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "enabled", label: "Enabled" },
  { value: "disabled", label: "Disabled" },
  { value: "locked", label: "Locked out" },
];

function UnlockInRow({ user }: { user: AdUser }) {
  const { unlock } = useActions();
  const busy = useBusy(user.SamAccountName);
  return (
    <Button
      small
      icon={LockKeyholeOpen}
      busy={busy}
      tabIndex={-1}
      className="my-1.5"
      onClick={(e) => {
        e.stopPropagation();
        void unlock(user.SamAccountName, userName(user));
      }}
    >
      Unlock
    </Button>
  );
}

const COLUMNS: Column<AdUser>[] = [
  {
    key: "Name",
    label: "Name",
    width: 24,
    min: 150,
    sortable: true,
    render: (u) => (
      <span className="flex items-center gap-3">
        <StatusMark status={statusOf(u) ?? "enabled"} />
        <span className="truncate font-semibold">{userName(u)}</span>
      </span>
    ),
  },
  { key: "SamAccountName", label: "Username", width: 15, sortable: true, render: (u) => <span className="font-mono text-sm">{u.SamAccountName}</span> },
  { key: "Department", label: "Department", width: 14, sortable: true, hideBelow: 720, render: (u) => u.Department },
  { key: "Description", label: "Description", width: 24, sortable: true, hideBelow: 960, render: (u) => <span className="text-soft">{u.Description}</span> },
  { key: "Folder", label: "Folder", width: 16, hideBelow: 1380, render: (u) => <span className="text-soft">{folderPath(u.DistinguishedName)}</span> },
  { key: "LastLogonDate", label: "Last sign-in", width: 13, min: 104, sortable: true, render: (u) => <span className="text-soft">{formatDate(u.LastLogonDate ?? null)}</span> },
  {
    key: "Enabled",
    label: "Status",
    width: 12,
    min: 112,
    sortable: true,
    hideBelow: 560,
    render: (u) => (u.LockedOut ? <UnlockInRow user={u} /> : <StatusText plain status={statusOf(u)} />),
  },
];

export default function UsersPage() {
  const list = useListState("Name");
  const ouScopes = useScope();
  const actions = useActions();
  const asked = list.param("status") as UserStatusFilter | null;
  const status = FILTERS.some((f) => f.value === asked) ? asked! : "all";
  const search = searchTerm(list.search);
  const users = useUsers({ search, status, page: list.page, pageSize: list.pageSize, sortBy: list.sort.by, sortDir: list.sort.dir });

  const load = useCallback(async () => {
    const raw = await ad.getUsersPage({ search: search || undefined, filter: status === "all" ? undefined : status, ouScopes, sortBy: list.sort.by, sortDir: list.sort.dir, fetchAll: true });
    return normalizePagedResult<AdUser>(parseAdJson(raw)).items;
  }, [search, status, ouScopes, list.sort]);
  const menu = useMemo(() => (user: AdUser) => userActions(user, actions), [actions]);

  return (
    <SplitPage panel={list.selected && <UserInspector key={list.selected} sam={list.selected} onClose={list.close} />}>
      <PageHead title="Users" count={users.data?.total.toLocaleString()}>
        <ExportButton name="canopy-users" load={load} disabled={!users.data?.total} />
        <Button look="primary" icon={UserPlus} onClick={() => openAction({ kind: "create-user" })}>
          New user
        </Button>
      </PageHead>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pb-4">
        <SearchField value={list.search} onChange={list.setSearch} label="Search users" placeholder="Name, username, email or employee number" className="min-w-60 max-w-md flex-1" />
        <Choices label="Show" value={status} options={FILTERS} onChange={(v) => list.setParam("status", v === "all" ? null : v)} />
      </div>
      <RefreshFailed query={users} />
      {users.error && !users.data ? (
        <ErrorState title="Could not load the users" error={users.error} onRetry={users.refetch} />
      ) : (
        <DataTable
          id="users"
          label="Users"
          columns={COLUMNS}
          rows={users.data?.items}
          rowKey={(u) => u.SamAccountName}
          rowName={userName}
          sort={list.sort}
          onSort={list.setSort}
          selected={list.selected}
          onOpen={(u) => list.select(u.SamAccountName)}
          actions={menu}
          stale={users.isPlaceholderData}
          empty={
            status === "locked" && !search ? (
              <EmptyState title="Nobody is locked out" />
            ) : (
              <EmptyState title={search ? `Nobody matches "${search}"` : "No users here"}>
                {search && status !== "all" && (
                  <Button small className="mt-2" onClick={() => list.setParam("status", null)}>
                    Search all users
                  </Button>
                )}
                {!search && ouScopes && `Settings limits Canopy to ${plural(ouScopes.length, "folder")}.`}
              </EmptyState>
            )
          }
          footer={
            users.data && (
              <Pager page={list.page} pageSize={list.pageSize} total={users.data.total} pageCount={users.data.pageCount} onPage={list.setPage} onPageSize={list.setPageSize} />
            )
          }
        />
      )}
    </SplitPage>
  );
}
