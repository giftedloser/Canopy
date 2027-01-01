import { useMemo, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import * as RadixDialog from "@radix-ui/react-dialog";
import { useQueries } from "@tanstack/react-query";
import { Monitor, PanelTop, Search, UserRound, UsersRound, type LucideIcon } from "lucide-react";
import { PAGES } from "@/components/layout/top-bar";
import { RingWait } from "@/components/rings/marks";
import { plainInput } from "@/components/ui/field";
import { StatusMark, statusOf, type Status } from "@/components/ui/status";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useTypingDelay } from "@/hooks/use-directory-pulse";
import { useScope } from "@/hooks/use-scope";
import { REPORTS } from "@/lib/reports";
import { searchTerm } from "@/lib/sign-in";
import * as ad from "@/lib/tauri-ad";
import { userName, type AdComputer, type AdGroup, type AdUser } from "@/lib/types";
import { cn, normalizePagedResult, parseAdJson } from "@/lib/utils";
import { useCredentialStore } from "@/stores/credential-store";

interface Hit {
  key: string;
  section: string;
  icon: LucideIcon;
  title: string;
  detail?: string;
  status?: Status | null;
  to: string;
}

const LEAST = 3;
const STALE = 5 * 60 * 1000;
const PLACES: Hit[] = [...PAGES, { to: "/settings", label: "Settings" }].map((page) => ({
  key: page.to,
  section: "Go to",
  icon: PanelTop,
  title: page.label,
  to: page.to,
}));

/** Best match first: the whole text, then the start, then the start of a word. */
function rank(term: string, ...fields: unknown[]): number {
  const wanted = term.toLowerCase();
  return Math.max(
    ...fields.map((field) => {
      const text = String(field ?? "").toLowerCase();
      if (!text) return 0;
      if (text === wanted) return 4;
      if (text.startsWith(wanted)) return 3;
      if (new RegExp(`[\\s_.-]${wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text)) return 2;
      return text.includes(wanted) ? 1 : 0;
    })
  );
}

const sorted = <T,>(items: T[], score: (item: T) => number, count: number) =>
  items
    .map((item, i) => ({ item, i, score: score(item) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, count)
    .map((entry) => entry.item);

function useEverything(term: string): { hits: Hit[]; waiting: boolean; failed: string[] } {
  const connected = useCredentialStore((s) => s.isConnected);
  const ouScopes = useScope();
  const enabled = connected && term.length >= LEAST;
  const ask = { search: term, ouScopes, page: 1, lookupMode: true };
  const [users, computers, groups] = useQueries({
    queries: [
      { queryKey: ["find", "users", term, ouScopes], enabled, staleTime: STALE, queryFn: async () => normalizePagedResult<AdUser>(parseAdJson(await ad.getUsersPage({ ...ask, pageSize: 25 }))).items },
      { queryKey: ["find", "computers", term, ouScopes], enabled, staleTime: STALE, queryFn: async () => normalizePagedResult<AdComputer>(parseAdJson(await ad.getComputersPage({ ...ask, pageSize: 25 }))).items },
      { queryKey: ["find", "groups", term, ouScopes], enabled, staleTime: STALE, queryFn: async () => normalizePagedResult<AdGroup>(parseAdJson(await ad.getGroupsPage({ ...ask, pageSize: 25, includeMemberCounts: false }))).items },
    ],
  });
  const hits: Hit[] = [
    ...sorted(users.data ?? [], (u) => rank(term, u.DisplayName, u.Name, u.SamAccountName, u.EmployeeNumber), 10).map<Hit>((u) => ({
      key: `u${u.SamAccountName}`,
      section: "People",
      icon: UserRound,
      title: userName(u),
      detail: [u.SamAccountName, u.Department].filter(Boolean).join(", "),
      status: statusOf(u),
      to: `/users?select=${encodeURIComponent(u.SamAccountName)}`,
    })),
    ...sorted(computers.data ?? [], (c) => rank(term, c.Name, c.DNSHostName), 8).map<Hit>((c) => ({
      key: `c${c.Name}`,
      section: "Computers",
      icon: Monitor,
      title: c.Name,
      detail: c.Description || c.OperatingSystem || undefined,
      status: statusOf(c),
      to: `/computers?select=${encodeURIComponent(c.Name)}`,
    })),
    ...sorted(groups.data ?? [], (g) => rank(term, g.Name, g.SamAccountName), 8).map<Hit>((g) => ({
      key: `g${g.SamAccountName ?? g.Name}`,
      section: "Groups",
      icon: UsersRound,
      title: g.Name,
      detail: g.Description ?? undefined,
      to: `/groups?select=${encodeURIComponent(g.SamAccountName || g.Name)}`,
    })),
  ];
  const failed = [users.error && "people", computers.error && "computers", groups.error && "groups"].filter(Boolean) as string[];
  return { hits, failed, waiting: enabled && (users.isPending || computers.isPending || groups.isPending) };
}

export function SearchCommand({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fade fixed inset-0 z-30 bg-[#000]/45" />
        <RadixDialog.Content
          aria-describedby={undefined}
          className="rise fixed inset-x-4 top-[max(72px,13vh)] z-30 mx-auto flex max-h-[min(560px,74vh)] max-w-[640px] flex-col overflow-hidden rounded-xl bg-surface shadow-lift focus:outline-none"
        >
          <RadixDialog.Title className="sr-only">Search everything</RadixDialog.Title>
          <Finder onClose={onClose} />
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

function Finder({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const connected = useCredentialStore((s) => s.isConnected);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState(0);
  const typed = searchTerm(text);
  const term = useDebouncedValue(typed, useTypingDelay(250));
  const found = useEverything(term);
  const settled = term === typed;
  const waiting = typed.length >= LEAST && (!settled || found.waiting);

  const hits = useMemo(() => {
    const lower = typed.toLowerCase();
    const reports: Hit[] = lower
      ? REPORTS.filter((r) => r.title.toLowerCase().includes(lower)).slice(0, 4).map((r) => ({ key: r.id, section: "Reports", icon: PanelTop, title: r.title, to: `/reports?report=${r.id}` }))
      : [];
    const places = PLACES.filter((p) => p.title.toLowerCase().includes(lower));
    // Results for an older search are never offered, so Enter cannot open the wrong one.
    return [...(settled && typed.length >= LEAST ? found.hits : []), ...places, ...reports];
  }, [typed, settled, found.hits]);
  const at = Math.min(picked, Math.max(0, hits.length - 1));

  const go = (hit: Hit) => {
    onClose();
    navigate(hit.to);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = (at + (event.key === "ArrowDown" ? 1 : -1) + hits.length) % Math.max(1, hits.length);
      setPicked(next);
      document.getElementById(`hit-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && hits[at]) {
      event.preventDefault();
      go(hits[at]);
    }
  };

  const note = !connected
    ? "Connect to a domain to search people, computers and groups."
    : typed.length > 0 && typed.length < LEAST
      ? `Type ${LEAST} letters to search the directory.`
      : !waiting && settled && found.failed.length
        ? `The search for ${found.failed.join(" and ")} failed. Try again in a moment.`
        : !waiting && hits.length === 0
          ? `Nothing matches "${typed}".`
          : null;

  return (
    <>
      <div className="flex h-16 shrink-0 items-center gap-4 border-b px-6 text-soft">
        {waiting ? <RingWait size={20} /> : <Search aria-hidden size={20} />}
        <input
          autoFocus
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setPicked(0);
          }}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded
          aria-controls="search-hits"
          aria-activedescendant={hits[at] ? `hit-${at}` : undefined}
          aria-label="Search everything"
          placeholder="Search people, computers, groups and reports"
          {...plainInput}
          className="h-full min-w-0 flex-1 bg-transparent text-lg text-ink focus:outline-none"
        />
      </div>
      <div id="search-hits" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-2 pb-3">
        {hits.map((hit, i) => (
          <div key={hit.key}>
            {hits[i - 1]?.section !== hit.section && <p className="px-4 pb-1 pt-3 text-sm text-soft">{hit.section}</p>}
            <div
              id={`hit-${i}`}
              role="option"
              aria-selected={i === at}
              onPointerMove={() => i !== at && setPicked(i)}
              onClick={() => go(hit)}
              className={cn("flex h-11 items-center gap-3.5 rounded-lg px-4", i === at && "bg-sunken")}
            >
              <hit.icon aria-hidden size={18} className="shrink-0 text-soft" />
              <span className="shrink-0 truncate font-medium">{hit.title}</span>
              <span className="min-w-0 flex-1 truncate text-soft">{hit.detail}</span>
              {hit.status && hit.status !== "enabled" && (
                <span className="flex items-center gap-2 text-sm">
                  <StatusMark status={hit.status} />
                  {hit.status === "locked" ? "Locked out" : "Disabled"}
                </span>
              )}
            </div>
          </div>
        ))}
        {note && <p className="px-4 pt-3 text-soft">{note}</p>}
      </div>
    </>
  );
}
