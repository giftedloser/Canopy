import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CircleCheck, FolderInput, KeyRound, LockKeyholeOpen, MoreHorizontal, UserCheck, UserMinus, UserPlus, UserX } from "lucide-react";
import { AgeRings } from "@/components/rings/marks";
import { AllFields, Fact, Facts, Inspector, InspectorHead, managerName, Tabs, WhereItLives } from "@/components/shared/inspector";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Button, IconButton } from "@/components/ui/button";
import { ActionItems, Menu, type Action } from "@/components/ui/menu";
import { useActions } from "@/hooks/use-actions";
import { useUserDetail, useUserGroups } from "@/hooks/use-ad-users";
import { signInProblems, signInWarnings } from "@/lib/sign-in";
import type { AdGroup, AdUser } from "@/lib/types";
import { userName } from "@/lib/types";
import { formatDate, formatDateTime, relativeTime } from "@/lib/utils";
import { openAction, useBusy } from "@/stores/action-store";

/** The same actions, in the same order, in the panel and the right-click menu. */
export function userActions(user: AdUser, actions: ReturnType<typeof useActions>): Action[] {
  const sam = user.SamAccountName;
  const name = userName(user);
  return [
    // Always offered: another domain controller can hold a lock this one does not show yet.
    { label: "Unlock", icon: LockKeyholeOpen, run: () => void actions.unlock(sam, name) },
    { label: "Reset password", icon: KeyRound, run: () => openAction({ kind: "reset-password", sam, name }) },
    { label: "Add to group", icon: UserPlus, run: () => openAction({ kind: "add-to-group", sam, name }) },
    { label: "Move", icon: FolderInput, run: () => openAction({ kind: "move", type: "user", id: sam, name, dn: user.DistinguishedName }) },
    user.Enabled === false
      ? { label: "Enable account", icon: UserCheck, run: () => void actions.toggleUser(sam, name, true) }
      : { label: "Disable account", icon: UserX, danger: true, run: () => void actions.toggleUser(sam, name, false) },
  ];
}

/** Answers the question the caller asked: why can't they sign in? */
function SignInNote({ user, loading }: { user: AdUser; loading: boolean }) {
  const problems = signInProblems(user);
  const warnings = signInWarnings(user);
  if (problems.length) {
    return (
      <div className="mt-5 rounded-lg bg-knot-soft px-4 py-3">
        <p className="font-semibold text-knot-ink">This person can't sign in</p>
        <ul className="mt-0.5">
          {problems.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="mt-5 flex items-start gap-2.5 rounded-lg bg-sunken px-4 py-3">
      {loading ? (
        <span className="text-soft">Checking the account</span>
      ) : (
        <>
          <CircleCheck aria-hidden size={18} className="mt-0.5 shrink-0 text-accent" />
          <div>
            <p>Nothing on the account stops them signing in</p>
            {warnings.map((text) => (
              <p key={text} className="text-warn">
                {text}
              </p>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function UserInspector({ sam, onClose }: { sam: string; onClose: () => void }) {
  const [tab, setTab] = useState<"details" | "groups" | "fields">("details");
  const detail = useUserDetail(sam);
  const actions = useActions();
  const busy = useBusy(sam);
  const user = detail.data?.user;
  const loading = detail.isPlaceholderData || detail.isPending;

  if (!user) {
    return (
      <Inspector label={sam} onClose={onClose}>
        {detail.error ? (
          <ErrorState className="m-7 mt-16" title={`Could not open ${sam}`} error={detail.error} onRetry={detail.refetch} />
        ) : (
          <LoadingState className="h-full" label="Opening the account" />
        )}
      </Inspector>
    );
  }

  const name = userName(user);
  const more = userActions(user, actions).filter((a) => a.label !== "Reset password" && !(user.LockedOut && a.label === "Unlock"));
  const expires = user.PasswordNeverExpires ? "Never" : user.PasswordExpiryDate === undefined ? undefined : formatDateTime(user.PasswordExpiryDate, "Not set");
  const withAge = (value: unknown, empty: string) => {
    if (value === undefined) return undefined;
    const age = relativeTime(value);
    return age ? `${formatDateTime(value)}, ${age}` : empty;
  };

  return (
    <Inspector label={name} onClose={onClose}>
      <InspectorHead
        mark={<AgeRings id={user.SamAccountName} created={user.WhenCreated} locked={user.LockedOut} off={user.Enabled === false} />}
        title={name}
        account={user.SamAccountName}
        detail={[user.Title, user.Department].filter(Boolean).join(", ") || user.Description}
      >
        <SignInNote user={user} loading={loading} />
        <div className="mt-4 flex items-center gap-2">
          {user.LockedOut ? (
            <Button look="primary" icon={LockKeyholeOpen} busy={busy} onClick={() => actions.unlock(user.SamAccountName, name)}>
              Unlock
            </Button>
          ) : user.Enabled === false ? (
            <Button look="primary" icon={UserCheck} busy={busy} onClick={() => actions.toggleUser(user.SamAccountName, name, true)}>
              Enable
            </Button>
          ) : null}
          <Button icon={KeyRound} onClick={() => openAction({ kind: "reset-password", sam: user.SamAccountName, name })}>
            Reset password
          </Button>
          <Menu trigger={<IconButton icon={MoreHorizontal} label="More actions" className="shadow-[inset_0_0_0_1px_var(--line-strong)]" />}>
            <ActionItems actions={more} />
          </Menu>
        </div>
        {detail.error && <ErrorState className="mt-4" title="Some details did not load" error={detail.error} onRetry={detail.refetch} />}
      </InspectorHead>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "details", label: "Details" },
          { value: "groups", label: "Groups" },
          { value: "fields", label: "All fields" },
        ]}
      />
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto px-7">
        {tab === "details" && (
          <>
            <Facts title="Sign-in">
              <Fact label="Last sign-in" value={withAge(user.LastLogonDate, "Never")} />
              <Fact label="Password set" value={withAge(user.PasswordLastSet, "Must be changed")} />
              <Fact label="Password expires" value={expires} />
              <Fact label="Last wrong try" value={user.LastBadPasswordAttempt ? formatDateTime(user.LastBadPasswordAttempt) : null} />
              <Fact label="Account expires" value={user.AccountExpirationDate ? formatDate(user.AccountExpirationDate) : null} />
            </Facts>
            <Facts title="Person">
              <Fact label="Email" value={user.EmailAddress as string} copy={user.EmailAddress as string} />
              <Fact label="Sign-in name" value={user.UserPrincipalName as string} copy={user.UserPrincipalName as string} />
              <Fact label="Phone" value={user.TelephoneNumber as string} copy={user.TelephoneNumber as string} />
              <Fact label="Mobile" value={(user.MobilePhone as string) ?? null} copy={user.MobilePhone as string} />
              <Fact label="Employee no." value={(user.EmployeeNumber as string) ?? null} copy={user.EmployeeNumber as string} />
              <Fact label="Manager" value={managerName(user.Manager)} />
              <Fact label="Office" value={(user.Office as string) ?? null} />
              <Fact label="Address" value={loading ? undefined : [user.StreetAddress, user.City, user.State, user.PostalCode].filter(Boolean).join(", ") || null} />
              <Fact label="Company" value={(user.Company as string) ?? null} />
              <Fact label="Description" value={user.Description} />
            </Facts>
            <Facts title="Account">
              <WhereItLives dn={user.DistinguishedName} />
              <Fact label="Home folder" value={user.HomeDirectory ? [user.HomeDrive, user.HomeDirectory].filter(Boolean).join(" ") : null} copy={user.HomeDirectory as string} />
              <Fact label="Logon script" value={(user.ScriptPath as string) ?? null} copy={user.ScriptPath as string} />
              <Fact label="Profile" value={(user.ProfilePath as string) ?? null} copy={user.ProfilePath as string} />
              <Fact label="Created" value={formatDate(user.WhenCreated, "Unknown") || undefined} />
              <Fact label="Changed" value={user.WhenChanged === undefined ? undefined : formatDateTime(user.WhenChanged, "Unknown")} />
            </Facts>
          </>
        )}
        {tab === "groups" && <UserGroups user={user} name={name} />}
        {tab === "fields" && (loading ? <LoadingState label="Loading fields" /> : <AllFields record={user} />)}
      </div>
    </Inspector>
  );
}

function UserGroups({ user, name }: { user: AdUser; name: string }) {
  const sam = user.SamAccountName;
  const groups = useUserGroups(sam);
  const { removeMember } = useActions();
  return (
    <GroupList
      query={groups}
      emptyText={`${name} is not in any groups`}
      onAdd={() => openAction({ kind: "add-to-group", sam, name })}
      onRemove={(group) => removeMember(group.SamAccountName || group.Name, group.Name, sam, name)}
      member={sam}
    />
  );
}

export function GroupList({
  query,
  emptyText,
  onAdd,
  onRemove,
  member,
}: {
  query: { data?: AdGroup[]; error: unknown; refetch: () => void };
  emptyText: string;
  onAdd?: () => void;
  onRemove?: (group: AdGroup) => void;
  member: string;
}) {
  const navigate = useNavigate();
  if (query.error) return <ErrorState className="my-5" title="Could not load the groups" error={query.error} onRetry={query.refetch} />;
  if (!query.data) return <LoadingState label="Loading groups" />;
  return (
    <div className="py-3">
      {onAdd && (
        <Button small icon={UserPlus} className="mb-2" onClick={onAdd}>
          Add to group
        </Button>
      )}
      {query.data.length === 0 && <EmptyState title={emptyText} />}
      <ul>
        {query.data.map((group) => (
          <GroupRow key={group.DistinguishedName ?? group.Name} group={group} member={member} onOpen={() => navigate(`/groups?select=${encodeURIComponent(group.SamAccountName || group.Name)}`)} onRemove={onRemove} />
        ))}
      </ul>
    </div>
  );
}

function GroupRow({ group, member, onOpen, onRemove }: { group: AdGroup; member: string; onOpen: () => void; onRemove?: (group: AdGroup) => void }) {
  const busy = useBusy(`${group.SamAccountName || group.Name}:${member}`);
  return (
    <li className="flex min-h-12 items-center border-b">
      <button type="button" onClick={onOpen} className="-ml-2 min-w-0 flex-1 rounded-sm px-2 py-1.5 text-left hover:bg-sunken">
        <span className="block truncate font-medium">{group.Name}</span>
        <span className="block truncate text-sm text-soft">{groupKind(group)}</span>
      </button>
      {onRemove && <IconButton icon={UserMinus} label={`Remove from ${group.Name}`} busy={busy} onClick={() => onRemove(group)} />}
    </li>
  );
}

export const groupKind = (group: AdGroup) => {
  const scope = group.GroupScope === "DomainLocal" ? "Domain local" : group.GroupScope;
  return [scope, group.GroupCategory?.toLowerCase(), "group"].filter(Boolean).join(" ");
};
