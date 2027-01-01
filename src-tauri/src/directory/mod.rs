//! Fast reads. Canopy reads people, computers and groups over LDAP, keeps
//! them in memory, and answers lists and counts from there.
//!
//! Every function here can fail, for example when LDAP is blocked. The
//! commands then use their PowerShell script, so a failure costs speed and
//! nothing else.

pub mod answers;
pub mod dns;
pub mod ldap;
pub mod model;
pub mod reports;
pub mod snapshot;
pub mod text;

#[cfg(test)]
mod live;

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use self::ldap::{escape, Ldap, Scope};
use self::model::{COMPUTER_FILTER, PEOPLE_FILTER};
use self::snapshot::{Kind, Snapshot};

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// Runs blocking work away from the threads that keep the window responsive.
pub async fn off_thread<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "The read stopped unexpectedly".to_string())?
}

/// Answers from memory, or runs `script` when that is not possible.
pub async fn answer_or(
    params: Value,
    answer: impl FnOnce(&Snapshot) -> Option<Value> + Send + 'static,
    script: impl FnOnce() -> Result<String, String> + Send + 'static,
) -> Result<String, String> {
    off_thread(move || match copy_for(&params) {
        Ok(Some(copy)) => match answer(&copy) {
            Some(value) => Ok(value.to_string()),
            None => script(),
        },
        Ok(None) => script(),
        Err(gone) => Err(gone),
    })
    .await
}

/// The copy to answer from, or None when the script has to. A folder picked in
/// Settings that is gone from AD is an error: from memory it would look empty.
fn copy_for(params: &Value) -> Result<Option<Arc<Snapshot>>, String> {
    let server = params["server"].as_str().unwrap_or_default();
    let Ok(copy) = snapshot::current(server) else {
        return Ok(None);
    };
    let Some(folder) = unknown_folder(&copy, params) else {
        return Ok(Some(copy));
    };
    match exists(&copy, folder) {
        Ok(false) if params["ouDn"].is_null() => Err(format!(
            "{folder} is not in Active Directory anymore. Remove it in Settings, under Folders to show."
        )),
        // Made or renamed since the copy was read.
        Ok(true) => Ok(snapshot::reread(server)
            .ok()
            .filter(|copy| unknown_folder(copy, params).is_none())),
        _ => Ok(None),
    }
}

/// A folder the question is about that the copy does not have.
fn unknown_folder<'a>(copy: &Snapshot, params: &'a Value) -> Option<&'a str> {
    params["ouScopes"]
        .as_array()
        .into_iter()
        .flatten()
        .chain([&params["ouDn"]])
        .filter_map(Value::as_str)
        .find(|dn| !copy.folders.contains(&text::fold(dn)))
}

fn exists(copy: &Snapshot, dn: &str) -> Result<bool, String> {
    let mut found = false;
    Ldap::open(&copy.server)?.search(
        &copy.base,
        Scope::Subtree,
        &format!("(distinguishedName={})", escape(dn)),
        &["distinguishedName"],
        |_| found = true,
    )?;
    Ok(found)
}

/// Signs in and describes the domain the way `test_connection` does, without
/// waiting for PowerShell to start.
pub fn connect(wanted: &str) -> Result<Value, String> {
    let server = if wanted.is_empty() {
        ldap::find_server()?
    } else {
        wanted.to_string()
    };
    let ldap = Ldap::open(&server)?;
    let mut root = ldap
        .read("", &["defaultNamingContext", "rootDomainNamingContext"])?
        .into_iter();
    let base = root
        .next()
        .flatten()
        .ok_or("The domain controller did not name its domain")?;
    let forest = root
        .next()
        .flatten()
        .ok_or("The domain controller did not name its forest")?;
    let name = ldap
        .read(&base, &["name"])?
        .pop()
        .flatten()
        .ok_or("The domain has no name")?;
    Ok(json!({
        "Name": name,
        "Forest": dns_name(&forest),
        "DNSRoot": dns_name(&base),
        "InfrastructureMaster": infrastructure_master(&ldap, &base)?,
        "DomainController": server,
        "ConnectedAs": ldap::signed_in_as()?,
    }))
}

/// `DC=lakeside,DC=example` to `lakeside.example`.
fn dns_name(dn: &str) -> String {
    dn.split(',')
        .filter_map(|part| part.trim().get(3..))
        .collect::<Vec<_>>()
        .join(".")
}

fn infrastructure_master(ldap: &Ldap, base: &str) -> Result<String, String> {
    let owner = ldap
        .read(&format!("CN=Infrastructure,{base}"), &["fSMORoleOwner"])?
        .pop()
        .flatten()
        .ok_or("The infrastructure master is not known")?;
    ldap.read(model::folder(&owner), &["dNSHostName"])?
        .pop()
        .flatten()
        .ok_or_else(|| "The infrastructure master is not known".to_string())
}

/// The groups of one person or computer, read from AD now.
pub fn groups_of(server: &str, kind: Kind, account: &str) -> Result<Value, String> {
    let copy: Arc<Snapshot> = snapshot::current(server)?;
    let (filter, account) = match kind {
        Kind::Computer if !account.ends_with('$') => (COMPUTER_FILTER, format!("{account}$")),
        Kind::Computer => (COMPUTER_FILTER, account.to_string()),
        _ => (PEOPLE_FILTER, account.to_string()),
    };
    let filter = format!("(&{filter}(sAMAccountName={}))", escape(&account));
    let mut found = None;
    Ldap::open(server)?.search(
        &copy.base,
        Scope::Subtree,
        &filter,
        &["memberOf", "primaryGroupID"],
        |row| {
            let primary = row
                .number("primaryGroupID")
                .and_then(|id| u32::try_from(id).ok());
            found = Some(row.texts("memberOf").map(|groups| (groups, primary)));
        },
    )?;
    let (groups, primary) = found.ok_or("The account was not found")??;
    Ok(answers::memberships(&copy, &groups, primary))
}

/// Every folder in the domain, read from AD now.
pub fn folders(server: &str) -> Result<Value, String> {
    let ldap = Ldap::open(server)?;
    let base = ldap
        .read("", &["defaultNamingContext"])?
        .pop()
        .flatten()
        .ok_or("The domain controller did not name its domain")?;
    let mut rows = Vec::new();
    ldap.search(
        &base,
        Scope::Subtree,
        "(objectCategory=organizationalUnit)",
        &["distinguishedName", "name", "canonicalName"],
        |row| {
            rows.push(json!({
                "dn": row.text("distinguishedName"),
                "name": row.text("name"),
                "canonical": row.text("canonicalName"),
            }));
        },
    )?;
    Ok(Value::Array(rows))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_the_copy_does_not_have_is_noticed() {
        let (sales, old) = (
            "OU=Sales,DC=lakeside,DC=example",
            "OU=Old,DC=lakeside,DC=example",
        );
        let copy = Snapshot {
            folders: [text::fold(sales)].into(),
            ..Snapshot::default()
        };
        let unknown = |params: Value| unknown_folder(&copy, &params).map(str::to_string);
        assert_eq!(unknown(json!({})), None);
        assert_eq!(unknown(json!({ "ouScopes": [] })), None);
        assert_eq!(
            unknown(json!({ "ouScopes": ["ou=sales,dc=lakeside,dc=example"] })),
            None
        );
        assert_eq!(
            unknown(json!({ "ouScopes": [sales, old] })).as_deref(),
            Some(old)
        );
        assert_eq!(unknown(json!({ "ouDn": old })).as_deref(), Some(old));
    }

    #[test]
    fn a_domain_reads_as_its_dns_name() {
        assert_eq!(dns_name("DC=lakeside,DC=example"), "lakeside.example");
    }
}
