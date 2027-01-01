use crate::directory::{
    answer_or,
    answers::{self, Folders},
    connect, now, off_thread, snapshot,
};
use crate::powershell::{executor, params::text, sanitizer};
use serde_json::{json, Value};

pub(crate) const TEST_CONNECTION_SCRIPT: &str = r#"$ErrorActionPreference = 'Stop'

if (-not (Get-Command Get-ADDomain -ErrorAction SilentlyContinue)) {
    throw "Active Directory PowerShell module is not available. Install RSAT ActiveDirectory tools."
}

$serverOverride = [string]$params.serverOverride
if ([string]::IsNullOrWhiteSpace($serverOverride)) {
    try {
        $discovered = Get-ADDomainController -Discover -ErrorAction Stop
        $server = [string](@($discovered.HostName) | Select-Object -First 1)
        if ([string]::IsNullOrWhiteSpace($server)) {
            $server = [string](@($discovered.Name) | Select-Object -First 1)
        }
    } catch {
        # Fallback for environments where discovery can fail but LOGONSERVER is present.
        if (-not [string]::IsNullOrWhiteSpace($env:LOGONSERVER)) {
            $server = $env:LOGONSERVER.TrimStart('\')
        } else {
            throw "Unable to discover a domain controller. Ensure this machine is domain-joined and connected to the domain."
        }
    }
} else {
    $server = $serverOverride
}

try {
    $domain = Get-ADDomain -Server $server -ErrorAction Stop
} catch {
    $msg = $_.Exception.Message
    throw ("Unable to query Active Directory using current Windows credentials. " + $msg)
}

$connectedAs = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
@{
    Name = $domain.Name
    Forest = $domain.Forest
    DNSRoot = $domain.DNSRoot
    InfrastructureMaster = $domain.InfrastructureMaster
    DomainController = $server
    ConnectedAs = $connectedAs
} | ConvertTo-Json -Depth 3 -Compress"#;

#[tauri::command]
pub async fn test_connection(server_override: Option<String>) -> Result<String, String> {
    let server_override = server_override.unwrap_or_default().trim().to_string();
    let server_override = if server_override.is_empty() {
        String::new()
    } else {
        sanitizer::sanitize_ps_string(&server_override)?
    };

    off_thread(move || {
        if let Ok(found) = connect(&server_override) {
            // Read the directory and start PowerShell while the window draws.
            let server = text(&found, "DomainController");
            std::thread::spawn(move || snapshot::current(&server));
            std::thread::spawn(executor::warm_up);
            return Ok(found.to_string());
        }
        let params = json!({ "serverOverride": server_override });
        let raw = executor::execute_ps_script(TEST_CONNECTION_SCRIPT, &params)?;
        let parsed = parse_connection_json(&raw)?;
        serde_json::to_string(&parsed)
            .map_err(|e| format!("Failed to serialize connection response: {}", e))
    })
    .await
}

fn scoped_params(server: &str, ou_scopes: Option<Vec<String>>) -> Result<Value, String> {
    Ok(json!({
        "server": sanitizer::sanitize_server(server)?,
        "ouScopes": sanitizer::sanitize_ou_scopes(ou_scopes)?,
    }))
}

pub(crate) const DASHBOARD_STATS_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$s = [string]$params.server
$ouScopes = @($params.ouScopes)
# A count that fails comes back as null. Zero would read as "all clear".
function Get-CountOrNull([ScriptBlock] $op) {
    try {
        return & $op
    } catch {
        return $null
    }
}

function Get-DashboardUsers {
    $properties = @('DisplayName','Department','AccountLockoutTime','Enabled','LockedOut','LastLogonDate','PasswordNeverExpires','msDS-UserPasswordExpiryTimeComputed')
    if ($ouScopes.Count -eq 0) {
        return Get-ADUser -Filter * -Server $s -Properties $properties
    }
    $scoped = @()
    foreach ($base in $ouScopes) {
        $scoped += Get-ADUser -Filter * -Server $s -SearchBase $base -SearchScope Subtree -Properties $properties
    }
    return @($scoped | Sort-Object DistinguishedName -Unique)
}

function Get-DashboardComputerCount {
    if ($ouScopes.Count -eq 0) {
        return @(Get-ADComputer -Filter * -Server $s).Count
    }
    $scoped = @()
    foreach ($base in $ouScopes) {
        $scoped += Get-ADComputer -Filter * -Server $s -SearchBase $base -SearchScope Subtree -Properties DistinguishedName
    }
    return @($scoped | Sort-Object DistinguishedName -Unique).Count
}

function Get-DashboardGroupCount {
    if ($ouScopes.Count -eq 0) {
        return @(Get-ADGroup -Filter * -Server $s).Count
    }
    $scoped = @()
    foreach ($base in $ouScopes) {
        $scoped += Get-ADGroup -Filter * -Server $s -SearchBase $base -SearchScope Subtree -Properties DistinguishedName
    }
    return @($scoped | Sort-Object DistinguishedName -Unique).Count
}

$totalUsers = 0
$enabledUsers = 0
$disabledUsers = 0
$lockedUsers = 0
$expiringPasswords = 0
$expiredPasswords = 0
$inactiveUsers = 0
$neverLoggedIn = 0
$passwordNeverExpires = 0
$lockedAccounts = @()
$folders = @{}

$now = Get-Date
$expiringCutoff = (Get-Date).AddDays(14)
$inactiveCutoff = (Get-Date).AddDays(-90)
$users = @(Get-DashboardUsers)

$totalUsers = $users.Count

foreach ($user in $users) {
    # The folder is everything after the first comma that is not part of the name.
    $folder = [regex]::Replace([string]$user.DistinguishedName, '^(?:\\.|[^,\\])*,', '')
    $folders[$folder] = 1 + [int]$folders[$folder]

    if ($user.Enabled) {
        $enabledUsers++

        if ($user.PasswordNeverExpires) {
            $passwordNeverExpires++
        }

        if ($user.LastLogonDate) {
            if ($user.LastLogonDate -lt $inactiveCutoff) {
                $inactiveUsers++
            }
        } else {
            $neverLoggedIn++
        }

        if (-not $user.PasswordNeverExpires) {
            $expiryRaw = $user.'msDS-UserPasswordExpiryTimeComputed'
            if ($expiryRaw -gt 0) {
                try {
                    $expiry = [datetime]::FromFileTime($expiryRaw)
                    if ($expiry -lt $now) {
                        $expiredPasswords++
                    } elseif ($expiry -le $expiringCutoff) {
                        $expiringPasswords++
                    }
                } catch {
                    # Ignore invalid expiry values
                }
            }
        }
    } else {
        $disabledUsers++
    }

    if ($user.LockedOut) {
        $lockedUsers++
        $lockedAccounts += $user
    }
}

# Newest lockouts first, capped so a mass lockout stays readable.
$lockedList = @($lockedAccounts |
    Sort-Object -Property @(
        @{ Expression = { if ($_.AccountLockoutTime) { ([datetime]$_.AccountLockoutTime).Ticks } else { [long]0 } }; Descending = $true },
        @{ Expression = { [string]$_.Name }; Descending = $false }
    ) |
    Select-Object -First 50 -Property Name,SamAccountName,DisplayName,Department,AccountLockoutTime,LastLogonDate,DistinguishedName)

$totalComputers = Get-CountOrNull { Get-DashboardComputerCount }
$totalGroups = Get-CountOrNull { Get-DashboardGroupCount }

@{
    total_users = $totalUsers
    enabled_users = $enabledUsers
    disabled_users = $disabledUsers
    locked_users = $lockedUsers
    total_computers = $totalComputers
    total_groups = $totalGroups
    expiring_passwords = $expiringPasswords
    expired_passwords = $expiredPasswords
    inactive_users = $inactiveUsers
    never_logged_in = $neverLoggedIn
    password_never_expires = $passwordNeverExpires
    locked_accounts = @($lockedList)
    folders = @($folders.GetEnumerator() |
        Sort-Object -Property @{ Expression = { $_.Value }; Descending = $true }, @{ Expression = { $_.Key } } |
        Select-Object -First 200 -Property @{Name='dn';Expression={[string]$_.Key}},@{Name='users';Expression={[int]$_.Value}})
} | ConvertTo-Json -Depth 4
"#;

#[tauri::command]
pub async fn get_dashboard_stats(
    server: String,
    ou_scopes: Option<Vec<String>>,
) -> Result<String, String> {
    let params = scoped_params(&server, ou_scopes)?;
    let folders = Folders::from(&params);
    answer_or(
        text(&params, "server"),
        move |copy| Some(answers::overview(copy, &folders, now())),
        move || executor::execute_ps_script(DASHBOARD_STATS_SCRIPT, &params),
    )
    .await
}

pub(crate) const COMPUTER_OS_BREAKDOWN_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$s = [string]$params.server
$ouScopes = @($params.ouScopes)
function Get-BreakdownComputers {
    if ($ouScopes.Count -eq 0) {
        return Get-ADComputer -Filter * -Properties OperatingSystem -Server $s
    }
    $scoped = @()
    foreach ($base in $ouScopes) {
        $scoped += Get-ADComputer -Filter * -Properties OperatingSystem,DistinguishedName -Server $s -SearchBase $base -SearchScope Subtree
    }
    return @($scoped | Sort-Object DistinguishedName -Unique)
}
$breakdown = @(@(Get-BreakdownComputers) |
    Group-Object OperatingSystem |
    Sort-Object Count -Descending |
    Select-Object @{N='os';E={if($_.Name){$_.Name}else{'Unknown'}}}, Count)
if ($breakdown.Count -eq 0) { @() | ConvertTo-Json -Compress } else { $breakdown | ConvertTo-Json -Compress }
"#;

#[tauri::command]
pub async fn get_computer_os_breakdown(
    server: String,
    ou_scopes: Option<Vec<String>>,
) -> Result<String, String> {
    let params = scoped_params(&server, ou_scopes)?;
    let folders = Folders::from(&params);
    answer_or(
        text(&params, "server"),
        move |copy| Some(answers::systems(copy, &folders)),
        move || executor::execute_ps_script(COMPUTER_OS_BREAKDOWN_SCRIPT, &params),
    )
    .await
}

fn parse_connection_json(raw: &str) -> Result<Value, String> {
    let cleaned = raw.replace('\u{0000}', "").trim().to_string();

    if cleaned.is_empty() || cleaned == "[]" {
        return Err("Connection command returned no data from Active Directory.".to_string());
    }

    let parsed = if let Ok(value) = serde_json::from_str::<Value>(&cleaned) {
        value
    } else if let Ok(inner) = serde_json::from_str::<String>(&cleaned) {
        serde_json::from_str::<Value>(inner.trim())
            .map_err(|e| format!("Connection response was not valid JSON: {}", e))?
    } else {
        // Cut by character: slicing bytes would panic inside an accented one.
        let sample = if cleaned.chars().count() > 220 {
            format!("{}...", cleaned.chars().take(220).collect::<String>())
        } else {
            cleaned
        };
        return Err(format!(
            "Connection response was not valid JSON. Raw output: {}",
            sample
        ));
    };

    match parsed {
        Value::Object(_) => Ok(parsed),
        Value::Array(mut arr) if arr.len() == 1 => {
            let first = arr.remove(0);
            if first.is_object() {
                Ok(first)
            } else {
                Err("Connection response JSON was not an object.".to_string())
            }
        }
        _ => Err("Connection response JSON was not an object.".to_string()),
    }
}
