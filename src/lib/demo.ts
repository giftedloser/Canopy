// A fake directory for previewing Canopy in a browser during development and for
// README screenshots. Every name, address and record here is fictional.
// Never bundled into the app: tauri-ad.ts only imports it when running outside
// Tauri in dev mode (`npm run dev`, then sign in with any domain controller).

const DOMAIN = "lakeside.example";
const DC = "DC=lakeside,DC=example";
const DAY = 86_400_000;
const NOW = Date.now();

const psDate = (daysAgo: number | null) => (daysAgo == null ? null : `/Date(${Math.round(NOW - daysAgo * DAY)})/`);

// Deterministic pseudo-random numbers so every reload shows the same directory.
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)];

const FIRST = ["Avery", "Jordan", "Riley", "Morgan", "Casey", "Quinn", "Harper", "Rowan", "Elliot", "Sasha", "Devon", "Parker", "Reese", "Blake", "Emerson", "Finley", "Hayden", "Jamie", "Kendall", "Logan", "Marlowe", "Noel", "Peyton", "Remy", "Sage", "Tatum", "Wren", "Ari", "Bailey", "Dakota", "Ellis", "Frankie"];
const LAST = ["Alder", "Brooks", "Calloway", "Dunmore", "Ellison", "Fairbank", "Garrow", "Hale", "Iverson", "Juniper", "Kessler", "Lindqvist", "Marsh", "Northcott", "Okafor", "Pell", "Quarry", "Ridley", "Sorensen", "Thorne", "Underhill", "Vance", "Whitlow", "Yardley"];

const OUS: Record<string, string[]> = {
  Staff: ["Sales", "Engineering", "Finance", "Support", "Operations", "Marketing"],
  Computers: ["Laptops", "Desktops"],
  Servers: [],
  "Service Accounts": [],
  "Disabled Accounts": [],
  Groups: [],
};
const ouDn = (name: string, parent?: string) => (parent ? `OU=${name},OU=${parent},${DC}` : `OU=${name},${DC}`);
const TITLES: Record<string, string[]> = {
  Sales: ["Account Executive", "Sales Manager", "Sales Coordinator"],
  Engineering: ["Software Engineer", "Senior Engineer", "QA Analyst", "Engineering Manager"],
  Finance: ["Accountant", "Payroll Specialist", "Finance Manager"],
  Support: ["Support Specialist", "Support Lead", "Help Desk Technician"],
  Operations: ["Warehouse Lead", "Logistics Coordinator", "Operations Manager"],
  Marketing: ["Content Strategist", "Designer", "Marketing Manager"],
};

type Row = Record<string, any>;

interface Group extends Row { Name: string; members: string[] }

const users: Row[] = [];
const computers: Row[] = [];
const groups: Group[] = [];
const groupDn = (name: string) => `CN=${name},${ouDn("Groups")}`;

function addGroup(Name: string, Description: string, GroupScope = "Global", GroupCategory = "Security") {
  const g: Group = { Name, SamAccountName: Name, GroupCategory, GroupScope, Description, WhenCreated: psDate(400 + Math.floor(rand() * 900)), ManagedBy: null, DistinguishedName: groupDn(Name), members: [] };
  groups.push(g);
  return g;
}

const deptGroups: Record<string, Group> = {};
for (const dept of OUS.Staff) deptGroups[dept] = addGroup(`GG-${dept}`, `Everyone in ${dept}`);
const allStaff = addGroup("GG-All-Staff", "All employees", "Universal", "Distribution");
const vpn = addGroup("GG-VPN-Users", "Remote access");
const domainAdmins = addGroup("Domain Admins", "Designated administrators of the domain");
const helpdesk = addGroup("GG-Helpdesk-Admins", "Password resets and unlocks");
const fileFinance = addGroup("FS-Finance-RW", "Finance share, read and write", "DomainLocal");
const fileShared = addGroup("FS-Shared-RO", "Shared drive, read only", "DomainLocal");
addGroup("GG-Legacy-Printers", "Retired print queues");
addGroup("DL-Announcements", "Company announcements", "Universal", "Distribution");
const wifi = addGroup("GG-Wifi-Corp", "Corporate wifi");
const laptopsGroup = addGroup("GG-Laptops", "Managed laptops");

function addUser(first: string, last: string, dept: string | null, opts: Partial<Row> = {}) {
  const sam = (first[0] + last).toLowerCase().replace(/[^a-z]/g, "");
  if (users.some((u) => u.SamAccountName === sam)) return null;
  const ou = opts.ou ?? (dept ? ouDn(dept, "Staff") : ouDn("Service Accounts"));
  const name = `${first} ${last}`;
  const lastLogon = opts.lastLogon !== undefined ? opts.lastLogon : Math.floor(rand() * 20);
  const title = dept ? pick(TITLES[dept]) : opts.Title ?? "Service account";
  const u: Row = {
    Name: name,
    SamAccountName: sam,
    DisplayName: name,
    GivenName: first,
    Surname: last,
    UserPrincipalName: `${sam}@${DOMAIN}`,
    EmailAddress: dept ? `${sam}@${DOMAIN}` : null,
    Department: dept,
    Title: title,
    Company: "Lakeside Outfitters",
    Office: dept ? pick(["Harbor Street", "Mill Road", "Remote"]) : null,
    Enabled: opts.Enabled ?? true,
    LockedOut: opts.LockedOut ?? false,
    LastLogonDate: psDate(lastLogon),
    PasswordLastSet: psDate(opts.pwdAge ?? Math.floor(rand() * 80)),
    PasswordNeverExpires: opts.PasswordNeverExpires ?? false,
    WhenCreated: psDate(opts.created ?? 120 + Math.floor(rand() * 1500)),
    WhenChanged: psDate(Math.floor(rand() * 30)),
    DistinguishedName: `CN=${name},${ou}`,
    Description: opts.Description ?? (dept ? `${title}, ${dept}` : null),
    EmployeeNumber: dept ? String(10400 + users.length) : null,
    TelephoneNumber: dept ? `555-01${String(10 + users.length).padStart(2, "0")}` : null,
    City: "Lakeside",
    State: "WA",
    Country: "US",
    HomeDrive: dept ? "H:" : null,
    HomeDirectory: dept ? `\\\\files.${DOMAIN}\\home\\${sam}` : null,
    ScriptPath: null,
    ProfilePath: null,
    AccountExpirationDate: null,
    AccountLockoutTime: null,
    LastBadPasswordAttempt: null,
    PasswordExpired: false,
  };
  users.push(u);
  if (dept) {
    deptGroups[dept].members.push(u.DistinguishedName);
    allStaff.members.push(u.DistinguishedName);
    if (rand() < 0.5) vpn.members.push(u.DistinguishedName);
    if (rand() < 0.7) wifi.members.push(u.DistinguishedName);
    fileShared.members.push(u.DistinguishedName);
    if (dept === "Finance") fileFinance.members.push(u.DistinguishedName);
  }
  return u;
}

for (let i = 0; i < 64; i++) addUser(pick(FIRST), pick(LAST), OUS.Staff[i % OUS.Staff.length]);
// The states the dashboard and reports look for.
const lockOut = (u: Row, minutes: number) => Object.assign(u, { LockedOut: true, AccountLockoutTime: psDate(minutes / 1440), LastBadPasswordAttempt: psDate(minutes / 1440) });
lockOut(users[3], 42);
lockOut(users[11], 18);
lockOut(users[17], 6);
users[5].LastLogonDate = psDate(140);
users[22].LastLogonDate = psDate(210);
users[30].LastLogonDate = null;
users[30].WhenCreated = psDate(6);
users[41].PasswordLastSet = psDate(84);
users[44].PasswordNeverExpires = true;
users[9].EmailAddress = null;
for (const i of [7, 26]) {
  users[i].Enabled = false;
  const from = users[i].DistinguishedName;
  users[i].DistinguishedName = from.replace(/OU=[^,]+,OU=Staff/, "OU=Disabled Accounts");
  for (const g of groups) g.members = g.members.map((m) => (m === from ? users[i].DistinguishedName : m));
}
for (const i of [2, 13]) domainAdmins.members.push(users[i].DistinguishedName);
for (const i of [19, 33, 47]) helpdesk.members.push(users[i].DistinguishedName);
// 90 day passwords, so the expiry date follows from the day it was set.
for (const u of users) {
  const age = daysSince(u.PasswordLastSet);
  u.PasswordExpiryDate = u.PasswordNeverExpires ? null : psDate(age - 90);
  u.PasswordExpired = !u.PasswordNeverExpires && age > 90;
}
addUser("svc", "Backup", null, { Description: "Nightly backup jobs", PasswordNeverExpires: true, Title: "Service account" });
addUser("svc", "Reporting", null, { Description: "Reporting service", PasswordNeverExpires: true, Title: "Service account", lastLogon: 1 });
addUser("svc", "Scanner", null, { Description: "Scan to email", PasswordNeverExpires: true, Title: "Service account", lastLogon: 400 });

const OS = [
  ["Windows 11 Enterprise", "10.0 (22631)", 0.62],
  ["Windows 10 Enterprise", "10.0 (19045)", 0.22],
  ["macOS", "14.5", 0.06],
] as const;
for (let i = 0; i < 46; i++) {
  const laptop = i % 3 !== 0;
  const r = rand();
  const os = r < OS[0][2] ? OS[0] : r < OS[0][2] + OS[1][2] ? OS[1] : OS[2];
  const name = `LKS-${laptop ? "LT" : "DT"}-${String(1001 + i)}`;
  const dn = `CN=${name},${ouDn(laptop ? "Laptops" : "Desktops", "Computers")}`;
  computers.push({ Name: name, DNSHostName: `${name.toLowerCase()}.${DOMAIN}`, OperatingSystem: os[0], OperatingSystemVersion: os[1], OperatingSystemServicePack: null, LastLogonDate: psDate(i === 12 ? 75 : i === 31 ? 120 : Math.floor(rand() * 10)), Enabled: i !== 40, IPv4Address: `10.40.${laptop ? 12 : 14}.${20 + i}`, DistinguishedName: dn, WhenCreated: psDate(60 + Math.floor(rand() * 900)), WhenChanged: psDate(Math.floor(rand() * 20)), Description: laptop ? "Staff laptop" : "Front desk", Location: laptop ? null : "Harbor Street", ManagedBy: null, ServicePrincipalNames: [`HOST/${name}`] });
  if (laptop) laptopsGroup.members.push(dn);
}
for (const [name, os, desc] of [["LKS-DC-01", "Windows Server 2022 Datacenter", "Domain controller"], ["LKS-DC-02", "Windows Server 2022 Datacenter", "Domain controller"], ["LKS-FS-01", "Windows Server 2019 Standard", "File server"], ["LKS-APP-01", "Windows Server 2016 Standard", "Line-of-business app"], ["LKS-PRT-01", "Windows Server 2012 R2 Standard", "Print server"]]) {
  computers.push({ Name: name, DNSHostName: `${name.toLowerCase()}.${DOMAIN}`, OperatingSystem: os, OperatingSystemVersion: "10.0", OperatingSystemServicePack: null, LastLogonDate: psDate(name === "LKS-PRT-01" ? 45 : 0), Enabled: true, IPv4Address: `10.40.1.${10 + computers.length % 40}`, DistinguishedName: `CN=${name},${ouDn("Servers")}`, WhenCreated: psDate(1200), WhenChanged: psDate(2), Description: desc, Location: "Server room", ManagedBy: null, ServicePrincipalNames: [`HOST/${name}`, `TERMSRV/${name}`] });
}

// ── helpers ────────────────────────────────────────────────────────────────
const json = (value: unknown) => JSON.stringify(value);
const lower = (v: unknown) => String(v ?? "").toLowerCase();
const inScopes = (dn: string, scopes?: unknown) => !Array.isArray(scopes) || scopes.length === 0 || scopes.some((s) => lower(dn).endsWith(lower(s)));
const listRow = (row: Row, fields: string[]) => Object.fromEntries(fields.map((f) => [f, row[f] ?? null]));
const memberOf = (dn: string) => groups.filter((g) => g.members.includes(dn)).map((g) => g.DistinguishedName);
const groupRow = (g: Group) => ({ Name: g.Name, SamAccountName: g.SamAccountName, GroupCategory: g.GroupCategory, GroupScope: g.GroupScope, DistinguishedName: g.DistinguishedName });
const ok = (message: string) => json({ success: true, message });

function page(rows: Row[], args: Record<string, any>, fields: string[]) {
  const sortBy = args.sortBy ?? args.sort_by ?? "Name";
  const desc = lower(args.sortDir ?? args.sort_dir) === "desc";
  const sorted = [...rows].sort((a, b) => {
    const x = a[sortBy], y = b[sortBy];
    const cmp = typeof x === "number" && typeof y === "number" ? x - y : lower(x).localeCompare(lower(y));
    return desc ? -cmp : cmp;
  });
  const size = Number(args.pageSize ?? args.page_size ?? 100) || 100;
  const pageNo = Math.max(1, Number(args.page ?? 1) || 1);
  const all = args.fetchAll ?? args.fetch_all;
  const items = (all ? sorted : sorted.slice((pageNo - 1) * size, pageNo * size)).map((r) => listRow(r, fields));
  return json({ items, total: rows.length, page: pageNo, page_size: size, page_count: Math.ceil(rows.length / size) });
}

const matches = (row: Row, search: unknown, keys: string[]) => !search || keys.some((k) => lower(row[k]).includes(lower(search)));
function daysSince(d: string | null) {
  return d ? (NOW - Number(/\d+/.exec(d)?.[0])) / DAY : Infinity;
}

const USER_FIELDS = ["Name", "SamAccountName", "DisplayName", "EmailAddress", "Department", "Title", "Enabled", "LockedOut", "LastLogonDate", "WhenCreated", "DistinguishedName", "Description", "EmployeeNumber"];
const COMPUTER_FIELDS = ["Name", "OperatingSystem", "OperatingSystemVersion", "LastLogonDate", "Enabled", "DistinguishedName", "WhenCreated", "Description", "DNSHostName", "Location"];
const GROUP_FIELDS = ["Name", "SamAccountName", "GroupCategory", "GroupScope", "Description", "WhenCreated", "ManagedBy", "DistinguishedName", "MemberCount"];
const withCount = (g: Group) => ({ ...g, MemberCount: g.members.length });

function report(type: string, scopes: unknown) {
  const u = users.filter((x) => inScopes(x.DistinguishedName, scopes));
  const c = computers.filter((x) => inScopes(x.DistinguishedName, scopes));
  const userCols = (rows: Row[], extra: string) => rows.map((r) => listRow(r, ["Name", "SamAccountName", "DisplayName", "EmailAddress", extra, "DistinguishedName"]));
  const privileged = new Set([...domainAdmins.members, ...helpdesk.members]);
  switch (type) {
    case "locked_accounts": return userCols(u.filter((x) => x.LockedOut), "LastLogonDate");
    case "disabled_accounts": return userCols(u.filter((x) => !x.Enabled), "WhenChanged");
    case "inactive_users": return userCols(u.filter((x) => x.Enabled && daysSince(x.LastLogonDate) > 90 && x.LastLogonDate), "LastLogonDate");
    case "expiring_passwords":
      return u
        .filter((x) => x.Enabled && !x.PasswordNeverExpires && daysSince(x.PasswordLastSet) > 76)
        .sort((a, b) => String(a.PasswordExpiryDate).localeCompare(String(b.PasswordExpiryDate)))
        .map((r) => ({ ...listRow(r, ["Name", "SamAccountName", "DisplayName", "EmailAddress", "PasswordLastSet"]), ExpiryDate: r.PasswordExpiryDate, DistinguishedName: r.DistinguishedName }));
    case "never_logged_in": return userCols(u.filter((x) => !x.LastLogonDate), "WhenCreated");
    case "no_email": return u.filter((x) => !x.EmailAddress).map((r) => listRow(r, ["Name", "SamAccountName", "DisplayName", "Department", "DistinguishedName"]));
    case "password_never_expires": return userCols(u.filter((x) => x.PasswordNeverExpires), "PasswordLastSet");
    case "privileged_accounts":
    case "admincount_accounts": return userCols(u.filter((x) => privileged.has(x.DistinguishedName)), "LastLogonDate");
    case "stale_privileged_accounts": return [];
    case "service_accounts":
    case "spn_accounts": return userCols(u.filter((x) => !x.Department), "LastLogonDate");
    case "old_password_active_users": return userCols(u.filter((x) => x.Enabled && daysSince(x.PasswordLastSet) > 80), "PasswordLastSet");
    case "disabled_accounts_in_groups": return userCols(u.filter((x) => !x.Enabled && memberOf(x.DistinguishedName).length > 0), "WhenChanged");
    case "computer_os_breakdown": return osBreakdown(c);
    case "computers_not_reporting": return c.filter((x) => daysSince(x.LastLogonDate) > 30).map((r) => listRow(r, ["Name", "OperatingSystem", "LastLogonDate", "IPv4Address", "DistinguishedName"]));
    case "outdated_operating_systems": return c.filter((x) => /2012|Windows 10/.test(x.OperatingSystem)).map((r) => listRow(r, ["Name", "OperatingSystem", "OperatingSystemVersion", "LastLogonDate", "DistinguishedName"]));
    case "empty_groups": return groups.filter((g) => g.members.length === 0).map((g) => listRow(g, ["Name", "SamAccountName", "GroupCategory", "GroupScope", "Description", "DistinguishedName"]));
    case "large_groups": return groups.filter((g) => g.members.length >= 25).map((g) => ({ ...listRow(g, ["Name", "SamAccountName", "GroupCategory", "GroupScope", "Description", "DistinguishedName"]), MemberCount: g.members.length }));
    default: return [];
  }
}

function folderCounts(rows: Row[]) {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const dn = r.DistinguishedName.slice(r.DistinguishedName.indexOf(",") + 1);
    counts.set(dn, (counts.get(dn) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([dn, count]) => ({ dn, users: count }));
}

function osBreakdown(rows: Row[]) {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.OperatingSystem || "Unknown", (counts.get(r.OperatingSystem || "Unknown") ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([os, Count]) => ({ os, Count }));
}

function ouTree() {
  const out: Row[] = [];
  for (const [name, children] of Object.entries(OUS)) {
    out.push({ dn: ouDn(name), name, canonical: `${DOMAIN}/${name}` });
    for (const child of children) out.push({ dn: ouDn(child, name), name: child, canonical: `${DOMAIN}/${name}/${child}` });
  }
  return out;
}

function ouContents(base: string) {
  const oneLevel = (dn: string) => lower(dn.slice(dn.indexOf(",") + 1)) === lower(base);
  return [
    ...users.filter((u) => oneLevel(u.DistinguishedName)).map((u) => ({ name: u.DisplayName, sam: u.SamAccountName, type: "user", enabled: u.Enabled, locked: u.LockedOut, description: u.Description, dn: u.DistinguishedName })),
    ...computers.filter((c) => oneLevel(c.DistinguishedName)).map((c) => ({ name: c.Name, sam: `${c.Name}$`, type: "computer", enabled: c.Enabled, locked: false, description: c.Description, dn: c.DistinguishedName })),
    ...groups.filter((g) => oneLevel(g.DistinguishedName)).map((g) => ({ name: g.Name, sam: g.SamAccountName, type: "group", enabled: null, locked: false, description: g.Description, dn: g.DistinguishedName })),
  ];
}

const findUser = (sam: unknown) => users.find((u) => lower(u.SamAccountName) === lower(sam));
const findComputer = (name: unknown) => computers.find((c) => lower(c.Name) === lower(String(name).replace(/\$$/, "")));
const findGroup = (name: unknown) => groups.find((g) => lower(g.Name) === lower(name) || lower(g.SamAccountName) === lower(name));

export async function demo<T>(cmd: string, args: Record<string, any> = {}): Promise<T> {
  await new Promise((r) => setTimeout(r, 120));
  const scopes = args.ouScopes ?? args.ou_scopes;
  if (cmd === "refresh_directory") return true as T;
  const gone = ((scopes ?? []) as string[]).find((dn) => !ouTree().some((ou) => lower(ou.dn) === lower(dn)));
  if (gone) throw `${gone} is not in Active Directory anymore. Remove it in Settings, under Folders to show.`;
  const result = ((): string => {
    switch (cmd) {
      case "test_connection":
        return json({ Name: "LAKESIDE", Forest: DOMAIN, DNSRoot: DOMAIN, InfrastructureMaster: `lks-dc-01.${DOMAIN}`, DomainController: (args.serverOverride as string) || `lks-dc-01.${DOMAIN}`, ConnectedAs: "LAKESIDE\\it.admin" });
      case "get_dashboard_stats": {
        const u = users.filter((x) => inScopes(x.DistinguishedName, scopes));
        const enabled = u.filter((x) => x.Enabled);
        return json({
          total_users: u.length,
          enabled_users: enabled.length,
          disabled_users: u.length - enabled.length,
          locked_users: u.filter((x) => x.LockedOut).length,
          locked_accounts: u.filter((x) => x.LockedOut).sort((a, b) => daysSince(a.AccountLockoutTime) - daysSince(b.AccountLockoutTime)).map((x) => listRow(x, ["Name", "SamAccountName", "DisplayName", "Department", "AccountLockoutTime", "LastLogonDate", "DistinguishedName"])),
          folders: folderCounts(u),
          expired_passwords: enabled.filter((x) => x.PasswordExpired).length,
          expiring_passwords: enabled.filter((x) => !x.PasswordNeverExpires && daysSince(x.PasswordLastSet) > 76).length,
          inactive_users: enabled.filter((x) => x.LastLogonDate && daysSince(x.LastLogonDate) > 90).length,
          never_logged_in: enabled.filter((x) => !x.LastLogonDate).length,
          password_never_expires: enabled.filter((x) => x.PasswordNeverExpires).length,
          total_computers: computers.filter((x) => inScopes(x.DistinguishedName, scopes)).length,
          total_groups: groups.filter((x) => inScopes(x.DistinguishedName, scopes)).length,
        });
      }
      case "get_computer_os_breakdown":
        return json(osBreakdown(computers.filter((x) => inScopes(x.DistinguishedName, scopes))));
      case "get_users": {
        const f = lower(args.filter);
        const rows = users.filter((u) => inScopes(u.DistinguishedName, scopes) && matches(u, args.search, ["Name", "SamAccountName", "DisplayName", "EmailAddress", "Department", "Title", "EmployeeNumber"]) && (f === "enabled" ? u.Enabled : f === "disabled" ? !u.Enabled : f === "locked" ? u.LockedOut : true));
        return page(rows, args, USER_FIELDS);
      }
      case "get_user_detail": {
        const u = findUser(args.samAccountName ?? args.sam_account_name);
        if (!u) throw `Cannot find an object with identity: '${args.samAccountName}'`;
        return json({ user: { ...u, Manager: u.Department ? users.find((m) => m.Department === u.Department && /Manager|Lead/.test(m.Title))?.DistinguishedName ?? null : null, MemberOf: memberOf(u.DistinguishedName) }, groups: [] });
      }
      case "get_user_groups": {
        const u = findUser(args.samAccountName ?? args.sam_account_name);
        return json(u ? groups.filter((g) => g.members.includes(u.DistinguishedName)).map(groupRow) : []);
      }
      case "get_computers":
        return page(
          computers.filter((c) => inScopes(c.DistinguishedName, scopes) && matches(c, args.search, ["Name", "DNSHostName", "OperatingSystem", "IPv4Address", "Description"])),
          args,
          args.fetchAll || args.sortBy === "IPv4Address" ? [...COMPUTER_FIELDS, "IPv4Address"] : COMPUTER_FIELDS
        );
      case "get_computer_addresses":
        return json(Object.fromEntries((args.names as string[]).map((name) => [name, computers.find((c) => c.DNSHostName === name)?.IPv4Address ?? null])));
      case "directory_pulse":
        return json({ read_at: NOW, version: 1 });
      case "get_computer_detail": {
        const c = findComputer(args.computerName ?? args.computer_name);
        if (!c) throw `Cannot find an object with identity: '${args.computerName}'`;
        return json({ computer: { ...c, MemberOf: memberOf(c.DistinguishedName) } });
      }
      case "get_computer_groups": {
        const c = findComputer(args.computerName ?? args.computer_name);
        return json(c ? groups.filter((g) => g.members.includes(c.DistinguishedName)).map(groupRow) : []);
      }
      case "get_groups":
        return page(groups.filter((g) => inScopes(g.DistinguishedName, scopes) && matches(g, args.search, ["Name", "Description"])).map(withCount), args, GROUP_FIELDS);
      case "get_group_member_counts": {
        const dns: string[] = args.groupDns ?? args.group_dns ?? [];
        return json(dns.map((dn) => ({ DistinguishedName: dn, MemberCount: groups.find((g) => g.DistinguishedName === dn)?.members.length ?? 0 })));
      }
      case "get_group_members": {
        const g = findGroup(args.groupName);
        const rows = (g?.members ?? []).map((dn) => {
          const u = users.find((x) => x.DistinguishedName === dn);
          if (u) return { Name: u.Name, SamAccountName: u.SamAccountName, ObjectClass: "user", DistinguishedName: dn, Description: u.Title };
          const c = computers.find((x) => x.DistinguishedName === dn);
          return { Name: c?.Name ?? dn, SamAccountName: c ? `${c.Name}$` : null, ObjectClass: "computer", DistinguishedName: dn, Description: c?.Description ?? null };
        });
        return json(rows);
      }
      case "get_ou_tree":
        return json(ouTree());
      case "get_ou_contents":
        return json(ouContents(String(args.ouDn ?? "")));
      case "run_report":
        return json(report(String(args.reportType ?? ""), scopes));
      case "unlock_user": {
        const u = findUser(args.samAccountName);
        if (u) Object.assign(u, { LockedOut: false, AccountLockoutTime: null });
        return ok("Account unlocked");
      }
      case "toggle_user": {
        const u = findUser(args.samAccountName);
        if (u) u.Enabled = !!args.enable;
        return ok(`Account ${args.enable ? "enabled" : "disabled"} successfully`);
      }
      case "toggle_computer": {
        const c = findComputer(args.computerName);
        if (c) c.Enabled = !!args.enable;
        return ok(`Computer ${args.enable ? "enabled" : "disabled"} successfully`);
      }
      case "add_group_member": {
        const g = findGroup(args.groupName), u = findUser(args.memberSam) ?? findComputer(args.memberSam);
        if (!u) throw `Cannot find an object with identity: '${args.memberSam}'`;
        if (g && !g.members.includes(u.DistinguishedName)) g.members.push(u.DistinguishedName);
        return ok("Member added successfully");
      }
      case "remove_group_member": {
        const g = findGroup(args.groupName), u = findUser(args.memberSam) ?? findComputer(args.memberSam);
        if (g && u) g.members = g.members.filter((m) => m !== u.DistinguishedName);
        return ok("Member removed successfully");
      }
      case "reset_user_password": return ok("Password reset successfully");
      case "create_user":
        addUser(args.firstName, args.lastName, null, { ou: args.ouPath, Title: args.title, lastLogon: null, created: 0 });
        return ok("User created successfully");
      case "update_user": return ok("User updated successfully");
      case "move_user": {
        const x = findUser(args.samAccountName);
        if (x) {
          const from = x.DistinguishedName;
          x.DistinguishedName = `CN=${x.Name},${args.targetOu}`;
          for (const g of groups) g.members = g.members.map((m) => (m === from ? x.DistinguishedName : m));
        }
        return ok("Moved successfully");
      }
      case "move_computer": {
        const x = findComputer(args.computerName);
        if (x) {
          const from = x.DistinguishedName;
          x.DistinguishedName = `CN=${x.Name},${args.targetOu}`;
          for (const g of groups) g.members = g.members.map((m) => (m === from ? x.DistinguishedName : m));
        }
        return ok("Moved successfully");
      }
      case "create_group":
        addGroup(args.name, args.description ?? "", args.groupScope, args.groupCategory).DistinguishedName = `CN=${args.name},${args.ouPath}`;
        return ok("Group created successfully");
      default:
        throw `The demo directory does not handle '${cmd}'.`;
    }
  })();
  return result as T;
}
