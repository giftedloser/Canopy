//! What Canopy keeps about each person, computer and group, and how it is
//! read from AD. Times are milliseconds since 1970.

use serde_json::{json, Value};

use super::ldap::Row;
use super::text::fold;

pub const PEOPLE_FILTER: &str = "(&(objectCategory=person)(objectClass=user))";
pub const COMPUTER_FILTER: &str = "(objectCategory=computer)";
pub const GROUP_FILTER: &str = "(objectCategory=group)";

pub const DISABLED: i64 = 0x2;
const NEVER_EXPIRES: i64 = 0x1_0000;
const LOCKED_OUT: i64 = 0x10;

/// Windows counts 100 ns steps from 1601. Zero and values past the last date
/// .NET knows both mean there is no date.
pub fn from_file_time(value: Option<i64>) -> Option<i64> {
    const LAST_DATE: i64 = 2_650_467_743_999_999_999;
    value
        .filter(|v| (1..=LAST_DATE).contains(v))
        .map(|v| v / 10_000 - 11_644_473_600_000)
}

/// Reads `20260131174500.0Z`.
pub fn from_ldap_time(text: &str) -> Option<i64> {
    let part = |from: usize, to: usize| text.get(from..to)?.parse::<i64>().ok();
    let (year, month, day) = (part(0, 4)?, part(4, 6)?, part(6, 8)?);
    let (hour, minute, second) = (part(8, 10)?, part(10, 12)?, part(12, 14)?);
    // Days since 1970, counting years from March so a leap day comes last.
    let shifted = if month <= 2 { year - 1 } else { year };
    let era = shifted.div_euclid(400);
    let year_of_era = shifted.rem_euclid(400);
    let day_of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    let days = era * 146_097 + day_of_era - 719_468;
    Some((((days * 24 + hour) * 60 + minute) * 60 + second) * 1000)
}

/// The form Windows PowerShell writes dates in, which the screens read.
pub fn date(value: Option<i64>) -> Value {
    value.map_or(Value::Null, |ms| json!(format!("/Date({ms})/")))
}

/// The folder an object is in: everything after the first comma that is not
/// part of its name.
pub fn folder(dn: &str) -> &str {
    let mut escaped = false;
    for (i, c) in dn.char_indices() {
        match c {
            _ if escaped => escaped = false,
            '\\' => escaped = true,
            ',' => return &dn[i + 1..],
            _ => {}
        }
    }
    ""
}

fn joined(fields: &[Option<&str>]) -> String {
    fold(
        &fields
            .iter()
            .flatten()
            .copied()
            .collect::<Vec<_>>()
            .join("\n"),
    )
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Person {
    pub name: String,
    pub sam: String,
    pub display_name: Option<String>,
    pub mail: Option<String>,
    pub department: Option<String>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub employee_number: Option<String>,
    pub dn: String,
    pub enabled: bool,
    pub locked: bool,
    pub password_never_expires: bool,
    pub last_logon: Option<i64>,
    pub created: Option<i64>,
    pub changed: Option<i64>,
    pub password_set: Option<i64>,
    pub password_expiry: Option<i64>,
    pub locked_at: Option<i64>,
    /// Folded text the quick search and the pickers look in.
    pub lookup: String,
    /// Folded text the Users page looks in on top of `lookup`.
    pub search: String,
    pub dn_folded: String,
}

pub const PERSON_ATTRIBUTES: &[&str] = &[
    "name",
    "sAMAccountName",
    "displayName",
    "userPrincipalName",
    "mail",
    "department",
    "title",
    "description",
    "employeeNumber",
    "distinguishedName",
    "userAccountControl",
    "msDS-User-Account-Control-Computed",
    "lockoutTime",
    "lastLogonTimestamp",
    "whenCreated",
    "whenChanged",
    "pwdLastSet",
    "msDS-UserPasswordExpiryTimeComputed",
];

impl Person {
    pub fn read(row: &Row<'_>) -> Self {
        let flags = row.number("userAccountControl").unwrap_or(0);
        let computed = row
            .number("msDS-User-Account-Control-Computed")
            .unwrap_or(0);
        let upn = row.text("userPrincipalName");
        Self {
            name: row.text("name").unwrap_or_default(),
            sam: row.text("sAMAccountName").unwrap_or_default(),
            display_name: row.text("displayName"),
            mail: row.text("mail"),
            department: row.text("department"),
            title: row.text("title"),
            description: row.text("description"),
            employee_number: row.text("employeeNumber"),
            dn: row.text("distinguishedName").unwrap_or_default(),
            enabled: flags & DISABLED == 0,
            locked: computed & LOCKED_OUT != 0,
            password_never_expires: flags & NEVER_EXPIRES != 0,
            last_logon: from_file_time(row.number("lastLogonTimestamp")),
            created: row.text("whenCreated").and_then(|t| from_ldap_time(&t)),
            changed: row.text("whenChanged").and_then(|t| from_ldap_time(&t)),
            password_set: from_file_time(row.number("pwdLastSet")),
            password_expiry: from_file_time(row.number("msDS-UserPasswordExpiryTimeComputed")),
            locked_at: from_file_time(row.number("lockoutTime")),
            ..Self::default()
        }
        .indexed(upn.as_deref())
    }

    pub fn indexed(mut self, upn: Option<&str>) -> Self {
        self.lookup = joined(&[
            Some(&self.name),
            self.display_name.as_deref(),
            Some(&self.sam),
            upn,
            self.employee_number.as_deref(),
        ]);
        self.search = joined(&[self.mail.as_deref(), self.description.as_deref()]);
        self.dn_folded = fold(&self.dn);
        self
    }

    pub fn shown_name(&self) -> &str {
        self.display_name.as_deref().unwrap_or(&self.name)
    }

    pub fn list_row(&self) -> Value {
        json!({
            "Name": self.name,
            "SamAccountName": self.sam,
            "DisplayName": self.display_name,
            "EmailAddress": self.mail,
            "Department": self.department,
            "Title": self.title,
            "Enabled": self.enabled,
            "LockedOut": self.locked,
            "LastLogonDate": date(self.last_logon),
            "WhenCreated": date(self.created),
            "DistinguishedName": self.dn,
            "Description": self.description,
            "EmployeeNumber": self.employee_number,
        })
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Computer {
    pub name: String,
    pub sam: String,
    pub dns_name: Option<String>,
    pub system: Option<String>,
    pub system_version: Option<String>,
    pub description: Option<String>,
    pub location: Option<String>,
    pub dn: String,
    pub enabled: bool,
    pub last_logon: Option<i64>,
    pub created: Option<i64>,
    pub lookup: String,
    pub search: String,
    pub dn_folded: String,
}

pub const COMPUTER_ATTRIBUTES: &[&str] = &[
    "name",
    "sAMAccountName",
    "dNSHostName",
    "operatingSystem",
    "operatingSystemVersion",
    "description",
    "location",
    "distinguishedName",
    "userAccountControl",
    "lastLogonTimestamp",
    "whenCreated",
];

impl Computer {
    pub fn read(row: &Row<'_>) -> Self {
        Self {
            name: row.text("name").unwrap_or_default(),
            sam: row.text("sAMAccountName").unwrap_or_default(),
            dns_name: row.text("dNSHostName"),
            system: row.text("operatingSystem"),
            system_version: row.text("operatingSystemVersion"),
            description: row.text("description"),
            location: row.text("location"),
            dn: row.text("distinguishedName").unwrap_or_default(),
            enabled: row.number("userAccountControl").unwrap_or(0) & DISABLED == 0,
            last_logon: from_file_time(row.number("lastLogonTimestamp")),
            created: row.text("whenCreated").and_then(|t| from_ldap_time(&t)),
            ..Self::default()
        }
        .indexed()
    }

    pub fn indexed(mut self) -> Self {
        self.lookup = joined(&[Some(&self.name), self.dns_name.as_deref()]);
        self.search = joined(&[self.description.as_deref(), self.system.as_deref()]);
        self.dn_folded = fold(&self.dn);
        self
    }

    /// The row without its IP address, which AD does not hold.
    pub fn list_row(&self) -> Value {
        json!({
            "Name": self.name,
            "OperatingSystem": self.system,
            "OperatingSystemVersion": self.system_version,
            "LastLogonDate": date(self.last_logon),
            "Enabled": self.enabled,
            "DistinguishedName": self.dn,
            "WhenCreated": date(self.created),
            "Description": self.description,
            "DNSHostName": self.dns_name,
            "Location": self.location,
        })
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Group {
    pub name: String,
    pub sam: String,
    pub description: Option<String>,
    pub managed_by: Option<String>,
    pub dn: String,
    pub kind: i64,
    pub rid: Option<u32>,
    pub created: Option<i64>,
    /// None when the members could not be counted, never zero.
    pub members: Option<usize>,
    pub lookup: String,
    pub search: String,
    pub dn_folded: String,
}

pub const GROUP_ATTRIBUTES: &[&str] = &[
    "name",
    "sAMAccountName",
    "description",
    "managedBy",
    "distinguishedName",
    "groupType",
    "objectSid",
    "whenCreated",
    "member",
];

impl Group {
    /// Also returns where to go on counting when AD sent only some members.
    pub fn read(row: &Row<'_>) -> (Self, Option<usize>) {
        let members = row.count("member");
        let group = Self {
            name: row.text("name").unwrap_or_default(),
            sam: row.text("sAMAccountName").unwrap_or_default(),
            description: row.text("description"),
            managed_by: row.text("managedBy"),
            dn: row.text("distinguishedName").unwrap_or_default(),
            kind: row.number("groupType").unwrap_or(0),
            rid: row.rid("objectSid"),
            created: row.text("whenCreated").and_then(|t| from_ldap_time(&t)),
            members: Some(members.seen),
            ..Self::default()
        }
        .indexed();
        (group, members.more)
    }

    pub fn indexed(mut self) -> Self {
        self.lookup = joined(&[Some(&self.name), Some(&self.sam)]);
        self.search = joined(&[self.description.as_deref()]);
        self.dn_folded = fold(&self.dn);
        self
    }

    pub fn category(&self) -> &'static str {
        // The top bit of the 32-bit value marks a security group.
        if self.kind as i32 & i32::MIN != 0 {
            "Security"
        } else {
            "Distribution"
        }
    }

    pub fn scope(&self) -> &'static str {
        if self.kind & 0x8 != 0 {
            "Universal"
        } else if self.kind & 0x4 != 0 {
            "DomainLocal"
        } else {
            "Global"
        }
    }

    pub fn list_row(&self) -> Value {
        json!({
            "Name": self.name,
            "SamAccountName": self.sam,
            "GroupCategory": self.category(),
            "GroupScope": self.scope(),
            "Description": self.description,
            "WhenCreated": date(self.created),
            "ManagedBy": self.managed_by,
            "DistinguishedName": self.dn,
            "MemberCount": self.members,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_both_kinds_of_time() {
        assert_eq!(from_ldap_time("19700101000000.0Z"), Some(0));
        assert_eq!(from_ldap_time("20240229123456.0Z"), Some(1_709_210_096_000));
        assert_eq!(from_ldap_time("nonsense"), None);
        assert_eq!(
            from_file_time(Some(133_536_836_960_000_000)),
            Some(1_709_210_096_000)
        );
        for none in [None, Some(0), Some(i64::MAX)] {
            assert_eq!(from_file_time(none), None);
        }
    }

    #[test]
    fn a_comma_in_a_name_is_not_the_folder() {
        assert_eq!(
            folder("CN=Alder\\, Avery,OU=Sales,DC=lakeside,DC=example"),
            "OU=Sales,DC=lakeside,DC=example"
        );
        assert_eq!(folder("DC=example"), "");
    }

    #[test]
    fn group_types_read_as_words() {
        let group = |kind| Group {
            kind,
            ..Group::default()
        };
        assert_eq!(group(-2147483646).category(), "Security");
        assert_eq!(group(-2147483646).scope(), "Global");
        assert_eq!(group(-2147483644).scope(), "DomainLocal");
        assert_eq!(group(8).category(), "Distribution");
        assert_eq!(group(8).scope(), "Universal");
    }
}
