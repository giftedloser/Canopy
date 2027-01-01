import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ListChecks } from "lucide-react";
import { ComputerInspector } from "@/components/computers/computer-inspector";
import { GroupInspector } from "@/components/groups/group-inspector";
import { DataTable, Pager, type Column, type Sort } from "@/components/shared/data-table";
import { ExportButton } from "@/components/shared/export-button";
import { EmptyState, ErrorState, RefreshFailed } from "@/components/shared/states";
import { UserInspector } from "@/components/users/user-detail-sheet";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/field";
import { reportQuery, useReport } from "@/hooks/use-ad-reports";
import { useScope } from "@/hooks/use-scope";
import { columnsOf, type CsvRow } from "@/lib/csv";
import { folderPath } from "@/lib/dn";
import { REPORT_AREAS, REPORTS, type ReportArea, type ReportDef } from "@/lib/reports";
import { cn, dateFromAd, fieldLabel, formatDate, plural } from "@/lib/utils";

type Kind = "user" | "computer" | "group";

const LABELS: Record<string, string> = {
  SamAccountName: "Account",
  EmailAddress: "Email",
  OperatingSystem: "Runs",
  OperatingSystemVersion: "Version",
  LastLogonDate: "Last sign-in",
  IPv4Address: "IP address",
  DistinguishedName: "Folder",
  GroupCategory: "Type",
  GroupScope: "Scope",
  MemberCount: "Members",
  WhenCreated: "Created",
  WhenChanged: "Changed",
  PasswordLastSet: "Password set",
  PasswordExpiryDate: "Password expires",
  ObjectClass: "Kind",
  os: "System",
  Count: "Computers",
};

function show(key: string, value: unknown) {
  if (value == null || value === "") return null;
  if (key === "DistinguishedName") return <span className="text-soft">{folderPath(String(value))}</span>;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return value.toLocaleString();
  if (Array.isArray(value)) return value.join(", ");
  const text = String(value);
  if (text.startsWith("/Date(")) return <span className="text-soft">{formatDate(text)}</span>;
  return key === "SamAccountName" ? <span className="font-mono text-sm">{text}</span> : text;
}

/** What opens when a row is clicked, or null for totals. */
function target(row: CsvRow, area: ReportArea): { kind: Kind; id: string } | null {
  const said = String(row.ObjectClass ?? row.ObjectType ?? row.Type ?? "").toLowerCase();
  const sam = String(row.SamAccountName ?? "");
  const kind: Kind | null =
    said.includes("computer") || sam.endsWith("$") ? "computer"
    : said.includes("group") || area === "groups" ? "group"
    : area === "computers" ? "computer"
    : "user";
  if (!row.DistinguishedName && !sam) return null;
  const id = kind === "computer" ? String(row.Name ?? sam).replace(/\$$/, "") : sam || String(row.Name ?? "");
  return id ? { kind, id } : null;
}

const showCurrent = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

const WIDE = new Set(["DistinguishedName", "Description", "OperatingSystem", "EmailAddress"]);

export default function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const report = REPORTS.find((r) => r.id === params.get("report")) ?? REPORTS[0];
  const open = useCallback((id: string) => setParams({ report: id }, { replace: true }), [setParams]);
  return (
    <div className="relative flex h-full">
      <Catalogue current={report.id} onOpen={open} />
      <ReportView key={report.id} report={report} />
    </div>
  );
}

function Catalogue({ current, onOpen }: { current: string; onOpen: (id: string) => void }) {
  const client = useQueryClient();
  const ouScopes = useScope();
  const [running, setRunning] = useState(0);
  const [, redraw] = useState(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    const stop = client.getQueryCache().subscribe((event) => {
      if (event.query.queryKey[0] === "report") queueMicrotask(() => live.current && redraw((n) => n + 1));
    });
    return () => {
      live.current = false;
      stop();
    };
  }, [client]);

  // One at a time, to go easy on the domain controller.
  const runAll = async () => {
    for (let i = 0; i < REPORTS.length && live.current; i++) {
      setRunning(i + 1);
      await client.fetchQuery({ ...reportQuery(REPORTS[i].id, ouScopes), retry: false }).catch(() => {});
    }
    if (live.current) setRunning(0);
  };

  const result = (id: string) => {
    const state = client.getQueryState<CsvRow[]>(reportQuery(id, ouScopes).queryKey);
    if (state?.status === "error") return <span className="text-sm font-semibold text-knot-ink">Failed</span>;
    return state?.data ? <span className={cn("text-sm", id !== current && "text-soft")}>{state.data.length.toLocaleString()}</span> : null;
  };

  return (
    <div className="flex w-[304px] shrink-0 flex-col border-r pl-8 max-[1080px]:w-[236px] max-[1080px]:pl-4">
      <div className="pr-5 pt-8">
        <h1 className="pb-5 pl-2 text-2xl">Reports</h1>
        <Button icon={ListChecks} busy={running > 0} onClick={runAll} className="w-full">
          {running ? `Running ${running} of ${REPORTS.length}` : "Run all"}
        </Button>
      </div>
      <nav aria-label="Reports" className="mt-3 min-h-0 flex-1 overflow-y-auto pb-6 pr-3">
        {REPORT_AREAS.map((area) => (
          <section key={area.id} className="pt-3">
            <h2 className="px-2 pb-1 text-base font-normal tracking-normal text-soft">{area.title}</h2>
            {REPORTS.filter((r) => r.area === area.id).map((r) => (
              <button
                key={r.id}
                type="button"
                aria-current={r.id === current ? "page" : undefined}
                ref={r.id === current ? showCurrent : undefined}
                onClick={() => onOpen(r.id)}
                className={cn(
                  "flex min-h-9 w-full items-center gap-3 rounded-md px-2 py-1 text-left focus-visible:-outline-offset-2",
                  r.id === current ? "bg-primary font-semibold text-on-primary [&_*]:text-on-primary" : "hover:bg-sunken"
                )}
              >
                <span className="min-w-0 flex-1">{r.title}</span>
                {result(r.id)}
              </button>
            ))}
          </section>
        ))}
      </nav>
    </div>
  );
}

function ReportView({ report }: { report: ReportDef }) {
  const query = useReport(report.id);
  const { data, error, isPending, refetch, dataUpdatedAt } = query;
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [opened, setOpened] = useState<{ kind: Kind; id: string } | null>(null);
  const close = useCallback(() => setOpened(null), []);

  const columns = useMemo<Column<CsvRow>[]>(() => {
    const keys = columnsOf(data ?? []);
    return keys
      // The display name only matters when it differs from the name.
      .filter((key) => key !== "DisplayName" || data!.some((r) => r.DisplayName && r.DisplayName !== r.Name))
      .map((key, i) => ({
        key,
        label: LABELS[key] ?? fieldLabel(key),
        width: WIDE.has(key) ? 24 : 15,
        min: 96,
        sortable: true,
        hideBelow: i < 2 ? undefined : 250 + i * 110,
        align: typeof data!.find((r) => r[key] != null)?.[key] === "number" ? "right" : undefined,
        render: (row) => (i === 0 ? <span className="font-semibold">{show(key, row[key])}</span> : show(key, row[key])),
      }));
  }, [data]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = (data ?? []).filter((row) => !term || Object.values(row).some((v) => String(v ?? "").toLowerCase().includes(term)));
    if (!sort) return list;
    const value = (row: CsvRow) => {
      const raw = row[sort.by];
      return typeof raw === "string" && raw.startsWith("/Date(") ? (dateFromAd(raw)?.getTime() ?? 0) : raw;
    };
    const turn = sort.dir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      return turn * (typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), undefined, { numeric: true }));
    });
  }, [data, search, sort]);

  const clickable = !!data?.some((row) => target(row, report.area));
  const key = (row: CsvRow) => String(row.DistinguishedName ?? row.SamAccountName ?? row.os ?? row.Name ?? "");
  const shown = rows.slice((page - 1) * pageSize, page * pageSize);
  const selected = opened && shown.find((row) => target(row, report.area)?.id === opened.id);

  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col pl-8 pr-7 max-[1080px]:pl-5 max-[1080px]:pr-4">
        <div className="flex items-start gap-4 pb-5 pt-8">
          <div className="min-w-0">
            <h2 className="text-xl">{report.title}</h2>
            <p className="mt-0.5 text-soft">{report.about}</p>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <ExportButton name={`canopy-${report.id.replace(/_/g, "-")}`} disabled={!rows.length} load={async () => rows} />
          </div>
        </div>
        <RefreshFailed query={query} />
        {data && data.length > 0 && (
          <div className="flex items-center gap-4 pb-3">
            <SearchField
              value={search}
              onChange={(v) => {
                setSearch(v);
                setPage(1);
              }}
              label="Search this report"
              placeholder="Search this report"
              className="max-w-sm flex-1"
            />
            <p className="ml-auto text-soft">
              {search.trim() ? `${rows.length.toLocaleString()} of ${plural(data.length, "row")}` : plural(data.length, "row")}, read at{" "}
              {new Date(dataUpdatedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
            </p>
          </div>
        )}
        {error && !data ? (
          <ErrorState title="This report did not run" error={error} onRetry={refetch} />
        ) : (
          <DataTable
            id={`report-${report.id}`}
            label={report.title}
            columns={isPending ? PLACEHOLDER : columns}
            rows={isPending ? undefined : shown}
            rowKey={key}
            rowName={(row) => String(row.Name ?? "")}
            sort={sort}
            onSort={(next) => {
              setSort(next);
              setPage(1);
            }}
            selected={selected ? key(selected) : null}
            onOpen={clickable ? (row) => setOpened(target(row, report.area)) : undefined}
            empty={search ? <EmptyState title={`Nothing matches "${search}"`} /> : <EmptyState title="Nothing to report">{report.about} There are none.</EmptyState>}
            footer={<Pager page={page} pageSize={pageSize} total={rows.length} pageCount={Math.ceil(rows.length / pageSize)} onPage={setPage} onPageSize={(size) => { setPageSize(size); setPage(1); }} />}
          />
        )}
      </div>
      {opened?.kind === "user" && <UserInspector key={opened.id} sam={opened.id} onClose={close} />}
      {opened?.kind === "computer" && <ComputerInspector key={opened.id} name={opened.id} onClose={close} />}
      {opened?.kind === "group" && <GroupInspector key={opened.id} sam={opened.id} onClose={close} />}
    </>
  );
}

const PLACEHOLDER: Column<CsvRow>[] = [26, 18, 22, 14].map((width, i) => ({ key: String(i), label: "", width, render: () => null }));
