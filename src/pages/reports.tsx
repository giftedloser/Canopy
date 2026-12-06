import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { cn, exportToCSV, formatDateTime, parseAdJsonArray } from "@/lib/utils";
import { useCredentialStore } from "@/stores/credential-store";
import { useOuScopeStore } from "@/stores/ou-scope-store";
import { useReport } from "@/hooks/use-ad-reports";
import { runReport } from "@/lib/tauri-ad";
import { formatErrorMessage } from "@/lib/feedback";
import { toast } from "sonner";
import {
  FileBarChart,
  LockKeyhole,
  UserX,
  Clock,
  KeyRound,
  UserCheck,
  Mail,
  Monitor,
  Users,
  ShieldAlert,
  Shield,
  Download,
  Loader2,
  ChevronRight,
  ArrowLeft,
  AlertTriangle,
  Check,
  RefreshCw,
  type LucideIcon,
} from "lucide-react";
import { EmptyState, ErrorState, LoadingState, NotConnectedState } from "@/components/shared/states";

interface ReportDef {
  id: string;
  category: "security" | "identity" | "devices" | "groups";
  title: string;
  description: string;
  icon: LucideIcon;
}

interface ReportValidationResult {
  id: string;
  title: string;
  resultCount: number;
  error?: string;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
) {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      if (currentIndex >= items.length) return;
      results[currentIndex] = await worker(items[currentIndex]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker())
  );

  return results;
}

const reportSections = [
  { id: "security", title: "Security & Privilege" },
  { id: "identity", title: "Identity Hygiene" },
  { id: "devices", title: "Devices" },
  { id: "groups", title: "Groups" },
] as const;

/* Security reports carry the alert tone; the rest stay neutral. */
function reportTone(report: ReportDef) {
  return report.category === "security"
    ? "text-destructive bg-destructive/10"
    : "text-muted-foreground bg-secondary";
}

const reports: ReportDef[] = [
  {
    id: "locked_accounts",
    category: "security",
    title: "Locked Accounts",
    description: "Users currently locked out of their accounts",
    icon: LockKeyhole,
  },
  {
    id: "disabled_accounts",
    category: "identity",
    title: "Disabled Accounts",
    description: "User accounts that are currently disabled",
    icon: UserX,
  },
  {
    id: "inactive_users",
    category: "identity",
    title: "Inactive Users (90+ days)",
    description: "Enabled accounts with no logon in 90 days",
    icon: Clock,
  },
  {
    id: "expiring_passwords",
    category: "identity",
    title: "Expiring Passwords",
    description: "Passwords expiring within the next 7 days",
    icon: KeyRound,
  },
  {
    id: "never_logged_in",
    category: "identity",
    title: "Never Logged In",
    description: "Enabled accounts that have never been used",
    icon: UserCheck,
  },
  {
    id: "no_email",
    category: "identity",
    title: "Users Without Email",
    description: "Active users missing an email address",
    icon: Mail,
  },
  {
    id: "computer_os_breakdown",
    category: "devices",
    title: "OS Breakdown",
    description: "Computer count grouped by operating system",
    icon: Monitor,
  },
  {
    id: "empty_groups",
    category: "groups",
    title: "Empty Groups",
    description: "Groups with zero members",
    icon: Users,
  },
  {
    id: "large_groups",
    category: "groups",
    title: "Large Groups (50+)",
    description: "Groups with 50 or more members",
    icon: ShieldAlert,
  },
  {
    id: "password_never_expires",
    category: "identity",
    title: "Password Never Expires",
    description: "Active accounts with non-expiring passwords",
    icon: Shield,
  },
  {
    id: "privileged_accounts",
    category: "security",
    title: "Privileged Accounts",
    description: "Users in built-in and directory privileged groups",
    icon: ShieldAlert,
  },
  {
    id: "stale_privileged_accounts",
    category: "security",
    title: "Stale Privileged Accounts",
    description: "Privileged users with no logon in 90+ days",
    icon: Clock,
  },
  {
    id: "service_accounts",
    category: "identity",
    title: "Service Accounts",
    description: "SPN-backed or service-patterned user accounts",
    icon: KeyRound,
  },
  {
    id: "delegation_enabled",
    category: "security",
    title: "Delegation Enabled",
    description: "Users or computers with unconstrained or constrained delegation",
    icon: Shield,
  },
  {
    id: "spn_accounts",
    category: "security",
    title: "Accounts With SPNs",
    description: "Kerberoastable user accounts with service principal names",
    icon: KeyRound,
  },
  {
    id: "sidhistory_present",
    category: "security",
    title: "SIDHistory Present",
    description: "Users, computers, or groups carrying SIDHistory values",
    icon: ShieldAlert,
  },
  {
    id: "disabled_accounts_in_groups",
    category: "identity",
    title: "Disabled But In Groups",
    description: "Disabled users still present in security groups",
    icon: UserX,
  },
  {
    id: "admincount_accounts",
    category: "security",
    title: "AdminCount = 1",
    description: "Protected users, computers, or groups with adminCount set",
    icon: Shield,
  },
  {
    id: "old_password_active_users",
    category: "identity",
    title: "Old Passwords, Still Active",
    description: "Enabled users active recently with passwords older than 180 days",
    icon: Clock,
  },
  {
    id: "computers_not_reporting",
    category: "devices",
    title: "Computers Not Reporting",
    description: "Enabled machines with no AD logon in 30+ days",
    icon: Monitor,
  },
  {
    id: "outdated_operating_systems",
    category: "devices",
    title: "Outdated OS / Unsupported",
    description: "Unsupported Windows versions and Windows 10 builds before 22H2",
    icon: AlertTriangle,
  },
  {
    id: "group_nesting_depth",
    category: "groups",
    title: "Group Nesting Depth",
    description: "Nested groups ranked by depth and direct nested-group count",
    icon: Users,
  },
];

export default function ReportsPage() {
  const isConnected   = useCredentialStore((s) => s.isConnected);
  const scopeActive = useOuScopeStore((s) => s.scopeActive);
  const enabledOus = useOuScopeStore((s) => s.enabledOus);
  const [searchParams, setSearchParams] = useSearchParams();
  const [isValidatingCatalog, setIsValidatingCatalog] = useState(false);
  const [validationResults, setValidationResults] = useState<ReportValidationResult[] | null>(null);
  const ouScopes = useMemo(
    () =>
      scopeActive && enabledOus.size > 0
        ? Array.from(enabledOus).sort((a, b) => a.localeCompare(b))
        : undefined,
    [enabledOus, scopeActive]
  );
  const reportsBySection = useMemo(
    () =>
      reportSections.map((section) => ({
        ...section,
        reports: reports.filter((report) => report.category === section.id),
      })),
    []
  );
  const activeReport = useMemo(() => {
    const reportId = searchParams.get("report");
    return reports.some((report) => report.id === reportId) ? reportId : null;
  }, [searchParams]);

  const validateCatalog = async () => {
    setIsValidatingCatalog(true);
    setValidationResults(null);

    const results = await mapWithConcurrency(reports, 3, async (report): Promise<ReportValidationResult> => {
      try {
        const raw = await runReport(report.id, ouScopes);
        const parsed = parseAdJsonArray(raw);
        return {
          id: report.id,
          title: report.title,
          resultCount: parsed.length,
        };
      } catch (error) {
        return {
          id: report.id,
          title: report.title,
          resultCount: 0,
          error: formatErrorMessage(error, "Unknown error"),
        };
      }
    });

    setValidationResults(results);
    setIsValidatingCatalog(false);

    const failures = results.filter((result) => result.error).length;
    if (failures > 0) {
      toast.error(`Validation found ${failures} report issue${failures === 1 ? "" : "s"}`);
    } else {
      toast.success(`Validated ${results.length} reports successfully`);
    }
  };

  if (!isConnected) {
    return (
      <NotConnectedState message="Connect to Active Directory to run reports." />
    );
  }

  if (activeReport) {
    const def = reports.find((r) => r.id === activeReport)!;
    return <ReportViewer report={def} onBack={() => setSearchParams({}, { replace: true })} />;
  }

  return (
    <div className="p-6 max-w-[1280px] mx-auto">
      {/* Page header */}
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight mb-1">Reports</h1>
          <p className="text-sm text-muted-foreground">
            Run and export Active Directory audit reports.
          </p>
        </div>
        <button
          type="button"
          onClick={validateCatalog}
          disabled={isValidatingCatalog}
          className="inline-flex h-8 items-center gap-2 px-3 rounded-md border border-input bg-card text-sm font-medium text-foreground hover:bg-secondary disabled:opacity-50 transition-colors shrink-0"
        >
          {isValidatingCatalog ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          Validate catalog
        </button>
      </div>

      {validationResults && (
        <div className="mb-6 rounded-lg border border-border bg-card overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border">
            <div>
              <p className="text-sm font-semibold">Report validation</p>
              <p className="text-2xs text-muted-foreground">
                Ran all reports against the current directory connection{ouScopes ? " with the active OU scope applied" : ""}.
              </p>
            </div>
            <div className="text-2xs font-mono text-muted-foreground bg-secondary px-2 py-1 rounded-md">
              {validationResults.filter((result) => !result.error).length} ok / {validationResults.filter((result) => !!result.error).length} failed
            </div>
          </div>
          <div className="divide-y divide-border/60">
            {validationResults.map((result) => (
              <div key={result.id} className="flex items-start justify-between gap-4 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium">{result.title}</p>
                  <p className="text-2xs text-muted-foreground mt-0.5">
                    {result.error ? result.error : `${result.resultCount} rows returned`}
                  </p>
                </div>
                <span
                  className={cn(
                    "inline-flex items-center rounded-md px-2 py-1 text-2xs font-mono font-medium uppercase tracking-[0.08em] shrink-0",
                    result.error
                      ? "bg-destructive/10 text-destructive"
                      : "bg-success/10 text-success"
                  )}
                >
                  {result.error ? "Issue" : "OK"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-6">
        {reportsBySection.map((section) => (
          <section key={section.id}>
            <div className="flex items-center gap-3 mb-3">
              <h2 className="label">{section.title}</h2>
              <div className="h-px flex-1 bg-border" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {section.reports.map((report) => (
                <button
                  key={report.id}
                  onClick={() => setSearchParams({ report: report.id })}
                  className="interactive-card group text-left rounded-lg border border-border bg-card p-4"
                >
                  <div className="flex items-start justify-between mb-3">
                    <div className={cn("flex items-center justify-center w-8 h-8 rounded-md", reportTone(report))}>
                      <report.icon aria-hidden className="w-4 h-4" />
                    </div>
                    <ChevronRight aria-hidden className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors mt-2" />
                  </div>
                  <p className="text-sm font-semibold mb-1">{report.title}</p>
                  <p className="text-xs text-muted-foreground">{report.description}</p>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

/* ─── Report viewer ──────────────────────────────────────────── */
function ReportViewer({ report, onBack }: { report: ReportDef; onBack: () => void }) {
  const { data = [], isLoading, isFetching, error, refetch, dataUpdatedAt } = useReport(report.id);
  const columns = data.length > 0 ? Object.keys(data[0]) : [];
  const lastUpdatedLabel = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : null;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-border shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to reports"
            title="Back to reports"
            className="flex items-center justify-center w-8 h-8 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className={cn("flex items-center justify-center w-8 h-8 rounded-md", reportTone(report))}>
            <report.icon aria-hidden className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-base font-semibold">{report.title}</h1>
            <p className="text-2xs text-muted-foreground">{report.description}</p>
          </div>
          {!isLoading && (
            <div className="ml-1 flex flex-wrap items-center gap-1.5">
              <span className="text-2xs font-mono text-muted-foreground bg-secondary px-1.5 py-0.5 rounded-md">
                {data.length} results
              </span>
              {lastUpdatedLabel && (
                <span className="text-2xs text-muted-foreground bg-secondary/60 px-1.5 py-0.5 rounded-md">
                  Updated {lastUpdatedLabel}
                </span>
              )}
              {isFetching && (
                <span className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary px-2 py-0.5 text-2xs font-medium text-muted-foreground">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Refreshing
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => refetch()}
            disabled={isLoading || isFetching}
            className="flex items-center gap-1.5 h-8 px-3 rounded-md border border-input bg-card text-sm font-medium text-foreground hover:bg-secondary disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isFetching && "animate-spin")} />
            Refresh
          </button>
          <button
            onClick={() => exportToCSV(data, `report-${report.id}`)}
            disabled={data.length === 0}
            className="flex items-center gap-1.5 h-8 px-3 rounded-md border border-input bg-card text-sm font-medium text-foreground hover:bg-secondary disabled:opacity-50 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto">
        {isLoading ? (
          <LoadingState label="Running report" />
        ) : error ? (
          <ErrorState
            title="Report failed"
            message={formatErrorMessage(error, "Unknown error")}
            action={
              <button
                type="button"
                onClick={() => refetch()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-card px-3 text-sm font-medium text-foreground hover:bg-secondary transition-colors"
              >
                <RefreshCw className={cn("w-3.5 h-3.5", isFetching && "animate-spin")} />
                Retry
              </button>
            }
          />
        ) : data.length === 0 ? (
          <EmptyState icon={FileBarChart} title="No results found" description="This report returned no matching records." />
        ) : (
          <table className="w-full">
            <thead className="sticky top-0 z-10">
              <tr className="bg-background border-b border-border">
                {columns.map((col) => (
                  <th
                    key={col}
                    className="text-left text-2xs font-mono font-medium uppercase tracking-[0.08em] text-muted-foreground px-4 py-2.5 whitespace-nowrap"
                  >
                    {col.replace(/([A-Z])/g, " $1").trim()}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((row: any, i: number) => (
                <tr
                  key={i}
                  className={cn(
                    "table-row-hover border-b border-border/40 hover:bg-secondary/60 transition-colors"
                  )}
                >
                  {columns.map((col) => (
                    <td
                      key={col}
                      className={cn(
                        "px-4 py-2.5 text-xs text-muted-foreground align-top",
                        String(row[col] ?? "").length > 48
                          ? "whitespace-normal break-words"
                          : "whitespace-nowrap"
                      )}
                      title={typeof row[col] === "string" ? row[col] : undefined}
                    >
                      {typeof row[col] === "boolean"
                        ? row[col] ? "Yes" : "No"
                        : typeof row[col] === "string" && /^\/Date\(-?\d+\)\/$/.test(row[col])
                        ? formatDateTime(row[col])
                        : String(row[col] ?? "—")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
