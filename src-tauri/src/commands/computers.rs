use serde_json::{json, Value};

use crate::directory::{
    answer_or,
    answers::{self, Ask},
    dns, groups_of, off_thread,
    snapshot::{after_change, Kind},
};
use crate::powershell::{
    executor::{self, AdCredentials},
    params::text,
    sanitizer,
    scripts::{DN_NAME_HELPER, SEARCH_FILTER_HELPER},
};

pub(crate) const GET_COMPUTERS_SCRIPT: &str = r#"function Get-ComputerSortValue([object] $computer) {
    switch ([string]$params.sortBy) {
        'Description' { return [string]$computer.Description }
        'OperatingSystem' { return [string]$computer.OperatingSystem }
        'LastLogonDate' {
            if ($computer.LastLogonDate) {
                return ([datetime]$computer.LastLogonDate).Ticks
            }
            return [long]::MinValue
        }
        'IPv4Address' { return [string]$computer.IPv4Address }
        'Enabled' {
            if ($computer.Enabled) { return 1 }
            return 2
        }
        default { return [string]$computer.Name }
    }
}

$server = [string]$params.server
$properties = @('Name','OperatingSystem','OperatingSystemVersion','LastLogonDate','Enabled','IPv4Address','DistinguishedName','WhenCreated','Description','DNSHostName','Location')
$searchProperties = if ($params.lookupMode) { @('Name','DNSHostName') } else { @('Name','DNSHostName','Description','OperatingSystem') }
$filter = New-CanopySearchFilter @($params.searchTerms) $searchProperties

$ouScopes = @($params.ouScopes)
if ($ouScopes.Count -gt 0) {
    $results = @()
    foreach ($base in $ouScopes) {
        $results += Get-ADComputer -Filter $filter -Server $server -SearchBase $base -SearchScope Subtree -Properties $properties
    }
    $results = @($results | Sort-Object DistinguishedName -Unique)
} else {
    $results = @(Get-ADComputer -Filter $filter -Server $server -Properties $properties)
}

$sortDesc = [bool]$params.sortDesc
$sorted = @($results | Sort-Object -Property @(
    @{ Expression = { Get-ComputerSortValue $_ }; Descending = $sortDesc },
    @{ Expression = { [string]$_.Name }; Descending = $false }
))
$total = $sorted.Count
$page = [int]$params.page
$pageSize = [int]$params.pageSize
$skip = [int]$params.skip
if ([bool]$params.fetchAll) {
    $pageItems = @($sorted)
    $pageCount = if ($total -eq 0) { 0 } else { 1 }
    $pageOut = 1
    $pageSizeOut = if ($total -eq 0) { 0 } else { $total }
    $hasMore = $false
} else {
    $pageItems = if ($skip -lt $total) { @($sorted | Select-Object -Skip $skip -First $pageSize) } else { @() }
    $pageCount = if ($total -eq 0) { 0 } else { [int][Math]::Ceiling($total / [double]$pageSize) }
    $pageOut = $page
    $pageSizeOut = $pageSize
    $hasMore = (($page * $pageSize) -lt $total)
}

@{
    items = @($pageItems | Select-Object -Property $properties)
    total = $total
    page = $pageOut
    page_size = $pageSizeOut
    page_count = $pageCount
    has_more = $hasMore
} | ConvertTo-Json -Depth 4"#;

pub(crate) fn get_computers_script() -> String {
    format!("{}\n{}", SEARCH_FILTER_HELPER, GET_COMPUTERS_SCRIPT)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn get_computers_params(
    server: String,
    search: Option<String>,
    ou_scopes: Option<Vec<String>>,
    page: Option<u32>,
    page_size: Option<u32>,
    sort_by: Option<String>,
    sort_dir: Option<String>,
    fetch_all: Option<bool>,
    lookup_mode: Option<bool>,
) -> Result<Value, String> {
    let srv = sanitizer::sanitize_server(&server)?;
    let page = page.unwrap_or(1).max(1);
    let page_size = page_size.unwrap_or(100).clamp(25, 200);
    let skip = (page - 1) * page_size;

    let sort_prop = match sort_by.as_deref() {
        Some("Description") => "Description",
        Some("OperatingSystem") => "OperatingSystem",
        Some("LastLogonDate") => "LastLogonDate",
        Some("IPv4Address") => "IPv4Address",
        Some("Enabled") => "Enabled",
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
        "fetchAll": fetch_all.unwrap_or(false),
        "skip": skip,
        "page": page,
        "pageSize": page_size,
    });

    Ok(params)
}

// Tauri commands take their arguments flat.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn get_computers(
    server: String,
    search: Option<String>,
    ou_scopes: Option<Vec<String>>,
    page: Option<u32>,
    page_size: Option<u32>,
    sort_by: Option<String>,
    sort_dir: Option<String>,
    fetch_all: Option<bool>,
    lookup_mode: Option<bool>,
) -> Result<String, String> {
    let params = get_computers_params(
        server,
        search,
        ou_scopes,
        page,
        page_size,
        sort_by,
        sort_dir,
        fetch_all,
        lookup_mode,
    )?;
    let ask = Ask::from(&params);
    answer_or(
        text(&params, "server"),
        move |copy| {
            Some(answers::computers(copy, &ask, |computers| {
                let names: Vec<String> = computers
                    .iter()
                    .map(|c| c.dns_name.clone().unwrap_or_default())
                    .collect();
                dns::addresses(&names)
            }))
        },
        move || executor::execute_ps_script(&get_computers_script(), &params),
    )
    .await
}

pub(crate) const GET_COMPUTER_DETAIL_SCRIPT: &str = r#"$computer = Get-ADComputer -Identity ([string]$params.name) -Server ([string]$params.server) -Properties DNSHostName,OperatingSystem,OperatingSystemVersion,OperatingSystemServicePack,LastLogonDate,Enabled,IPv4Address,DistinguishedName,WhenCreated,WhenChanged,Description,Location,ManagedBy,ServicePrincipalNames,MemberOf
@{
    computer = $computer | Select-Object Name,DNSHostName,OperatingSystem,OperatingSystemVersion,OperatingSystemServicePack,LastLogonDate,Enabled,IPv4Address,DistinguishedName,WhenCreated,WhenChanged,Description,Location,ManagedBy,ServicePrincipalNames,MemberOf
    groups = @()
} | ConvertTo-Json -Depth 4"#;

pub(crate) fn computer_params(server: &str, computer_name: &str) -> Result<Value, String> {
    Ok(json!({
        "server": sanitizer::sanitize_server(server)?,
        "name": sanitizer::sanitize_sam(computer_name)?,
    }))
}

#[tauri::command]
pub async fn get_computer_detail(server: String, computer_name: String) -> Result<String, String> {
    let params = computer_params(&server, &computer_name)?;
    executor::execute_ps_script(GET_COMPUTER_DETAIL_SCRIPT, &params)
}

pub(crate) const GET_COMPUTER_GROUPS_SCRIPT: &str = r#"function Get-ComputerPrincipalGroups([object] $computer, [string] $serverName, [string] $computerName) {
    $identities = @(
        $computer,
        [string]$computer.DistinguishedName,
        [string]$computer.SamAccountName,
        [string]$computer.Name,
        ($computerName + '$')
    ) | Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_) }

    foreach ($identity in $identities) {
        try {
            $resolved = @(Get-ADPrincipalGroupMembership -Identity $identity -Server $serverName -ErrorAction Stop |
                Select-Object Name,SamAccountName,@{Name='GroupCategory';Expression={[string]$_.GroupCategory}},@{Name='GroupScope';Expression={[string]$_.GroupScope}},DistinguishedName)
            if ($resolved.Count -gt 0) {
                return @($resolved | Sort-Object Name -Unique)
            }
        } catch {
            continue
        }
    }

    return @()
}

$server = [string]$params.server
$name = [string]$params.name
$computer = Get-ADComputer -Identity $name -Server $server -Properties MemberOf,DistinguishedName,SamAccountName,Name
$groups = @(Get-ComputerPrincipalGroups $computer $server $name)
if ($groups.Count -eq 0 -and @($computer.MemberOf).Count -gt 0) {
    $groups = @(
        @($computer.MemberOf) |
            ForEach-Object {
                $dn = [string]$_
                [PSCustomObject]@{
                    Name = Get-CanopyDnName $dn
                    SamAccountName = $null
                    GroupCategory = $null
                    GroupScope = $null
                    DistinguishedName = $dn
                }
            } |
            Sort-Object Name
    )
}
$groups | ConvertTo-Json -Depth 4"#;

pub(crate) fn get_computer_groups_script() -> String {
    format!("{}\n{}", DN_NAME_HELPER, GET_COMPUTER_GROUPS_SCRIPT)
}

#[tauri::command]
pub async fn get_computer_groups(server: String, computer_name: String) -> Result<String, String> {
    let params = computer_params(&server, &computer_name)?;
    off_thread(move || {
        groups_of(
            &text(&params, "server"),
            Kind::Computer,
            &text(&params, "name"),
        )
        .map(|groups| groups.to_string())
        .or_else(|_| executor::execute_ps_script(&get_computer_groups_script(), &params))
    })
    .await
}

pub(crate) const TOGGLE_COMPUTER_SCRIPT: &str = r#"$server = [string]$params.server
$identity = [string]$params.name + '$'
if ([bool]$params.enable) {
    Enable-ADAccount -Identity $identity -Server $server -Credential $cred
    $message = 'Computer enabled successfully'
} else {
    Disable-ADAccount -Identity $identity -Server $server -Credential $cred
    $message = 'Computer disabled successfully'
}
@{ success = $true; message = $message } | ConvertTo-Json"#;

#[tauri::command]
pub async fn toggle_computer(
    domain: String,
    username: String,
    password: String,
    server: String,
    computer_name: String,
    enable: bool,
) -> Result<String, String> {
    let creds = AdCredentials {
        domain,
        username,
        password,
    };
    let mut params = computer_params(&server, &computer_name)?;
    params["enable"] = json!(enable);
    let done = executor::execute_ad_script(&creds, TOGGLE_COMPUTER_SCRIPT, &params);
    after_change(
        done,
        text(&params, "server"),
        Kind::Computer,
        format!("{}$", text(&params, "name")),
    )
    .await
}

pub(crate) const MOVE_COMPUTER_SCRIPT: &str = r#"$server = [string]$params.server
$computer = Get-ADComputer -Identity ([string]$params.name) -Server $server -Properties DistinguishedName
Move-ADObject -Identity $computer.DistinguishedName -TargetPath ([string]$params.targetOu) -Server $server -Credential $cred
@{ success = $true; message = 'Computer moved successfully' } | ConvertTo-Json"#;

pub(crate) fn move_computer_params(
    server: &str,
    computer_name: &str,
    target_ou: &str,
) -> Result<Value, String> {
    let mut params = computer_params(server, computer_name)?;
    params["targetOu"] = json!(sanitizer::sanitize_dn(target_ou)?);
    Ok(params)
}

#[tauri::command]
pub async fn move_computer(
    domain: String,
    username: String,
    password: String,
    server: String,
    computer_name: String,
    target_ou: String,
) -> Result<String, String> {
    let creds = AdCredentials {
        domain,
        username,
        password,
    };
    let params = move_computer_params(&server, &computer_name, &target_ou)?;
    let done = executor::execute_ad_script(&creds, MOVE_COMPUTER_SCRIPT, &params);
    after_change(
        done,
        text(&params, "server"),
        Kind::Computer,
        format!("{}$", text(&params, "name")),
    )
    .await
}
