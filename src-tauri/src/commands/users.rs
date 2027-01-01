use serde_json::{json, Map, Value};

use crate::directory::{
    answer_or,
    answers::{self, Ask},
    groups_of, off_thread,
    snapshot::{after_change, Kind},
};
use crate::powershell::{
    executor::{self, AdCredentials},
    params::text,
    sanitizer,
    scripts::{DN_NAME_HELPER, SEARCH_FILTER_HELPER},
};

fn build_user_search_terms(search_term: &str) -> Vec<String> {
    let trimmed = search_term.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    let mut terms = Vec::new();
    for candidate in [
        Some(trimmed),
        trimmed.rsplit('\\').next(),
        trimmed.split('@').next(),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .filter(|value| !value.is_empty())
    {
        if !terms
            .iter()
            .any(|existing: &String| existing.eq_ignore_ascii_case(candidate))
        {
            terms.push(candidate.to_string());
        }
    }

    terms
}

pub(crate) const GET_USERS_SCRIPT: &str = r#"function Get-UserSortValue([object] $user) {
    switch ([string]$params.sortBy) {
        'SamAccountName' { return [string]$user.SamAccountName }
        'Description' { return [string]$user.Description }
        'Department' { return [string]$user.Department }
        'Enabled' {
            if ($user.LockedOut) { return 0 }
            if ($user.Enabled) { return 1 }
            return 2
        }
        'LastLogonDate' {
            if ($user.LastLogonDate) {
                return ([datetime]$user.LastLogonDate).Ticks
            }
            return [long]::MinValue
        }
        default {
            return [string]($(if ($user.DisplayName) { $user.DisplayName } else { $user.Name }))
        }
    }
}

$server = [string]$params.server
$properties = @('DisplayName','EmailAddress','Department','Title','Enabled','LockedOut','LastLogonDate','WhenCreated','DistinguishedName','SamAccountName','Description','EmployeeNumber')
$selectProperties = @('Name','SamAccountName','DisplayName','EmailAddress','Department','Title','Enabled','LockedOut','LastLogonDate','WhenCreated','DistinguishedName','Description','EmployeeNumber')
$searchProperties = if ($params.lookupMode) {
    @('Name','DisplayName','SamAccountName','UserPrincipalName','EmployeeNumber')
} else {
    @('Name','DisplayName','SamAccountName','UserPrincipalName','EmailAddress','EmployeeNumber','Description')
}

$searchTerms = @($params.searchTerms)
$filter = if ($searchTerms.Count -gt 0) {
    New-CanopySearchFilter $searchTerms $searchProperties
} elseif (-not [string]::IsNullOrEmpty([string]$params.customFilter)) {
    [string]$params.customFilter
} else {
    '*'
}

$ouScopes = @($params.ouScopes)
if ($ouScopes.Count -gt 0) {
    $results = @()
    foreach ($base in $ouScopes) {
        $results += Get-ADUser -Filter $filter -Server $server -SearchBase $base -SearchScope Subtree -Properties $properties
    }
    $results = @($results | Sort-Object DistinguishedName -Unique)
} else {
    $results = @(Get-ADUser -Filter $filter -Server $server -Properties $properties)
}

switch ([string]$params.statusFilter) {
    'enabled' { $results = @($results | Where-Object { $_.Enabled }) }
    'disabled' { $results = @($results | Where-Object { -not $_.Enabled }) }
    'locked' { $results = @($results | Where-Object { $_.LockedOut }) }
}

$sortDesc = [bool]$params.sortDesc
$sorted = @($results | Sort-Object -Property @(
    @{ Expression = { Get-UserSortValue $_ }; Descending = $sortDesc },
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
    items = @($pageItems | Select-Object -Property $selectProperties)
    total = $total
    page = $pageOut
    page_size = $pageSizeOut
    page_count = $pageCount
    has_more = $hasMore
} | ConvertTo-Json -Depth 4"#;

pub(crate) fn get_users_script() -> String {
    format!("{}\n{}", SEARCH_FILTER_HELPER, GET_USERS_SCRIPT)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn get_users_params(
    server: String,
    filter: Option<String>,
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
    let fetch_all = fetch_all.unwrap_or(false);
    let lookup_mode = lookup_mode.unwrap_or(false);
    let skip = (page - 1) * page_size;

    let sort_prop = match sort_by.as_deref() {
        Some("SamAccountName") => "SamAccountName",
        Some("Description") => "Description",
        Some("Department") => "Department",
        Some("Enabled") => "Enabled",
        Some("LastLogonDate") => "LastLogonDate",
        _ => "Name",
    };
    let sort_desc = matches!(
        sort_dir.as_deref(),
        Some("desc") | Some("DESC") | Some("Desc")
    );

    let status_filter = match filter.as_deref() {
        Some("enabled") => "enabled",
        Some("disabled") => "disabled",
        Some("locked") => "locked",
        _ => "",
    };

    let mut search_terms = Vec::new();
    let mut custom_filter = String::new();
    if let Some(ref search_term) = search {
        for term in build_user_search_terms(search_term) {
            search_terms.push(sanitizer::sanitize_ps_string(&term)?);
        }
    } else if let Some(ref f) = filter {
        if status_filter.is_empty() {
            custom_filter = sanitizer::sanitize_ad_filter(f)?;
        }
    }

    let params = json!({
        "server": srv,
        "searchTerms": search_terms,
        "customFilter": custom_filter,
        "lookupMode": lookup_mode,
        "ouScopes": sanitizer::sanitize_ou_scopes(ou_scopes)?,
        "statusFilter": status_filter,
        "sortBy": sort_prop,
        "sortDesc": sort_desc,
        "fetchAll": fetch_all,
        "skip": skip,
        "page": page,
        "pageSize": page_size,
    });

    Ok(params)
}

// Tauri commands take their arguments flat.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn get_users(
    server: String,
    filter: Option<String>,
    search: Option<String>,
    ou_scopes: Option<Vec<String>>,
    page: Option<u32>,
    page_size: Option<u32>,
    sort_by: Option<String>,
    sort_dir: Option<String>,
    fetch_all: Option<bool>,
    lookup_mode: Option<bool>,
) -> Result<String, String> {
    let params = get_users_params(
        server,
        filter,
        search,
        ou_scopes,
        page,
        page_size,
        sort_by,
        sort_dir,
        fetch_all,
        lookup_mode,
    )?;
    // Only the PowerShell script can run a filter written by hand.
    let by_hand = params["customFilter"]
        .as_str()
        .is_some_and(|f| !f.is_empty());
    let ask = Ask::from(&params);
    answer_or(
        text(&params, "server"),
        move |copy| (!by_hand).then(|| answers::users(copy, &ask)),
        move || executor::execute_ps_script(&get_users_script(), &params),
    )
    .await
}

pub(crate) const GET_USER_DETAIL_SCRIPT: &str = r#"$user = Get-ADUser -Identity ([string]$params.sam) -Server ([string]$params.server) -Properties GivenName,Surname,EmailAddress,Department,Title,Company,Office,Manager,StreetAddress,City,State,PostalCode,Country,TelephoneNumber,MobilePhone,Enabled,LockedOut,LastLogonDate,PasswordLastSet,PasswordNeverExpires,AccountExpirationDate,WhenCreated,WhenChanged,DistinguishedName,Description,HomeDirectory,HomeDrive,ScriptPath,ProfilePath,MemberOf,UserPrincipalName,EmployeeNumber,PasswordExpired,AccountLockoutTime,LastBadPasswordAttempt,'msDS-UserPasswordExpiryTimeComputed'
$passwordExpires = $null
$expiryRaw = $user.'msDS-UserPasswordExpiryTimeComputed'
if ($expiryRaw -and -not $user.PasswordNeverExpires) {
    # Accounts whose password never expires report a value past the last date .NET knows.
    try { if ([int64]$expiryRaw -gt 0) { $passwordExpires = [datetime]::FromFileTime([int64]$expiryRaw) } } catch { $passwordExpires = $null }
}

@{
    user = $user | Select-Object Name,SamAccountName,DisplayName,GivenName,Surname,EmailAddress,Department,Title,Company,Office,Manager,StreetAddress,City,State,PostalCode,Country,TelephoneNumber,MobilePhone,Enabled,LockedOut,LastLogonDate,PasswordLastSet,PasswordNeverExpires,AccountExpirationDate,WhenCreated,WhenChanged,DistinguishedName,Description,HomeDirectory,HomeDrive,ScriptPath,ProfilePath,MemberOf,UserPrincipalName,EmployeeNumber,PasswordExpired,AccountLockoutTime,LastBadPasswordAttempt,@{Name='PasswordExpiryDate';Expression={$passwordExpires}}
    groups = @()
} | ConvertTo-Json -Depth 4"#;

#[tauri::command]
pub async fn get_user_detail(server: String, sam_account_name: String) -> Result<String, String> {
    let params = json!({
        "server": sanitizer::sanitize_server(&server)?,
        "sam": sanitizer::sanitize_sam(&sam_account_name)?,
    });
    executor::execute_ps_script(GET_USER_DETAIL_SCRIPT, &params)
}

pub(crate) const GET_USER_GROUPS_SCRIPT: &str = r#"$server = [string]$params.server
$user = Get-ADUser -Identity ([string]$params.sam) -Server $server -Properties MemberOf,DistinguishedName,SamAccountName,Name
$groups = @()
$identities = @(
    $user.DistinguishedName,
    $user.SamAccountName,
    $user.Name,
    $(if ($user.SamAccountName) { "$($user.SamAccountName)`$" } else { $null })
) | Where-Object { $_ }

foreach ($identity in $identities) {
    try {
        $resolved = @(Get-ADPrincipalGroupMembership -Identity $identity -Server $server -ErrorAction Stop |
            Select-Object Name,SamAccountName,@{Name='GroupCategory';Expression={[string]$_.GroupCategory}},@{Name='GroupScope';Expression={[string]$_.GroupScope}},DistinguishedName)
        if ($resolved.Count -gt 0) {
            $groups = $resolved
            break
        }
    } catch {
        continue
    }
}

if ($groups.Count -eq 0 -and @($user.MemberOf).Count -gt 0) {
    $groups = @(
        @($user.MemberOf) |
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

pub(crate) fn get_user_groups_script() -> String {
    format!("{}\n{}", DN_NAME_HELPER, GET_USER_GROUPS_SCRIPT)
}

#[tauri::command]
pub async fn get_user_groups(server: String, sam_account_name: String) -> Result<String, String> {
    let params = json!({
        "server": sanitizer::sanitize_server(&server)?,
        "sam": sanitizer::sanitize_sam(&sam_account_name)?,
    });
    off_thread(move || {
        groups_of(
            &text(&params, "server"),
            Kind::Person,
            &text(&params, "sam"),
        )
        .map(|groups| groups.to_string())
        .or_else(|_| executor::execute_ps_script(&get_user_groups_script(), &params))
    })
    .await
}

pub(crate) const RESET_PASSWORD_SCRIPT: &str = r#"$server = [string]$params.server
$sam = [string]$params.sam
Set-ADAccountPassword -Identity $sam -Server $server -Credential $cred -Reset -NewPassword $newPassword
Set-ADUser -Identity $sam -Server $server -Credential $cred -ChangePasswordAtLogon ([bool]$params.changePasswordAtLogon)
@{ success = $true; message = 'Password reset successfully' } | ConvertTo-Json"#;

pub(crate) fn reset_password_params(
    server: &str,
    sam_account_name: &str,
    change_password_at_logon: bool,
) -> Result<Value, String> {
    Ok(json!({
        "server": sanitizer::sanitize_server(server)?,
        "sam": sanitizer::sanitize_sam(sam_account_name)?,
        "changePasswordAtLogon": change_password_at_logon,
    }))
}

#[tauri::command]
pub async fn reset_user_password(
    domain: String,
    username: String,
    password: String,
    server: String,
    sam_account_name: String,
    new_password: String,
    change_password_at_logon: Option<bool>,
) -> Result<String, String> {
    let creds = AdCredentials {
        domain,
        username,
        password,
    };
    let params = reset_password_params(
        &server,
        &sam_account_name,
        change_password_at_logon.unwrap_or(false),
    )?;
    let done = executor::execute_ad_script_with_new_password(
        &creds,
        RESET_PASSWORD_SCRIPT,
        &params,
        &new_password,
    );
    after_change(
        done,
        text(&params, "server"),
        Kind::Person,
        text(&params, "sam"),
    )
    .await
}

pub(crate) const UNLOCK_USER_SCRIPT: &str = r#"try {
    Unlock-ADAccount -Identity ([string]$params.sam) -Server ([string]$params.server) -Credential $cred -ErrorAction Stop | Out-Null
    $message = 'Account unlocked successfully'
} catch {
    $errorText = [string]$_.Exception.Message
    if ($errorText -match 'not currently locked out' -or $errorText -match 'not locked out' -or $errorText -match 'cannot be unlocked because it is not locked') {
        $message = 'Account was already unlocked'
    } else {
        throw
    }
}
@{ success = $true; message = $message } | ConvertTo-Json"#;

pub(crate) fn account_params(server: &str, sam_account_name: &str) -> Result<Value, String> {
    Ok(json!({
        "server": sanitizer::sanitize_server(server)?,
        "sam": sanitizer::sanitize_sam(sam_account_name)?,
    }))
}

#[tauri::command]
pub async fn unlock_user(
    domain: String,
    username: String,
    password: String,
    server: String,
    sam_account_name: String,
) -> Result<String, String> {
    let creds = AdCredentials {
        domain,
        username,
        password,
    };
    let params = account_params(&server, &sam_account_name)?;
    let done = executor::execute_ad_script(&creds, UNLOCK_USER_SCRIPT, &params);
    after_change(
        done,
        text(&params, "server"),
        Kind::Person,
        text(&params, "sam"),
    )
    .await
}

pub(crate) const TOGGLE_USER_SCRIPT: &str = r#"$server = [string]$params.server
$sam = [string]$params.sam
if ([bool]$params.enable) {
    Enable-ADAccount -Identity $sam -Server $server -Credential $cred
    $message = 'Account enabled successfully'
} else {
    Disable-ADAccount -Identity $sam -Server $server -Credential $cred
    $message = 'Account disabled successfully'
}
@{ success = $true; message = $message } | ConvertTo-Json"#;

#[tauri::command]
pub async fn toggle_user(
    domain: String,
    username: String,
    password: String,
    server: String,
    sam_account_name: String,
    enable: bool,
) -> Result<String, String> {
    let creds = AdCredentials {
        domain,
        username,
        password,
    };
    let mut params = account_params(&server, &sam_account_name)?;
    params["enable"] = json!(enable);
    let done = executor::execute_ad_script(&creds, TOGGLE_USER_SCRIPT, &params);
    after_change(
        done,
        text(&params, "server"),
        Kind::Person,
        text(&params, "sam"),
    )
    .await
}

pub(crate) const CREATE_USER_SCRIPT: &str = r#"$newUser = @{
    Name = [string]$params.displayName
    SamAccountName = [string]$params.sam
    GivenName = [string]$params.firstName
    Surname = [string]$params.lastName
    DisplayName = [string]$params.displayName
    AccountPassword = $newPassword
    Path = [string]$params.ouPath
    Enabled = $true
    Server = [string]$params.server
    Credential = $cred
}
foreach ($property in @($params.optional.PSObject.Properties)) {
    $newUser[$property.Name] = [string]$property.Value
}
New-ADUser @newUser
@{ success = $true; message = 'User created successfully' } | ConvertTo-Json"#;

#[allow(clippy::too_many_arguments)]
pub(crate) fn create_user_params(
    server: &str,
    sam_account_name: &str,
    display_name: &str,
    first_name: &str,
    last_name: &str,
    email: Option<&str>,
    department: Option<&str>,
    title: Option<&str>,
    ou_path: &str,
) -> Result<Value, String> {
    let mut optional = Map::new();
    for (name, value) in [
        ("EmailAddress", email),
        ("Department", department),
        ("Title", title),
    ] {
        if let Some(value) = value {
            optional.insert(
                name.to_string(),
                json!(sanitizer::sanitize_ps_string(value)?),
            );
        }
    }

    Ok(json!({
        "server": sanitizer::sanitize_server(server)?,
        "sam": sanitizer::sanitize_sam(sam_account_name)?,
        "displayName": sanitizer::sanitize_ps_string(display_name)?,
        "firstName": sanitizer::sanitize_ps_string(first_name)?,
        "lastName": sanitizer::sanitize_ps_string(last_name)?,
        "ouPath": sanitizer::sanitize_dn(ou_path)?,
        "optional": optional,
    }))
}

// Tauri commands take their arguments flat.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_user(
    domain: String,
    username: String,
    password: String,
    server: String,
    sam_account_name: String,
    display_name: String,
    first_name: String,
    last_name: String,
    email: Option<String>,
    department: Option<String>,
    title: Option<String>,
    user_password: String,
    ou_path: String,
) -> Result<String, String> {
    let creds = AdCredentials {
        domain,
        username,
        password,
    };
    let params = create_user_params(
        &server,
        &sam_account_name,
        &display_name,
        &first_name,
        &last_name,
        email.as_deref(),
        department.as_deref(),
        title.as_deref(),
        &ou_path,
    )?;
    // The new password goes to PowerShell as a SecureString on standard input,
    // so any character is allowed. AD enforces the password policy.
    let done = executor::execute_ad_script_with_new_password(
        &creds,
        CREATE_USER_SCRIPT,
        &params,
        &user_password,
    );
    after_change(
        done,
        text(&params, "server"),
        Kind::Person,
        text(&params, "sam"),
    )
    .await
}

const UPDATE_USER_ALLOWED_PROPS: [&str; 15] = [
    "DisplayName",
    "EmailAddress",
    "Department",
    "Title",
    "Company",
    "Office",
    "StreetAddress",
    "City",
    "State",
    "PostalCode",
    "Country",
    "TelephoneNumber",
    "MobilePhone",
    "Description",
    "Manager",
];

pub(crate) const UPDATE_USER_SCRIPT: &str = r#"$changes = @{}
foreach ($property in @($params.properties.PSObject.Properties)) {
    $changes[$property.Name] = [string]$property.Value
}
Set-ADUser -Identity ([string]$params.sam) -Server ([string]$params.server) -Credential $cred @changes
@{ success = $true; message = 'User updated successfully' } | ConvertTo-Json"#;

#[tauri::command]
pub async fn update_user(
    domain: String,
    username: String,
    password: String,
    server: String,
    sam_account_name: String,
    properties: std::collections::HashMap<String, String>,
) -> Result<String, String> {
    let creds = AdCredentials {
        domain,
        username,
        password,
    };
    let mut params = account_params(&server, &sam_account_name)?;

    let mut changes = Map::new();
    for (key, value) in &properties {
        if !UPDATE_USER_ALLOWED_PROPS.contains(&key.as_str()) {
            return Err(format!("Property '{}' is not allowed for update", key));
        }
        changes.insert(key.clone(), json!(sanitizer::sanitize_ps_string(value)?));
    }

    if changes.is_empty() {
        return Err("No properties to update".to_string());
    }
    params["properties"] = Value::Object(changes);

    let done = executor::execute_ad_script(&creds, UPDATE_USER_SCRIPT, &params);
    after_change(
        done,
        text(&params, "server"),
        Kind::Person,
        text(&params, "sam"),
    )
    .await
}

pub(crate) const MOVE_USER_SCRIPT: &str = r#"$server = [string]$params.server
$user = Get-ADUser -Identity ([string]$params.sam) -Server $server -Properties DistinguishedName
Move-ADObject -Identity $user.DistinguishedName -TargetPath ([string]$params.targetOu) -Server $server -Credential $cred
@{ success = $true; message = 'User moved successfully' } | ConvertTo-Json"#;

pub(crate) fn move_params(
    server: &str,
    sam_account_name: &str,
    target_ou: &str,
) -> Result<Value, String> {
    let mut params = account_params(server, sam_account_name)?;
    params["targetOu"] = json!(sanitizer::sanitize_dn(target_ou)?);
    Ok(params)
}

#[tauri::command]
pub async fn move_user(
    domain: String,
    username: String,
    password: String,
    server: String,
    sam_account_name: String,
    target_ou: String,
) -> Result<String, String> {
    let creds = AdCredentials {
        domain,
        username,
        password,
    };
    let params = move_params(&server, &sam_account_name, &target_ou)?;
    let done = executor::execute_ad_script(&creds, MOVE_USER_SCRIPT, &params);
    after_change(
        done,
        text(&params, "server"),
        Kind::Person,
        text(&params, "sam"),
    )
    .await
}
