//! Compares the fast reads with the PowerShell scripts on a real domain.
//!
//! It only reads, and prints counts, times and field names, never a value.
//! It is skipped unless asked for:
//! `cargo test --release live_ -- --ignored --nocapture`

use std::collections::{BTreeMap, HashMap};
use std::time::Instant;

use serde_json::{json, Value};

use super::answers::{self, Ask, Folders};
use super::snapshot::{self, Kind, Snapshot};
use super::{connect, dns, folders, groups_of, now};
use crate::commands::{computers, connection, directory, groups, reports, users};
use crate::powershell::executor::{execute_ps_report, execute_ps_script};
use crate::powershell::params::text;

fn timed<T>(what: &str, work: impl FnOnce() -> T) -> T {
    let start = Instant::now();
    let out = work();
    println!("    {what}: {} ms", start.elapsed().as_millis());
    out
}

fn script(text: &str, params: &Value) -> Value {
    let raw = execute_ps_script(text, params).expect("the script runs");
    serde_json::from_str(raw.trim()).expect("JSON")
}

fn rows(value: &Value) -> Vec<Value> {
    match value {
        Value::Array(list) => list.clone(),
        Value::Null => Vec::new(),
        Value::String(text) if text.is_empty() => Vec::new(),
        one => vec![one.clone()],
    }
}

/// Counts rows only one side has, fields that differ, and rows out of order.
fn compare(what: &str, old: &[Value], new: &[Value], key: &str) -> usize {
    let id = |row: &Value| row[key].as_str().unwrap_or_default().to_string();
    let by_id: HashMap<String, &Value> = new.iter().map(|r| (id(r), r)).collect();
    let mut differ: BTreeMap<String, usize> = BTreeMap::new();
    let mut only_old = 0;
    for row in old {
        let Some(other) = by_id.get(&id(row)) else {
            only_old += 1;
            continue;
        };
        for (field, value) in row.as_object().into_iter().flatten() {
            if *value != other[field.as_str()] {
                *differ.entry(field.clone()).or_default() += 1;
            }
        }
    }
    let only_new = new.len() - (old.len() - only_old).min(new.len());
    let moved = old.iter().zip(new).filter(|(a, b)| id(a) != id(b)).count();
    println!(
        "{what}: {} and {} rows, only old {only_old}, only new {only_new}, out of order {moved}, fields that differ {differ:?}",
        old.len(),
        new.len()
    );
    only_old + only_new + moved + differ.values().sum::<usize>()
}

fn list_params(server: &str, more: Value) -> Value {
    let mut params = json!({
        "server": server, "searchTerms": [], "customFilter": "", "lookupMode": false,
        "ouScopes": [], "statusFilter": "", "sortBy": "Name", "sortDesc": false,
        "includeMemberCounts": false, "fetchAll": true, "skip": 0, "page": 1, "pageSize": 1_000_000,
    });
    for (key, value) in more.as_object().into_iter().flatten() {
        params[key.as_str()] = value.clone();
    }
    params
}

fn addresses(list: &[&super::model::Computer]) -> Vec<Option<String>> {
    let names: Vec<String> = list
        .iter()
        .map(|c| c.dns_name.clone().unwrap_or_default())
        .collect();
    dns::addresses(&names)
}

fn compare_lists(copy: &Snapshot, what: &str, more: Value) -> usize {
    let params = list_params(&copy.server, more);
    let ask = Ask::from(&params);
    let items = |v: Value| rows(&v["items"]);
    let mut wrong = 0;
    println!("  {what}");
    let old = timed("people, before", || {
        script(&users::get_users_script(), &params)
    });
    let new = timed("people, now", || answers::users(copy, &ask));
    wrong += compare("  people", &items(old), &items(new), "DistinguishedName");
    let old = timed("groups, before", || {
        script(&groups::get_groups_script(), &params)
    });
    let new = timed("groups, now", || answers::groups(copy, &ask));
    let mut old = items(old);
    if ask.sort_by != "MemberCount" {
        // The old list counts members in a second step.
        for row in &mut old {
            row.as_object_mut().map(|r| r.remove("MemberCount"));
        }
    }
    wrong += compare("  groups", &old, &items(new), "DistinguishedName");
    if ask.sort_by != "MemberCount" {
        let old = timed("computers, before", || {
            script(&computers::get_computers_script(), &params)
        });
        let new = timed("computers, now", || {
            answers::computers(copy, &ask, addresses)
        });
        wrong += compare("  computers", &items(old), &items(new), "DistinguishedName");
    }
    wrong
}

fn start() -> std::sync::Arc<Snapshot> {
    let found = timed("connect, now", || connect("")).expect("connects");
    let server = found["DomainController"].as_str().expect("a server");
    timed("read everything, now", || snapshot::current(server)).expect("reads")
}

#[test]
#[ignore = "needs a real domain"]
fn live_connection_matches() {
    let new = timed("connect, now", || connect("")).expect("connects");
    let server = new["DomainController"].clone();
    let old = timed("connect, before (starts PowerShell)", || {
        script(
            connection::TEST_CONNECTION_SCRIPT,
            &json!({ "serverOverride": server }),
        )
    });
    for (field, value) in old.as_object().expect("an object") {
        let same = value.as_str().map(str::to_lowercase)
            == new[field.as_str()].as_str().map(str::to_lowercase);
        println!("{field}: {}", if same { "same" } else { "DIFFERENT" });
    }
}

#[test]
#[ignore = "needs a real domain"]
fn live_lists_match() {
    let copy = start();
    let mut wrong = compare_lists(&copy, "everything by name", json!({}));
    wrong += compare_lists(
        &copy,
        "newest sign-in first",
        json!({ "sortBy": "LastLogonDate", "sortDesc": true }),
    );
    println!("TOTAL DIFFERENCES: {wrong}");
}

#[test]
#[ignore = "needs a real domain"]
fn live_searches_match() {
    let copy = start();
    let mut wrong = 0;
    for (term, lookup) in [("an", false), ("adm", true), ("s*t", false)] {
        wrong += compare_lists(
            &copy,
            &format!("search, {} letters", term.len()),
            json!({ "searchTerms": [term], "lookupMode": lookup }),
        );
    }
    let folder = super::model::folder(&copy.people[copy.people.len() / 2].dn).to_string();
    wrong += compare_lists(&copy, "one folder", json!({ "ouScopes": [folder] }));
    println!("TOTAL DIFFERENCES: {wrong}");
}

#[test]
#[ignore = "needs a real domain"]
fn live_counts_match() {
    let copy = start();
    let scopes = [
        json!([]),
        json!([super::model::folder(&copy.people[copy.people.len() / 2].dn)]),
    ];
    for scope in scopes {
        let params = json!({ "server": copy.server, "ouScopes": scope });
        let old = timed("overview, before", || {
            script(connection::DASHBOARD_STATS_SCRIPT, &params)
        });
        let limits = Folders::from(&params);
        let new = timed("overview, now", || answers::overview(&copy, &limits, now()));
        for (field, value) in old.as_object().expect("an object") {
            if !value.is_number() {
                continue;
            }
            let same = *value == new[field.as_str()];
            println!("{field}: {}", if same { "same" } else { "DIFFERENT" });
        }
        compare(
            "locked list",
            &rows(&old["locked_accounts"]),
            &rows(&new["locked_accounts"]),
            "DistinguishedName",
        );
        compare(
            "folders",
            &rows(&old["folders"]),
            &rows(&new["folders"]),
            "dn",
        );
    }
}

// Each part reads on its own, so they can run side by side.
#[test]
#[ignore = "needs a real domain"]
fn live_reports_people_match() {
    compare_reports(&[
        "locked_accounts",
        "disabled_accounts",
        "inactive_users",
        "expiring_passwords",
        "never_logged_in",
        "no_email",
        "password_never_expires",
    ]);
}

#[test]
#[ignore = "needs a real domain"]
fn live_reports_groups_match() {
    compare_reports(&["empty_groups", "large_groups", "group_nesting_depth"]);
}

#[test]
#[ignore = "needs a real domain"]
fn live_reports_computers_match() {
    compare_reports(&[
        "computer_os_breakdown",
        "computers_not_reporting",
        "outdated_operating_systems",
    ]);
}

#[test]
#[ignore = "needs a real domain"]
fn live_reports_admins_match() {
    compare_reports(&["privileged_accounts", "stale_privileged_accounts"]);
}

#[test]
#[ignore = "needs a real domain"]
fn live_reports_services_match() {
    compare_reports(&[
        "service_accounts",
        "spn_accounts",
        "old_password_active_users",
    ]);
}

#[test]
#[ignore = "needs a real domain"]
fn live_reports_rights_match() {
    compare_reports(&["delegation_enabled", "admincount_accounts"]);
}

#[test]
#[ignore = "needs a real domain"]
fn live_reports_history_match() {
    compare_reports(&["sidhistory_present"]);
}

#[test]
#[ignore = "needs a real domain"]
fn live_reports_disabled_match() {
    compare_reports(&["disabled_accounts_in_groups"]);
}

/// Says whether names only come in another order, and how far days are apart.
fn explain_differences(old: &[Value], new: &[Value]) {
    let names = |row: &Value| {
        let text = text(row, "NestedGroups");
        let mut names: Vec<String> = text.split("; ").map(str::to_string).collect();
        names.sort();
        names
    };
    let mut days: BTreeMap<i64, usize> = BTreeMap::new();
    let mut other_names = 0;
    for a in old {
        let Some(b) = new
            .iter()
            .find(|b| b["DistinguishedName"] == a["DistinguishedName"])
        else {
            continue;
        };
        other_names += usize::from(names(a) != names(b));
        if let (Some(x), Some(y)) = (a["PasswordAgeDays"].as_i64(), b["PasswordAgeDays"].as_i64()) {
            *days.entry(y - x).or_default() += 1;
        }
    }
    if other_names > 0 {
        println!("    nested groups that are not the same: {other_names}");
    }
    if !days.is_empty() {
        println!("    password age, days apart and how many: {days:?}");
    }
}

/// A folder that is gone must be an error, never an empty list.
#[test]
#[ignore = "needs a real domain"]
fn live_missing_folder_is_an_error() {
    let copy = start();
    let ask = |more: Value| {
        let mut params = json!({ "server": copy.server });
        for (key, value) in more.as_object().into_iter().flatten() {
            params[key.as_str()] = value.clone();
        }
        timed("one question", || {
            tauri::async_runtime::block_on(super::answer_or(
                params,
                |_| Some(json!("memory")),
                || Ok("script".to_string()),
            ))
        })
    };
    for group in &copy.groups {
        let place = json!({ "ouDn": super::model::folder(&group.dn) });
        assert!(super::unknown_folder(&copy, &place).is_none());
    }
    let gone = format!("OU=canopy-not-there,{}", copy.base);
    let there = super::model::folder(&copy.people[0].dn).to_string();
    let error = ask(json!({ "ouScopes": [there, gone] })).expect_err("is gone");
    assert!(error.contains("Remove it in Settings"));
    assert_eq!(ask(json!({ "ouScopes": [there] })).unwrap(), "\"memory\"");
    assert_eq!(ask(json!({ "ouDn": there })).unwrap(), "\"memory\"");
    assert_eq!(ask(json!({ "ouDn": gone })).unwrap(), "script");

    let scope = Folders::from(&json!({ "ouScopes": [gone] }));
    for id in [
        "privileged_accounts",
        "service_accounts",
        "group_nesting_depth",
    ] {
        assert!(
            super::reports::run(&copy, id, &scope, now()).is_none(),
            "{id}"
        );
    }
    println!("missing folder: ok, {} folders known", copy.folders.len());
}

/// Every report again with Settings limited to two folders.
#[test]
#[ignore = "needs a real domain"]
fn live_reports_in_scope_match() {
    let copy = start();
    let folder = |dn: &str| super::model::folder(dn).to_string();
    let scopes = [
        folder(&copy.people[copy.people.len() / 2].dn),
        folder(folder(&copy.groups[copy.groups.len() / 2].dn).as_str()),
    ];
    compare_reports_in(&copy, &reports::REPORT_TYPES, json!(scopes));
}

fn compare_reports(ids: &[&str]) {
    compare_reports_in(&start(), ids, json!([]));
}

fn compare_reports_in(copy: &Snapshot, ids: &[&str], scopes: Value) {
    let params = json!({ "server": copy.server, "ouScopes": scopes });
    for id in ids {
        let fast = timed(&format!("{id}, now"), || {
            super::reports::run(copy, id, &Folders::from(&params), now())
        });
        let Some(new) = fast else {
            println!("{id}: NOT ANSWERED");
            continue;
        };
        let text = reports::report_script(id).expect("a script");
        let raw = timed(id, || execute_ps_report(&text, &params)).expect("runs");
        let old = serde_json::from_str(raw.trim()).expect("JSON");
        let key = if *id == "computer_os_breakdown" {
            "os"
        } else {
            "DistinguishedName"
        };
        let (old, new) = (rows(&old), rows(&new));
        compare(id, &old, &new, key);
        explain_differences(&old, &new);
    }
}

#[test]
#[ignore = "needs a real domain"]
fn live_folders_and_memberships_match() {
    let copy = start();
    let params = json!({ "server": copy.server });
    let old = timed("folders, before", || {
        script(directory::GET_OU_TREE_SCRIPT, &params)
    });
    let new = timed("folders, now", || folders(&copy.server)).expect("reads");
    compare("folders", &rows(&old), &rows(&new), "dn");

    let dn = super::model::folder(&copy.people[copy.people.len() / 2].dn).to_string();
    let old = script(
        directory::GET_OU_CONTENTS_SCRIPT,
        &json!({ "server": copy.server, "ouDn": dn }),
    );
    compare(
        "folder contents",
        &rows(&old),
        &rows(&answers::folder_contents(&copy, &dn)),
        "dn",
    );

    let step = copy.people.len() / 20;
    for person in copy.people.iter().step_by(step.max(1)) {
        let params = json!({ "server": copy.server, "sam": person.sam });
        let mut old = rows(&script(&users::get_user_groups_script(), &params));
        old.sort_by_cached_key(|g| super::text::sort_key(g["Name"].as_str().unwrap_or_default()));
        let new = groups_of(&copy.server, Kind::Person, &person.sam).expect("reads");
        compare(
            "one person's groups",
            &old,
            &rows(&new),
            "DistinguishedName",
        );
    }
    let step = copy.computers.len() / 8;
    for computer in copy.computers.iter().step_by(step.max(1)) {
        let params = json!({ "server": copy.server, "name": computer.name });
        let old = rows(&script(&computers::get_computer_groups_script(), &params));
        let new = timed("one computer's groups, now", || {
            groups_of(&copy.server, Kind::Computer, &computer.name)
        })
        .expect("reads");
        compare(
            "one computer's groups",
            &old,
            &rows(&new),
            "DistinguishedName",
        );
    }
}

#[test]
#[ignore = "needs a real domain"]
fn live_keeping_fresh_is_quick() {
    let copy = start();
    let pulse = timed("lockout check", || snapshot::pulse(&copy.server)).expect("checks");
    println!("version after the lockout check: {}", pulse.version);
    timed("read everything again", || snapshot::reread(&copy.server)).expect("reads");
}

#[test]
#[ignore = "needs a real domain"]
fn live_member_counts_match() {
    let copy = start();
    let mut biggest: Vec<&super::model::Group> = copy.groups.iter().collect();
    biggest.sort_by_key(|g| std::cmp::Reverse(g.members));
    let step = (biggest.len() / 40).max(1);
    let dns: Vec<&str> = biggest
        .iter()
        .take(10)
        .chain(biggest.iter().step_by(step))
        .map(|g| g.dn.as_str())
        .collect();
    let params = json!({ "server": copy.server, "groupDns": dns });
    println!("most members in one group: {:?}", biggest[0].members);
    let old = script(&groups::get_group_member_counts_script(), &params);
    let new = answers::member_counts(&copy, &params);
    compare(
        "member counts",
        &rows(&old),
        &rows(&new),
        "DistinguishedName",
    );
    let zero = rows(&old).iter().filter(|r| r["MemberCount"] == 0).count();
    for (a, b) in rows(&old).iter().zip(rows(&new)).take(14) {
        println!("  {} and {}", a["MemberCount"], b["MemberCount"]);
    }
    println!("counted as zero by the script: {zero} of {}", dns.len());
}

#[test]
#[ignore = "needs a real domain"]
fn live_sorting_by_members_matches() {
    let copy = start();
    let params = list_params(
        &copy.server,
        json!({ "sortBy": "MemberCount", "sortDesc": true }),
    );
    let old = timed("groups by members, before", || {
        script(&groups::get_groups_script(), &params)
    });
    let new = timed("groups by members, now", || {
        answers::groups(&copy, &Ask::from(&params))
    });
    compare(
        "groups by members",
        &rows(&old["items"]),
        &rows(&new["items"]),
        "DistinguishedName",
    );
}

#[test]
#[ignore = "needs a real domain"]
fn live_addresses_match() {
    let copy = start();
    let params = list_params(&copy.server, json!({}));
    let old = script(&computers::get_computers_script(), &params);
    let new = timed("computers with addresses, now", || {
        answers::computers(&copy, &Ask::from(&params), addresses)
    });
    let mut kinds: BTreeMap<&str, usize> = BTreeMap::new();
    for (a, b) in rows(&old["items"]).iter().zip(rows(&new["items"])) {
        let kind = match (a["IPv4Address"].as_str(), b["IPv4Address"].as_str()) {
            (x, y) if x == y => "same",
            (None, Some(_)) => "only found now",
            (Some(_), None) => "only found before",
            _ => "both found, not the same one",
        };
        *kinds.entry(kind).or_default() += 1;
    }
    println!("{kinds:?}");
}

#[test]
#[ignore = "needs a real domain"]
fn live_systems_match() {
    let copy = start();
    let params = json!({ "server": copy.server, "ouScopes": [] });
    let text = reports::report_script("computer_os_breakdown").expect("a script");
    let count = |list: Vec<Value>| -> BTreeMap<String, i64> {
        list.iter()
            .map(|r| (r["os"].to_string(), r["Count"].as_i64().unwrap_or(0)))
            .collect()
    };
    let list = rows(&script(&text, &params));
    let fast = rows(&answers::systems(&copy, &Folders::from(&params)));
    for (a, b) in list.iter().zip(&fast).filter(|(a, b)| a != b) {
        println!("  {a} and {b}");
    }
    let old = count(list);
    let new = count(rows(&answers::systems(&copy, &Folders::from(&params))));
    for (os, n) in &old {
        if new.get(os) != Some(n) {
            println!("before only: {os} {n}");
        }
    }
    for (os, n) in &new {
        if old.get(os) != Some(n) {
            println!("now only: {os} {n}");
        }
    }
}

#[test]
#[ignore = "needs a real domain"]
fn live_sign_in_order_matches() {
    let copy = start();
    let params = list_params(
        &copy.server,
        json!({ "sortBy": "LastLogonDate", "sortDesc": true }),
    );
    let old = rows(&script(&users::get_users_script(), &params)["items"]);
    // Read again, so both sides are seconds apart.
    let copy = snapshot::reread(&copy.server).expect("reads");
    let new = rows(&answers::users(&copy, &Ask::from(&params))["items"]);
    compare("people", &old, &new, "DistinguishedName");
    let same_date = |row: &Value| row["LastLogonDate"].clone();
    let ms = |row: &Value| -> Option<i64> {
        let text = row["LastLogonDate"].as_str()?;
        text.trim_matches(|c: char| !c.is_ascii_digit())
            .parse()
            .ok()
    };
    for a in &old {
        let b = new
            .iter()
            .find(|b| b["DistinguishedName"] == a["DistinguishedName"]);
        if let Some(b) = b.filter(|b| same_date(a) != same_date(b)) {
            let age = |row| ms(row).map(|at| (now() - at) / 1000);
            println!("  seconds ago: {:?} and {:?}", age(a), age(b));
        }
    }
    let other_date = old
        .iter()
        .zip(&new)
        .filter(|(a, b)| same_date(a) != same_date(b))
        .count();
    println!("places where the date itself differs: {other_date}");
}

/// Calls the commands the screens call, in the order they call them.
#[test]
#[ignore = "needs a real domain"]
fn live_commands_from_a_cold_start() {
    use crate::commands::live;
    use tauri::async_runtime::block_on;

    let read = |text: Result<String, String>| -> Value {
        serde_json::from_str(&text.expect("answers")).expect("JSON")
    };
    let total = |answer: &Value| answer["total"].as_u64().unwrap_or(0);
    let start = Instant::now();
    let found = read(timed("sign in", || {
        block_on(connection::test_connection(None))
    }));
    let server = text(&found, "DomainController");
    read(timed("overview", || {
        block_on(connection::get_dashboard_stats(server.clone(), None))
    }));
    println!(
        "  from nothing to the overview: {} ms",
        start.elapsed().as_millis()
    );

    let people = read(timed("users, one page", || {
        block_on(users::get_users(
            server.clone(),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        ))
    }));
    let machines = read(timed("computers, one page", || {
        block_on(computers::get_computers(
            server.clone(),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        ))
    }));
    let names = rows(&machines["items"])
        .iter()
        .map(|c| text(c, "DNSHostName"))
        .collect();
    let found = read(timed("their addresses", || {
        block_on(live::get_computer_addresses(names))
    }));
    let teams = read(timed("groups by members, one page", || {
        block_on(groups::get_groups(
            server.clone(),
            None,
            None,
            None,
            None,
            Some("MemberCount".to_string()),
            Some("desc".to_string()),
            None,
            None,
        ))
    }));
    println!(
        "  {} people, {} computers, {} addresses on the page, {} groups",
        total(&people),
        total(&machines),
        found.as_object().map_or(0, |f| f.len()),
        total(&teams)
    );
    let pulse = read(timed("background check", || {
        block_on(live::directory_pulse(server.clone()))
    }));
    println!("  version: {}", pulse["version"]);
    let fresh = timed("refresh", || {
        block_on(live::refresh_directory(server.clone()))
    });
    println!("  read again: {fresh:?}");
}
