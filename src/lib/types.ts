export interface AdUser {
  Name: string;
  SamAccountName: string;
  DisplayName?: string | null;
  Department?: string | null;
  Title?: string | null;
  Description?: string | null;
  Enabled?: boolean;
  LockedOut?: boolean;
  LastLogonDate?: string | null;
  WhenCreated?: string | null;
  DistinguishedName?: string;
  [key: string]: unknown;
}

export interface AdComputer {
  Name: string;
  OperatingSystem?: string | null;
  OperatingSystemVersion?: string | null;
  LastLogonDate?: string | null;
  Enabled?: boolean;
  IPv4Address?: string | null;
  Description?: string | null;
  DistinguishedName?: string;
  WhenCreated?: string | null;
  [key: string]: unknown;
}

export interface AdGroup {
  Name: string;
  SamAccountName?: string | null;
  GroupCategory?: string | null;
  GroupScope?: string | null;
  Description?: string | null;
  MemberCount?: number | null;
  DistinguishedName?: string;
  WhenCreated?: string | null;
  ManagedBy?: string | null;
  [key: string]: unknown;
}

export interface GroupMember {
  Name: string;
  SamAccountName?: string | null;
  ObjectClass?: string;
  DistinguishedName?: string;
}

export interface LockedAccount {
  Name: string;
  SamAccountName: string;
  DisplayName?: string | null;
  Department?: string | null;
  AccountLockoutTime?: string | null;
  DistinguishedName: string;
}

export interface FolderCount {
  dn: string;
  users: number;
}

/** A null count is one that could not be read. */
export interface DashboardStats {
  total_users: number;
  enabled_users: number;
  disabled_users: number;
  locked_users: number;
  total_computers: number | null;
  total_groups: number | null;
  expiring_passwords: number;
  expired_passwords: number;
  inactive_users: number;
  never_logged_in: number;
  password_never_expires: number;
  locked_accounts: LockedAccount[];
  folders: FolderCount[];
}

export interface FolderItem {
  name: string;
  sam: string;
  type: "user" | "computer" | "group";
  enabled: boolean | null;
  locked?: boolean;
  description?: string | null;
  dn?: string;
}

export const userName = (user: Pick<AdUser, "Name" | "SamAccountName" | "DisplayName">) =>
  user.DisplayName || user.Name || user.SamAccountName;
