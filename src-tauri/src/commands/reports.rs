use serde_json::json;

use crate::powershell::{executor, sanitizer};

/// Shared by every report. Reads `$params.server` and `$params.ouScopes`.
/// With OU scopes, each getter searches every scope and removes duplicates;
/// without them, it searches the whole domain.
pub(crate) const REPORT_HELPERS: &str = r#"$ErrorActionPreference = 'Stop'
$s = [string]$params.server
$ouScopes = @($params.ouScopes)
$userReportProperties = @('DisplayName','EmailAddress','LastLogonDate','WhenChanged','PasswordLastSet','PasswordNeverExpires','msDS-UserPasswordExpiryTimeComputed','WhenCreated','Department','Enabled','LockedOut','Description','DistinguishedName','ServicePrincipalName','msDS-SupportedEncryptionTypes','TrustedForDelegation','TrustedToAuthForDelegation','msDS-AllowedToDelegateTo','SIDHistory','adminCount')
$computerReportProperties = @('OperatingSystem','OperatingSystemVersion','DistinguishedName','LastLogonDate','Enabled','TrustedForDelegation','TrustedToAuthForDelegation','msDS-AllowedToDelegateTo','ServicePrincipalName','SIDHistory','adminCount')

function Write-JsonArray([object[]] $Items, [int] $Depth = 4) {
    if (-not $Items -or $Items.Count -eq 0) {
        @() | ConvertTo-Json -Compress
        return
    }

    $Items | ConvertTo-Json -Depth $Depth -Compress
}

function Join-Values([object[]] $Values) {
    if (-not $Values) {
        return ''
    }

    return [string]::Join('; ', @($Values | ForEach-Object { [string]$_ } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }))
}

function Convert-EncryptionTypes([object] $Value) {
    if ($null -eq $Value -or [string]::IsNullOrWhiteSpace([string]$Value)) {
        return 'Default'
    }

    try {
        $flags = [int]$Value
    } catch {
        return [string]$Value
    }

    $names = @()
    if ($flags -band 1) { $names += 'DES_CBC_CRC' }
    if ($flags -band 2) { $names += 'DES_CBC_MD5' }
    if ($flags -band 4) { $names += 'RC4_HMAC' }
    if ($flags -band 8) { $names += 'AES128_HMAC' }
    if ($flags -band 16) { $names += 'AES256_HMAC' }
    if ($flags -band 32) { $names += 'FAST_SUPPORTED' }

    if ($names.Count -eq 0) {
        return [string]$flags
    }

    return Join-Values $names
}

function Get-PrivilegedMembershipMap {
    $groupNames = @(
        'Administrators',
        'Domain Admins',
        'Enterprise Admins',
        'Schema Admins',
        'Account Operators',
        'Server Operators',
        'Backup Operators',
        'Print Operators',
        'Group Policy Creator Owners'
    )

    $membership = @{}
    foreach ($groupName in $groupNames) {
        try {
            $members = @(Get-ADGroupMember -Identity $groupName -Server $s -Recursive -ErrorAction Stop |
                Where-Object { $_.objectClass -eq 'user' })
        } catch {
            continue
        }

        foreach ($member in $members) {
            $dn = [string]$member.DistinguishedName
            if ([string]::IsNullOrWhiteSpace($dn)) {
                continue
            }

            if (-not $membership.ContainsKey($dn)) {
                $membership[$dn] = @()
            }

            if ($membership[$dn] -notcontains $groupName) {
                $membership[$dn] += $groupName
            }
        }
    }

    return $membership
}

function Get-ReportUsers {
    if ($ouScopes.Count -eq 0) {
        return Get-ADUser -Filter * -Server $s -Properties $userReportProperties
    }
    $results = @()
    foreach ($base in $ouScopes) {
        $results += Get-ADUser -Filter * -Server $s -SearchBase $base -SearchScope Subtree -Properties $userReportProperties
    }
    return @($results | Sort-Object DistinguishedName -Unique)
}

function Get-ReportComputers {
    if ($ouScopes.Count -eq 0) {
        return Get-ADComputer -Filter * -Server $s -Properties $computerReportProperties
    }
    $results = @()
    foreach ($base in $ouScopes) {
        $results += Get-ADComputer -Filter * -Server $s -SearchBase $base -SearchScope Subtree -Properties $computerReportProperties
    }
    return @($results | Sort-Object DistinguishedName -Unique)
}

function Get-ReportGroups {
    param(
        [bool] $IncludeMembers = $false,
        [object[]] $AdditionalProperties = @()
    )

    $props = @('Description')
    if ($IncludeMembers) {
        $props += 'Members'
    }

    if ($AdditionalProperties) {
        $props += @($AdditionalProperties)
    }

    $props = @($props | Where-Object { $_ } | Select-Object -Unique)

    if ($ouScopes.Count -eq 0) {
        return Get-ADGroup -Filter * -Server $s -Properties $props
    }
    $results = @()
    foreach ($base in $ouScopes) {
        $results += Get-ADGroup -Filter * -Server $s -SearchBase $base -SearchScope Subtree -Properties $props
    }
    return @($results | Sort-Object DistinguishedName -Unique)
}
"#;

pub(crate) const LOCKED_ACCOUNTS_REPORT: &str = r#"$results = @(@(Get-ReportUsers) |
    Where-Object { $_.LockedOut } |
    Select-Object Name,SamAccountName,DisplayName,EmailAddress,LastLogonDate,DistinguishedName |
    Sort-Object Name)
Write-JsonArray @($results) 4"#;

pub(crate) const DISABLED_ACCOUNTS_REPORT: &str = r#"$results = @(@(Get-ReportUsers) |
    Where-Object { -not $_.Enabled } |
    Select-Object Name,SamAccountName,DisplayName,EmailAddress,WhenChanged,DistinguishedName |
    Sort-Object Name)
Write-JsonArray @($results) 4"#;

pub(crate) const INACTIVE_USERS_REPORT: &str = r#"$cutoff = (Get-Date).AddDays(-90)
$results = @(@(Get-ReportUsers) |
    Where-Object { $_.Enabled -and $_.LastLogonDate -and ([datetime]$_.LastLogonDate) -lt $cutoff } |
    Select-Object Name,SamAccountName,DisplayName,EmailAddress,LastLogonDate,DistinguishedName |
    Sort-Object LastLogonDate, Name)
Write-JsonArray @($results) 4"#;

pub(crate) const EXPIRING_PASSWORDS_REPORT: &str = r#"$now = Get-Date
$cutoff = $now.AddDays(14)
$policy = $null
try {
    $policy = Get-ADDefaultDomainPasswordPolicy -Server $s -ErrorAction Stop
} catch {
    $policy = $null
}

$results = foreach ($user in @(Get-ReportUsers)) {
    if (-not $user.Enabled -or $user.PasswordNeverExpires) {
        continue
    }

    $expiry = $null
    $expiryRaw = $user.'msDS-UserPasswordExpiryTimeComputed'
    if ($expiryRaw) {
        try {
            $expiryFileTime = [int64]$expiryRaw
            if ($expiryFileTime -gt 0) {
                $expiry = [datetime]::FromFileTime($expiryFileTime)
            }
        } catch {
            $expiry = $null
        }
    }

    if (-not $expiry -and $user.PasswordLastSet -and $policy -and $policy.MaxPasswordAge) {
        try {
            $expiry = ([datetime]$user.PasswordLastSet).Add($policy.MaxPasswordAge)
        } catch {
            $expiry = $null
        }
    }

    if ($expiry -and $expiry -ge $now -and $expiry -le $cutoff) {
        [PSCustomObject]@{
            Name = $user.Name
            SamAccountName = $user.SamAccountName
            DisplayName = $user.DisplayName
            EmailAddress = $user.EmailAddress
            PasswordLastSet = $user.PasswordLastSet
            ExpiryDate = $expiry
            DistinguishedName = $user.DistinguishedName
        }
    }
}

$results = @($results | Sort-Object ExpiryDate, Name)
Write-JsonArray @($results) 4"#;

pub(crate) const NEVER_LOGGED_IN_REPORT: &str = r#"$results = @(@(Get-ReportUsers) |
    Where-Object { $_.Enabled -and -not $_.LastLogonDate } |
    Select-Object Name,SamAccountName,DisplayName,EmailAddress,WhenCreated,DistinguishedName |
    Sort-Object Name)
Write-JsonArray @($results) 4"#;

pub(crate) const NO_EMAIL_REPORT: &str = r#"$results = @(@(Get-ReportUsers) |
    Where-Object { $_.Enabled -and [string]::IsNullOrWhiteSpace([string]$_.EmailAddress) } |
    Select-Object Name,SamAccountName,DisplayName,Department,DistinguishedName |
    Sort-Object Name)
Write-JsonArray @($results) 4"#;

pub(crate) const COMPUTER_OS_BREAKDOWN_REPORT: &str = r#"$results = @(@(Get-ReportComputers) |
    Group-Object OperatingSystem |
    Sort-Object Count -Descending |
    Select-Object @{Name='os';Expression={ if ([string]::IsNullOrWhiteSpace([string]$_.Name)) { 'Unknown' } else { [string]$_.Name } }}, Count)
Write-JsonArray @($results) 3"#;

pub(crate) const EMPTY_GROUPS_REPORT: &str = r#"if ($ouScopes.Count -gt 0) {
    $results = @(@(Get-ReportGroups -IncludeMembers $true) |
        Where-Object { @($_.Members).Count -eq 0 } |
        Select-Object Name,SamAccountName,@{Name='GroupCategory';Expression={[string]$_.GroupCategory}},@{Name='GroupScope';Expression={[string]$_.GroupScope}},Description,DistinguishedName |
        Sort-Object Name)
} else {
    $results = @(@(Get-ADGroup -LDAPFilter '(!(member=*))' -Server $s -Properties Description) |
        Select-Object Name,SamAccountName,@{Name='GroupCategory';Expression={[string]$_.GroupCategory}},@{Name='GroupScope';Expression={[string]$_.GroupScope}},Description,DistinguishedName |
        Sort-Object Name)
}
Write-JsonArray @($results) 4"#;

pub(crate) const LARGE_GROUPS_REPORT: &str = r#"function Get-ExactLargeGroupMemberCount([string] $identity, [int] $initialCount) {
    $memberCount = $initialCount
    if ($memberCount -lt 50) {
        return $memberCount
    }

    $nextStart = $initialCount
    while ($true) {
        $rangeAttr = "member;range=$nextStart-$($nextStart + 1499)"
        $rangeGroup = Get-ADGroup -Identity $identity -Server $s -Properties $rangeAttr
        $nextProp = $rangeGroup.PSObject.Properties | Where-Object { $_.Name -like 'member;range=*' } | Select-Object -First 1
        if (-not $nextProp) {
            break
        }

        $nextMembers = @($nextProp.Value)
        $memberCount += $nextMembers.Count

        if ($nextProp.Name -match '^member;range=\d+-\*$' -or $nextMembers.Count -eq 0) {
            break
        }

        $nextStart += $nextMembers.Count
    }

    return $memberCount
}

$results = foreach ($group in @(Get-ReportGroups -AdditionalProperties @('GroupCategory','GroupScope'))) {
    $rangeGroup = $null
    try {
        $rangeGroup = Get-ADGroup -Identity $group.DistinguishedName -Server $s -Properties 'member;range=0-49' -ErrorAction Stop
    } catch {
        continue
    }

    $memberProp = $rangeGroup.PSObject.Properties | Where-Object { $_.Name -like 'member;range=*' } | Select-Object -First 1
    if (-not $memberProp) {
        continue
    }

    $members = @($memberProp.Value)
    if ($members.Count -lt 50) {
        continue
    }

    $memberCount = Get-ExactLargeGroupMemberCount $group.DistinguishedName $members.Count
    if ($memberCount -lt 50) {
        continue
    }

    [PSCustomObject]@{
        Name = $group.Name
        SamAccountName = $group.SamAccountName
        GroupCategory = [string]$group.GroupCategory
        GroupScope = [string]$group.GroupScope
        Description = $group.Description
        MemberCount = $memberCount
        DistinguishedName = $group.DistinguishedName
    }
}

$results = @($results | Sort-Object -Property @(
    @{ Expression = { [int]$_.MemberCount }; Descending = $true },
    @{ Expression = { [string]$_.Name }; Descending = $false }
))
Write-JsonArray @($results) 4"#;

pub(crate) const PRIVILEGED_ACCOUNTS_REPORT: &str = r#"$privilegedMembership = Get-PrivilegedMembershipMap
$results = foreach ($user in @(Get-ReportUsers)) {
    $dn = [string]$user.DistinguishedName
    if (-not $user.Enabled -or [string]::IsNullOrWhiteSpace($dn) -or -not $privilegedMembership.ContainsKey($dn)) {
        continue
    }

    [PSCustomObject]@{
        Name = $user.Name
        SamAccountName = $user.SamAccountName
        DisplayName = $user.DisplayName
        Enabled = [bool]$user.Enabled
        LastLogonDate = $user.LastLogonDate
        PrivilegedGroups = Join-Values $privilegedMembership[$dn]
        DistinguishedName = $user.DistinguishedName
    }
}

$results = @($results | Sort-Object Name)
Write-JsonArray @($results) 5"#;

pub(crate) const STALE_PRIVILEGED_ACCOUNTS_REPORT: &str = r#"$cutoff = (Get-Date).AddDays(-90)
$privilegedMembership = Get-PrivilegedMembershipMap
$results = foreach ($user in @(Get-ReportUsers)) {
    $dn = [string]$user.DistinguishedName
    if (-not $user.Enabled -or [string]::IsNullOrWhiteSpace($dn) -or -not $privilegedMembership.ContainsKey($dn)) {
        continue
    }

    $lastLogon = $null
    if ($user.LastLogonDate) {
        try {
            $lastLogon = [datetime]$user.LastLogonDate
        } catch {
            $lastLogon = $null
        }
    }

    if ($lastLogon -and $lastLogon -ge $cutoff) {
        continue
    }

    [PSCustomObject]@{
        Name = $user.Name
        SamAccountName = $user.SamAccountName
        DisplayName = $user.DisplayName
        Enabled = [bool]$user.Enabled
        LastLogonDate = $user.LastLogonDate
        StaleReason = if ($lastLogon) { 'No logon in 90+ days' } else { 'Never logged on' }
        PrivilegedGroups = Join-Values $privilegedMembership[$dn]
        DistinguishedName = $user.DistinguishedName
    }
}

$results = @($results | Sort-Object LastLogonDate, Name)
Write-JsonArray @($results) 5"#;

pub(crate) const SERVICE_ACCOUNTS_REPORT: &str = r#"$pattern = '(?i)(^svc[-_.]|[-_.]svc$|service|sql|app|task|batch|job|runas)'
$results = foreach ($user in @(Get-ReportUsers)) {
    $spns = @($user.ServicePrincipalName | Where-Object { $_ })
    $reasons = @()
    if ($spns.Count -gt 0) {
        $reasons += 'SPN'
    }

    $text = @($user.SamAccountName, $user.Name, $user.DisplayName, $user.Description) -join ' '
    if ($text -match $pattern) {
        $reasons += 'Naming Pattern'
    }

    if ($reasons.Count -eq 0) {
        continue
    }

    if ($user.PasswordNeverExpires) {
        $reasons += 'Password Never Expires'
    }

    $passwordAgeDays = $null
    if ($user.PasswordLastSet) {
        try {
            $passwordAgeDays = [int]((Get-Date) - ([datetime]$user.PasswordLastSet)).TotalDays
        } catch {
            $passwordAgeDays = $null
        }
    }

    [PSCustomObject]@{
        Name = $user.Name
        SamAccountName = $user.SamAccountName
        DisplayName = $user.DisplayName
        Enabled = [bool]$user.Enabled
        LastLogonDate = $user.LastLogonDate
        PasswordLastSet = $user.PasswordLastSet
        PasswordAgeDays = $passwordAgeDays
        SupportedEncryption = Convert-EncryptionTypes $user.'msDS-SupportedEncryptionTypes'
        SpnCount = $spns.Count
        DetectionReasons = Join-Values $reasons
        Spns = Join-Values $spns
        DistinguishedName = $user.DistinguishedName
    }
}

$results = @($results | Sort-Object Name)
Write-JsonArray @($results) 6"#;

pub(crate) const DELEGATION_ENABLED_REPORT: &str = r#"$results = @()

foreach ($user in @(Get-ReportUsers)) {
    $allowedTo = @($user.'msDS-AllowedToDelegateTo' | Where-Object { $_ })
    if (-not $user.TrustedForDelegation -and -not $user.TrustedToAuthForDelegation -and $allowedTo.Count -eq 0) {
        continue
    }

    $results += [PSCustomObject]@{
        AccountType = 'User'
        Name = $user.Name
        SamAccountName = $user.SamAccountName
        DelegationType = if ($user.TrustedForDelegation) { 'Unconstrained' } elseif ($allowedTo.Count -gt 0) { 'Constrained' } else { 'Protocol Transition' }
        ProtocolTransition = [bool]$user.TrustedToAuthForDelegation
        AllowedToDelegateTo = Join-Values $allowedTo
        DistinguishedName = $user.DistinguishedName
    }
}

foreach ($computer in @(Get-ReportComputers)) {
    $allowedTo = @($computer.'msDS-AllowedToDelegateTo' | Where-Object { $_ })
    if (-not $computer.TrustedForDelegation -and -not $computer.TrustedToAuthForDelegation -and $allowedTo.Count -eq 0) {
        continue
    }

    $results += [PSCustomObject]@{
        AccountType = 'Computer'
        Name = $computer.Name
        SamAccountName = $computer.SamAccountName
        DelegationType = if ($computer.TrustedForDelegation) { 'Unconstrained' } elseif ($allowedTo.Count -gt 0) { 'Constrained' } else { 'Protocol Transition' }
        ProtocolTransition = [bool]$computer.TrustedToAuthForDelegation
        AllowedToDelegateTo = Join-Values $allowedTo
        DistinguishedName = $computer.DistinguishedName
    }
}

$results = @($results | Sort-Object DelegationType, Name)
Write-JsonArray @($results) 5"#;

pub(crate) const SPN_ACCOUNTS_REPORT: &str = r#"$results = foreach ($user in @(Get-ReportUsers)) {
    $spns = @($user.ServicePrincipalName | Where-Object { $_ })
    if ($spns.Count -eq 0) {
        continue
    }

    [PSCustomObject]@{
        Name = $user.Name
        SamAccountName = $user.SamAccountName
        DisplayName = $user.DisplayName
        Enabled = [bool]$user.Enabled
        LastLogonDate = $user.LastLogonDate
        PasswordLastSet = $user.PasswordLastSet
        SupportedEncryption = Convert-EncryptionTypes $user.'msDS-SupportedEncryptionTypes'
        SpnCount = $spns.Count
        Spns = Join-Values $spns
        DistinguishedName = $user.DistinguishedName
    }
}

$results = @($results | Sort-Object Name)
Write-JsonArray @($results) 6"#;

pub(crate) const SIDHISTORY_PRESENT_REPORT: &str = r#"$results = @()

foreach ($user in @(Get-ReportUsers)) {
    $sidHistory = @($user.SIDHistory | Where-Object { $_ })
    if ($sidHistory.Count -eq 0) {
        continue
    }

    $results += [PSCustomObject]@{
        AccountType = 'User'
        Name = $user.Name
        SamAccountName = $user.SamAccountName
        SidHistoryCount = $sidHistory.Count
        SidHistory = Join-Values $sidHistory
        DistinguishedName = $user.DistinguishedName
    }
}

foreach ($computer in @(Get-ReportComputers)) {
    $sidHistory = @($computer.SIDHistory | Where-Object { $_ })
    if ($sidHistory.Count -eq 0) {
        continue
    }

    $results += [PSCustomObject]@{
        AccountType = 'Computer'
        Name = $computer.Name
        SamAccountName = $computer.SamAccountName
        SidHistoryCount = $sidHistory.Count
        SidHistory = Join-Values $sidHistory
        DistinguishedName = $computer.DistinguishedName
    }
}

foreach ($group in @(Get-ReportGroups -AdditionalProperties @('SIDHistory','GroupCategory','GroupScope'))) {
    $sidHistory = @($group.SIDHistory | Where-Object { $_ })
    if ($sidHistory.Count -eq 0) {
        continue
    }

    $results += [PSCustomObject]@{
        AccountType = 'Group'
        Name = $group.Name
        SamAccountName = $group.SamAccountName
        SidHistoryCount = $sidHistory.Count
        SidHistory = Join-Values $sidHistory
        DistinguishedName = $group.DistinguishedName
    }
}

$results = @($results | Sort-Object AccountType, Name)
Write-JsonArray @($results) 6"#;

pub(crate) const DISABLED_ACCOUNTS_IN_GROUPS_REPORT: &str = r#"$results = foreach ($user in @(Get-ReportUsers) | Where-Object { -not $_.Enabled }) {
    $groups = @()
    try {
        $groups = @(Get-ADPrincipalGroupMembership -Identity $user.DistinguishedName -Server $s -ErrorAction Stop |
            Where-Object { $_.GroupCategory -eq 'Security' -and $_.Name -ne 'Domain Users' } |
            Sort-Object Name)
    } catch {
        $groups = @()
    }

    if ($groups.Count -eq 0) {
        continue
    }

    [PSCustomObject]@{
        Name = $user.Name
        SamAccountName = $user.SamAccountName
        DisplayName = $user.DisplayName
        SecurityGroupCount = $groups.Count
        SecurityGroups = Join-Values ($groups | Select-Object -ExpandProperty Name)
        DistinguishedName = $user.DistinguishedName
    }
}

$results = @($results | Sort-Object -Property @(
    @{ Expression = { [int]$_.SecurityGroupCount }; Descending = $true },
    @{ Expression = { [string]$_.Name }; Descending = $false }
))
Write-JsonArray @($results) 5"#;

pub(crate) const ADMINCOUNT_ACCOUNTS_REPORT: &str = r#"$results = @()

foreach ($user in @(Get-ReportUsers)) {
    if ($user.adminCount -ne 1) {
        continue
    }

    $results += [PSCustomObject]@{
        AccountType = 'User'
        Name = $user.Name
        SamAccountName = $user.SamAccountName
        Enabled = [bool]$user.Enabled
        DistinguishedName = $user.DistinguishedName
    }
}

foreach ($computer in @(Get-ReportComputers)) {
    if ($computer.adminCount -ne 1) {
        continue
    }

    $results += [PSCustomObject]@{
        AccountType = 'Computer'
        Name = $computer.Name
        SamAccountName = $computer.SamAccountName
        Enabled = [bool]$computer.Enabled
        DistinguishedName = $computer.DistinguishedName
    }
}

foreach ($group in @(Get-ReportGroups -AdditionalProperties @('adminCount','GroupCategory','GroupScope'))) {
    if ($group.adminCount -ne 1) {
        continue
    }

    $results += [PSCustomObject]@{
        AccountType = 'Group'
        Name = $group.Name
        SamAccountName = $group.SamAccountName
        GroupCategory = [string]$group.GroupCategory
        GroupScope = [string]$group.GroupScope
        DistinguishedName = $group.DistinguishedName
    }
}

$results = @($results | Sort-Object AccountType, Name)
Write-JsonArray @($results) 5"#;

pub(crate) const OLD_PASSWORD_ACTIVE_USERS_REPORT: &str = r#"$recentLogonCutoff = (Get-Date).AddDays(-45)
$passwordCutoff = (Get-Date).AddDays(-180)
$results = foreach ($user in @(Get-ReportUsers)) {
    if (-not $user.Enabled -or -not $user.PasswordLastSet -or -not $user.LastLogonDate) {
        continue
    }

    $passwordLastSet = $null
    $lastLogon = $null
    try {
        $passwordLastSet = [datetime]$user.PasswordLastSet
        $lastLogon = [datetime]$user.LastLogonDate
    } catch {
        continue
    }

    if ($passwordLastSet -gt $passwordCutoff -or $lastLogon -lt $recentLogonCutoff) {
        continue
    }

    [PSCustomObject]@{
        Name = $user.Name
        SamAccountName = $user.SamAccountName
        DisplayName = $user.DisplayName
        LastLogonDate = $lastLogon
        PasswordLastSet = $passwordLastSet
        PasswordAgeDays = [int]((Get-Date) - $passwordLastSet).TotalDays
        DistinguishedName = $user.DistinguishedName
    }
}

$results = @($results | Sort-Object -Property @(
    @{ Expression = { [int]$_.PasswordAgeDays }; Descending = $true },
    @{ Expression = { [string]$_.Name }; Descending = $false }
))
Write-JsonArray @($results) 5"#;

pub(crate) const COMPUTERS_NOT_REPORTING_REPORT: &str = r#"$cutoff = (Get-Date).AddDays(-30)
$results = foreach ($computer in @(Get-ReportComputers)) {
    if (-not $computer.Enabled) {
        continue
    }

    $lastLogon = $null
    if ($computer.LastLogonDate) {
        try {
            $lastLogon = [datetime]$computer.LastLogonDate
        } catch {
            $lastLogon = $null
        }
    }

    if ($lastLogon -and $lastLogon -ge $cutoff) {
        continue
    }

    [PSCustomObject]@{
        Name = $computer.Name
        SamAccountName = $computer.SamAccountName
        OperatingSystem = $computer.OperatingSystem
        LastLogonDate = $computer.LastLogonDate
        Status = if ($lastLogon) { 'No AD logon in 30+ days' } else { 'Never logged on' }
        DistinguishedName = $computer.DistinguishedName
    }
}

$results = @($results | Sort-Object LastLogonDate, Name)
Write-JsonArray @($results) 5"#;

pub(crate) const OUTDATED_OPERATING_SYSTEMS_REPORT: &str = r#"# End of support per Windows 11 build: Home and Pro, then Enterprise and Education.
$windows11Support = @{
    22000 = @('21H2', '2023-10-10', '2024-10-08')
    22621 = @('22H2', '2024-10-08', '2025-10-14')
    22631 = @('23H2', '2025-11-11', '2026-11-10')
    26100 = @('24H2', '2026-10-13', '2027-10-12')
    26200 = @('25H2', '2027-10-12', '2028-10-10')
}

# AD writes the version as '10.0 (19045)'. Other tools write '10.0.19045'.
function Get-OperatingSystemBuild([string] $version) {
    if ($version -match '\((\d+)\)' -or $version -match '^\d+\.\d+\.(\d+)') {
        return [int]$Matches[1]
    }
    return 0
}

function Get-OperatingSystemRisk([string] $os, [string] $version, [datetime] $today) {
    if ([string]::IsNullOrWhiteSpace($os)) {
        return $null
    }

    if ($os -match 'Windows (2000|NT)|Windows Server.? (2003|2008|2012)') {
        return 'Unsupported Windows Server'
    }

    if ($os -match 'Windows Server 2016' -and $today -ge [datetime]'2027-01-12') {
        return 'Unsupported Windows Server'
    }

    if ($os -match '^Windows (XP|Vista|7|8)') {
        return 'Unsupported Windows client'
    }

    $build = Get-OperatingSystemBuild $version

    if ($os -match '^Windows 10') {
        # Long-term releases from 2019 on are still supported.
        if ($os -match 'LTS[BC]' -and $build -ge 17763) {
            return $null
        }
        if ($today -ge [datetime]'2025-10-14') {
            return 'Windows 10, support ended Oct 2025'
        }
        return $null
    }

    if ($os -match '^Windows 11' -and $os -notmatch 'LTSC') {
        if ($build -eq 0) {
            return 'Windows 11, version unknown'
        }
        $support = $windows11Support[$build]
        if ($support) {
            $ends = if ($os -match 'Enterprise|Education') { [datetime]$support[2] } else { [datetime]$support[1] }
            if ($today -ge $ends) {
                return ('Windows 11 ' + $support[0] + ', support ended ' + $ends.ToString('MMM yyyy', [System.Globalization.CultureInfo]::InvariantCulture))
            }
        }
    }

    return $null
}

$today = Get-Date
$results = foreach ($computer in @(Get-ReportComputers)) {
    if (-not $computer.Enabled) {
        continue
    }

    $risk = Get-OperatingSystemRisk ([string]$computer.OperatingSystem) ([string]$computer.OperatingSystemVersion) $today
    if (-not $risk) {
        continue
    }

    [PSCustomObject]@{
        Name = $computer.Name
        SamAccountName = $computer.SamAccountName
        OperatingSystem = $computer.OperatingSystem
        OperatingSystemVersion = $computer.OperatingSystemVersion
        Risk = $risk
        DistinguishedName = $computer.DistinguishedName
    }
}

$results = @($results | Sort-Object Risk, OperatingSystem, Name)
Write-JsonArray @($results) 5"#;

pub(crate) const GROUP_NESTING_DEPTH_REPORT: &str = r#"$allGroups = @(Get-ReportGroups -IncludeMembers $true -AdditionalProperties @('GroupCategory','GroupScope'))
$groupMap = @{}
foreach ($group in $allGroups) {
    $groupMap[[string]$group.DistinguishedName] = $group
}

$depthCache = @{}
function Get-GroupDepth([string] $distinguishedName, [System.Collections.Generic.HashSet[string]] $visited) {
    if ([string]::IsNullOrWhiteSpace($distinguishedName) -or -not $groupMap.ContainsKey($distinguishedName)) {
        return 1
    }

    if ($depthCache.ContainsKey($distinguishedName)) {
        return [int]$depthCache[$distinguishedName]
    }

    if ($visited.Contains($distinguishedName)) {
        return 1
    }

    [void]$visited.Add($distinguishedName)
    $group = $groupMap[$distinguishedName]
    $nestedDepths = @()
    foreach ($memberDn in @($group.Members)) {
        $memberKey = [string]$memberDn
        if ($groupMap.ContainsKey($memberKey)) {
            $nestedDepths += Get-GroupDepth $memberKey $visited
        }
    }
    [void]$visited.Remove($distinguishedName)

    $depth = if ($nestedDepths.Count -gt 0) {
        1 + (($nestedDepths | Measure-Object -Maximum).Maximum)
    } else {
        1
    }

    $depthCache[$distinguishedName] = $depth
    return $depth
}

$results = foreach ($group in $allGroups) {
    $nestedGroupDns = @($group.Members | Where-Object { $groupMap.ContainsKey([string]$_) })
    if ($nestedGroupDns.Count -eq 0) {
        continue
    }

    $depth = Get-GroupDepth ([string]$group.DistinguishedName) (New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase))
    if ($depth -le 1) {
        continue
    }

    $nestedGroupNames = foreach ($nestedDn in $nestedGroupDns) {
        $nestedKey = [string]$nestedDn
        if ($groupMap.ContainsKey($nestedKey)) {
            $groupMap[$nestedKey].Name
        }
    }

    [PSCustomObject]@{
        Name = $group.Name
        SamAccountName = $group.SamAccountName
        GroupCategory = [string]$group.GroupCategory
        GroupScope = [string]$group.GroupScope
        NestedGroupCount = $nestedGroupDns.Count
        NestingDepth = $depth
        NestedGroups = Join-Values $nestedGroupNames
        DistinguishedName = $group.DistinguishedName
    }
}

$results = @($results | Sort-Object -Property @(
    @{ Expression = { [int]$_.NestingDepth }; Descending = $true },
    @{ Expression = { [int]$_.NestedGroupCount }; Descending = $true },
    @{ Expression = { [string]$_.Name }; Descending = $false }
))
Write-JsonArray @($results) 6"#;

pub(crate) const PASSWORD_NEVER_EXPIRES_REPORT: &str = r#"$results = @(@(Get-ReportUsers) |
    Where-Object { $_.Enabled -and $_.PasswordNeverExpires } |
    Select-Object Name,SamAccountName,DisplayName,EmailAddress,PasswordLastSet,DistinguishedName |
    Sort-Object Name)
Write-JsonArray @($results) 4"#;

fn report_body(report_type: &str) -> Option<&'static str> {
    Some(match report_type {
        "locked_accounts" => LOCKED_ACCOUNTS_REPORT,
        "disabled_accounts" => DISABLED_ACCOUNTS_REPORT,
        "inactive_users" => INACTIVE_USERS_REPORT,
        "expiring_passwords" => EXPIRING_PASSWORDS_REPORT,
        "never_logged_in" => NEVER_LOGGED_IN_REPORT,
        "no_email" => NO_EMAIL_REPORT,
        "computer_os_breakdown" => COMPUTER_OS_BREAKDOWN_REPORT,
        "empty_groups" => EMPTY_GROUPS_REPORT,
        "large_groups" => LARGE_GROUPS_REPORT,
        "privileged_accounts" => PRIVILEGED_ACCOUNTS_REPORT,
        "stale_privileged_accounts" => STALE_PRIVILEGED_ACCOUNTS_REPORT,
        "service_accounts" => SERVICE_ACCOUNTS_REPORT,
        "delegation_enabled" => DELEGATION_ENABLED_REPORT,
        "spn_accounts" => SPN_ACCOUNTS_REPORT,
        "sidhistory_present" => SIDHISTORY_PRESENT_REPORT,
        "disabled_accounts_in_groups" => DISABLED_ACCOUNTS_IN_GROUPS_REPORT,
        "admincount_accounts" => ADMINCOUNT_ACCOUNTS_REPORT,
        "old_password_active_users" => OLD_PASSWORD_ACTIVE_USERS_REPORT,
        "computers_not_reporting" => COMPUTERS_NOT_REPORTING_REPORT,
        "outdated_operating_systems" => OUTDATED_OPERATING_SYSTEMS_REPORT,
        "group_nesting_depth" => GROUP_NESTING_DEPTH_REPORT,
        "password_never_expires" => PASSWORD_NEVER_EXPIRES_REPORT,
        _ => return None,
    })
}

/// Every report type `run_report` accepts.
#[cfg(test)]
pub(crate) const REPORT_TYPES: [&str; 22] = [
    "locked_accounts",
    "disabled_accounts",
    "inactive_users",
    "expiring_passwords",
    "never_logged_in",
    "no_email",
    "computer_os_breakdown",
    "empty_groups",
    "large_groups",
    "privileged_accounts",
    "stale_privileged_accounts",
    "service_accounts",
    "delegation_enabled",
    "spn_accounts",
    "sidhistory_present",
    "disabled_accounts_in_groups",
    "admincount_accounts",
    "old_password_active_users",
    "computers_not_reporting",
    "outdated_operating_systems",
    "group_nesting_depth",
    "password_never_expires",
];

pub(crate) fn report_script(report_type: &str) -> Option<String> {
    report_body(report_type).map(|body| format!("{}\n{}", REPORT_HELPERS, body))
}

#[tauri::command]
pub async fn run_report(
    server: String,
    report_type: String,
    ou_scopes: Option<Vec<String>>,
) -> Result<String, String> {
    let params = json!({
        "server": sanitizer::sanitize_server(&server)?,
        "ouScopes": sanitizer::sanitize_ou_scopes(ou_scopes)?,
    });
    let script = report_script(&report_type)
        .ok_or_else(|| format!("Unknown report type: {}", report_type))?;
    executor::execute_ps_script(&script, &params)
}
