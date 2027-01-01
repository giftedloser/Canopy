export type ReportArea = "security" | "people" | "computers" | "groups";

export interface ReportDef {
  id: string;
  area: ReportArea;
  title: string;
  about: string;
  /** Reads AD each time it runs. The rest are answered from memory. */
  live?: true;
}

export const REPORT_AREAS: Array<{ id: ReportArea; title: string }> = [
  { id: "security", title: "Security" },
  { id: "people", title: "People" },
  { id: "computers", title: "Computers" },
  { id: "groups", title: "Groups" },
];

export const REPORTS: ReportDef[] = [
  { id: "locked_accounts", area: "security", title: "Locked accounts", about: "People who are locked out right now." },
  { id: "privileged_accounts", area: "security", live: true, title: "Privileged accounts", about: "People in the built-in and directory admin groups." },
  { id: "stale_privileged_accounts", area: "security", live: true, title: "Unused privileged accounts", about: "Privileged people with no sign-in for 90 days or more." },
  { id: "admincount_accounts", area: "security", live: true, title: "Protected accounts (AdminCount)", about: "Accounts AD protects because they are, or once were, in an admin group." },
  { id: "delegation_enabled", area: "security", live: true, title: "Delegation turned on", about: "Accounts that may act as other people on the network." },
  { id: "sidhistory_present", area: "security", live: true, title: "SID history present", about: "Accounts that still carry an identity from an older domain." },
  { id: "expiring_passwords", area: "people", title: "Passwords running out", about: "Passwords that expire in the next 14 days." },
  { id: "inactive_users", area: "people", title: "No sign-in for 90 days", about: "Enabled accounts nobody has used for 90 days or more." },
  { id: "never_logged_in", area: "people", title: "Never signed in", about: "Enabled accounts that have never been used." },
  { id: "disabled_accounts", area: "people", title: "Disabled accounts", about: "User accounts that are turned off." },
  { id: "disabled_accounts_in_groups", area: "people", live: true, title: "Disabled but still in groups", about: "Disabled people who still belong to security groups." },
  { id: "password_never_expires", area: "people", title: "Password never expires", about: "Enabled accounts whose password has no end date." },
  { id: "old_password_active_users", area: "people", title: "Old password, still active", about: "People who signed in recently with a password older than 180 days." },
  { id: "service_accounts", area: "people", live: true, title: "Service accounts", about: "User accounts that look like they run a service." },
  { id: "no_email", area: "people", title: "No email address", about: "Enabled people with no email address in AD." },
  { id: "outdated_operating_systems", area: "computers", title: "Past support", about: "Computers running a version of Windows that Microsoft no longer updates." },
  { id: "computers_not_reporting", area: "computers", title: "Not seen for 30 days", about: "Enabled computers with no sign-in to AD for 30 days or more." },
  { id: "computer_os_breakdown", area: "computers", title: "What computers run", about: "How many computers run each system." },
  { id: "empty_groups", area: "groups", title: "Empty groups", about: "Groups with no members." },
  { id: "large_groups", area: "groups", title: "Groups of 50 or more", about: "The biggest groups." },
  { id: "group_nesting_depth", area: "groups", live: true, title: "Nested groups", about: "Groups inside groups, deepest first." },
];

const LIVE = new Set(REPORTS.filter((report) => report.live).map((report) => report.id));

export const isLiveReport = (id: unknown) => LIVE.has(String(id));
