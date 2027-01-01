//! What keeps the copy in memory fresh. See `crate::directory::snapshot`.

use serde_json::json;

use crate::directory::{dns, off_thread, snapshot};
use crate::powershell::sanitizer;

/// Called every half minute while Canopy is on screen.
#[tauri::command]
pub async fn directory_pulse(server: String) -> Result<String, String> {
    let server = sanitizer::sanitize_server(&server)?;
    off_thread(move || {
        let pulse = snapshot::pulse(&server)?;
        Ok(json!({ "read_at": pulse.read_at, "version": pulse.version }).to_string())
    })
    .await
}

/// Reads the whole directory again now. Used by Refresh. When LDAP does not
/// answer, the screens go to PowerShell, which is always a new read.
#[tauri::command]
pub async fn refresh_directory(server: String) -> Result<bool, String> {
    let server = sanitizer::sanitize_server(&server)?;
    off_thread(move || {
        dns::forget();
        Ok(snapshot::refresh(&server))
    })
    .await
}

/// The IP address of each computer, by its DNS name.
#[tauri::command]
pub async fn get_computer_addresses(names: Vec<String>) -> Result<String, String> {
    if names.len() > 500 {
        return Err("Too many computers at once".to_string());
    }
    let names = names
        .iter()
        .map(|n| sanitizer::sanitize_ps_string(n))
        .collect::<Result<Vec<_>, _>>()?;
    off_thread(move || {
        let found = dns::addresses(&names);
        Ok(json!(names
            .iter()
            .zip(found)
            .collect::<std::collections::HashMap<_, _>>())
        .to_string())
    })
    .await
}
