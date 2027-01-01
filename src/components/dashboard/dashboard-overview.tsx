import { Link } from "react-router-dom";
import { ErrorState } from "@/components/shared/states";
import { useGroupMembers } from "@/hooks/use-ad-groups";
import { useComputerOsBreakdown } from "@/hooks/use-ad-reports";
import { readPref, WATCHED_GROUP_KEY } from "@/lib/prefs";
import { useOuScopeStore } from "@/stores/ou-scope-store";
import { plural } from "@/lib/utils";

const shortName = (os: string) => os.replace(/^Microsoft /, "").replace(/ (Datacenter|Standard)$/, "");

/** What the computers run, as one plank sawn into lengths. */
export function Systems() {
  const { data, error, refetch } = useComputerOsBreakdown();
  const top = [...(data ?? [])].sort((a, b) => b.count - a.count);
  const shown = top.slice(0, 6);
  const rest = top.slice(6).reduce((sum, row) => sum + row.count, 0);
  const rows = rest ? [...shown, { os: "Everything else", count: rest }] : shown;
  const total = Math.max(1, rows.reduce((sum, row) => sum + row.count, 0));
  const shade = (i: number) => `color-mix(in oklab, var(--ring-out), var(--ring-in) ${Math.round((i / Math.max(1, rows.length - 1)) * 100)}%)`;

  return (
    <section>
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h2 className="text-xl">What computers run</h2>
        <Link to="/reports?report=outdated_operating_systems" className="shrink-0 font-medium text-accent hover:underline">
          See what is past support
        </Link>
      </div>
      {error ? (
        <ErrorState title="Could not count the computers" error={error} onRetry={refetch} />
      ) : !data ? (
        <div className="space-y-4">
          {[80, 55, 30].map((w) => (
            <div key={w} className="bone h-4" style={{ width: `${w}%` }} />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="text-soft">There are no computers here.</p>
      ) : (
        <>
          <div aria-hidden className="flex h-12 gap-[3px] overflow-hidden rounded-lg">
            {rows.map((row, i) => (
              <div key={row.os} title={`${row.os}: ${row.count}`} className="min-w-1.5" style={{ flexGrow: row.count, flexBasis: 0, background: shade(i) }} />
            ))}
          </div>
          <ul className="mt-5 grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-x-6 gap-y-4">
            {rows.map((row, i) => (
              <li key={row.os} className="flex gap-3">
                <span aria-hidden className="mt-1.5 size-3 shrink-0 rounded-[3px]" style={{ background: shade(i) }} />
                <span className="min-w-0">
                  <span className="block truncate" title={row.os}>{shortName(row.os)}</span>
                  <span className="block text-soft">
                    <span className="font-semibold text-ink">{row.count.toLocaleString()}</span>, {Math.round((row.count / total) * 100) || "under 1"}%
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** One group worth keeping an eye on, chosen in Settings. */
export function WatchedGroup() {
  const name = readPref(WATCHED_GROUP_KEY).trim();
  const { data, error, refetch } = useGroupMembers(name || null);
  const isOuVisible = useOuScopeStore((s) => s.isOuVisible);
  if (!name) return null;
  const people = (data ?? []).filter((m) => m.ObjectClass === "user" && (!m.DistinguishedName || isOuVisible(m.DistinguishedName)));

  return (
    <section>
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h2 className="min-w-0 truncate text-xl">In {name}</h2>
        <Link to={`/groups?select=${encodeURIComponent(name)}`} className="shrink-0 font-medium text-accent hover:underline">
          Open the group
        </Link>
      </div>
      {error ? (
        <ErrorState title={`Could not read ${name}`} error={error} onRetry={refetch} />
      ) : !data ? (
        <div className="bone h-4 w-1/2" />
      ) : people.length === 0 ? (
        <p className="text-soft">Nobody is in this group.</p>
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-x-6">
            {people.slice(0, 12).map((m) => (
              <li key={m.DistinguishedName ?? m.Name} className="border-b">
                <Link to={`/users?select=${encodeURIComponent(m.SamAccountName ?? m.Name)}`} className="-mx-2 block truncate rounded-sm px-2 py-2 hover:bg-sunken">
                  {m.Name}
                </Link>
              </li>
            ))}
          </ul>
          {people.length > 12 && <p className="mt-3 text-soft">{plural(people.length - 12, "more person", "more people")}</p>}
        </>
      )}
    </section>
  );
}
