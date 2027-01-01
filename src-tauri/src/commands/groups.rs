use serde_json::{json, Value};

use crate::directory::{
    answer_or,
    answers::{self, Ask},
    snapshot::{after_change, Kind},
};
use crate::powershell::{
    executor::{self, AdCredentials},
    params::text,
    sanitizer,
    scripts::SEARCH_FILTER_HELPER,
};

/// Counts group members with ranged retrieval. Reads the server from `$server`.
/// Returns null when the count could not be read, so it never looks like an
/// empty group.
pub(crate) const EXACT_GROUP_MEMBER_COUNT_HELPER: &str = r#"function Get-ExactGroupMemberCount([string] $identity) {
    try {
        return @((Get-ADGroup -Identity $identity -Server $server -Properties Members).Members).Count
    } catch {
        return $null
    }
}
"#;

pub(crate) const GET_GROUPS_SCRIPT: &str = r#"function Get-GroupSortValue([object] $group) {
    switch ([string]$params.sortBy) {
        'GroupCategory' { return [string]$group.GroupCategory }
        'GroupScope' { return [string]$group.GroupScope }
        'Description' { return [string]$group.Description }
        'MemberCount' { return [int]$group.MemberCount }
        default { return [string]$group.Name }
    }
}

$server = [string]$params.server
$sortByMemberCount = [string]$params.sortBy -eq 'MemberCount'
$properties = if ($sortByMemberCount) { @('Description','WhenCreated','ManagedBy','Members') } else { @('Description','WhenCreated','ManagedBy') }
$selectProperties = @('Name','SamAccountName',@{Name='GroupCategory';Expression={[string]$_.GroupCategory}},@{Name='GroupScope';Expression={[string]$_.GroupScope}},'Description','WhenCreated','ManagedBy','DistinguishedName','MemberCount')
$searchProperties = if ($params.lookupMode) { @('Name','SamAccountName') } else { @('Name','SamAccountName','Description') }
$filter = New-CanopySearchFilter @($params.searchTerms) $searchProperties

$ouScopes = @($params.ouScopes)
if ($ouScopes.Count -gt 0) {
    $results = @()
    foreach ($base in $ouScopes) {
        $results += Get-ADGroup -Filter $filter -Server $server -SearchBase $base -SearchScope Subtree -Properties $properties
    }
    $results = @($results | Sort-Object DistinguishedName -Unique)
} else {
    $results = @(Get-ADGroup -Filter $filter -Server $server -Properties $properties)
}

$sortDesc = [bool]$params.sortDesc
$page = [int]$params.page
$pageSize = [int]$params.pageSize
$skip = [int]$params.skip

if ($sortByMemberCount) {
    $results = @($results | Select-Object Name,SamAccountName,GroupCategory,GroupScope,Description,WhenCreated,ManagedBy,DistinguishedName,@{Name='MemberCount';Expression={ @($_.Members).Count }})
    $sorted = @($results | Sort-Object -Property @(
        @{ Expression = { Get-GroupSortValue $_ }; Descending = $sortDesc },
        @{ Expression = { [string]$_.Name }; Descending = $false }
    ))
    $total = $sorted.Count
    $pageItems = if ($skip -lt $total) { @($sorted | Select-Object -Skip $skip -First $pageSize) } else { @() }
} else {
    $sorted = @($results | Sort-Object -Property @(
        @{ Expression = { Get-GroupSortValue $_ }; Descending = $sortDesc },
        @{ Expression = { [string]$_.Name }; Descending = $false }
    ))
    $total = $sorted.Count
    $pageItems = if ($skip -lt $total) { @($sorted | Select-Object -Skip $skip -First $pageSize) } else { @() }

    if ([bool]$params.includeMemberCounts) {
        foreach ($group in $pageItems) {
            $group | Add-Member -NotePropertyName MemberCount -NotePropertyValue (Get-ExactGroupMemberCount $group.DistinguishedName) -Force
        }
    }
}

$pageCount = if ($total -eq 0) { 0 } else { [int][Math]::Ceiling($total / [double]$pageSize) }
@{
    items = @($pageItems | Select-Object -Property $selectProperties)
    total = $total
    page = $page
    page_size = $pageSize
    page_count = $pageCount
    has_more = (($page * $pageSize) -lt $total)
} | ConvertTo-Json -Depth 4"#;

pub(crate) fn get_groups_script() -> String {
    format!(
        "{}\n{}\n{}",
        SEARCH_FILTER_HELPER, EXACT_GROUP_MEMBER_COUNT_HELPER, GET_GROUPS_SCRIPT
    )
}

pub(crate) fn get_group_member_counts_script() -> String {
    format!(
        "{}\n{}",
        EXACT_GROUP_MEMBER_COUNT_HELPER, GET_GROUP_MEMBER_COUNTS_SCRIPT
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn get_groups_params(
    server: String,
    search: Option<String>,
    ou_scopes: Option<Vec<String>>,
    page: Option<u32>,
    page_size: Option<u32>,
    sort_by: Option<String>,
    sort_dir: Option<String>,
    include_member_counts: Option<bool>,
    lookup_mode: Option<bool>,
) -> Result<Value, String> {
    let srv = sanitizer::sanitize_server(&server)?;
    let page = page.unwrap_or(1).max(1);
    let page_size = page_size.unwrap_or(100).clamp(25, 200);
    let skip = (page - 1) * page_size;

    let sort_prop = match sort_by.as_deref() {
        Some("GroupCategory") => "GroupCategory",
        Some("GroupScope") => "GroupScope",
        Some("Description") => "Description",
        Some("MemberCount") => "MemberCount",
        _ => "Name",
    };
    let sort_desc = matches!(
        sort_dir.as_deref(),
        Some("desc") | Some("DESC") | Some("Desc")
    );

    let search_terms = match search {
        Some(ref term) => vec![sanitizer::sanitize_ps_string(term)?],
        None => Vec::new(),
    };
    let ou_scopes = sanitizer::sanitize_ou_scopes(ou_scopes)?;

    let params = json!({
        "server": srv,
        "searchTerms": search_terms,
        "lookupMode": lookup_mode.unwrap_or(false),
        "ouScopes": ou_scopes,
        "sortBy": sort_prop,
        "sortDesc": sort_desc,
        "includeMemberCounts": include_member_counts.unwrap_or(true),
        "skip": skip,
        "page": page,
        "pageSize": page_size,
    });

    Ok(params)
}

// Tauri commands take their arguments flat.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn get_groups(
    server: String,
    search: Option<String>,
    ou_scopes: Option<Vec<String>>,
    page: Option<u32>,
    page_size: Option<u32>,
    sort_by: Option<String>,
    sort_dir: Option<String>,
    include_member_counts: Option<bool>,
    lookup_mode: Option<bool>,
) -> Result<String, String> {
    let params = get_groups_params(
        server,
        search,
        ou_scopes,
        page,
        page_size,
        sort_by,
        sort_dir,
        include_member_counts,
        lookup_mode,
    )?;
    let ask = Ask::from(&params);
    answer_or(
        text(&params, "server"),
        move |copy| Some(answers::groups(copy, &ask)),
        move || executor::execute_ps_script(&get_groups_script(), &params),
    )
    .await
}

pub(crate) const GET_GROUP_MEMBER_COUNTS_SCRIPT: &str = r#"$server = [string]$params.server
$results = foreach ($groupDn in @($params.groupDns)) {
    if ([string]::IsNullOrWhiteSpace($groupDn)) {
        continue
    }

    [PSCustomObject]@{
        DistinguishedName = $groupDn
        MemberCount = Get-ExactGroupMemberCount $groupDn
    }
}

$results | ConvertTo-Json -Depth 3"#;

#[tauri::command]
pub async fn get_group_member_counts(
    server: String,
    group_dns: Vec<String>,
) -> Result<String, String> {
    let srv = sanitizer::sanitize_server(&server)?;
    if group_dns.is_empty() {
        return Ok("[]".to_string());
    }

    let group_dns = group_dns
        .iter()
        .map(|dn| sanitizer::sanitize_dn(dn))
        .collect::<Result<Vec<_>, _>>()?;

    let params = json!({ "server": srv, "groupDns": group_dns });
    let asked = params.clone();
    answer_or(
        text(&params, "server"),
        move |copy| Some(answers::member_counts(copy, &asked)),
        move || executor::execute_ps_script(&get_group_member_counts_script(), &params),
    )
    .await
}

pub(crate) const GET_GROUP_MEMBERS_SCRIPT: &str = r#"Get-ADGroupMember -Identity ([string]$params.groupName) -Server ([string]$params.server) |
Select-Object Name,SamAccountName,ObjectClass,DistinguishedName,@{Name='Description';Expression={$_.Description}} |
ConvertTo-Json -Depth 3"#;

#[tauri::command]
pub async fn get_group_members(server: String, group_name: String) -> Result<String, String> {
    let params = json!({
        "server": sanitizer::sanitize_server(&server)?,
        "groupName": sanitizer::sanitize_ps_string(&group_name)?,
    });
    executor::execute_ps_script(GET_GROUP_MEMBERS_SCRIPT, &params)
}

pub(crate) const ADD_GROUP_MEMBER_SCRIPT: &str = r#"Add-ADGroupMember -Identity ([string]$params.groupName) -Members ([string]$params.memberSam) -Server ([string]$params.server) -Credential $cred
@{ success = $true; message = 'Member added successfully' } | ConvertTo-Json"#;

pub(crate) const REMOVE_GROUP_MEMBER_SCRIPT: &str = r#"Remove-ADGroupMember -Identity ([string]$params.groupName) -Members ([string]$params.memberSam) -Server ([string]$params.server) -Credential $cred -Confirm:$false
@{ success = $true; message = 'Member removed successfully' } | ConvertTo-Json"#;

pub(crate) fn group_member_params(
    server: &str,
    group_name: &str,
    member_sam: &str,
) -> Result<Value, String> {
    Ok(json!({
        "server": sanitizer::sanitize_server(server)?,
        "groupName": sanitizer::sanitize_ps_string(group_name)?,
        "memberSam": sanitizer::sanitize_sam(member_sam)?,
    }))
}

#[tauri::command]
pub async fn add_group_member(
    domain: String,
    username: String,
    password: String,
    server: String,
    group_name: String,
    member_sam: String,
) -> Result<String, String> {
    let creds = AdCredentials {
        domain,
        username,
        password,
    };
    let params = group_member_params(&server, &group_name, &member_sam)?;
    let done = executor::execute_ad_script(&creds, ADD_GROUP_MEMBER_SCRIPT, &params);
    after_change(
        done,
        text(&params, "server"),
        Kind::Group,
        text(&params, "groupName"),
    )
    .await
}

#[tauri::command]
pub async fn remove_group_member(
    domain: String,
    username: String,
    password: String,
    server: String,
    group_name: String,
    member_sam: String,
) -> Result<String, String> {
    let creds = AdCredentials {
        domain,
        username,
        password,
    };
    let params = group_member_params(&server, &group_name, &member_sam)?;
    let done = executor::execute_ad_script(&creds, REMOVE_GROUP_MEMBER_SCRIPT, &params);
    after_change(
        done,
        text(&params, "server"),
        Kind::Group,
        text(&params, "groupName"),
    )
    .await
}

pub(crate) const CREATE_GROUP_SCRIPT: &str = r#"$newGroup = @{
    Name = [string]$params.name
    SamAccountName = [string]$params.sam
    GroupScope = [string]$params.groupScope
    GroupCategory = [string]$params.groupCategory
    Path = [string]$params.ouPath
    Server = [string]$params.server
    Credential = $cred
}
if ($null -ne $params.description) {
    $newGroup['Description'] = [string]$params.description
}
New-ADGroup @newGroup
@{ success = $true; message = 'Group created successfully' } | ConvertTo-Json"#;

// Tauri commands take their arguments flat.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_group(
    domain: String,
    username: String,
    password: String,
    server: String,
    name: String,
    sam_account_name: String,
    group_scope: String,
    group_category: String,
    description: Option<String>,
    ou_path: String,
) -> Result<String, String> {
    let creds = AdCredentials {
        domain,
        username,
        password,
    };

    let valid_scopes = ["Global", "Universal", "DomainLocal"];
    let valid_categories = ["Security", "Distribution"];

    if !valid_scopes.contains(&group_scope.as_str()) {
        return Err(format!("Invalid group scope: {}", group_scope));
    }
    if !valid_categories.contains(&group_category.as_str()) {
        return Err(format!("Invalid group category: {}", group_category));
    }

    let description = match description {
        Some(d) => Some(sanitizer::sanitize_ps_string(&d)?),
        None => None,
    };

    let params = json!({
        "server": sanitizer::sanitize_server(&server)?,
        "name": sanitizer::sanitize_ps_string(&name)?,
        "sam": sanitizer::sanitize_sam(&sam_account_name)?,
        "groupScope": group_scope,
        "groupCategory": group_category,
        "ouPath": sanitizer::sanitize_dn(&ou_path)?,
        "description": description,
    });

    let done = executor::execute_ad_script(&creds, CREATE_GROUP_SCRIPT, &params);
    after_change(
        done,
        text(&params, "server"),
        Kind::Group,
        text(&params, "sam"),
    )
    .await
}
