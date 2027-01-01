//! Tests that every command script holds no values and treats every value as
//! data. Windows-only tests run the real scripts in Windows PowerShell 5.1
//! against stubbed AD cmdlets (see `test_support::AD_STUBS`), so no domain is
//! needed. Live AD behaviour is still checked by hand.

use serde_json::{json, Value};

use super::{computers, connection, directory, groups, reports, users};
use crate::powershell::executor::{test_support::*, STDIN_READER};

fn all_scripts() -> Vec<(&'static str, String)> {
    let mut scripts = vec![
        ("STDIN_READER", STDIN_READER.to_string()),
        ("get_users", users::get_users_script()),
        ("get_user_detail", users::GET_USER_DETAIL_SCRIPT.to_string()),
        ("get_user_groups", users::get_user_groups_script()),
        (
            "reset_user_password",
            users::RESET_PASSWORD_SCRIPT.to_string(),
        ),
        ("unlock_user", users::UNLOCK_USER_SCRIPT.to_string()),
        ("toggle_user", users::TOGGLE_USER_SCRIPT.to_string()),
        ("create_user", users::CREATE_USER_SCRIPT.to_string()),
        ("update_user", users::UPDATE_USER_SCRIPT.to_string()),
        ("move_user", users::MOVE_USER_SCRIPT.to_string()),
        ("get_computers", computers::get_computers_script()),
        (
            "get_computer_detail",
            computers::GET_COMPUTER_DETAIL_SCRIPT.to_string(),
        ),
        (
            "get_computer_groups",
            computers::get_computer_groups_script(),
        ),
        (
            "toggle_computer",
            computers::TOGGLE_COMPUTER_SCRIPT.to_string(),
        ),
        ("move_computer", computers::MOVE_COMPUTER_SCRIPT.to_string()),
        ("get_groups", groups::get_groups_script()),
        (
            "get_group_member_counts",
            groups::get_group_member_counts_script(),
        ),
        (
            "get_group_members",
            groups::GET_GROUP_MEMBERS_SCRIPT.to_string(),
        ),
        (
            "add_group_member",
            groups::ADD_GROUP_MEMBER_SCRIPT.to_string(),
        ),
        (
            "remove_group_member",
            groups::REMOVE_GROUP_MEMBER_SCRIPT.to_string(),
        ),
        ("create_group", groups::CREATE_GROUP_SCRIPT.to_string()),
        (
            "test_connection",
            connection::TEST_CONNECTION_SCRIPT.to_string(),
        ),
        (
            "get_dashboard_stats",
            connection::DASHBOARD_STATS_SCRIPT.to_string(),
        ),
        (
            "get_computer_os_breakdown",
            connection::COMPUTER_OS_BREAKDOWN_SCRIPT.to_string(),
        ),
        ("get_ou_tree", directory::GET_OU_TREE_SCRIPT.to_string()),
        (
            "get_ou_contents",
            directory::GET_OU_CONTENTS_SCRIPT.to_string(),
        ),
    ];
    for report_type in reports::REPORT_TYPES {
        scripts.push((
            report_type,
            reports::report_script(report_type).expect("known report"),
        ));
    }
    scripts
}

#[test]
fn every_report_type_has_a_script() {
    for report_type in reports::REPORT_TYPES {
        assert!(
            reports::report_script(report_type).is_some(),
            "{report_type}"
        );
    }
    assert!(reports::report_script("not_a_report").is_none());
}

#[test]
fn scripts_hold_no_format_placeholders() {
    for (name, script) in all_scripts() {
        assert!(
            !script.contains("{{"),
            "{name} still has an escaped format brace"
        );
        for placeholder in [
            "{server}",
            "{sam}",
            "{name}",
            "{ou}",
            "{pw}",
            "{filter}",
            "{ous}",
            "{s}",
            "{helpers}",
        ] {
            assert!(
                !script.contains(placeholder),
                "{name} still has {placeholder}"
            );
        }
    }
}

#[cfg(windows)]
#[test]
fn every_script_parses_in_windows_powershell() {
    assert_scripts_parse(&all_scripts());
}

fn hostile_dn(value: &str) -> String {
    format!("OU={value},DC=example,DC=com")
}

/// The password from the manual test list: ; | & " ` and curly quotes, plus
/// a subexpression that would create the canary if it ever ran.
fn manual_test_password(canary: &std::path::Path) -> String {
    format!(
        "Aa1;|&\"`\u{2018}\u{2019}\u{201A}\u{201B}(x)$(New-Item -ItemType File -Path '{}')",
        canary.display()
    )
}

#[cfg(windows)]
#[test]
fn reset_password_sends_values_as_data() {
    let canary = canary_path("reset");
    let password = manual_test_password(&canary);
    let params = users::reset_password_params(" dc1.example.com ", "jdoe", true).expect("params");

    let (output, calls) = run_elevated(users::RESET_PASSWORD_SCRIPT, &params, Some(&password));

    assert!(output.contains("Password reset successfully"));
    assert_eq!(calls.len(), 2);
    assert_eq!(calls[0]["command"], "Set-ADAccountPassword");
    assert_eq!(calls[0]["Identity"], text("jdoe"));
    assert_eq!(calls[0]["Server"], text("dc1.example.com"));
    assert_eq!(calls[0]["Credential"], CREDENTIAL);
    assert_eq!(calls[0]["Reset"], true);
    assert_eq!(calls[0]["NewPassword"], secure(&password));
    assert_eq!(calls[1]["command"], "Set-ADUser");
    assert_eq!(calls[1]["ChangePasswordAtLogon"], true);
    assert!(!canary.exists());
}

#[cfg(windows)]
#[test]
fn unlock_sends_values_as_data() {
    let params = users::account_params("dc1", "jdoe").expect("params");
    let (output, calls) = run_elevated(users::UNLOCK_USER_SCRIPT, &params, None);

    assert!(output.contains("Account unlocked successfully"));
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0]["command"], "Unlock-ADAccount");
    assert_eq!(calls[0]["Identity"], text("jdoe"));
    assert_eq!(calls[0]["Credential"], CREDENTIAL);
}

#[cfg(windows)]
#[test]
fn toggle_user_chooses_the_cmdlet_from_data() {
    let mut params = users::account_params("dc1", "jdoe").expect("params");
    params["enable"] = json!(false);
    let (output, calls) = run_elevated(users::TOGGLE_USER_SCRIPT, &params, None);

    assert!(output.contains("Account disabled successfully"));
    assert_eq!(calls[0]["command"], "Disable-ADAccount");
    assert_eq!(calls[0]["Identity"], text("jdoe"));
}

#[cfg(windows)]
#[test]
fn create_user_sends_every_value_as_data() {
    let canary = canary_path("create");
    let hostile = hostile_values(&canary);
    let password = manual_test_password(&canary);
    let ou = hostile_dn(&hostile[1]);
    let params = users::create_user_params(
        "dc1",
        "new.user",
        &hostile[0],
        &hostile[2],
        &hostile[3],
        Some(&hostile[4]),
        Some(&hostile[5]),
        Some(&hostile[6]),
        &ou,
    )
    .expect("params");

    let (output, calls) = run_elevated(users::CREATE_USER_SCRIPT, &params, Some(&password));

    assert!(output.contains("User created successfully"));
    assert_eq!(calls.len(), 1);
    let call = &calls[0];
    assert_eq!(call["command"], "New-ADUser");
    assert_eq!(call["Name"], text(&hostile[0]));
    assert_eq!(call["DisplayName"], text(&hostile[0]));
    assert_eq!(call["SamAccountName"], text("new.user"));
    assert_eq!(call["GivenName"], text(&hostile[2]));
    assert_eq!(call["Surname"], text(&hostile[3]));
    assert_eq!(call["EmailAddress"], text(&hostile[4]));
    assert_eq!(call["Department"], text(&hostile[5]));
    assert_eq!(call["Title"], text(&hostile[6]));
    assert_eq!(call["Path"], text(&ou));
    assert_eq!(call["AccountPassword"], secure(&password));
    assert_eq!(call["Enabled"], true);
    assert_eq!(call["Credential"], CREDENTIAL);
    assert!(!canary.exists());
}

#[test]
fn create_user_accepts_any_password_character() {
    // The password never passes through the sanitizer; only shape-checked
    // fields do, and they accept the same characters.
    let params = users::create_user_params(
        "dc1",
        "new.user",
        "A; B | C & \"D\" `E` \u{2019}",
        "F",
        "G",
        None,
        None,
        None,
        "OU=Staff,DC=example,DC=com",
    )
    .expect("hostile text is accepted as data");
    assert_eq!(params["optional"], json!({}));
}

#[cfg(windows)]
#[test]
fn update_user_sends_values_as_data() {
    let canary = canary_path("update");
    let hostile = hostile_values(&canary);
    let mut params = users::account_params("dc1", "jdoe").expect("params");
    params["properties"] = json!({ "Description": hostile[2], "Title": hostile[7] });

    let (output, calls) = run_elevated(users::UPDATE_USER_SCRIPT, &params, None);

    assert!(output.contains("User updated successfully"));
    assert_eq!(calls[0]["command"], "Set-ADUser");
    assert_eq!(calls[0]["Description"], text(&hostile[2]));
    assert_eq!(calls[0]["Title"], text(&hostile[7]));
    assert!(!canary.exists());
}

#[cfg(windows)]
#[test]
fn move_user_sends_the_target_ou_as_data() {
    let canary = canary_path("move-user");
    let target = hostile_dn(&hostile_values(&canary)[0]);
    let params = users::move_params("dc1", "jdoe", &target).expect("params");

    let (output, calls) = run_elevated(users::MOVE_USER_SCRIPT, &params, None);

    assert!(output.contains("User moved successfully"));
    assert_eq!(calls[0]["command"], "Get-ADUser");
    assert_eq!(calls[0]["Identity"], text("jdoe"));
    assert_eq!(calls[1]["command"], "Move-ADObject");
    assert_eq!(
        calls[1]["Identity"],
        text("CN=stubuser,OU=Stub,DC=example,DC=com")
    );
    assert_eq!(calls[1]["TargetPath"], text(&target));
    assert_eq!(calls[1]["Credential"], CREDENTIAL);
    assert!(!canary.exists());
}

#[cfg(windows)]
#[test]
fn move_computer_sends_the_target_ou_as_data() {
    let canary = canary_path("move-pc");
    let target = hostile_dn(&hostile_values(&canary)[3]);
    let params = computers::move_computer_params("dc1", "PC-01", &target).expect("params");

    let (output, calls) = run_elevated(computers::MOVE_COMPUTER_SCRIPT, &params, None);

    assert!(output.contains("Computer moved successfully"));
    assert_eq!(calls[0]["command"], "Get-ADComputer");
    assert_eq!(calls[0]["Identity"], text("PC-01"));
    assert_eq!(calls[1]["command"], "Move-ADObject");
    assert_eq!(calls[1]["TargetPath"], text(&target));
    assert!(!canary.exists());
}

#[cfg(windows)]
#[test]
fn toggle_computer_targets_the_machine_account() {
    let mut params = computers::computer_params("dc1", "PC-01").expect("params");
    params["enable"] = json!(true);
    let (output, calls) = run_elevated(computers::TOGGLE_COMPUTER_SCRIPT, &params, None);

    assert!(output.contains("Computer enabled successfully"));
    assert_eq!(calls[0]["command"], "Enable-ADAccount");
    assert_eq!(calls[0]["Identity"], text("PC-01$"));
}

#[cfg(windows)]
#[test]
fn group_add_and_remove_send_values_as_data() {
    let canary = canary_path("group");
    let group = hostile_values(&canary)[1].clone();
    let params = groups::group_member_params("dc1", &group, "jdoe").expect("params");

    let (added, add_calls) = run_elevated(groups::ADD_GROUP_MEMBER_SCRIPT, &params, None);
    let (removed, remove_calls) = run_elevated(groups::REMOVE_GROUP_MEMBER_SCRIPT, &params, None);

    assert!(added.contains("Member added successfully"));
    assert_eq!(add_calls[0]["command"], "Add-ADGroupMember");
    assert_eq!(add_calls[0]["Identity"], text(&group));
    assert_eq!(add_calls[0]["Members"], text("jdoe"));
    assert_eq!(add_calls[0]["Credential"], CREDENTIAL);

    assert!(removed.contains("Member removed successfully"));
    assert_eq!(remove_calls[0]["command"], "Remove-ADGroupMember");
    assert_eq!(remove_calls[0]["Identity"], text(&group));
    assert_eq!(remove_calls[0]["Members"], text("jdoe"));
    assert!(!canary.exists());
}

#[cfg(windows)]
#[test]
fn create_group_sends_values_as_data() {
    let canary = canary_path("new-group");
    let hostile = hostile_values(&canary);
    let ou = hostile_dn(&hostile[6]);
    let params = json!({
        "server": "dc1",
        "name": hostile[0],
        "sam": "grp01",
        "groupScope": "Global",
        "groupCategory": "Security",
        "ouPath": ou,
        "description": hostile[5],
    });

    let (output, calls) = run_elevated(groups::CREATE_GROUP_SCRIPT, &params, None);

    assert!(output.contains("Group created successfully"));
    assert_eq!(calls[0]["command"], "New-ADGroup");
    assert_eq!(calls[0]["Name"], text(&hostile[0]));
    assert_eq!(calls[0]["Path"], text(&ou));
    assert_eq!(calls[0]["Description"], text(&hostile[5]));
    assert!(!canary.exists());
}

fn parse_json(output: &str) -> Value {
    serde_json::from_str(output.trim()).unwrap_or_else(|e| panic!("not JSON ({e}): {output}"))
}

#[cfg(windows)]
#[test]
fn user_search_sends_terms_and_scopes_as_data() {
    let canary = canary_path("search-users");
    let hostile = hostile_values(&canary);
    let scope = hostile_dn(&hostile[2]);
    let params = users::get_users_params(
        "dc1".to_string(),
        Some("locked".to_string()),
        Some(hostile[0].clone()),
        Some(vec![scope.clone()]),
        Some(2),
        Some(25),
        Some("Department".to_string()),
        Some("desc".to_string()),
        None,
        None,
    )
    .expect("params");

    let (output, calls) = run_read(&users::get_users_script(), &params);

    let result = parse_json(&output);
    assert_eq!(result["page"], 2);
    assert_eq!(result["page_size"], 25);
    assert_eq!(result["total"], 1);
    assert_eq!(calls[0]["command"], "Get-ADUser");
    assert_eq!(calls[0]["SearchBase"], text(&scope));
    let expected_terms: Vec<Value> = params["searchTerms"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| text(&format!("*{}*", t.as_str().unwrap())))
        .collect();
    assert_eq!(calls[0]["terms"], json!(expected_terms));
    assert!(!canary.exists());
}

#[cfg(windows)]
#[test]
fn group_and_computer_search_send_terms_as_data() {
    let canary = canary_path("search-other");
    let hostile = hostile_values(&canary);

    let group_params = groups::get_groups_params(
        "dc1".to_string(),
        Some(hostile[1].clone()),
        None,
        None,
        None,
        None,
        None,
        None,
        None,
    )
    .expect("group params");
    let (group_output, group_calls) = run_read(&groups::get_groups_script(), &group_params);
    assert_eq!(parse_json(&group_output)["total"], 1);
    assert_eq!(
        group_calls[0]["terms"],
        json!([text(&format!("*{}*", hostile[1]))])
    );

    let computer_params = computers::get_computers_params(
        "dc1".to_string(),
        Some(hostile[3].clone()),
        None,
        None,
        None,
        None,
        None,
        Some(true),
        Some(true),
    )
    .expect("computer params");
    let (computer_output, computer_calls) =
        run_read(&computers::get_computers_script(), &computer_params);
    assert_eq!(parse_json(&computer_output)["total"], 1);
    assert_eq!(
        computer_calls[0]["terms"],
        json!([text(&format!("*{}*", hostile[3]))])
    );
    assert!(!canary.exists());
}

/// Runs every read script, scoped and unscoped, against the stubs and checks
/// each returns JSON. This catches runtime errors the parser cannot.
#[cfg(windows)]
#[test]
fn read_scripts_run_against_stubs() {
    let canary = canary_path("reads");
    let hostile = hostile_values(&canary);
    let scope = hostile_dn(&hostile[0]);

    for scopes in [json!([]), json!([scope.clone()])] {
        let scoped = json!({ "server": "dc1", "ouScopes": scopes });
        let mut cases: Vec<(String, String, Value)> = vec![
            (
                "dashboard".into(),
                connection::DASHBOARD_STATS_SCRIPT.into(),
                scoped.clone(),
            ),
            (
                "os breakdown".into(),
                connection::COMPUTER_OS_BREAKDOWN_SCRIPT.into(),
                scoped.clone(),
            ),
        ];
        for report_type in reports::REPORT_TYPES {
            cases.push((
                report_type.into(),
                reports::report_script(report_type).unwrap(),
                scoped.clone(),
            ));
        }
        for (name, script, params) in cases {
            let (output, _) = run_read(&script, &params);
            parse_json(&output);
            assert!(!canary.exists(), "{name} executed a value as code");
        }
    }

    let single = vec![
        (
            "connection",
            connection::TEST_CONNECTION_SCRIPT.to_string(),
            json!({ "serverOverride": hostile[1] }),
        ),
        (
            "ou tree",
            directory::GET_OU_TREE_SCRIPT.to_string(),
            json!({ "server": "dc1" }),
        ),
        (
            "ou contents",
            directory::GET_OU_CONTENTS_SCRIPT.to_string(),
            json!({ "server": "dc1", "ouDn": scope }),
        ),
        (
            "user detail",
            users::GET_USER_DETAIL_SCRIPT.to_string(),
            json!({ "server": "dc1", "sam": "jdoe" }),
        ),
        (
            "user groups",
            users::get_user_groups_script(),
            json!({ "server": "dc1", "sam": "jdoe" }),
        ),
        (
            "computer detail",
            computers::GET_COMPUTER_DETAIL_SCRIPT.to_string(),
            json!({ "server": "dc1", "name": "PC-01" }),
        ),
        (
            "computer groups",
            computers::get_computer_groups_script(),
            json!({ "server": "dc1", "name": "PC-01" }),
        ),
        (
            "group members",
            groups::GET_GROUP_MEMBERS_SCRIPT.to_string(),
            json!({ "server": "dc1", "groupName": hostile[2] }),
        ),
        (
            "member counts",
            groups::get_group_member_counts_script(),
            json!({ "server": "dc1", "groupDns": [scope] }),
        ),
    ];
    for (name, script, params) in single {
        let (output, calls) = run_read(&script, &params);
        parse_json(&output);
        assert!(!calls.is_empty(), "{name} made no AD call");
        assert!(!canary.exists(), "{name} executed a value as code");
    }

    let (connection_output, connection_calls) = run_read(
        connection::TEST_CONNECTION_SCRIPT,
        &json!({ "serverOverride": hostile[1] }),
    );
    assert_eq!(parse_json(&connection_output)["DNSRoot"], "example.com");
    assert_eq!(connection_calls[0]["Server"], text(&hostile[1]));
}

/// Sorting by status used to fail: `return if (...)` is not valid at run time
/// in Windows PowerShell, and the parser does not catch it.
#[cfg(windows)]
#[test]
fn every_sort_column_works() {
    for sort in [
        "Name",
        "SamAccountName",
        "Description",
        "Department",
        "Enabled",
        "LastLogonDate",
        "OperatingSystem",
        "IPv4Address",
    ] {
        let users = users::get_users_params(
            "dc1".to_string(),
            None,
            None,
            None,
            None,
            None,
            Some(sort.to_string()),
            None,
            None,
            None,
        )
        .expect("params");
        assert_eq!(
            parse_json(&run_read(&users::get_users_script(), &users).0)["total"],
            1,
            "users by {sort}"
        );

        let computers = computers::get_computers_params(
            "dc1".to_string(),
            None,
            None,
            None,
            None,
            Some(sort.to_string()),
            None,
            None,
            None,
        )
        .expect("params");
        assert_eq!(
            parse_json(&run_read(&computers::get_computers_script(), &computers).0)["total"],
            1,
            "computers by {sort}"
        );
    }
}

/// AD returns group type and scope as enums, which Windows PowerShell writes to
/// JSON as numbers. Any enum shows whether the script turns them into text.
#[cfg(windows)]
#[test]
fn group_type_and_scope_are_text() {
    let enum_group = r#"function New-CanopyStubObject([string] $Name) {
    [pscustomobject]@{
        Name = $Name; SamAccountName = $Name; DisplayName = $Name; DistinguishedName = "CN=$Name,DC=example,DC=com"
        GroupCategory = [System.DayOfWeek]::Monday; GroupScope = [System.DayOfWeek]::Friday
        Members = @('CN=a', 'CN=b'); MemberOf = @(); Enabled = $false; adminCount = 1
    }
}
"#;
    let groups = groups::get_groups_params(
        "dc1".to_string(),
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
    )
    .expect("params");
    let person = json!({ "server": "dc1", "sam": "jdoe", "name": "PC-01" });
    for (name, script, params) in [
        ("groups", groups::get_groups_script(), groups),
        (
            "user groups",
            users::get_user_groups_script(),
            person.clone(),
        ),
        (
            "computer groups",
            computers::get_computer_groups_script(),
            person,
        ),
    ] {
        let (output, _) = run_read(&format!("{enum_group}{script}"), &params);
        let value = parse_json(&output);
        let row = value.get("items").map(|items| &items[0]).unwrap_or(&value);
        assert_eq!(row["GroupCategory"], "Monday", "{name}: {output}");
        assert_eq!(row["GroupScope"], "Friday", "{name}");
    }
}

/// What each report asks AD for: its command, properties and whether it names a
/// filter. A property a report does not use must not be read.
#[cfg(windows)]
#[test]
fn reports_ask_only_for_what_they_show() {
    let scope = "OU=Staff,DC=example,DC=com";
    for report_type in reports::REPORT_TYPES {
        let script = reports::report_script(report_type).unwrap();
        let body = script.strip_prefix(reports::REPORT_HELPERS).unwrap();
        for scopes in [json!([]), json!([scope])] {
            let params = json!({ "server": "dc1", "ouScopes": scopes });
            let (_, calls) = run_read(&script, &params);
            assert!(!calls.is_empty(), "{report_type} read nothing");
            for call in calls {
                let whole_list = call.get("LDAPFilter").is_none();
                for asked in call["Properties"].as_array().into_iter().flatten() {
                    let name = ALL_PROPERTIES.iter().find(|name| text(name) == *asked);
                    let name = name.unwrap_or_else(|| panic!("{report_type} asks for {asked}"));
                    let uses = body.matches(name).count();
                    assert!(uses > 1, "{report_type} reads {name} and does not use it");
                    assert!(
                        *name != "ServicePrincipalName"
                            || (report_type == "service_accounts" && !whole_list),
                        "{report_type} reads service names"
                    );
                }
                // Only these need every record: one counts all computers, one
                // follows nesting, and one names the groups of people in scope.
                let needs_all = [
                    "computer_os_breakdown",
                    "group_nesting_depth",
                    "disabled_accounts_in_groups",
                ];
                let command = call["command"].as_str().unwrap();
                if command != "Get-ADGroupMember" && whole_list {
                    assert!(needs_all.contains(&report_type), "{report_type} reads all");
                }
                let domain_wide = command == "Get-ADGroupMember"
                    || (report_type == "disabled_accounts_in_groups" && command == "Get-ADGroup");
                if scopes == json!([scope]) && !domain_wide {
                    assert_eq!(call["SearchBase"], text(scope), "{report_type}");
                } else {
                    assert!(call.get("SearchBase").is_none(), "{report_type}");
                }
            }
        }
    }
}

/// Every property a report may name.
#[cfg(windows)]
const ALL_PROPERTIES: [&str; 23] = [
    "DisplayName",
    "EmailAddress",
    "Department",
    "Description",
    "LastLogonDate",
    "LockedOut",
    "WhenChanged",
    "WhenCreated",
    "PasswordLastSet",
    "PasswordNeverExpires",
    "msDS-UserPasswordExpiryTimeComputed",
    "OperatingSystem",
    "OperatingSystemVersion",
    "Members",
    "MemberOf",
    "PrimaryGroup",
    "ServicePrincipalName",
    "msDS-SupportedEncryptionTypes",
    "TrustedForDelegation",
    "TrustedToAuthForDelegation",
    "msDS-AllowedToDelegateTo",
    "SIDHistory",
    "adminCount",
];

/// A failed user lookup must fail the dashboard. It used to report zero locked
/// accounts, which reads as all clear.
#[cfg(windows)]
#[test]
fn dashboard_never_reports_zero_for_a_failure() {
    let params = json!({ "server": "dc1", "ouScopes": [] });
    let broken_users = format!(
        "function Get-ADUser {{ throw 'no answer' }}\n{}",
        connection::DASHBOARD_STATS_SCRIPT
    );
    let result = crate::powershell::executor::execute_ps_script(&stubbed(&broken_users), &params);
    assert!(result.expect_err("must fail").contains("no answer"));

    let broken_groups = format!(
        "function Get-ADGroup {{ throw 'no answer' }}\n{}",
        connection::DASHBOARD_STATS_SCRIPT
    );
    let stats = parse_json(&run_read(&broken_groups, &params).0);
    assert_eq!(stats["total_groups"], Value::Null);
    assert_eq!(stats["total_computers"], 1);
    assert_eq!(stats["locked_users"], 1);
    assert_eq!(stats["locked_accounts"][0]["SamAccountName"], "stubuser");
    assert_eq!(
        stats["folders"],
        json!([{ "dn": "OU=Stub,DC=example,DC=com", "users": 1 }])
    );
}

#[cfg(windows)]
#[test]
fn outdated_report_reads_the_ad_version_format() {
    let body = reports::report_script("outdated_operating_systems").expect("report");
    let helpers = body
        .split("$today = Get-Date")
        .next()
        .expect("helpers come first");
    let script = format!(
        r#"{helpers}
$out = @()
foreach ($case in @($params.cases)) {{
    $out += [string](Get-OperatingSystemRisk ([string]$case.os) ([string]$case.version) ([datetime]'2026-12-31'))
}}
ConvertTo-Json -InputObject $out -Compress"#
    );
    let cases = [
        ("Windows 11 Enterprise", "10.0 (26100)", ""),
        (
            "Windows 11 Pro",
            "10.0 (26100)",
            "Windows 11 24H2, support ended Oct 2026",
        ),
        (
            "Windows 11 Enterprise",
            "10.0 (22631)",
            "Windows 11 23H2, support ended Nov 2026",
        ),
        ("Windows 11 Enterprise", "10.0 (26200)", ""),
        (
            "Windows 10 Enterprise",
            "10.0 (19045)",
            "Windows 10, support ended Oct 2025",
        ),
        ("Windows 10 Enterprise LTSC", "10.0 (19044)", ""),
        (
            "Windows XP Professional",
            "5.1",
            "Unsupported Windows client",
        ),
        (
            "Windows Server 2012 R2 Standard",
            "6.3 (9600)",
            "Unsupported Windows Server",
        ),
        ("Windows Server 2022 Datacenter", "10.0 (20348)", ""),
        ("macOS", "14.5", ""),
    ];
    let params = json!({
        "server": "dc1",
        "ouScopes": [],
        "cases": cases.iter().map(|(os, version, _)| json!({ "os": os, "version": version })).collect::<Vec<_>>(),
    });
    let (output, _) = run_read(&script, &params);
    let expected: Vec<&str> = cases.iter().map(|(_, _, risk)| *risk).collect();
    assert_eq!(parse_json(&output), json!(expected));
}

/// The support dates are written down twice, for the fast report and for the
/// PowerShell one. Both must say the same about every system.
#[cfg(windows)]
#[test]
fn both_past_support_reports_agree() {
    let systems = [
        "Windows 11 Pro",
        "Windows 11 Enterprise",
        "Windows 11 Enterprise LTSC",
        "Windows 10 Pro",
        "Windows 10 Enterprise LTSC",
        "Windows 10 Enterprise 2016 LTSB",
        "Windows 7 Professional",
        "Windows 8.1 Pro",
        "Windows Server 2008 R2 Standard",
        "Windows Server\u{ae} 2008 Standard",
        "Windows Server 2016 Standard",
        "Windows Server 2022 Datacenter",
        "Windows 2000 Server",
        "Ubuntu",
    ];
    let versions = [
        "",
        "5.1",
        "10.0 (14393)",
        "10.0 (17763)",
        "10.0 (19045)",
        "10.0 (22000)",
        "10.0 (22621)",
        "10.0 (22631)",
        "10.0 (26100)",
        "10.0.26200",
        "10.0 (99999)",
    ];
    let days = [
        "20230101", "20231010", "20241008", "20251013", "20251014", "20251111", "20261110",
        "20270111", "20270112", "20271012", "20281010",
    ];
    let helpers = reports::report_script("outdated_operating_systems").expect("report");
    let helpers = helpers
        .split("$today = Get-Date")
        .next()
        .expect("helpers come first");
    let script = format!(
        r#"{helpers}
$out = @(foreach ($day in @($params.days)) {{
    $today = [datetime]::ParseExact($day, 'yyyyMMdd', [Globalization.CultureInfo]::InvariantCulture)
    foreach ($os in @($params.systems)) {{
        foreach ($version in @($params.versions)) {{ [string](Get-OperatingSystemRisk $os $version $today) }}
    }}
}})
ConvertTo-Json -InputObject $out -Compress"#
    );
    let params = json!({
        "server": "dc1", "ouScopes": [], "days": days, "systems": systems, "versions": versions,
    });
    let old = parse_json(&run_read(&script, &params).0);
    let mut at = 0;
    for day in days {
        let now = crate::directory::model::from_ldap_time(&format!("{day}000000")).expect("a day");
        for system in systems {
            for version in versions {
                let new = crate::directory::reports::support_ended(system, version, now);
                assert_eq!(old[at], new.unwrap_or_default(), "{system} {version} {day}");
                at += 1;
            }
        }
    }
    assert_eq!(old.as_array().map(Vec::len), Some(at));
}

#[cfg(windows)]
#[test]
fn group_names_with_commas_stay_whole() {
    let script = format!(
        "{}\nConvertTo-Json -InputObject @(@($params.dns) | ForEach-Object {{ Get-CanopyDnName $_ }}) -Compress",
        crate::powershell::scripts::DN_NAME_HELPER
    );
    let (output, _) = run_read(
        &script,
        &json!({ "dns": ["CN=Doe\\, Jane,OU=Staff,DC=example,DC=com", "CN=Plain,DC=example", "CN=A\\+B"] }),
    );
    assert_eq!(parse_json(&output), json!(["Doe, Jane", "Plain", "A+B"]));
}
