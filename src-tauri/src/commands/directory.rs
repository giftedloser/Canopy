use serde_json::json;

use crate::powershell::{executor, sanitizer};

pub(crate) const GET_OU_TREE_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$s = [string]$params.server
$ous = @(Get-ADOrganizationalUnit -Filter * -Server $s -Properties CanonicalName |
    Select-Object @{N='dn';E={$_.DistinguishedName}}, @{N='name';E={$_.Name}}, @{N='canonical';E={$_.CanonicalName}})
if ($ous.Count -eq 0) { @() | ConvertTo-Json -Compress } else { $ous | ConvertTo-Json -Depth 3 -Compress }
"#;

#[tauri::command]
pub async fn get_ou_tree(
    server: String,
) -> Result<String, String> {
    let params = json!({ "server": sanitizer::sanitize_server(&server)? });
    executor::execute_ps_script(GET_OU_TREE_SCRIPT, &params)
}

pub(crate) const GET_OU_CONTENTS_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$s = [string]$params.server
$base = [string]$params.ouDn

$users = @(Get-ADUser -SearchBase $base -SearchScope OneLevel -Filter * -Server $s -Properties DisplayName, Enabled |
    Select-Object @{N='name';E={if($_.DisplayName){$_.DisplayName}else{$_.SamAccountName}}}, @{N='sam';E={$_.SamAccountName}}, @{N='type';E={'user'}}, @{N='enabled';E={$_.Enabled}})

$computers = @(Get-ADComputer -SearchBase $base -SearchScope OneLevel -Filter * -Server $s -Properties Enabled |
    Select-Object @{N='name';E={$_.Name}}, @{N='sam';E={$_.SamAccountName}}, @{N='type';E={'computer'}}, @{N='enabled';E={$_.Enabled}})

$groups = @(Get-ADGroup -SearchBase $base -SearchScope OneLevel -Filter * -Server $s |
    Select-Object @{N='name';E={$_.Name}}, @{N='sam';E={$_.SamAccountName}}, @{N='type';E={'group'}}, @{N='enabled';E={$true}})

$all = @($users) + @($computers) + @($groups) | Sort-Object name
if ($all.Count -eq 0) { @() | ConvertTo-Json -Compress } else { $all | ConvertTo-Json -Depth 3 -Compress }
"#;

#[tauri::command]
pub async fn get_ou_contents(
    server: String,
    ou_dn: String,
) -> Result<String, String> {
    let params = json!({
        "server": sanitizer::sanitize_server(&server)?,
        "ouDn": sanitizer::sanitize_dn(&ou_dn)?,
    });
    executor::execute_ps_script(GET_OU_CONTENTS_SCRIPT, &params)
}
