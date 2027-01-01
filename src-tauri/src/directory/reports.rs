//! The deeper reports. What the copy in memory holds is answered from there.
//! Service names, delegation, SID history and memberships are not kept, so
//! those reports ask AD. They take nothing from the copy: an account or group
//! that was added or moved since would be left out without a word.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{json, Value};

use super::answers::{self, Folders, DAY};
use super::ldap::{escape, Ldap, Row, Scope};
use super::model::*;
use super::snapshot::Snapshot;
use super::text::{fold, sort_key};

/// Any report, or None when PowerShell has to run it.
pub fn run(copy: &Snapshot, id: &str, folders: &Folders, now: i64) -> Option<Value> {
    answers::report(copy, id, folders, now).or_else(|| deeper(copy, id, folders, now).ok()?)
}

fn deeper(copy: &Snapshot, id: &str, folders: &Folders, now: i64) -> Result<Option<Value>, String> {
    let ask = || Live::open(copy, folders);
    Ok(Some(match id {
        "old_password_active_users" => old_passwords(copy, folders, now),
        "computers_not_reporting" => unseen_computers(copy, folders, now),
        "outdated_operating_systems" => past_support(copy, folders, now),
        "privileged_accounts" => privileged(&ask()?.privileged()?, None),
        "stale_privileged_accounts" => privileged(&ask()?.privileged()?, Some(now)),
        "service_accounts" => service_accounts(&ask()?.people("", &SERVICE_DETAILS)?, now),
        "spn_accounts" => {
            spn_accounts(&ask()?.people("(servicePrincipalName=*)", &SERVICE_DETAILS)?)
        }
        "delegation_enabled" => delegation(&ask()?.delegating()?),
        "sidhistory_present" => sid_history(&ask()?.accounts("(sIDHistory=*)", &["sIDHistory"])?),
        "admincount_accounts" => protected(&ask()?.accounts("(adminCount=1)", &[])?),
        "disabled_accounts_in_groups" => {
            let disabled = "(userAccountControl:1.2.840.113556.1.4.803:=2)";
            let live = ask()?;
            let people = live.people(disabled, &["memberOf", "primaryGroupID"])?;
            in_groups(&live.groups()?, &people)
        }
        "group_nesting_depth" => nesting(&ask()?.groups()?, folders),
        _ => return Ok(None),
    }))
}

// Bits of userAccountControl.
const MAY_DELEGATE_ANYWHERE: i64 = 0x8_0000;
const MAY_SWITCH_PROTOCOL: i64 = 0x100_0000;

const SERVICE_DETAILS: [&str; 2] = ["servicePrincipalName", "msDS-SupportedEncryptionTypes"];

/// What a report needs on top of the lists. Only what was asked for is set.
#[derive(Clone, Debug, Default)]
struct Details {
    service_names: Vec<String>,
    encryption: Option<i64>,
    may_delegate_to: Vec<String>,
    delegates_anywhere: bool,
    switches_protocol: bool,
    old_sids: Vec<String>,
    member_of: Vec<String>,
    main_group: Option<u32>,
}

impl Details {
    fn read(row: &Row<'_>) -> Result<Self, String> {
        let flags = row.number("userAccountControl").unwrap_or(0);
        Ok(Self {
            service_names: row.texts("servicePrincipalName")?,
            encryption: row.number("msDS-SupportedEncryptionTypes"),
            may_delegate_to: row.texts("msDS-AllowedToDelegateTo")?,
            delegates_anywhere: flags & MAY_DELEGATE_ANYWHERE != 0,
            switches_protocol: flags & MAY_SWITCH_PROTOCOL != 0,
            old_sids: row.sids("sIDHistory"),
            member_of: row.texts("memberOf")?.iter().map(|dn| fold(dn)).collect(),
            main_group: row
                .number("primaryGroupID")
                .and_then(|id| u32::try_from(id).ok()),
        })
    }
}

/// A person, computer or group in the reports that cover all three.
#[derive(Clone, Debug, Default)]
struct Account {
    kind: &'static str,
    name: String,
    sam: String,
    dn: String,
    enabled: bool,
    group: Group,
    details: Details,
}

type PersonDetails = (Person, Details);
/// Every group, with the folded DNs of the groups it is in.
type Groups = Vec<(Group, Vec<String>)>;

struct Live<'a> {
    ldap: Ldap,
    copy: &'a Snapshot,
    folders: &'a Folders,
}

impl<'a> Live<'a> {
    fn open(copy: &'a Snapshot, folders: &'a Folders) -> Result<Self, String> {
        let ldap = Ldap::open(&copy.server)?;
        // Fails on a folder that is gone. Its report would only look empty.
        for folder in &folders.names {
            ldap.read(folder, &["distinguishedName"])?;
        }
        Ok(Self {
            ldap,
            copy,
            folders,
        })
    }

    /// Reads every match. One that can not be read in full fails the report,
    /// because a short answer would look like a clean one.
    fn search<T>(
        &self,
        filter: &str,
        attributes: &[&str],
        read: impl Fn(&Row<'_>) -> Result<T, String>,
    ) -> Result<Vec<T>, String> {
        let mut found = Vec::new();
        self.ldap
            .search(&self.copy.base, Scope::Subtree, filter, attributes, |row| {
                found.push(read(&row));
            })?;
        found.into_iter().collect()
    }

    fn people(&self, condition: &str, more: &[&str]) -> Result<Vec<PersonDetails>, String> {
        let attributes = [PERSON_ATTRIBUTES, more].concat();
        let filter = format!("(&{PEOPLE_FILTER}{condition})");
        let mut found = self.search(&filter, &attributes, |row| {
            Ok((Person::read(row), Details::read(row)?))
        })?;
        found.retain(|(p, _)| self.folders.hold(&p.dn_folded));
        Ok(found)
    }

    fn accounts_of(
        &self,
        kind: &'static str,
        filter: &str,
        condition: &str,
        more: &[&str],
    ) -> Result<Vec<Account>, String> {
        let base = [
            "name",
            "sAMAccountName",
            "distinguishedName",
            "userAccountControl",
            "groupType",
        ];
        let filter = format!("(&{filter}{condition})");
        let mut found = self.search(&filter, &[&base, more].concat(), |row| {
            Ok(Account {
                kind,
                name: row.text("name").unwrap_or_default(),
                sam: row.text("sAMAccountName").unwrap_or_default(),
                dn: row.text("distinguishedName").unwrap_or_default(),
                enabled: row.number("userAccountControl").unwrap_or(0) & DISABLED == 0,
                group: Group {
                    kind: row.number("groupType").unwrap_or(0),
                    ..Group::default()
                },
                details: Details::read(row)?,
            })
        })?;
        found.retain(|a| self.folders.hold(&fold(&a.dn)));
        Ok(found)
    }

    fn accounts(&self, condition: &str, more: &[&str]) -> Result<Vec<Account>, String> {
        let mut found = self.accounts_of("User", PEOPLE_FILTER, condition, more)?;
        found.extend(self.accounts_of("Computer", COMPUTER_FILTER, condition, more)?);
        found.extend(self.accounts_of("Group", GROUP_FILTER, condition, more)?);
        Ok(found)
    }

    fn delegating(&self) -> Result<Vec<Account>, String> {
        let bit = "userAccountControl:1.2.840.113556.1.4.803:";
        let condition = format!(
            "(|({bit}={MAY_DELEGATE_ANYWHERE})({bit}={MAY_SWITCH_PROTOCOL})(msDS-AllowedToDelegateTo=*))"
        );
        let more = ["msDS-AllowedToDelegateTo"];
        let mut found = self.accounts_of("User", PEOPLE_FILTER, &condition, &more)?;
        found.extend(self.accounts_of("Computer", COMPUTER_FILTER, &condition, &more)?);
        Ok(found)
    }

    fn groups(&self) -> Result<Groups, String> {
        let attributes = [
            "name",
            "sAMAccountName",
            "distinguishedName",
            "groupType",
            "objectSid",
            "memberOf",
        ];
        self.search(GROUP_FILTER, &attributes, |row| {
            Ok((Group::read(row).0, Details::read(row)?.member_of))
        })
    }

    /// Enabled people in an admin group, directly or through other groups,
    /// with the admin groups they are in.
    fn privileged(&self) -> Result<Vec<(Person, String)>, String> {
        let groups = self.groups()?;
        let reach = admin_reach(&groups);
        let all: HashSet<&str> = reach
            .iter()
            .flat_map(|(_, groups)| groups.iter().map(String::as_str))
            .collect();
        let mut conditions = Vec::new();
        for (group, _) in &groups {
            if all.contains(group.dn_folded.as_str()) {
                conditions.push(format!("(memberOf={})", escape(&group.dn)));
                conditions.extend(group.rid.map(|rid| format!("(primaryGroupID={rid})")));
            }
        }
        let mut found: HashMap<String, PersonDetails> = HashMap::new();
        for part in conditions.chunks(100) {
            let condition = format!("(|{})", part.concat());
            for person in self.people(&condition, &["memberOf", "primaryGroupID"])? {
                found.insert(person.0.dn_folded.clone(), person);
            }
        }
        Ok(found
            .into_values()
            .filter(|(p, _)| p.enabled)
            .map(|(p, details)| {
                let names = admin_groups(&groups, &reach, &details);
                (p, names)
            })
            .collect())
    }
}

const ADMIN_GROUPS: [&str; 9] = [
    "Administrators",
    "Domain Admins",
    "Enterprise Admins",
    "Schema Admins",
    "Account Operators",
    "Server Operators",
    "Backup Operators",
    "Print Operators",
    "Group Policy Creator Owners",
];

/// For each admin group, itself and every group inside it at any depth.
fn admin_reach(groups: &Groups) -> Vec<(&'static str, HashSet<String>)> {
    let mut inside: HashMap<&str, Vec<&str>> = HashMap::new();
    for (child, parents) in groups {
        for parent in parents {
            inside.entry(parent).or_default().push(&child.dn_folded);
        }
    }
    ADMIN_GROUPS
        .iter()
        .filter_map(|name| {
            let (group, _) = groups
                .iter()
                .find(|(g, _)| g.sam.eq_ignore_ascii_case(name))?;
            let mut reached = HashSet::new();
            let mut next = vec![group.dn_folded.as_str()];
            while let Some(dn) = next.pop() {
                if reached.insert(dn.to_string()) {
                    next.extend(inside.get(dn).into_iter().flatten());
                }
            }
            Some((*name, reached))
        })
        .collect()
}

fn admin_groups(
    groups: &Groups,
    reach: &[(&'static str, HashSet<String>)],
    details: &Details,
) -> String {
    let main = main_group(groups, details).map(|g| g.dn_folded.as_str());
    let names: Vec<&str> = reach
        .iter()
        .filter(|(_, reached)| {
            details
                .member_of
                .iter()
                .map(String::as_str)
                .chain(main)
                .any(|dn| reached.contains(dn))
        })
        .map(|(name, _)| *name)
        .collect();
    names.join("; ")
}

fn main_group<'a>(groups: &'a Groups, details: &Details) -> Option<&'a Group> {
    let rid = details.main_group?;
    groups.iter().map(|(g, _)| g).find(|g| g.rid == Some(rid))
}

fn sorted<K: Ord>(mut rows: Vec<(K, Value)>) -> Value {
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    rows.into_iter().map(|(_, row)| row).collect()
}

/// Whole days, rounded the way PowerShell rounds.
fn days_since(at: i64, now: i64) -> i64 {
    ((now - at) as f64 / DAY as f64).round_ties_even() as i64
}

fn privileged(people: &[(Person, String)], unused_by: Option<i64>) -> Value {
    let rows = people.iter().filter_map(|(p, groups)| {
        let reason = match (unused_by, p.last_logon) {
            (Some(now), Some(at)) if at >= now - 90 * DAY => return None,
            (Some(_), Some(_)) => Some("No logon in 90+ days"),
            (Some(_), None) => Some("Never logged on"),
            (None, _) => None,
        };
        let mut row = json!({
            "Name": p.name,
            "SamAccountName": p.sam,
            "DisplayName": p.display_name,
            "Enabled": p.enabled,
            "LastLogonDate": date(p.last_logon),
        });
        if let Some(reason) = reason {
            row["StaleReason"] = json!(reason);
        }
        row["PrivilegedGroups"] = json!(groups);
        row["DistinguishedName"] = json!(p.dn);
        // The unused ones come oldest first, the rest by name.
        let oldest = unused_by.and(p.last_logon);
        Some(((oldest, sort_key(&p.name)), row))
    });
    sorted(rows.collect())
}

fn encryption(details: &Details) -> String {
    const NAMES: [(i64, &str); 6] = [
        (1, "DES_CBC_CRC"),
        (2, "DES_CBC_MD5"),
        (4, "RC4_HMAC"),
        (8, "AES128_HMAC"),
        (16, "AES256_HMAC"),
        (32, "FAST_SUPPORTED"),
    ];
    let Some(flags) = details.encryption else {
        return "Default".to_string();
    };
    let names: Vec<&str> = NAMES
        .iter()
        .filter(|(bit, _)| flags & bit != 0)
        .map(|(_, name)| *name)
        .collect();
    if names.is_empty() {
        flags.to_string()
    } else {
        names.join("; ")
    }
}

fn service_accounts(people: &[PersonDetails], now: i64) -> Value {
    static LOOKS_LIKE_ONE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)(^svc[-_.]|[-_.]svc$|service|sql|app|task|batch|job|runas)")
            .expect("a valid pattern")
    });
    let rows = people.iter().filter_map(|(p, details)| {
        let text = [
            &p.sam,
            &p.name,
            p.display_name.as_deref().unwrap_or_default(),
            p.description.as_deref().unwrap_or_default(),
        ]
        .join(" ");
        let mut reasons = Vec::new();
        if !details.service_names.is_empty() {
            reasons.push("SPN");
        }
        if LOOKS_LIKE_ONE.is_match(&text) {
            reasons.push("Naming Pattern");
        }
        if reasons.is_empty() {
            return None;
        }
        if p.password_never_expires {
            reasons.push("Password Never Expires");
        }
        let row = json!({
            "Name": p.name,
            "SamAccountName": p.sam,
            "DisplayName": p.display_name,
            "Enabled": p.enabled,
            "LastLogonDate": date(p.last_logon),
            "PasswordLastSet": date(p.password_set),
            "PasswordAgeDays": p.password_set.map(|at| days_since(at, now)),
            "SupportedEncryption": encryption(details),
            "SpnCount": details.service_names.len(),
            "DetectionReasons": reasons.join("; "),
            "Spns": details.service_names.join("; "),
            "DistinguishedName": p.dn,
        });
        Some((sort_key(&p.name), row))
    });
    sorted(rows.collect())
}

fn spn_accounts(people: &[PersonDetails]) -> Value {
    let rows = people.iter().map(|(p, details)| {
        let row = json!({
            "Name": p.name,
            "SamAccountName": p.sam,
            "DisplayName": p.display_name,
            "Enabled": p.enabled,
            "LastLogonDate": date(p.last_logon),
            "PasswordLastSet": date(p.password_set),
            "SupportedEncryption": encryption(details),
            "SpnCount": details.service_names.len(),
            "Spns": details.service_names.join("; "),
            "DistinguishedName": p.dn,
        });
        (sort_key(&p.name), row)
    });
    sorted(rows.collect())
}

fn delegation(accounts: &[Account]) -> Value {
    let rows = accounts.iter().map(|a| {
        let kind = if a.details.delegates_anywhere {
            "Unconstrained"
        } else if !a.details.may_delegate_to.is_empty() {
            "Constrained"
        } else {
            "Protocol Transition"
        };
        let row = json!({
            "AccountType": a.kind,
            "Name": a.name,
            "SamAccountName": a.sam,
            "DelegationType": kind,
            "ProtocolTransition": a.details.switches_protocol,
            "AllowedToDelegateTo": a.details.may_delegate_to.join("; "),
            "DistinguishedName": a.dn,
        });
        ((kind, sort_key(&a.name)), row)
    });
    sorted(rows.collect())
}

fn sid_history(accounts: &[Account]) -> Value {
    let rows = accounts.iter().map(|a| {
        let row = json!({
            "AccountType": a.kind,
            "Name": a.name,
            "SamAccountName": a.sam,
            "SidHistoryCount": a.details.old_sids.len(),
            "SidHistory": a.details.old_sids.join("; "),
            "DistinguishedName": a.dn,
        });
        ((a.kind, sort_key(&a.name)), row)
    });
    sorted(rows.collect())
}

fn protected(accounts: &[Account]) -> Value {
    let rows = accounts.iter().map(|a| {
        let mut row = json!({
            "AccountType": a.kind,
            "Name": a.name,
            "SamAccountName": a.sam,
        });
        if a.kind == "Group" {
            row["GroupCategory"] = json!(a.group.category());
            row["GroupScope"] = json!(a.group.scope());
        } else {
            row["Enabled"] = json!(a.enabled);
        }
        row["DistinguishedName"] = json!(a.dn);
        ((a.kind, sort_key(&a.name)), row)
    });
    sorted(rows.collect())
}

/// Disabled people and the security groups they are still in.
fn in_groups(groups: &Groups, people: &[PersonDetails]) -> Value {
    let by_dn: HashMap<&str, &Group> = groups
        .iter()
        .map(|(g, _)| (g.dn_folded.as_str(), g))
        .collect();
    let rows = people.iter().filter_map(|(p, details)| {
        let mut names: Vec<&str> = details
            .member_of
            .iter()
            .filter_map(|dn| by_dn.get(dn.as_str()).copied())
            .chain(main_group(groups, details))
            .filter(|g| g.category() == "Security" && !g.name.eq_ignore_ascii_case("Domain Users"))
            .map(|g| g.name.as_str())
            .collect();
        if names.is_empty() {
            return None;
        }
        names.sort_by_cached_key(|name| sort_key(name));
        let row = json!({
            "Name": p.name,
            "SamAccountName": p.sam,
            "DisplayName": p.display_name,
            "SecurityGroupCount": names.len(),
            "SecurityGroups": names.join("; "),
            "DistinguishedName": p.dn,
        });
        Some(((std::cmp::Reverse(names.len()), sort_key(&p.name)), row))
    });
    sorted(rows.collect())
}

fn old_passwords(copy: &Snapshot, folders: &Folders, now: i64) -> Value {
    let rows = copy
        .people
        .iter()
        .filter(|p| p.enabled && folders.hold(&p.dn_folded))
        .filter_map(|p| {
            let (set, seen) = (p.password_set?, p.last_logon?);
            if set > now - 180 * DAY || seen < now - 45 * DAY {
                return None;
            }
            let age = days_since(set, now);
            let row = json!({
                "Name": p.name,
                "SamAccountName": p.sam,
                "DisplayName": p.display_name,
                "LastLogonDate": date(p.last_logon),
                "PasswordLastSet": date(p.password_set),
                "PasswordAgeDays": age,
                "DistinguishedName": p.dn,
            });
            Some(((-age, sort_key(&p.name)), row))
        });
    sorted(rows.collect())
}

fn unseen_computers(copy: &Snapshot, folders: &Folders, now: i64) -> Value {
    let rows = copy
        .computers
        .iter()
        .filter(|c| c.enabled && folders.hold(&c.dn_folded))
        .filter(|c| c.last_logon.is_none_or(|at| at < now - 30 * DAY))
        .map(|c| {
            let status = if c.last_logon.is_some() {
                "No AD logon in 30+ days"
            } else {
                "Never logged on"
            };
            let row = json!({
                "Name": c.name,
                "SamAccountName": c.sam,
                "OperatingSystem": c.system,
                "LastLogonDate": date(c.last_logon),
                "Status": status,
                "DistinguishedName": c.dn,
            });
            ((c.last_logon, sort_key(&c.name)), row)
        });
    sorted(rows.collect())
}

fn past_support(copy: &Snapshot, folders: &Folders, now: i64) -> Value {
    let rows = copy
        .computers
        .iter()
        .filter(|c| c.enabled && folders.hold(&c.dn_folded))
        .filter_map(|c| {
            let system = c.system.as_deref()?;
            let risk = support_ended(system, c.system_version.as_deref().unwrap_or(""), now)?;
            let row = json!({
                "Name": c.name,
                "SamAccountName": c.sam,
                "OperatingSystem": c.system,
                "OperatingSystemVersion": c.system_version,
                "Risk": risk,
                "DistinguishedName": c.dn,
            });
            Some(((sort_key(&risk), sort_key(system), sort_key(&c.name)), row))
        });
    sorted(rows.collect())
}

/// Compiled once: a report checks every computer against these.
macro_rules! patterns {
    ($($name:ident = $pattern:literal;)*) => {
        $(static $name: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(concat!("(?i)", $pattern)).expect("a valid pattern")
        });)*
    };
}

patterns! {
    OLD_SERVER = "Windows (2000|NT)|Windows Server.? (2003|2008|2012)";
    SERVER_2016 = "Windows Server 2016";
    OLD_CLIENT = "^Windows (XP|Vista|7|8)";
    WINDOWS_10 = "^Windows 10";
    LONG_TERM = "LTS[BC]";
    IS_WINDOWS_11 = "^Windows 11";
    LTSC = "LTSC";
    BUSINESS = "Enterprise|Education";
}

/// Why a system is past support, or None when it is not. The PowerShell
/// report in `commands::reports` has the same rules, and a test holds the two
/// together: change both.
pub fn support_ended(system: &str, version: &str, now: i64) -> Option<String> {
    // Build, name, end for Home and Pro, end for Enterprise and Education.
    const WINDOWS_11: [(u32, &str, &str, &str); 5] = [
        (22000, "21H2", "20231010", "20241008"),
        (22621, "22H2", "20241008", "20251014"),
        (22631, "23H2", "20251111", "20261110"),
        (26100, "24H2", "20261013", "20271012"),
        (26200, "25H2", "20271012", "20281010"),
    ];
    const MONTHS: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let over = |day: &str| from_ldap_time(&format!("{day}000000")).is_some_and(|end| now >= end);
    if OLD_SERVER.is_match(system) || (SERVER_2016.is_match(system) && over("20270112")) {
        return Some("Unsupported Windows Server".to_string());
    }
    if OLD_CLIENT.is_match(system) {
        return Some("Unsupported Windows client".to_string());
    }
    let build = build_of(version);
    if WINDOWS_10.is_match(system) {
        // Long-term releases from 2019 on are still supported.
        let supported = LONG_TERM.is_match(system) && build >= 17763;
        return (!supported && over("20251014"))
            .then(|| "Windows 10, support ended Oct 2025".to_string());
    }
    if IS_WINDOWS_11.is_match(system) && !LTSC.is_match(system) {
        if build == 0 {
            return Some("Windows 11, version unknown".to_string());
        }
        let (_, name, home, business) = WINDOWS_11.iter().find(|known| known.0 == build)?;
        let end = if BUSINESS.is_match(system) {
            business
        } else {
            home
        };
        let month = MONTHS[end[4..6].parse::<usize>().ok()? - 1];
        return over(end)
            .then(|| format!("Windows 11 {name}, support ended {month} {}", &end[..4]));
    }
    None
}

/// AD writes the version as `10.0 (19045)`. Other tools write `10.0.19045`.
fn build_of(version: &str) -> u32 {
    static BUILD: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\((\d+)\)|^\d+\.\d+\.(\d+)").expect("a valid pattern"));
    BUILD
        .captures(version)
        .and_then(|found| found.get(1).or_else(|| found.get(2)))
        .and_then(|build| build.as_str().parse().ok())
        .unwrap_or(0)
}

/// Groups that hold other groups, deepest first. Only groups in scope count.
fn nesting(all: &Groups, folders: &Folders) -> Value {
    // In a fixed order, so groups in a loop get the same depth every time.
    let groups: BTreeMap<&str, (&Group, &Vec<String>)> = all
        .iter()
        .filter(|(g, _)| folders.hold(&g.dn_folded))
        .map(|(g, parents)| (g.dn_folded.as_str(), (g, parents)))
        .collect();
    let mut inside: HashMap<&str, Vec<&str>> = HashMap::new();
    for (child, (_, parents)) in &groups {
        for parent in *parents {
            inside.entry(parent).or_default().push(child);
        }
    }
    let mut depths = HashMap::new();
    let rows = groups.iter().filter_map(|(dn, (group, _))| {
        let children = inside.get(dn)?;
        let depth = depth_of(dn, &inside, &mut depths, &mut HashSet::new());
        let mut names: Vec<&str> = children.iter().map(|c| groups[c].0.name.as_str()).collect();
        names.sort_by_cached_key(|name| sort_key(name));
        let row = json!({
            "Name": group.name,
            "SamAccountName": group.sam,
            "GroupCategory": group.category(),
            "GroupScope": group.scope(),
            "NestedGroupCount": names.len(),
            "NestingDepth": depth,
            "NestedGroups": names.join("; "),
            "DistinguishedName": group.dn,
        });
        let order = (
            std::cmp::Reverse(depth),
            std::cmp::Reverse(names.len()),
            sort_key(&group.name),
        );
        Some((order, row))
    });
    sorted(rows.collect())
}

/// How many groups deep the longest chain below this one goes, itself
/// included. A group that leads back to itself stops there.
fn depth_of<'a>(
    dn: &'a str,
    inside: &HashMap<&'a str, Vec<&'a str>>,
    depths: &mut HashMap<&'a str, usize>,
    above: &mut HashSet<&'a str>,
) -> usize {
    if let Some(depth) = depths.get(dn) {
        return *depth;
    }
    if !above.insert(dn) {
        return 1;
    }
    let below = inside
        .get(dn)
        .into_iter()
        .flatten()
        .map(|child| depth_of(child, inside, depths, above))
        .max()
        .unwrap_or(0);
    above.remove(dn);
    depths.insert(dn, below + 1);
    below + 1
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_798_761_600_000; // 1 January 2027

    fn group(name: &str, rid: u32) -> Group {
        Group {
            name: name.to_string(),
            sam: name.to_string(),
            dn: format!("CN={name},OU=Groups,DC=lakeside,DC=example"),
            rid: Some(rid),
            kind: i64::from(i32::MIN) | 2,
            ..Group::default()
        }
        .indexed()
    }

    fn person(name: &str) -> Person {
        Person {
            name: name.to_string(),
            sam: name.to_lowercase(),
            dn: format!("CN={name},OU=Sales,DC=lakeside,DC=example"),
            enabled: true,
            ..Person::default()
        }
        .indexed(None)
    }

    fn dn(name: &str) -> String {
        fold(&format!("CN={name},OU=Groups,DC=lakeside,DC=example"))
    }

    /// Night shift is in Helpdesk leads, which is in Domain Admins.
    fn lakeside() -> Groups {
        vec![
            (group("Domain Admins", 512), vec![]),
            (group("Domain Users", 513), vec![]),
            (group("Helpdesk leads", 1200), vec![dn("Domain Admins")]),
            (group("Night shift", 1201), vec![dn("Helpdesk leads")]),
        ]
    }

    fn everywhere() -> Folders {
        Folders::from(&json!({}))
    }

    #[test]
    fn admin_rights_follow_nested_and_main_groups() {
        let groups = lakeside();
        let reach = admin_reach(&groups);
        let of = |member_of: &[&str], main| {
            let details = Details {
                member_of: member_of.iter().map(|g| dn(g)).collect(),
                main_group: Some(main),
                ..Details::default()
            };
            admin_groups(&groups, &reach, &details)
        };
        assert_eq!(of(&["Night shift"], 513), "Domain Admins");
        assert_eq!(of(&[], 512), "Domain Admins");
        assert_eq!(of(&[], 513), "");
    }

    #[test]
    fn groups_in_a_circle_come_out_the_same_every_time() {
        let mut circle = lakeside();
        circle[0].1.push(dn("Night shift"));
        assert_eq!(admin_reach(&circle)[0].1.len(), 3);
        let found = nesting(&circle, &everywhere());
        assert_eq!(found.as_array().unwrap().len(), 3);
        circle.reverse();
        assert_eq!(nesting(&circle, &everywhere()), found);
    }

    #[test]
    fn nesting_counts_the_longest_chain() {
        let found = nesting(&lakeside(), &everywhere());
        assert_eq!(found[0]["Name"], "Domain Admins");
        assert_eq!(found[0]["NestingDepth"], 3);
        assert_eq!(found[1]["NestedGroups"], "Night shift");
    }

    #[test]
    fn unused_admins_leave_out_recent_sign_ins() {
        let mut people: Vec<_> = ["Ari", "Blake", "Cass"]
            .map(|name| (person(name), "Domain Admins".to_string()))
            .into();
        people[0].0.last_logon = Some(NOW - DAY);
        people[1].0.last_logon = Some(NOW - 100 * DAY);
        assert_eq!(privileged(&people, None).as_array().unwrap().len(), 3);
        let unused = privileged(&people, Some(NOW));
        assert_eq!(unused[0]["Name"], "Cass");
        assert_eq!(unused[0]["StaleReason"], "Never logged on");
        assert_eq!(unused[1]["StaleReason"], "No logon in 90+ days");
        assert_eq!(unused.as_array().unwrap().len(), 2);
    }

    #[test]
    fn disabled_people_show_only_security_groups_that_matter() {
        let details = Details {
            member_of: vec![dn("Night shift"), dn("Helpdesk leads")],
            main_group: Some(513),
            ..Details::default()
        };
        let none = Details {
            main_group: Some(513),
            ..Details::default()
        };
        let found = in_groups(
            &lakeside(),
            &[(person("Ari"), details), (person("Cass"), none)],
        );
        assert_eq!(found.as_array().unwrap().len(), 1);
        assert_eq!(found[0]["SecurityGroups"], "Helpdesk leads; Night shift");
    }

    #[test]
    fn service_accounts_are_found_by_name_and_by_service_name() {
        let plain = |name| (person(name), Details::default());
        let print = Details {
            service_names: vec!["HTTP/print".to_string()],
            encryption: Some(24),
            ..Details::default()
        };
        let people = [
            plain("svc-backup"),
            plain("Ari"),
            (person("Print owner"), print),
        ];
        let found = service_accounts(&people, NOW);
        assert_eq!(found[0]["Name"], "Print owner");
        assert_eq!(found[0]["SupportedEncryption"], "AES128_HMAC; AES256_HMAC");
        assert_eq!(found[1]["DetectionReasons"], "Naming Pattern");
        assert_eq!(found[1]["SupportedEncryption"], "Default");
        assert_eq!(found.as_array().unwrap().len(), 2);
    }
}
