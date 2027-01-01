import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Monitor, UserMinus, UserPlus, UserRound, UsersRound } from "lucide-react";
import { AgeRings } from "@/components/rings/marks";
import { Fact, Facts, Inspector, InspectorHead, managerName, Tabs, WhereItLives } from "@/components/shared/inspector";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { groupKind } from "@/components/users/user-detail-sheet";
import { Button, IconButton } from "@/components/ui/button";
import { box, plainInput } from "@/components/ui/field";
import { useActions } from "@/hooks/use-actions";
import { useGroup, useGroupMembers } from "@/hooks/use-ad-groups";
import type { AdGroup, GroupMember } from "@/lib/types";
import { cn, formatDate, plural } from "@/lib/utils";
import { openAction, useBusy } from "@/stores/action-store";

export const groupAccount = (group: AdGroup) => group.SamAccountName || group.Name;

const icons: Record<string, typeof UserRound> = { user: UserRound, computer: Monitor, group: UsersRound };
const SHOWN = 300;

export function GroupInspector({ sam, known, onClose }: { sam: string; known?: AdGroup; onClose: () => void }) {
  const [tab, setTab] = useState<"members" | "details">("members");
  const [filter, setFilter] = useState("");
  const lookup = useGroup(known ? null : sam);
  const group = known ?? lookup.group;
  const members = useGroupMembers(sam);
  const navigate = useNavigate();
  const { removeMember } = useActions();

  const list = useMemo(() => {
    const term = filter.trim().toLowerCase();
    return [...(members.data ?? [])]
      .filter((m) => !term || `${m.Name} ${m.SamAccountName ?? ""}`.toLowerCase().includes(term))
      .sort((a, b) => a.Name.localeCompare(b.Name));
  }, [members.data, filter]);

  const name = group?.Name ?? sam;
  const open = (member: GroupMember) => {
    const account = member.SamAccountName ?? member.Name;
    if (member.ObjectClass === "computer") navigate(`/computers?select=${encodeURIComponent(account.replace(/\$$/, ""))}`);
    else if (member.ObjectClass === "group") navigate(`/groups?select=${encodeURIComponent(account)}`);
    else navigate(`/users?select=${encodeURIComponent(account)}`);
  };

  return (
    <Inspector label={name} onClose={onClose}>
      <InspectorHead
        mark={<AgeRings id={sam} created={group?.WhenCreated} />}
        title={name}
        account={sam === name ? null : sam}
        detail={group?.Description || (group && groupKind(group))}
      >
        <Button className="mt-5" icon={UserPlus} onClick={() => openAction({ kind: "add-member", group: sam, name })}>
          Add member
        </Button>
      </InspectorHead>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "members", label: members.data ? `Members (${members.data.length.toLocaleString()})` : "Members" },
          { value: "details", label: "Details" },
        ]}
      />
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto px-7">
        {tab === "details" ? (
          <Facts>
            <Fact label="Kind" value={group && groupKind(group)} />
            <Fact label="Description" value={group ? (group.Description ?? null) : undefined} />
            <Fact label="Managed by" value={group ? managerName(group.ManagedBy ?? null) : undefined} />
            <WhereItLives dn={group?.DistinguishedName} />
            <Fact label="Created" value={group ? formatDate(group.WhenCreated ?? null, "Unknown") : undefined} />
          </Facts>
        ) : members.error ? (
          <ErrorState className="my-5" title="Could not load the members" error={members.error} onRetry={members.refetch} />
        ) : !members.data ? (
          <LoadingState label="Loading members" />
        ) : members.data.length === 0 ? (
          <EmptyState title="This group is empty" />
        ) : (
          <div className="py-3">
            {members.data.length > 12 && (
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                aria-label="Find a member"
                placeholder="Find a member"
                {...plainInput}
                className={cn(box, "mb-2 h-9 px-3")}
              />
            )}
            <ul>
              {list.slice(0, SHOWN).map((member) => (
                <MemberRow
                  key={member.DistinguishedName ?? member.Name}
                  group={sam}
                  groupName={name}
                  member={member}
                  onOpen={() => open(member)}
                  onRemove={() => removeMember(sam, name, member.SamAccountName!, member.Name)}
                />
              ))}
            </ul>
            {list.length === 0 && <p className="py-8 text-center text-soft">No member matches "{filter}"</p>}
            {list.length > SHOWN && <p className="py-4 text-soft">Showing {SHOWN} of {plural(list.length, "member")}. Search to find the rest.</p>}
          </div>
        )}
      </div>
    </Inspector>
  );
}

function MemberRow({ group, groupName, member, onOpen, onRemove }: { group: string; groupName: string; member: GroupMember; onOpen: () => void; onRemove: () => void }) {
  const Icon = icons[member.ObjectClass ?? ""] ?? UserRound;
  const busy = useBusy(`${group}:${member.SamAccountName}`);
  return (
    <li className="flex min-h-12 items-center border-b">
      <button
        type="button"
        onClick={onOpen}
        disabled={!member.SamAccountName || !((member.ObjectClass ?? "user") in icons)}
        className="-ml-2 flex min-w-0 flex-1 items-center gap-3 rounded-sm px-2 py-1.5 text-left enabled:hover:bg-sunken"
      >
        <Icon aria-hidden size={17} className="shrink-0 text-soft" />
        <span className="min-w-0">
          <span className="block truncate font-medium">{member.Name}</span>
          {member.SamAccountName && member.SamAccountName !== member.Name && member.ObjectClass !== "computer" && (
            <span className="block truncate font-mono text-xs text-soft">{member.SamAccountName}</span>
          )}
        </span>
      </button>
      {/* Members from another domain have no account name here, so AD tools must remove them. */}
      {member.SamAccountName && <IconButton icon={UserMinus} label={`Remove ${member.Name} from ${groupName}`} busy={busy} onClick={onRemove} />}
    </li>
  );
}
