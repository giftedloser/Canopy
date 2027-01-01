use serde_json::json;

use crate::directory::{answer_or, answers, folders, off_thread};
use crate::powershell::{executor, params::text, sanitizer};

pub(crate) const GET_OU_TREE_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$s = [string]$params.server
$ous = @(Get-ADOrganizationalUnit -Filter * -Server $s -Properties CanonicalName |
    Select-Object @{N='dn';E={$_.DistinguishedName}}, @{N='name';E={$_.Name}}, @{N='canonical';E={$_.CanonicalName}})
if ($ous.Count -eq 0) { @() | ConvertTo-Json -Compress } else { $ous | ConvertTo-Json -Depth 3 -Compress }
"#;

#[tauri::command]
pub async fn get_ou_tree(server: String) -> Result<String, String> {
    let params = json!({ "server": sanitizer::sanitize_server(&server)? });
    off_thread(move || {
        folders(&text(&params, "server"))
            .map(|tree| tree.to_string())
            .or_else(|_| executor::execute_ps_script(GET_OU_TREE_SCRIPT, &params))
    })
    .await
}

pub(crate) const GET_OU_CONTENTS_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$s = [string]$params.server
$base = [string]$params.ouDn

$users = @(Get-ADUser -SearchBase $base -SearchScope OneLevel -Filter * -Server $s -Properties DisplayName, Enabled, LockedOut, Description |
    Select-Object @{N='name';E={if($_.DisplayName){$_.DisplayName}else{$_.SamAccountName}}}, @{N='sam';E={$_.SamAccountName}}, @{N='type';E={'user'}}, @{N='enabled';E={$_.Enabled}}, @{N='locked';E={[bool]$_.LockedOut}}, @{N='description';E={$_.Description}}, @{N='dn';E={$_.DistinguishedName}})

$computers = @(Get-ADComputer -SearchBase $base -SearchScope OneLevel -Filter * -Server $s -Properties Enabled, Description |
    Select-Object @{N='name';E={$_.Name}}, @{N='sam';E={$_.SamAccountName}}, @{N='type';E={'computer'}}, @{N='enabled';E={$_.Enabled}}, @{N='locked';E={$false}}, @{N='description';E={$_.Description}}, @{N='dn';E={$_.DistinguishedName}})

$groups = @(Get-ADGroup -SearchBase $base -SearchScope OneLevel -Filter * -Server $s -Properties Description |
    Select-Object @{N='name';E={$_.Name}}, @{N='sam';E={$_.SamAccountName}}, @{N='type';E={'group'}}, @{N='enabled';E={$null}}, @{N='locked';E={$false}}, @{N='description';E={$_.Description}}, @{N='dn';E={$_.DistinguishedName}})

$all = @($users) + @($computers) + @($groups) | Sort-Object name
if ($all.Count -eq 0) { @() | ConvertTo-Json -Compress } else { $all | ConvertTo-Json -Depth 3 -Compress }
"#;

#[tauri::command]
pub async fn get_ou_contents(server: String, ou_dn: String) -> Result<String, String> {
    let params = json!({
        "server": sanitizer::sanitize_server(&server)?,
        "ouDn": sanitizer::sanitize_dn(&ou_dn)?,
    });
    let dn = text(&params, "ouDn");
    answer_or(
        text(&params, "server"),
        move |copy| Some(answers::folder_contents(copy, &dn)),
        move || executor::execute_ps_script(GET_OU_CONTENTS_SCRIPT, &params),
    )
    .await
}
