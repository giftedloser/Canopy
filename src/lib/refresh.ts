import type { QueryClient } from "@tanstack/react-query";
import type { DashboardStats } from "@/lib/types";
import type { PagedResult } from "@/lib/utils";

/** What can go out of date after each kind of change. */
const USER = ["users-snapshot", "user-detail", "dashboard-stats", "ou-contents", "report"];
const COMPUTER = ["computers-snapshot", "computer-detail", "dashboard-stats", "computer-os-breakdown", "ou-contents", "report"];
const MEMBERSHIP = ["groups", "group-members", "group-member-counts", "user-groups", "user-detail", "computer-groups", "computer-detail", "report"];
const GROUP = ["groups", "groups-lookup", "dashboard-stats", "ou-contents", "report"];

export const AFTER = { user: USER, computer: COMPUTER, membership: MEMBERSHIP, group: GROUP };

/** What Canopy answers from the copy it holds in memory. */
const LISTS = new Set(["users-snapshot", "computers-snapshot", "groups", "groups-lookup", "group-member-counts", "dashboard-stats", "computer-os-breakdown", "ou-contents", "find"]);
const QUICK_REPORTS = new Set(["locked_accounts", "disabled_accounts", "inactive_users", "expiring_passwords", "never_logged_in", "no_email", "password_never_expires", "computer_os_breakdown", "empty_groups", "large_groups"]);

/** Leaves out the reports that go to AD, which can take minutes. */
export function isQuick(key: readonly unknown[]): boolean {
  return LISTS.has(String(key[0])) || (key[0] === "report" && QUICK_REPORTS.has(String(key[1])));
}

export function refreshLists(client: QueryClient) {
  void client.invalidateQueries({ predicate: (query) => isQuick(query.queryKey) });
}

export function refreshAfter(client: QueryClient, kind: keyof typeof AFTER) {
  for (const key of AFTER[kind]) void client.invalidateQueries({ queryKey: [key] });
}

/**
 * Shows a finished change at once, before it has been read back. Without the
 * copy in memory that can take several seconds.
 */
export function patchUser(client: QueryClient, sam: string, patch: Record<string, unknown>) {
  const same = (value: unknown) => String(value ?? "").toLowerCase() === sam.toLowerCase();
  client.setQueriesData<PagedResult<any>>({ queryKey: ["users-snapshot"] }, (page) =>
    page && { ...page, items: page.items.map((u) => (same(u.SamAccountName) ? { ...u, ...patch } : u)) }
  );
  client.setQueriesData<any>({ queryKey: ["user-detail"] }, (detail: any) =>
    detail?.user && same(detail.user.SamAccountName) ? { ...detail, user: { ...detail.user, ...patch } } : detail
  );
  if (patch.LockedOut === false) {
    client.setQueriesData<DashboardStats>({ queryKey: ["dashboard-stats"] }, (stats) => {
      if (!stats) return stats;
      const left = stats.locked_accounts.filter((u) => !same(u.SamAccountName));
      const removed = stats.locked_accounts.length - left.length;
      return removed
        ? { ...stats, locked_accounts: left, locked_users: Math.max(0, stats.locked_users - removed) }
        : stats;
    });
  }
}
