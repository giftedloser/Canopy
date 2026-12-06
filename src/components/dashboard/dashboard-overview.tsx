import { useComputerOsBreakdown } from "@/hooks/use-ad-reports";
import { Monitor } from "lucide-react";
import { EmptyState } from "@/components/shared/states";
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

const chartTooltipStyle: React.CSSProperties = {
  background: "var(--color-popover)",
  border: "1px solid var(--color-border)",
  borderRadius: 6,
  fontSize: 12,
  color: "var(--color-popover-foreground)",
  boxShadow: "var(--shadow-md)",
};

const chartTooltipItemStyle: React.CSSProperties = {
  color: "var(--color-popover-foreground)",
};

const chartTooltipLabelStyle: React.CSSProperties = {
  color: "var(--color-muted-foreground)",
};

const chartTooltipWrapperStyle: React.CSSProperties = {
  zIndex: 20,
  pointerEvents: "none",
};

/* Status colors carry meaning: active is the accent, disabled is neutral, locked is the alert. */
const STATUS_COLORS: Record<string, string> = {
  Enabled: "var(--color-primary)",
  Disabled: "var(--color-muted-foreground)",
  Locked: "var(--color-destructive)",
};

export default function DashboardOverview({ stats }: { stats: any }) {
  const { data: osBreakdown } = useComputerOsBreakdown();

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mt-3">
      <UserStatusChart stats={stats} />
      <OsBreakdownChart data={osBreakdown} />
    </div>
  );
}

function UserStatusChart({ stats }: { stats: any }) {
  const total = stats?.total_users ?? 0;
  const data = [
    { name: "Enabled", value: (stats?.enabled_users ?? 0) - (stats?.locked_users ?? 0) },
    { name: "Disabled", value: stats?.disabled_users ?? 0 },
    { name: "Locked", value: stats?.locked_users ?? 0 },
  ].filter((d) => d.value > 0);

  if (data.length === 0) return null;

  return (
    <div className="rounded-lg border border-border bg-card p-5 min-h-[280px]">
      <p className="label mb-4">User status</p>
      <div className="grid grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)] gap-6 items-center">
        <div className="dashboard-donut-chart relative mx-auto h-[200px] w-[200px]">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart accessibilityLayer={false}>
              <Pie
                data={data}
                cx="50%"
                cy="50%"
                innerRadius={66}
                outerRadius={88}
                paddingAngle={2}
                dataKey="value"
                stroke="var(--color-card)"
                strokeWidth={2}
                activeShape={{ stroke: "var(--color-card)", strokeWidth: 2 }}
                rootTabIndex={-1}
              >
                {data.map((d) => (
                  <Cell key={d.name} fill={STATUS_COLORS[d.name]} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={chartTooltipStyle}
                itemStyle={chartTooltipItemStyle}
                labelStyle={chartTooltipLabelStyle}
                wrapperStyle={chartTooltipWrapperStyle}
              />
            </PieChart>
          </ResponsiveContainer>
          <div className="absolute inset-0 z-0 flex flex-col items-center justify-center pointer-events-none">
            <span className="text-3xl font-semibold tabular-nums tracking-tight leading-none">{total.toLocaleString()}</span>
            <span className="text-2xs text-muted-foreground mt-1">users</span>
          </div>
        </div>
        <ul className="flex flex-col gap-3 justify-center">
          {data.map((d) => {
            const pct = total > 0 ? Math.round((d.value / total) * 100) : 0;
            return (
              <li key={d.name} className="flex items-center gap-2.5">
                <span
                  aria-hidden
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{ background: STATUS_COLORS[d.name] }}
                />
                <span className="text-sm font-medium text-foreground">{d.name}</span>
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                  {d.value.toLocaleString()} · {pct}%
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

function OsBreakdownChart({ data }: { data: any[] | undefined }) {
  if (!data || data.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-card p-5 flex items-center justify-center min-h-[180px]">
        <EmptyState icon={Monitor} title="No OS data yet" className="py-0" />
      </div>
    );
  }

  const chartData = data.slice(0, 8).map((d: any) => ({
    os: shortenOs(d.os || d.Os || "Unknown"),
    count: d.Count ?? d.count ?? 0,
  }));

  const maxCount = Math.max(...chartData.map((d) => d.count), 1);

  return (
    <div className="rounded-lg border border-border bg-card p-5">
      <p className="label mb-4">Operating systems</p>
      <ul className="flex flex-col gap-3">
        {chartData.map((d) => {
          const pct = Math.max((d.count / maxCount) * 100, 1.5);
          return (
            <li key={d.os} className="grid grid-cols-[120px_minmax(0,1fr)_32px] items-center gap-3">
              <span className="text-xs text-muted-foreground truncate font-mono" title={d.os}>
                {d.os}
              </span>
              <div className="h-2 rounded-full bg-secondary overflow-hidden">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="text-xs font-medium text-right tabular-nums">{d.count}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function shortenOs(os: string): string {
  return os
    .replace("Microsoft Windows ", "Win ")
    .replace("Windows Server ", "WinSrv ")
    .replace(" Standard", "")
    .replace(" Datacenter", " DC")
    .replace(" Enterprise", " Ent")
    .replace(" Professional", " Pro");
}
