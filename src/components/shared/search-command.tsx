import { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";
import { useCredentialStore } from "@/stores/credential-store";
import { useOuScopeStore } from "@/stores/ou-scope-store";
import { getUsersPage, getComputersPage, getGroupsPage } from "@/lib/tauri-ad";
import { parseAdJson, normalizePagedResult } from "@/lib/utils";
import {
  Search,
  Users,
  Monitor,
  ShieldCheck,
  LayoutDashboard,
  Loader2,
  X,
} from "lucide-react";

interface SearchCommandProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type SearchResult = {
  type: "user" | "computer" | "group" | "page";
  name: string;
  detail: string;
  sam?: string;
};

type CachedSearchResult = {
  fetchedAt: number;
  results: SearchResult[];
};

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX_ENTRIES = 25;
const COMMAND_SEARCH_LIMITS = {
  users: 10,
  computers: 8,
  groups: 8,
} as const;

const pages: SearchResult[] = [
  { type: "page", name: "Dashboard",  detail: "Overview & stats" },
  { type: "page", name: "Users",      detail: "Manage AD users" },
  { type: "page", name: "Computers",  detail: "Manage AD computers" },
  { type: "page", name: "Groups",     detail: "Manage AD groups" },
  { type: "page", name: "Directory",  detail: "Browse OU structure" },
  { type: "page", name: "Reports",    detail: "Generate reports" },
  { type: "page", name: "Settings",   detail: "Configure app behavior" },
];

const pageRoutes: Record<string, string> = {
  Dashboard: "/",
  Users:     "/users",
  Computers: "/computers",
  Groups:    "/groups",
  Directory: "/directory",
  Reports:   "/reports",
  Settings:  "/settings",
};

const typeIcons = {
  user:     Users,
  computer: Monitor,
  group:    ShieldCheck,
  page:     LayoutDashboard,
} as const;

const typeBadge: Record<string, string> = {
  user:     "bg-secondary text-muted-foreground",
  computer: "bg-secondary text-muted-foreground",
  group:    "bg-secondary text-muted-foreground",
  page:     "bg-secondary text-muted-foreground",
};

function getRelevanceScore(query: string, ...fields: Array<string | undefined>) {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return Number.NEGATIVE_INFINITY;

  let bestScore = Number.NEGATIVE_INFINITY;
  for (const field of fields) {
    const normalizedField = field?.trim().toLocaleLowerCase();
    if (!normalizedField) continue;

    const exactIndex = normalizedField.indexOf(normalizedQuery);
    if (exactIndex === -1) continue;

    let score = 10;
    if (normalizedField === normalizedQuery) score = 100;
    else if (normalizedField.startsWith(normalizedQuery)) score = 80;
    else if (normalizedField.includes(` ${normalizedQuery}`) || normalizedField.includes(`-${normalizedQuery}`) || normalizedField.includes(`_${normalizedQuery}`)) score = 60;
    else score = 40 - Math.min(exactIndex, 20);

    bestScore = Math.max(bestScore, score);
  }

  return bestScore;
}

export function SearchCommand({ open, onOpenChange }: SearchCommandProps) {
  const navigate    = useNavigate();
  const isConnected = useCredentialStore((s) => s.isConnected);
  const connectionScope = useCredentialStore(
    (s) => `${s.connectionInfo?.domainName ?? ""}|${s.connectionInfo?.activeServer ?? ""}`
  );
  const scopeActive = useOuScopeStore((s) => s.scopeActive);
  const enabledOus = useOuScopeStore((s) => s.enabledOus);
  const ouScopes = useMemo(
    () =>
      scopeActive && enabledOus.size > 0
        ? Array.from(enabledOus).sort((a, b) => a.localeCompare(b))
        : undefined,
    [enabledOus, scopeActive]
  );
  const ouScopeCacheKey = useMemo(
    () => (ouScopes && ouScopes.length > 0 ? ouScopes.join("|") : "__all__"),
    [ouScopes]
  );
  const [query,    setQuery]    = useState("");
  const [results,  setResults]  = useState<SearchResult[]>(pages);
  const [selected, setSelected] = useState(0);
  const [loading,  setLoading]  = useState(false);
  const requestSequence = useRef(0);
  const searchCache = useRef(new Map<string, CachedSearchResult>());

  useEffect(() => {
    if (!open) {
      requestSequence.current += 1;
      setQuery("");
      setResults(pages);
      setSelected(0);
      setLoading(false);
    }
  }, [open]);

  useEffect(() => {
    searchCache.current.clear();
  }, [connectionScope, ouScopeCacheKey]);

  useEffect(() => {
    const normalizedQuery = query.trim();

    if (!normalizedQuery) { setResults(pages); setSelected(0); return; }

    const lq = normalizedQuery.toLowerCase();
    const filteredPages = pages.filter(
      (p) => p.name.toLowerCase().includes(lq) || p.detail.toLowerCase().includes(lq)
    );

    if (normalizedQuery.length < 3) {
      requestSequence.current += 1;
      setResults(filteredPages);
      setSelected(0);
      setLoading(false);
      return;
    }

    if (!isConnected) {
      requestSequence.current += 1;
      setResults(filteredPages);
      setSelected(0);
      setLoading(false);
      return;
    }

    const requestId = ++requestSequence.current;
    const timer = setTimeout(async () => {
      const cacheKey = `${connectionScope}::${ouScopeCacheKey}::${normalizedQuery.toLowerCase()}`;
      const cached = searchCache.current.get(cacheKey);
      if (cached && Date.now() - cached.fetchedAt < SEARCH_CACHE_TTL_MS) {
        setResults(cached.results);
        setSelected(0);
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        const [usersRaw, computersRaw, groupsRaw] = await Promise.allSettled([
          getUsersPage({ search: normalizedQuery, ouScopes, page: 1, pageSize: COMMAND_SEARCH_LIMITS.users, lookupMode: true }),
          getComputersPage({ search: normalizedQuery, ouScopes, page: 1, pageSize: COMMAND_SEARCH_LIMITS.computers, lookupMode: true }),
          getGroupsPage({ search: normalizedQuery, ouScopes, page: 1, pageSize: COMMAND_SEARCH_LIMITS.groups, includeMemberCounts: false, lookupMode: true }),
        ]);

        const adResults: SearchResult[] = [];
        const normalizedQueryKey = normalizedQuery.toLocaleLowerCase();

        if (usersRaw.status === "fulfilled") {
          const users = normalizePagedResult(parseAdJson(usersRaw.value)).items;
          (Array.isArray(users) ? users : users ? [users] : [])
            .map((u: any) => ({
              row: u,
              score: getRelevanceScore(normalizedQueryKey, u.DisplayName, u.Name, u.SamAccountName, u.EmployeeNumber),
            }))
            .filter((entry) => entry.score > Number.NEGATIVE_INFINITY)
            .sort((left, right) => right.score - left.score || String(left.row.DisplayName || left.row.Name || "").localeCompare(String(right.row.DisplayName || right.row.Name || ""), undefined, { numeric: true }))
            .slice(0, COMMAND_SEARCH_LIMITS.users)
            .forEach(({ row: u }) => adResults.push({
              type: "user",
              name: u.DisplayName || u.Name,
              detail: u.EmployeeNumber ? `${u.SamAccountName} · ID ${u.EmployeeNumber}` : u.SamAccountName,
              sam: u.SamAccountName,
            }));
        }
        if (computersRaw.status === "fulfilled") {
          const computers = normalizePagedResult(parseAdJson(computersRaw.value)).items;
          (Array.isArray(computers) ? computers : computers ? [computers] : [])
            .map((c: any) => ({
              row: c,
              score: getRelevanceScore(normalizedQueryKey, c.Name, c.DNSHostName),
            }))
            .filter((entry) => entry.score > Number.NEGATIVE_INFINITY)
            .sort((left, right) => right.score - left.score || String(left.row.Name || "").localeCompare(String(right.row.Name || ""), undefined, { numeric: true }))
            .slice(0, COMMAND_SEARCH_LIMITS.computers)
            .forEach(({ row: c }) => adResults.push({
              type: "computer", name: c.Name, detail: c.OperatingSystem || "Computer",
            }));
        }
        if (groupsRaw.status === "fulfilled") {
          const groups = normalizePagedResult(parseAdJson(groupsRaw.value)).items;
          (Array.isArray(groups) ? groups : groups ? [groups] : [])
            .map((g: any) => ({
              row: g,
              score: getRelevanceScore(normalizedQueryKey, g.Name, g.SamAccountName),
            }))
            .filter((entry) => entry.score > Number.NEGATIVE_INFINITY)
            .sort((left, right) => right.score - left.score || String(left.row.Name || "").localeCompare(String(right.row.Name || ""), undefined, { numeric: true }))
            .slice(0, COMMAND_SEARCH_LIMITS.groups)
            .forEach(({ row: g }) => adResults.push({
              type: "group", name: g.Name, detail: `${g.GroupCategory} · ${g.GroupScope}`,
            }));
        }

        if (requestSequence.current === requestId) {
          const combinedResults = [...filteredPages, ...adResults];
          searchCache.current.set(cacheKey, {
            fetchedAt: Date.now(),
            results: combinedResults,
          });
          if (searchCache.current.size > SEARCH_CACHE_MAX_ENTRIES) {
            const oldestKey = searchCache.current.keys().next().value;
            if (oldestKey) {
              searchCache.current.delete(oldestKey);
            }
          }

          setResults(combinedResults);
          setSelected(0);
        }
      } catch {
        if (requestSequence.current === requestId) {
          setResults(filteredPages);
        }
      } finally {
        if (requestSequence.current === requestId) {
          setLoading(false);
        }
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [query, isConnected, connectionScope, ouScopeCacheKey, ouScopes]);

  const handleSelect = (result: SearchResult) => {
    requestSequence.current += 1;
    setLoading(false);
    onOpenChange(false);
    if (result.type === "page") {
      navigate(pageRoutes[result.name] || "/");
      return;
    }

    if (result.type === "user" && result.sam) {
      const params = new URLSearchParams({ select: result.sam });
      navigate({ pathname: "/users", search: `?${params.toString()}` });
      return;
    }

    if (result.type === "computer") {
      const params = new URLSearchParams({ select: result.name });
      navigate({ pathname: "/computers", search: `?${params.toString()}` });
      return;
    }

    if (result.type === "group") {
      navigate("/groups");
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if      (e.key === "ArrowDown") { e.preventDefault(); setSelected((s) => Math.min(s + 1, results.length - 1)); }
    else if (e.key === "ArrowUp")   { e.preventDefault(); setSelected((s) => Math.max(s - 1, 0)); }
    else if (e.key === "Enter" && results[selected]) handleSelect(results[selected]);
    else if (e.key === "Escape") onOpenChange(false);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[18vh]">
      <div className="absolute inset-0 bg-black/50" onClick={() => onOpenChange(false)} />

      <div className="relative w-full max-w-[540px] mx-4 animate-scale-in">
        <div className="bg-popover border border-border rounded-lg shadow-lg overflow-hidden">
          {/* Input */}
          <div className="flex items-center gap-3 px-4 border-b border-border">
            {loading
              ? <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" />
              : <Search  aria-hidden className="w-4 h-4 text-muted-foreground shrink-0" />
            }
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Search users, employee IDs, computers, groups..."
              autoComplete="off"
              name="command-search"
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="none"
              data-lpignore="true"
              data-1p-ignore="true"
              data-form-type="other"
              aria-label="Search the directory"
              className="flex-1 h-12 bg-transparent text-base placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none"
            />
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Close search"
              className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Results */}
          <div className="max-h-[340px] overflow-auto p-1.5">
            {results.length === 0 ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                No results found
              </div>
            ) : (
              results.map((result, i) => {
                const Icon = typeIcons[result.type];
                return (
                  <button
                    key={`${result.type}-${result.name}-${i}`}
                    onClick={() => handleSelect(result)}
                    onMouseEnter={() => setSelected(i)}
                    className={cn(
                      "interactive-list-item flex items-center gap-3 w-full px-3 py-2 rounded-md text-left transition-colors",
                      selected === i
                        ? "bg-primary/12 text-foreground"
                        : "text-muted-foreground hover:bg-secondary/50"
                    )}
                  >
                    <div className={cn(
                      "flex items-center justify-center w-8 h-8 rounded-md shrink-0 transition-colors",
                      selected === i ? "bg-primary/15" : "bg-secondary"
                    )}>
                      <Icon aria-hidden className={cn("w-4 h-4", selected === i ? "text-primary" : "")} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{result.name}</div>
                      <div className="text-2xs text-muted-foreground truncate font-mono">{result.detail}</div>
                    </div>
                    <span className={cn("badge shrink-0", typeBadge[result.type])}>
                      {result.type}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center gap-4 px-4 py-2.5 border-t border-border">
            <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
              <kbd>↑↓</kbd> Navigate
            </span>
            <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
              <kbd>↵</kbd> Select
            </span>
            <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
              <kbd>esc</kbd> Close
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
