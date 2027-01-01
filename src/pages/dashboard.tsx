import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { LockKeyholeOpen } from "lucide-react";
import { Systems, WatchedGroup } from "@/components/dashboard/dashboard-overview";
import { QuickDesk } from "@/components/home/quick-desk";
import { DirectoryTrunk } from "@/components/rings/directory-trunk";
import { ErrorState, RefreshFailed } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { StatusMark } from "@/components/ui/status";
import { useActions } from "@/hooks/use-actions";
import { useDashboardStats, useReport } from "@/hooks/use-ad-reports";
import { useReadAt } from "@/hooks/use-directory-pulse";
import { readPref, WATCHED_GROUP_KEY } from "@/lib/prefs";
import { userName, type DashboardStats, type LockedAccount } from "@/lib/types";
import { cn, countWord, daysLeft, plural, relativeTime } from "@/lib/utils";
import { useBusy } from "@/stores/action-store";
import { useCredentialStore } from "@/stores/credential-store";

const LISTED = 6;

export default function Dashboard() {
  const navigate = useNavigate();
  const query = useDashboardStats();
  const { data: stats, error, refetch, dataUpdatedAt } = query;
  const readAt = useReadAt() ?? dataUpdatedAt;
  const domain = useCredentialStore((s) => s.connectionInfo?.domainName);
  const [active, setActive] = useState<string | null>(null);
  const openUser = (sam: string) => navigate(`/users?select=${encodeURIComponent(sam)}`);

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden">
      <div className="mx-auto max-w-[1640px] px-10 pb-16 max-[1080px]:px-6">
        <div className="grid grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)] gap-x-14 max-[1080px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] max-[1080px]:gap-x-8">
          <div className="min-w-0 pt-[clamp(28px,6.5vh,64px)]">
            <Headline stats={stats} failed={!!error} />
            <div className="mt-8 max-w-[720px] max-[1080px]:mt-6">
              <QuickDesk />
              <RefreshFailed query={query} className="mt-7" />
              {error && !stats ? (
                <ErrorState className="mt-7" title="Could not read the directory" error={error} onRetry={refetch} />
              ) : (
                <LockedList stats={stats} active={active} onActive={setActive} onOpen={openUser} />
              )}
            </div>
          </div>
          <div className="pt-[clamp(20px,4vh,40px)] max-[1080px]:pt-10">
            {stats ? (
              <DirectoryTrunk
                folders={stats.folders}
                locked={stats.locked_accounts}
                active={active}
                onActive={setActive}
                onOpenUser={openUser}
                onOpenFolder={(dn) => navigate(`/directory?folder=${encodeURIComponent(dn)}`)}
              />
            ) : (
              !error && <TrunkWait />
            )}
          </div>
        </div>

        {stats && <WorthALook stats={stats} />}
        <div className="mt-14 grid grid-flow-col auto-cols-fr gap-x-14 gap-y-12 max-[860px]:grid-flow-row">
          <Systems />
          <WatchedGroup />
        </div>
        {stats && (
          <p className="mt-14 text-sm text-soft">
            <Link to="/users" className="hover:text-ink hover:underline">{plural(stats.total_users, "person", "people")}</Link>
            {stats.total_computers !== null && (
              <>, <Link to="/computers" className="hover:text-ink hover:underline">{plural(stats.total_computers, "computer")}</Link></>
            )}
            {stats.total_groups !== null && (
              <> and <Link to="/groups" className="hover:text-ink hover:underline">{plural(stats.total_groups, "group")}</Link></>
            )}
            {domain && ` in ${domain}`}. Checked at {new Date(readAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.
            {!readPref(WATCHED_GROUP_KEY).trim() && (
              <>
                {" "}
                <Link to="/settings" className="font-medium text-accent hover:underline">
                  Pick a group to watch here
                </Link>
              </>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

const big = "text-[clamp(38px,4.35vw,66px)] leading-[0.98] font-[640] tracking-[-0.04em]";

function Headline({ stats, failed }: { stats?: DashboardStats; failed: boolean }) {
  if (!stats) {
    return <h1 className={cn(big, !failed && "text-soft")}>{failed ? "Canopy can't see the directory." : "Reading the directory"}</h1>;
  }
  const locked = stats.locked_users;
  return (
    <>
      <h1 className={big} aria-live="polite">
        {locked === 0 ? "Nobody is locked out." : locked === 1 ? "One person is locked out." : `${countWord(locked)} people are locked out.`}
      </h1>
      <p className="mt-4 text-lg text-soft">
        <Link to="/users?status=enabled" className="hover:text-ink hover:underline">
          {plural(stats.enabled_users, "account is", "accounts are")} enabled
        </Link>{" "}
        and{" "}
        <Link to="/users?status=disabled" className="hover:text-ink hover:underline">
          {stats.disabled_users.toLocaleString()} disabled
        </Link>
        .
      </p>
    </>
  );
}

function LockedList({ stats, active, onActive, onOpen }: { stats?: DashboardStats; active: string | null; onActive: (sam: string | null) => void; onOpen: (sam: string) => void }) {
  if (!stats) {
    return (
      <div className="mt-8 space-y-7" aria-hidden>
        {[62, 48, 55].map((w) => (
          <div key={w} className="bone h-4" style={{ width: `${w}%` }} />
        ))}
      </div>
    );
  }
  const shown = stats.locked_accounts.slice(0, LISTED);
  if (stats.locked_users === 0) return stats.expiring_passwords > 0 ? <NextToExpire onOpen={onOpen} /> : null;
  return (
    <section aria-label="Locked out" className="mt-7">
      <ul>
        {shown.map((user) => (
          <LockedRow key={user.SamAccountName} user={user} on={active === user.SamAccountName} onActive={onActive} onOpen={onOpen} />
        ))}
      </ul>
      {stats.locked_users > shown.length && (
        <Link to="/users?status=locked" className="mt-3 inline-block font-medium text-accent hover:underline">
          See all {stats.locked_users.toLocaleString()}
        </Link>
      )}
    </section>
  );
}

function LockedRow({ user, on, onActive, onOpen }: { user: LockedAccount; on: boolean; onActive: (sam: string | null) => void; onOpen: (sam: string) => void }) {
  const { unlock } = useActions();
  const busy = useBusy(user.SamAccountName);
  const name = userName(user);
  const when = relativeTime(user.AccountLockoutTime);
  return (
    <li
      onPointerEnter={() => onActive(user.SamAccountName)}
      onPointerLeave={() => onActive(null)}
      onFocus={() => onActive(user.SamAccountName)}
      onBlur={() => onActive(null)}
      className={cn("-mx-4 flex items-center gap-3 rounded-lg pr-4 transition-colors duration-150", on && "bg-sunken")}
    >
      <button type="button" onClick={() => onOpen(user.SamAccountName)} className="grid h-15 min-w-0 flex-1 grid-cols-[14px_minmax(0,1fr)_minmax(0,210px)] max-[1080px]:grid-cols-[14px_minmax(0,1fr)_minmax(0,176px)] items-center gap-x-4 rounded-lg pl-4 text-left focus-visible:-outline-offset-2">
        <StatusMark status="locked" size={13} />
        <span className="truncate text-[17px] font-semibold">{name}</span>
        <span className="truncate text-soft">{[user.Department, when].filter(Boolean).join(", ")}</span>
      </button>
      <Button look="primary" icon={LockKeyholeOpen} busy={busy} onClick={() => unlock(user.SamAccountName, name)}>
        Unlock
      </Button>
    </li>
  );
}

/** On a calm day, the calls that are coming: whose password runs out next. */
function NextToExpire({ onOpen }: { onOpen: (sam: string) => void }) {
  const { data } = useReport("expiring_passwords");
  if (!data?.length) return null;
  return (
    <section aria-labelledby="next-to-expire" className="fade mt-10">
      <h2 id="next-to-expire" className="text-lg">Passwords running out next</h2>
      <ul className="mt-2">
        {data.slice(0, 5).map((row) => (
          <li key={String(row.SamAccountName)}>
            <button
              type="button"
              onClick={() => onOpen(String(row.SamAccountName))}
              className="-mx-4 grid h-12 w-[calc(100%+2rem)] grid-cols-[minmax(0,1fr)_minmax(0,210px)] items-center gap-4 rounded-lg px-4 text-left transition-colors duration-150 hover:bg-sunken focus-visible:-outline-offset-2"
            >
              <span className="truncate font-semibold">{String(row.DisplayName || row.Name)}</span>
              <span className="truncate text-soft">{daysLeft(row.ExpiryDate)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Counts that usually mean work, each opening the list behind it. */
function WorthALook({ stats }: { stats: DashboardStats }) {
  const items = [
    { n: stats.expiring_passwords, one: "password runs out in the next 14 days", text: "passwords run out in the next 14 days", report: "expiring_passwords" },
    { n: stats.inactive_users, one: "person has not signed in for 90 days", text: "people have not signed in for 90 days", report: "inactive_users" },
    { n: stats.never_logged_in, one: "account has never been used", text: "accounts have never been used", report: "never_logged_in" },
    { n: stats.password_never_expires, one: "password is set to never expire", text: "passwords are set to never expire", report: "password_never_expires" },
  ];
  return (
    <section aria-label="Worth a look" className="mt-10 grid grid-cols-4 border-t max-[860px]:grid-cols-2">
      {items.map((item) => (
        <Link key={item.report} to={`/reports?report=${item.report}`} className="group/count -ml-4 rounded-lg px-4 pb-3 pt-5 hover:bg-sunken">
          <span className={cn("block text-[40px] font-[640] leading-none tracking-[-0.035em]", item.n === 0 && "text-soft")}>{item.n.toLocaleString()}</span>
          <span className="mt-2 block max-w-[21ch] text-soft group-hover/count:text-ink">{item.n === 1 ? item.one : item.text}</span>
        </Link>
      ))}
    </section>
  );
}

function TrunkWait() {
  return (
    <svg viewBox="0 0 200 200" aria-hidden className="mx-auto w-full max-w-[680px]">
      {[12, 28, 44, 60, 76, 92].map((r, i) => (
        <circle key={r} cx={100} cy={100} r={r} fill="none" stroke="var(--line-strong)" strokeWidth={0.7} className="ring-wait" style={{ animationDelay: `${i * 120}ms` }} />
      ))}
    </svg>
  );
}
