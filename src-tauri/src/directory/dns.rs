//! IP addresses for computers. AD does not hold them, so they come from DNS,
//! many at a time, and are remembered for a while.

use std::collections::HashMap;
use std::net::Ipv4Addr;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{DNS_ERROR_RCODE_NAME_ERROR, DNS_INFO_NO_RECORDS};
use windows_sys::Win32::NetworkManagement::Dns::{
    DnsFree, DnsFreeRecordList, DnsQuery_W, DNS_QUERY_NO_MULTICAST, DNS_QUERY_NO_NETBT,
    DNS_QUERY_STANDARD, DNS_RECORDA, DNS_TYPE_A,
};

use super::ldap::wide;

const REMEMBER: Duration = Duration::from_secs(10 * 60);
const AT_ONCE: usize = 32;

type Known = HashMap<String, (Option<String>, Instant)>;
static KNOWN: Mutex<Option<Known>> = Mutex::new(None);

/// The two ways DNS says that a name has no address.
const NO_SUCH_NAME: u32 = DNS_ERROR_RCODE_NAME_ERROR;
const NO_ADDRESS: u32 = DNS_INFO_NO_RECORDS as u32;
/// After this many failures DNS is taken to be down, and the rest is not asked.
const GIVE_UP: usize = 20;

/// Asks DNS again next time.
pub fn forget() {
    *KNOWN.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

/// The address of each name, in the same order. None means DNS has none, or
/// did not answer. Only real answers are remembered.
pub fn addresses(names: &[String]) -> Vec<Option<String>> {
    let missing: Vec<&String> = {
        let known = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
        let fresh = |name: &String| {
            known
                .as_ref()
                .and_then(|k| k.get(name))
                .is_some_and(|(_, at)| at.elapsed() < REMEMBER)
        };
        names
            .iter()
            .filter(|n| !n.is_empty() && !fresh(n))
            .collect()
    };

    let next = AtomicUsize::new(0);
    let failures = AtomicUsize::new(0);
    let found: Vec<(String, Option<String>)> = thread::scope(|scope| {
        let workers: Vec<_> = (0..AT_ONCE.min(missing.len()))
            .map(|_| {
                scope.spawn(|| {
                    let mut mine = Vec::new();
                    while failures.load(Ordering::Relaxed) < GIVE_UP {
                        let Some(name) = missing.get(next.fetch_add(1, Ordering::Relaxed)) else {
                            break;
                        };
                        match look_up(name) {
                            Ok(address) => mine.push(((*name).clone(), address)),
                            Err(_) => {
                                failures.fetch_add(1, Ordering::Relaxed);
                            }
                        }
                    }
                    mine
                })
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|w| w.join().unwrap_or_default())
            .collect()
    });

    let mut known = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
    let known = known.get_or_insert_with(HashMap::new);
    let now = Instant::now();
    known.extend(found.into_iter().map(|(name, ip)| (name, (ip, now))));
    names
        .iter()
        .map(|n| known.get(n).and_then(|(ip, _)| ip.clone()))
        .collect()
}

/// Fails with the Windows error code when DNS gave no answer either way.
fn look_up(name: &str) -> Result<Option<String>, u32> {
    // The dot at the end stops Windows from trying other domains after it.
    let host = wide(&format!("{}.", name.trim_end_matches('.')));
    let mut records: *mut DNS_RECORDA = null_mut();
    let code = unsafe {
        DnsQuery_W(
            host.as_ptr(),
            DNS_TYPE_A,
            DNS_QUERY_STANDARD | DNS_QUERY_NO_MULTICAST | DNS_QUERY_NO_NETBT,
            null_mut(),
            &mut records,
            null_mut(),
        )
    };
    let mut address = None;
    let mut record = records;
    while code == 0 && !record.is_null() && address.is_none() {
        let this = unsafe { &*record };
        if this.wType == DNS_TYPE_A {
            let raw = unsafe { this.Data.A.IpAddress };
            address = Some(Ipv4Addr::from(raw.to_le_bytes()).to_string());
        }
        record = this.pNext;
    }
    if !records.is_null() {
        unsafe { DnsFree(records.cast(), DnsFreeRecordList) };
    }
    match code {
        0 | NO_SUCH_NAME | NO_ADDRESS => Ok(address),
        _ => Err(code),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_that_does_not_exist_has_no_address() {
        let names = ["canopy-test.invalid".to_string(), String::new()];
        assert_eq!(addresses(&names), [None, None]);
    }
}
