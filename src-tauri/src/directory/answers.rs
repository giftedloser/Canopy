//! Answers the lists, counts and plain reports from the copy in memory, in
//! the same JSON the PowerShell scripts in `commands` produce.

use std::collections::HashMap;

use serde_json::{json, Value};

use super::model::*;
use super::snapshot::Snapshot;
use super::text::{fold, holds, sort_key};

pub const DAY: i64 = 86_400_000;

/// The folders Settings limits Canopy to. Empty means the whole domain.
pub struct Folders {
    /// As AD writes them.
    pub names: Vec<String>,
    folded: Vec<String>,
}

impl Folders {
    pub fn from(params: &Value) -> Self {
        let names: Vec<String> = texts(&params["ouScopes"]).map(str::to_string).collect();
        Self {
            folded: names.iter().map(|name| fold(name)).collect(),
            names,
        }
    }

    pub fn hold(&self, dn_folded: &str) -> bool {
        self.folded.is_empty() || self.folded.iter().any(|folder| within(dn_folded, folder))
    }

    /// Where to search so that everything in scope is found once: the picked
    /// folders without those inside another one, or the whole domain.
    pub fn bases<'a>(&'a self, domain: &'a str) -> Vec<&'a str> {
        if self.names.is_empty() {
            return vec![domain];
        }
        let covered = |i: usize| {
            self.folded.iter().enumerate().any(|(j, other)| {
                let same = self.folded[i] == *other;
                j != i && within(&self.folded[i], other) && (!same || j < i)
            })
        };
        let kept = self.names.iter().enumerate().filter(|(i, _)| !covered(*i));
        kept.map(|(_, name)| name.as_str()).collect()
    }
}

/// Whether a folded DN is a folder or anything below it.
fn within(dn: &str, folder: &str) -> bool {
    dn.strip_suffix(folder)
        .is_some_and(|rest| rest.is_empty() || (rest.ends_with(',') && !rest.ends_with("\\,")))
}

fn texts(value: &Value) -> impl Iterator<Item = &str> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

/// What a list asks for. Built from the same checked parameters the scripts get.
pub struct Ask {
    folders: Folders,
    terms: Vec<String>,
    lookup: bool,
    status: String,
    pub sort_by: String,
    descending: bool,
    pub all: bool,
    page: usize,
    page_size: usize,
}

impl Ask {
    pub fn from(params: &Value) -> Self {
        let text = |key: &str| params[key].as_str().unwrap_or_default().to_string();
        let yes = |key: &str| params[key].as_bool().unwrap_or(false);
        let number = |key: &str, other: u64| params[key].as_u64().unwrap_or(other) as usize;
        Self {
            folders: Folders::from(params),
            terms: texts(&params["searchTerms"])
                .filter(|t| !t.is_empty())
                .map(fold)
                .collect(),
            lookup: yes("lookupMode"),
            status: text("statusFilter"),
            sort_by: text("sortBy"),
            descending: yes("sortDesc"),
            all: yes("fetchAll"),
            page: number("page", 1).max(1),
            page_size: number("pageSize", 100).max(1),
        }
    }

    fn finds(&self, lookup: &str, search: &str) -> bool {
        self.terms.is_empty()
            || self.terms.iter().any(|term| {
                let fields = |text: &str| text.split('\n').any(|field| holds(field, term));
                fields(lookup) || (!self.lookup && fields(search))
            })
    }

    /// Part of an IP address, such as `10.4.` or `10.*.7`.
    fn address_terms(&self) -> Vec<&str> {
        let looks_like_one = |t: &&str| {
            t.contains('.')
                && t.chars()
                    .all(|c| c.is_ascii_digit() || c == '.' || c == '*')
        };
        if self.lookup {
            return Vec::new();
        }
        self.terms
            .iter()
            .map(String::as_str)
            .filter(looks_like_one)
            .collect()
    }

    /// Sorts by the chosen column, then by name from A to Z.
    fn sort<T>(&self, items: &mut [&T], key: impl Fn(&T) -> Key, name: impl Fn(&T) -> &str) {
        sort_by(items, self.descending, key, name);
    }

    fn page<'a, T>(&self, items: &[&'a T]) -> Vec<&'a T> {
        if self.all {
            return items.to_vec();
        }
        let skip = (self.page - 1).saturating_mul(self.page_size);
        items
            .iter()
            .skip(skip)
            .take(self.page_size)
            .copied()
            .collect()
    }

    fn answer(&self, rows: Vec<Value>, total: usize) -> Value {
        let (page, size, count) = if self.all {
            (1, total, usize::from(total > 0))
        } else {
            (self.page, self.page_size, total.div_ceil(self.page_size))
        };
        json!({
            "items": rows,
            "total": total,
            "page": page,
            "page_size": size,
            "page_count": count,
            "has_more": page < count,
        })
    }
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Key {
    Number(i64),
    Text(Vec<u8>),
}

impl Key {
    fn text(value: Option<&str>) -> Self {
        Self::Text(sort_key(value.unwrap_or_default()))
    }

    /// No date comes before every date.
    fn date(value: Option<i64>) -> Self {
        Self::Number(value.unwrap_or(i64::MIN))
    }
}

fn sort_by<T>(
    items: &mut [&T],
    descending: bool,
    key: impl Fn(&T) -> Key,
    name: impl Fn(&T) -> &str,
) {
    let mut keyed: Vec<_> = items
        .iter()
        .map(|item| (key(item), sort_key(name(item)), *item))
        .collect();
    keyed.sort_by(|a, b| {
        let first = a.0.cmp(&b.0);
        let first = if descending { first.reverse() } else { first };
        first.then_with(|| a.1.cmp(&b.1))
    });
    for (slot, (_, _, item)) in items.iter_mut().zip(keyed) {
        *slot = item;
    }
}

fn by_name<T>(items: &mut [&T], name: impl Fn(&T) -> &str) {
    sort_by(items, false, |_| Key::Number(0), name);
}

pub fn users(snapshot: &Snapshot, ask: &Ask) -> Value {
    let mut found: Vec<&Person> = snapshot
        .people
        .iter()
        .filter(|p| match ask.status.as_str() {
            "enabled" => p.enabled,
            "disabled" => !p.enabled,
            "locked" => p.locked,
            _ => true,
        })
        .filter(|p| ask.folders.hold(&p.dn_folded) && ask.finds(&p.lookup, &p.search))
        .collect();
    ask.sort(
        &mut found,
        |p| match ask.sort_by.as_str() {
            "SamAccountName" => Key::text(Some(&p.sam)),
            "Description" => Key::text(p.description.as_deref()),
            "Department" => Key::text(p.department.as_deref()),
            "Enabled" => Key::Number(match (p.locked, p.enabled) {
                (true, _) => 0,
                (_, true) => 1,
                _ => 2,
            }),
            "LastLogonDate" => Key::date(p.last_logon),
            _ => Key::text(Some(p.shown_name())),
        },
        |p| &p.name,
    );
    let rows = ask.page(&found).into_iter().map(Person::list_row).collect();
    ask.answer(rows, found.len())
}

/// Computers are found here and answered in two steps, because IP addresses
/// come from DNS. `addresses` is asked only for the names that need one.
pub fn computers(
    snapshot: &Snapshot,
    ask: &Ask,
    addresses: impl Fn(&[&Computer]) -> Vec<Option<String>>,
) -> Value {
    let mut found: Vec<&Computer> = snapshot
        .computers
        .iter()
        .filter(|c| ask.folders.hold(&c.dn_folded))
        .collect();
    let mut known = HashMap::new();
    let terms = ask.address_terms();
    let look_up = |list: &[&Computer]| -> HashMap<String, Option<String>> {
        list.iter()
            .map(|c| c.dn.clone())
            .zip(addresses(list))
            .collect()
    };
    if !terms.is_empty() {
        known = look_up(&found);
    }
    found.retain(|c| {
        let address = known.get(&c.dn).and_then(Option::as_deref);
        ask.finds(&c.lookup, &c.search)
            || address.is_some_and(|ip| terms.iter().any(|term| holds(ip, term)))
    });
    if known.is_empty() && (ask.sort_by == "IPv4Address" || ask.all) {
        known = look_up(&found);
    }
    ask.sort(
        &mut found,
        |c| match ask.sort_by.as_str() {
            "Description" => Key::text(c.description.as_deref()),
            "OperatingSystem" => Key::text(c.system.as_deref()),
            "LastLogonDate" => Key::date(c.last_logon),
            "Enabled" => Key::Number(if c.enabled { 1 } else { 2 }),
            // By number, so 10.0.0.9 comes before 10.0.0.10.
            "IPv4Address" => Key::Number(
                known
                    .get(&c.dn)
                    .and_then(Option::as_deref)
                    .and_then(|ip| ip.parse::<std::net::Ipv4Addr>().ok())
                    .map_or(-1, |ip| i64::from(u32::from(ip))),
            ),
            _ => Key::text(Some(&c.name)),
        },
        |c| &c.name,
    );
    let rows = ask
        .page(&found)
        .into_iter()
        .map(|c| {
            let mut row = c.list_row();
            if let (Some(ip), Some(row)) = (known.get(&c.dn), row.as_object_mut()) {
                // Exports keep their columns in this order.
                row.shift_insert(5, "IPv4Address".to_string(), json!(ip));
            }
            row
        })
        .collect();
    ask.answer(rows, found.len())
}

pub fn groups(snapshot: &Snapshot, ask: &Ask) -> Value {
    let mut found: Vec<&Group> = snapshot
        .groups
        .iter()
        .filter(|g| ask.folders.hold(&g.dn_folded) && ask.finds(&g.lookup, &g.search))
        .collect();
    ask.sort(
        &mut found,
        |g| match ask.sort_by.as_str() {
            "GroupCategory" => Key::text(Some(g.category())),
            "GroupScope" => Key::text(Some(g.scope())),
            "Description" => Key::text(g.description.as_deref()),
            "MemberCount" => Key::Number(g.members.map_or(-1, |n| n as i64)),
            _ => Key::text(Some(&g.name)),
        },
        |g| &g.name,
    );
    let rows = ask.page(&found).into_iter().map(Group::list_row).collect();
    ask.answer(rows, found.len())
}

pub fn member_counts(snapshot: &Snapshot, params: &Value) -> Value {
    let counts: HashMap<&str, Option<usize>> = snapshot
        .groups
        .iter()
        .map(|g| (g.dn_folded.as_str(), g.members))
        .collect();
    texts(&params["groupDns"])
        .map(|dn| {
            let count = counts.get(fold(dn).as_str()).copied().flatten();
            json!({ "DistinguishedName": dn, "MemberCount": count })
        })
        .collect()
}

/// The groups a person or computer is in, named from the copy. A group from
/// another domain is not in it, so only its name is known.
pub fn memberships(snapshot: &Snapshot, member_of: &[String], primary: Option<u32>) -> Value {
    let by_dn: HashMap<&str, &Group> = snapshot
        .groups
        .iter()
        .map(|g| (g.dn_folded.as_str(), g))
        .collect();
    let known = |g: &Group| {
        json!({
            "Name": g.name,
            "SamAccountName": g.sam,
            "GroupCategory": g.category(),
            "GroupScope": g.scope(),
            "DistinguishedName": g.dn,
        })
    };
    let mut rows: Vec<Value> = member_of
        .iter()
        .map(|dn| match by_dn.get(fold(dn).as_str()) {
            Some(group) => known(group),
            None => json!({
                "Name": name_in(dn),
                "SamAccountName": null,
                "GroupCategory": null,
                "GroupScope": null,
                "DistinguishedName": dn,
            }),
        })
        .collect();
    let main = snapshot
        .groups
        .iter()
        .find(|g| primary.is_some() && g.rid == primary);
    rows.extend(main.map(known));
    rows.sort_by_cached_key(|row| sort_key(row["Name"].as_str().unwrap_or_default()));
    Value::Array(rows)
}

fn name_in(dn: &str) -> String {
    let end = dn.len() - folder(dn).len();
    let first = dn[..end].trim_end_matches(',');
    let name = first.split_once('=').map_or(first, |(_, name)| name);
    let mut out = String::new();
    let mut escaped = false;
    for c in name.chars() {
        if c == '\\' && !escaped {
            escaped = true;
        } else {
            escaped = false;
            out.push(c);
        }
    }
    out
}

/// Everything directly inside one folder.
pub fn folder_contents(snapshot: &Snapshot, dn: &str) -> Value {
    let wanted = fold(dn);
    let here = |dn_folded: &str| folder(dn_folded) == wanted;
    let row = |name: &str,
               sam: &str,
               kind: &str,
               enabled: Option<bool>,
               locked: bool,
               about: &Option<String>,
               dn: &str| {
        (
            sort_key(name),
            json!({ "name": name, "sam": sam, "type": kind, "enabled": enabled, "locked": locked, "description": about, "dn": dn }),
        )
    };
    let people = snapshot
        .people
        .iter()
        .filter(|p| here(&p.dn_folded))
        .map(|p| {
            let name = p.display_name.as_deref().unwrap_or(&p.sam);
            row(
                name,
                &p.sam,
                "user",
                Some(p.enabled),
                p.locked,
                &p.description,
                &p.dn,
            )
        });
    let computers = snapshot
        .computers
        .iter()
        .filter(|c| here(&c.dn_folded))
        .map(|c| {
            row(
                &c.name,
                &c.sam,
                "computer",
                Some(c.enabled),
                false,
                &c.description,
                &c.dn,
            )
        });
    let groups = snapshot
        .groups
        .iter()
        .filter(|g| here(&g.dn_folded))
        .map(|g| row(&g.name, &g.sam, "group", None, false, &g.description, &g.dn));
    let mut rows: Vec<_> = people.chain(computers).chain(groups).collect();
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    rows.into_iter().map(|(_, row)| row).collect()
}

fn people_in<'a>(snapshot: &'a Snapshot, folders: &Folders) -> Vec<&'a Person> {
    snapshot
        .people
        .iter()
        .filter(|p| folders.hold(&p.dn_folded))
        .collect()
}

fn expires_soon(p: &Person, now: i64) -> bool {
    p.enabled
        && !p.password_never_expires
        && p.password_expiry
            .is_some_and(|at| (now..=now + 14 * DAY).contains(&at))
}

fn unused(p: &Person, now: i64) -> bool {
    p.enabled && p.last_logon.is_some_and(|at| at < now - 90 * DAY)
}

pub fn overview(snapshot: &Snapshot, folders: &Folders, now: i64) -> Value {
    let people = people_in(snapshot, folders);
    let count = |test: &dyn Fn(&Person) -> bool| people.iter().filter(|p| test(p)).count();
    let enabled = count(&|p| p.enabled);

    let mut locked: Vec<&Person> = people.iter().filter(|p| p.locked).copied().collect();
    let locked_total = locked.len();
    sort_by(
        &mut locked,
        true,
        |p| Key::Number(p.locked_at.unwrap_or(0)),
        |p| &p.name,
    );

    let mut tally: HashMap<&str, usize> = HashMap::new();
    for p in &people {
        *tally.entry(folder(&p.dn)).or_default() += 1;
    }
    let mut tally: Vec<_> = tally.into_iter().collect();
    tally.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then_with(|| sort_key(a.0).cmp(&sort_key(b.0)))
    });

    json!({
        "total_users": people.len(),
        "enabled_users": enabled,
        "disabled_users": people.len() - enabled,
        "locked_users": locked_total,
        "total_computers": snapshot.computers.iter().filter(|c| folders.hold(&c.dn_folded)).count(),
        "total_groups": snapshot.groups.iter().filter(|g| folders.hold(&g.dn_folded)).count(),
        "expiring_passwords": count(&|p| expires_soon(p, now)),
        "expired_passwords": count(&|p| p.enabled
            && !p.password_never_expires
            && p.password_expiry.is_some_and(|at| at < now)),
        "inactive_users": count(&|p| unused(p, now)),
        "never_logged_in": count(&|p| p.enabled && p.last_logon.is_none()),
        "password_never_expires": count(&|p| p.enabled && p.password_never_expires),
        "locked_accounts": locked.iter().take(50).map(|p| json!({
            "Name": p.name,
            "SamAccountName": p.sam,
            "DisplayName": p.display_name,
            "Department": p.department,
            "AccountLockoutTime": date(p.locked_at),
            "LastLogonDate": date(p.last_logon),
            "DistinguishedName": p.dn,
        })).collect::<Value>(),
        "folders": tally.iter().take(200)
            .map(|(dn, users)| json!({ "dn": dn, "users": users }))
            .collect::<Value>(),
    })
}

pub fn systems(snapshot: &Snapshot, folders: &Folders) -> Value {
    let mut tally: HashMap<&str, usize> = HashMap::new();
    for c in &snapshot.computers {
        if folders.hold(&c.dn_folded) {
            *tally
                .entry(c.system.as_deref().unwrap_or("Unknown"))
                .or_default() += 1;
        }
    }
    let mut tally: Vec<_> = tally.into_iter().collect();
    tally.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then_with(|| sort_key(a.0).cmp(&sort_key(b.0)))
    });
    tally
        .into_iter()
        .map(|(os, count)| json!({ "os": os, "Count": count }))
        .collect()
}

/// The reports the copy can answer. `reports` has the rest.
pub fn report(snapshot: &Snapshot, id: &str, folders: &Folders, now: i64) -> Option<Value> {
    let people = |test: &dyn Fn(&Person) -> bool, more: &dyn Fn(&Person) -> Value| -> Value {
        let mut found = people_in(snapshot, folders);
        found.retain(|p| test(p));
        by_name(&mut found, |p| &p.name);
        found.into_iter().map(|p| person_row(p, more(p))).collect()
    };
    let groups = |test: &dyn Fn(&Group) -> bool| -> Vec<&Group> {
        let mut found: Vec<&Group> = snapshot
            .groups
            .iter()
            .filter(|g| folders.hold(&g.dn_folded) && test(g))
            .collect();
        by_name(&mut found, |g| &g.name);
        found
    };
    Some(match id {
        "locked_accounts" => people(
            &|p| p.locked,
            &|p| json!({ "LastLogonDate": date(p.last_logon) }),
        ),
        "disabled_accounts" => people(
            &|p| !p.enabled,
            &|p| json!({ "WhenChanged": date(p.changed) }),
        ),
        "never_logged_in" => people(
            &|p| p.enabled && p.last_logon.is_none(),
            &|p| json!({ "WhenCreated": date(p.created) }),
        ),
        "password_never_expires" => people(
            &|p| p.enabled && p.password_never_expires,
            &|p| json!({ "PasswordLastSet": date(p.password_set) }),
        ),
        "inactive_users" => {
            let mut found = people_in(snapshot, folders);
            found.retain(|p| unused(p, now));
            sort_by(&mut found, false, |p| Key::date(p.last_logon), |p| &p.name);
            found
                .into_iter()
                .map(|p| person_row(p, json!({ "LastLogonDate": date(p.last_logon) })))
                .collect()
        }
        "expiring_passwords" => {
            let mut found = people_in(snapshot, folders);
            found.retain(|p| expires_soon(p, now));
            sort_by(
                &mut found,
                false,
                |p| Key::date(p.password_expiry),
                |p| &p.name,
            );
            found
                .into_iter()
                .map(|p| {
                    person_row(
                        p,
                        json!({
                            "PasswordLastSet": date(p.password_set),
                            "ExpiryDate": date(p.password_expiry),
                        }),
                    )
                })
                .collect()
        }
        "no_email" => {
            let mut found = people_in(snapshot, folders);
            found.retain(|p| p.enabled && p.mail.as_deref().is_none_or(|m| m.trim().is_empty()));
            by_name(&mut found, |p| &p.name);
            found
                .into_iter()
                .map(|p| {
                    json!({
                        "Name": p.name,
                        "SamAccountName": p.sam,
                        "DisplayName": p.display_name,
                        "Department": p.department,
                        "DistinguishedName": p.dn,
                    })
                })
                .collect()
        }
        "computer_os_breakdown" => systems(snapshot, folders),
        "empty_groups" => groups(&|g| g.members == Some(0))
            .into_iter()
            .map(|g| group_row(g, false))
            .collect(),
        "large_groups" => {
            let mut found = groups(&|g| g.members.is_some_and(|n| n >= 50));
            found.sort_by_key(|g| std::cmp::Reverse(g.members));
            found.into_iter().map(|g| group_row(g, true)).collect()
        }
        _ => return None,
    })
}

/// Reports show their columns in the order the fields are written.
fn person_row(p: &Person, more: Value) -> Value {
    let mut row = json!({
        "Name": p.name,
        "SamAccountName": p.sam,
        "DisplayName": p.display_name,
        "EmailAddress": p.mail,
    });
    if let (Some(row), Value::Object(more)) = (row.as_object_mut(), more) {
        row.extend(more);
    }
    row["DistinguishedName"] = json!(p.dn);
    row
}

fn group_row(g: &Group, count: bool) -> Value {
    let mut row = json!({
        "Name": g.name,
        "SamAccountName": g.sam,
        "GroupCategory": g.category(),
        "GroupScope": g.scope(),
        "Description": g.description,
    });
    if count {
        row["MemberCount"] = json!(g.members);
    }
    row["DistinguishedName"] = json!(g.dn);
    row
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000_000;

    fn person(name: &str, folder: &str) -> Person {
        Person {
            name: name.to_string(),
            sam: name.to_lowercase().replace(' ', "."),
            dn: format!("CN={name},OU={folder},DC=lakeside,DC=example"),
            enabled: true,
            last_logon: Some(NOW - DAY),
            password_expiry: Some(NOW + 90 * DAY),
            mail: Some("desk@lakeside.example".to_string()),
            ..Person::default()
        }
    }

    fn computer(name: &str) -> Computer {
        Computer {
            name: name.to_string(),
            sam: format!("{name}$"),
            dn: format!("CN={name},OU=Desks,DC=lakeside,DC=example"),
            dns_name: Some(format!("{name}.lakeside.example")),
            enabled: true,
            ..Computer::default()
        }
        .indexed()
    }

    fn group(name: &str, rid: u32, members: usize) -> Group {
        Group {
            name: name.to_string(),
            sam: name.to_string(),
            dn: format!("CN={name},OU=Groups,DC=lakeside,DC=example"),
            rid: Some(rid),
            members: Some(members),
            ..Group::default()
        }
        .indexed()
    }

    fn lakeside() -> Snapshot {
        let mut people = vec![
            person("Cass Marsh", "Sales"),
            person("Ari Alder", "Sales"),
            person("Émile Brook", "Support"),
            person("Dee Oak", "Support"),
        ];
        people[0].locked = true;
        people[1].enabled = false;
        people[2].last_logon = None;
        people[2].password_expiry = Some(NOW + 3 * DAY);
        people[3].last_logon = Some(NOW - 200 * DAY);
        people[3].mail = None;
        Snapshot {
            people: people.into_iter().map(|p| p.indexed(None)).collect(),
            computers: vec![
                computer("desk-02"),
                computer("desk-10"),
                computer("desk-01"),
            ],
            groups: vec![group("Everyone here", 513, 60), group("Empty", 1101, 0)],
            ..Snapshot::default()
        }
    }

    fn names(answer: &Value) -> Vec<&str> {
        let rows = if answer.is_array() {
            answer
        } else {
            &answer["items"]
        };
        rows.as_array()
            .unwrap()
            .iter()
            .map(|row| row["Name"].as_str().unwrap())
            .collect()
    }

    fn ask(params: Value) -> Ask {
        Ask::from(&params)
    }

    #[test]
    fn people_sort_search_and_page() {
        let copy = lakeside();
        let all = users(&copy, &ask(json!({})));
        assert_eq!(
            names(&all),
            ["Ari Alder", "Cass Marsh", "Dee Oak", "Émile Brook"]
        );

        let found = users(&copy, &ask(json!({ "searchTerms": ["emile"] })));
        assert_eq!(names(&found), ["Émile Brook"]);

        let second = users(&copy, &ask(json!({ "page": 2, "pageSize": 3 })));
        assert_eq!(names(&second), ["Émile Brook"]);
        assert_eq!(
            (&second["total"], &second["page_count"]),
            (&json!(4), &json!(2))
        );
        assert_eq!(second["has_more"], false);
    }

    #[test]
    fn someone_who_never_signed_in_comes_last_when_newest_is_first() {
        let newest = ask(json!({ "sortBy": "LastLogonDate", "sortDesc": true }));
        let list = users(&lakeside(), &newest);
        assert_eq!(
            names(&list),
            ["Ari Alder", "Cass Marsh", "Dee Oak", "Émile Brook"]
        );
    }

    #[test]
    fn scope_holds_a_folder_and_nothing_that_only_looks_like_it() {
        let scope = Folders::from(&json!({ "ouScopes": ["OU=Sales,DC=lakeside,DC=example"] }));
        assert!(scope.hold("cn=a,ou=sales,dc=lakeside,dc=example"));
        assert!(scope.hold("cn=a,ou=east,ou=sales,dc=lakeside,dc=example"));
        assert!(!scope.hold("cn=a,ou=presales,dc=lakeside,dc=example"));
        assert!(!scope.hold("cn=a\\,ou=sales,dc=lakeside,dc=example"));
    }

    #[test]
    fn computers_are_found_and_sorted_by_address() {
        let copy = lakeside();
        let dns = |list: &[&Computer]| -> Vec<Option<String>> {
            list.iter()
                .map(|c| match c.name.as_str() {
                    "desk-01" => Some("10.4.0.10".to_string()),
                    "desk-02" => Some("10.4.0.9".to_string()),
                    _ => None,
                })
                .collect()
        };
        let sorted = computers(&copy, &ask(json!({ "sortBy": "IPv4Address" })), dns);
        assert_eq!(names(&sorted), ["desk-10", "desk-02", "desk-01"]);
        let found = computers(&copy, &ask(json!({ "searchTerms": ["10.4."] })), dns);
        assert_eq!(names(&found), ["desk-01", "desk-02"]);

        let not_needed = |_: &[&Computer]| panic!("a plain list must not wait for DNS");
        let plain = computers(&copy, &ask(json!({})), not_needed);
        assert!(plain["items"][0].get("IPv4Address").is_none());
    }

    #[test]
    fn overview_counts_the_folders_in_scope() {
        let copy = lakeside();
        let all = overview(&copy, &Folders::from(&json!({})), NOW);
        for (field, count) in [
            ("total_users", 4),
            ("enabled_users", 3),
            ("locked_users", 1),
            ("never_logged_in", 1),
            ("inactive_users", 1),
            ("expiring_passwords", 1),
            ("total_computers", 3),
            ("total_groups", 2),
        ] {
            assert_eq!(all[field], count, "{field}");
        }
        let sales = Folders::from(&json!({ "ouScopes": ["OU=Sales,DC=lakeside,DC=example"] }));
        assert_eq!(overview(&copy, &sales, NOW)["total_users"], 2);
    }

    #[test]
    fn reports_keep_their_columns_in_order() {
        let copy = lakeside();
        let all = Folders::from(&json!({}));
        let soon = report(&copy, "expiring_passwords", &all, NOW).unwrap();
        let columns: Vec<_> = soon[0].as_object().unwrap().keys().collect();
        assert_eq!(
            columns,
            [
                "Name",
                "SamAccountName",
                "DisplayName",
                "EmailAddress",
                "PasswordLastSet",
                "ExpiryDate",
                "DistinguishedName"
            ]
        );
        let list = |id: &str| report(&copy, id, &all, NOW).unwrap();
        assert_eq!(names(&list("no_email")), ["Dee Oak"]);
        assert_eq!(names(&list("empty_groups")), ["Empty"]);
        assert_eq!(names(&list("large_groups")), ["Everyone here"]);
        assert!(report(&copy, "service_accounts", &all, NOW).is_none());
    }

    #[test]
    fn a_scope_is_searched_once_even_when_folders_overlap() {
        let bases = |scopes: &[&str]| {
            let folders = Folders::from(&json!({ "ouScopes": scopes }));
            let bases = folders.bases("DC=lakeside,DC=example");
            bases.into_iter().map(str::to_string).collect::<Vec<_>>()
        };
        let (staff, sales) = (
            "OU=Staff,DC=lakeside,DC=example",
            "OU=Sales,OU=Staff,DC=lakeside,DC=example",
        );
        let other = "OU=Old\\,OU=Staff,DC=lakeside,DC=example";
        assert_eq!(bases(&[]), ["DC=lakeside,DC=example"]);
        assert_eq!(bases(&[sales]), [sales]);
        assert_eq!(bases(&[sales, staff]), [staff]);
        assert_eq!(bases(&[staff, &staff.to_lowercase()]), [staff]);
        assert_eq!(bases(&[staff, other]), [staff, other]);
    }

    #[test]
    fn memberships_include_the_main_group_and_groups_from_elsewhere() {
        let elsewhere = ["CN=Partners\\, west,DC=harbor,DC=example".to_string()];
        let found = memberships(&lakeside(), &elsewhere, Some(513));
        assert_eq!(names(&found), ["Everyone here", "Partners, west"]);
    }
}
