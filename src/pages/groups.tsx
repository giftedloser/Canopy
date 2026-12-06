import { useEffect, useMemo, useState } from "react";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { cn, exportToCSV } from "@/lib/utils";
import { useCredentialStore } from "@/stores/credential-store";
import { useGroups, useGroupMembers, useAddGroupMember, useRemoveGroupMember, useCreateGroup, useGroupMemberCounts } from "@/hooks/use-ad-groups";
import { PaginationBar } from "@/components/shared/pagination-bar";
import { AppContextMenu, ContextMenuItem, getContextMenuPositionForElement } from "@/components/shared/context-menu";
import { formatErrorMessage, notifyActionError } from "@/lib/feedback";
import { toast } from "sonner";
import {
  Search,
  Download,
  ChevronUp,
  ChevronDown,
  Loader2,
  ShieldCheck,
  Plus,
  X,
  UserMinus,
  UserPlus,
  Users,
  MoreHorizontal,
} from "lucide-react";
import { EmptyState, ErrorState, LoadingState, NotConnectedState } from "@/components/shared/states";

type SortKey = "Name" | "GroupCategory" | "GroupScope" | "MemberCount" | "Description";

export default function GroupsPage() {
  const isConnected = useCredentialStore((s) => s.isConnected);
  const [search, setSearch]                   = useState("");
  const debouncedSearch = useDebouncedValue(search);
  const [selectedGroup, setSelectedGroup]     = useState<{ name: string; intent?: "view" | "add" | "remove" } | null>(null);
  const [showCreate, setShowCreate]           = useState(false);
  const [sortKey, setSortKey]                 = useState<SortKey>("Name");
  const [sortDir, setSortDir]                 = useState<"asc" | "desc">("asc");
  const [page, setPage]                       = useState(1);
  const [pageSize, setPageSize]               = useState(100);
  const [contextMenu, setContextMenu]         = useState<{ x: number; y: number; name: string } | null>(null);

  const { data, isLoading, isFetching, error } = useGroups({
    search: debouncedSearch || undefined,
    page,
    pageSize,
    sortBy: sortKey,
    sortDir,
    includeMemberCounts: sortKey === "MemberCount",
  });

  const groups = data?.items ?? [];
  const visibleGroupDns = useMemo(
    () =>
      groups
        .map((group: any) => (typeof group?.DistinguishedName === "string" ? group.DistinguishedName.trim() : ""))
        .filter(Boolean),
    [groups]
  );
  const { data: memberCounts = {}, isFetching: isFetchingMemberCounts } = useGroupMemberCounts(
    visibleGroupDns,
    sortKey !== "MemberCount"
  );
  const groupsWithCounts = useMemo(
    () =>
      groups.map((group: any) => {
        if (sortKey === "MemberCount") {
          return group;
        }

        const distinguishedName =
          typeof group?.DistinguishedName === "string" ? group.DistinguishedName.trim() : "";
        const count = distinguishedName ? memberCounts[distinguishedName] : undefined;
        return count === undefined ? group : { ...group, MemberCount: count };
      }),
    [groups, memberCounts, sortKey]
  );
  const totalGroups = data?.total ?? 0;
  const pageCount = data?.pageCount ?? 0;

  const openContextMenu = (
    position: { x: number; y: number },
    payload: { name: string }
  ) => {
    setContextMenu({
      x: position.x,
      y: position.y,
      ...payload,
    });
  };

  const handleSort = (key: SortKey) => {
    setPage(1);
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(key); setSortDir("asc"); }
  };

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, sortKey, sortDir, pageSize]);

  if (!isConnected) {
    return (
      <NotConnectedState message="Connect to Active Directory to manage groups." />
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-border shrink-0">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-primary" />
          <h1 className="text-lg font-semibold tracking-tight">Groups</h1>
          <span className="text-2xs text-muted-foreground font-mono bg-secondary px-1.5 py-0.5 rounded-md ml-1">
            {totalGroups}
          </span>
          {(isFetching || isFetchingMemberCounts) && !isLoading && (
            <span className="flex items-center gap-1 rounded-md border border-border bg-secondary px-2 py-0.5 text-2xs font-medium text-muted-foreground">
              <Loader2 className="w-3 h-3 animate-spin" />
              Updating
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowCreate(true)}
            className="flex items-center gap-1.5 h-8 px-3 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 active:bg-primary/80 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Create Group
          </button>
          <button
            onClick={() => exportToCSV(groupsWithCounts, "ad-groups")}
            className="flex items-center gap-1.5 h-8 px-3 rounded-md border border-input bg-card text-sm font-medium text-foreground hover:bg-secondary transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="px-5 py-2.5 border-b border-border shrink-0 bg-secondary/20">
        <div className="relative max-w-xs">
          <Search className="input-leading-icon absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground/55" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, group ID, or description..."
            autoComplete="off"
            name="groups-search"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            data-lpignore="true"
            data-1p-ignore="true"
            data-form-type="other"
            className="input-base input-with-leading-icon w-full"
          />
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto">
        {isLoading ? (
          <LoadingState />
        ) : error ? (
          <ErrorState title="Failed to load groups" message={formatErrorMessage(error, "Unknown error")} />
        ) : groupsWithCounts.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No groups found" />
        ) : (
          <table className="data-table data-table-slim">
            <colgroup>
              <col style={{ width: "34%" }} />
              <col style={{ width: "14%" }} />
              <col style={{ width: "14%" }} />
              <col style={{ width: "10%" }} />
              <col style={{ width: "28%" }} />
              <col style={{ width: "44px" }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="bg-background border-b border-border">
                {([
                  ["Name",          "Name"],
                  ["GroupCategory", "Type"],
                  ["GroupScope",    "Scope"],
                  ["MemberCount",   "Members"],
                  ["Description",   "Description"],
                ] as [SortKey, string][]).map(([key, label]) => (
                  <th
                    key={key}
                    onClick={() => handleSort(key)}
                    className="text-left text-2xs font-mono font-medium uppercase tracking-[0.08em] text-muted-foreground px-4 py-2.5 cursor-pointer hover:text-foreground transition-colors select-none whitespace-nowrap"
                  >
                    <span className="flex items-center gap-1">
                      {label}
                      {sortKey === key && (
                        sortDir === "asc"
                          ? <ChevronUp   className="w-3 h-3 text-primary" />
                          : <ChevronDown className="w-3 h-3 text-primary" />
                      )}
                    </span>
                  </th>
                ))}
                <th className="w-11 px-0" />
              </tr>
            </thead>
            <tbody>
              {groupsWithCounts.map((group: any, i: number) => (
                <tr
                  key={group.SamAccountName || i}
                  onClick={() => setSelectedGroup({ name: group.Name, intent: "view" })}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openContextMenu({ x: e.clientX, y: e.clientY }, { name: group.Name });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                      e.preventDefault();
                      openContextMenu(
                        getContextMenuPositionForElement(e.currentTarget),
                        { name: group.Name }
                      );
                    }
                  }}
                  className={cn(
                    "table-row-hover border-b border-border/40 hover:bg-secondary/60 cursor-pointer"
                  )}
                  tabIndex={0}
                >
                  <td className="px-4">
                    <div className="flex items-center gap-2.5">
                      <div className={cn(
                        "flex items-center justify-center w-7 h-7 rounded-md shrink-0",
                        group.GroupCategory === "Security"
                          ? "bg-accent text-accent-foreground"
                          : "bg-secondary text-muted-foreground"
                      )}>
                        <ShieldCheck className="w-3.5 h-3.5" />
                      </div>
                      <p className="text-sm font-medium truncate">{group.Name}</p>
                    </div>
                  </td>
                  <td className="px-4">
                    <span className={cn(
                      "badge",
                      group.GroupCategory === "Security"
                        ? "bg-accent text-accent-foreground"
                        : "bg-secondary text-muted-foreground"
                    )}>
                      {group.GroupCategory}
                    </span>
                  </td>
                  <td className="px-4">
                    <span className="text-xs text-muted-foreground whitespace-nowrap">{group.GroupScope}</span>
                  </td>
                  <td className="px-4">
                    <span className="text-xs font-mono text-muted-foreground whitespace-nowrap">{group.MemberCount ?? "—"}</span>
                  </td>
                  <td className="px-4">
                    <span className="text-xs text-muted-foreground truncate block max-w-xs">{group.Description || "—"}</span>
                  </td>
                  <td className="px-2">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        openContextMenu({ x: e.clientX, y: e.clientY }, { name: group.Name });
                      }}
                      aria-label={`Open actions for ${group.Name}`}
                      className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <PaginationBar
        page={page}
        pageCount={pageCount}
        pageSize={pageSize}
        total={totalGroups}
        loading={isLoading}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        itemLabel="groups"
      />

      {selectedGroup && (
        <GroupDetailSheet
          name={selectedGroup.name}
          initialIntent={selectedGroup.intent}
          onClose={() => setSelectedGroup(null)}
        />
      )}
      {showCreate    && <CreateGroupDialog onClose={() => setShowCreate(false)} />}
      {contextMenu && (
        <AppContextMenu position={contextMenu} onClose={() => setContextMenu(null)}>
            <ContextMenuItem
              icon={Users}
              label="View Members"
              onClick={() => {
                setSelectedGroup({ name: contextMenu.name, intent: "view" });
                setContextMenu(null);
              }}
            />
            <ContextMenuItem
              icon={UserPlus}
              label="Add Member"
              onClick={() => {
                setSelectedGroup({ name: contextMenu.name, intent: "add" });
                setContextMenu(null);
              }}
            />
            <ContextMenuItem
              icon={UserMinus}
              label="Remove Member"
              onClick={() => {
                setSelectedGroup({ name: contextMenu.name, intent: "remove" });
                setContextMenu(null);
              }}
            />
        </AppContextMenu>
      )}
    </div>
  );
}

/* ─── Group detail sheet ─────────────────────────────────────── */
function GroupDetailSheet({
  name,
  initialIntent = "view",
  onClose,
}: {
  name: string;
  initialIntent?: "view" | "add" | "remove";
  onClose: () => void;
}) {
  const { data: members = [], isLoading } = useGroupMembers(name);
  const addMember    = useAddGroupMember();
  const removeMember = useRemoveGroupMember();
  const [newMemberSam, setNewMemberSam] = useState("");

  const handleAdd = async () => {
    if (!newMemberSam.trim()) return;
    try {
      await addMember.mutateAsync({ groupName: name, memberSam: newMemberSam.trim() });
      toast.success(`Added ${newMemberSam} to ${name}`);
      setNewMemberSam("");
    } catch (error: unknown) {
      notifyActionError(error, {
        fallback: "Failed to add group member",
        cancelled: "Add member cancelled",
      });
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/50 sheet-overlay" onClick={onClose} />
      <div className="fixed right-0 top-0 bottom-0 z-50 w-full max-w-[440px] bg-card border-l border-border shadow-lg animate-slide-in-right flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 h-14 border-b border-border shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-primary/10">
              <ShieldCheck className="w-4 h-4 text-primary" />
            </div>
            <div>
              <p className="text-sm font-semibold">{name}</p>
              <p className="text-2xs text-muted-foreground">{members.length} member{members.length !== 1 ? "s" : ""}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              type="button"
              aria-label="Close"
            >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Add member */}
        <div className="px-5 py-3 border-b border-border flex gap-2 bg-secondary/20">
          <div className="relative flex-1">
            <UserPlus className="input-leading-icon absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground/55" />
            <input
              value={newMemberSam}
              onChange={(e) => setNewMemberSam(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAdd()}
              placeholder="Add member by username..."
              autoFocus={initialIntent === "add"}
              className="input-base input-with-leading-icon w-full font-mono"
            />
          </div>
          <button
            onClick={handleAdd}
            disabled={addMember.isPending || !newMemberSam.trim()}
            className="h-8 px-3 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 active:bg-primary/80 disabled:opacity-50 transition-colors"
          >
            {addMember.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Add"}
          </button>
        </div>

        {/* Member list */}
        <div className="flex-1 overflow-auto p-3">
          {initialIntent === "remove" && (
            <div className="mb-3 rounded-lg border border-warning/20 bg-warning/5 px-3 py-2 text-2xs text-muted-foreground">
              Remove members using the control at the end of each member row.
            </div>
          )}
          {isLoading ? (
            <LoadingState />
          ) : members.length === 0 ? (
            <EmptyState icon={Users} title="No members" />
          ) : (
            <div className="space-y-0.5">
              {members.map((m: any, i: number) => (
                <div
                  key={i}
                  className="group flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-secondary/50 transition-colors"
                >
                  <div className={cn(
                    "flex items-center justify-center w-7 h-7 rounded-full text-2xs font-semibold shrink-0 bg-secondary text-muted-foreground"
                  )}>
                    {m.ObjectClass === "user" ? "U" : m.ObjectClass === "computer" ? "C" : "G"}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">{m.Name}</p>
                    <p className="text-2xs font-mono text-muted-foreground">{m.SamAccountName}</p>
                  </div>
                  <span className="text-2xs text-muted-foreground capitalize shrink-0">{m.ObjectClass}</span>
                  <button
                    onClick={async () => {
                    try {
                      await removeMember.mutateAsync({ groupName: name, memberSam: m.SamAccountName });
                      toast.success(`Removed ${m.SamAccountName}`);
                    } catch (error: unknown) {
                      notifyActionError(error, {
                        fallback: "Failed to remove group member",
                        cancelled: "Remove member cancelled",
                      });
                    }
                  }}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded text-destructive/50 hover:text-destructive hover:bg-destructive/10 transition-all"
                  >
                    <UserMinus className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/* ─── Create group dialog ────────────────────────────────────── */
function CreateGroupDialog({ onClose }: { onClose: () => void }) {
  const createGroup = useCreateGroup();
  const [form, setForm] = useState({
    name: "", samAccountName: "", groupScope: "Global",
    groupCategory: "Security", description: "", ouPath: "",
  });
  const update = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const handleCreate = async () => {
    if (!form.name || !form.samAccountName || !form.ouPath) {
      toast.error("Name, SAM, and OU Path are required");
      return;
    }
    try {
      await createGroup.mutateAsync({
        name: form.name, samAccountName: form.samAccountName,
        groupScope: form.groupScope, groupCategory: form.groupCategory,
        description: form.description || undefined, ouPath: form.ouPath,
      });
      toast.success("Group created");
      onClose();
    } catch (error: unknown) {
      notifyActionError(error, {
        fallback: "Failed to create group",
        cancelled: "Group creation cancelled",
      });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative w-full max-w-[400px] mx-4 bg-card border border-border rounded-lg shadow-lg animate-scale-in">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-primary" />
            <h2 className="text-base font-semibold">Create New Group</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-md text-muted-foreground hover:bg-secondary transition-colors"
              type="button"
              aria-label="Close"
            >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 py-4 space-y-3">
          <MiniField label="Name *"              value={form.name}            onChange={(v) => update("name", v)} />
          <MiniField label="SAM Account Name *"  value={form.samAccountName}  onChange={(v) => update("samAccountName", v)} mono />
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-2xs font-mono font-medium uppercase tracking-[0.08em] text-muted-foreground">Scope</label>
              <select
                value={form.groupScope}
                onChange={(e) => update("groupScope", e.target.value)}
                className="input-base w-full"
              >
                <option>Global</option>
                <option>Universal</option>
                <option>DomainLocal</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-2xs font-mono font-medium uppercase tracking-[0.08em] text-muted-foreground">Category</label>
              <select
                value={form.groupCategory}
                onChange={(e) => update("groupCategory", e.target.value)}
                className="input-base w-full"
              >
                <option>Security</option>
                <option>Distribution</option>
              </select>
            </div>
          </div>
          <MiniField label="Description" value={form.description} onChange={(v) => update("description", v)} />
          <MiniField label="OU Path (DN) *" value={form.ouPath} onChange={(v) => update("ouPath", v)} mono placeholder="OU=Groups,DC=contoso,DC=com" />
        </div>
        <div className="px-5 py-3.5 border-t border-border flex justify-end gap-2">
          <button onClick={onClose} className="h-8 px-4 rounded-md text-xs font-medium text-muted-foreground hover:bg-secondary transition-colors">Cancel</button>
          <button
            onClick={handleCreate}
            disabled={createGroup.isPending}
            className="h-8 px-3 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 active:bg-primary/80 disabled:opacity-50 transition-colors"
          >
            {createGroup.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Create Group"}
          </button>
        </div>
      </div>
    </div>
  );
}

function MiniField({ label, value, onChange, mono = false, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; mono?: boolean; placeholder?: string;
}) {
  return (
    <div className="space-y-1">
      <label className="text-2xs font-mono font-medium uppercase tracking-[0.08em] text-muted-foreground">{label}</label>
      <input
        value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="none"
        data-lpignore="true"
        data-1p-ignore="true"
        data-form-type="other"
        className={cn("input-base w-full", mono && "font-mono")}
      />
    </div>
  );
}
