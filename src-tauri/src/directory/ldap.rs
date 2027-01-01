//! A small read-only LDAP client over the one built into Windows.
//!
//! It signs in as the Windows user running Canopy, and every connection is
//! signed and encrypted. It can only search: nothing here can change AD.

use std::ptr::{null, null_mut};

use windows_sys::Win32::Foundation::NO_ERROR;
use windows_sys::Win32::NetworkManagement::NetManagement::NetApiBufferFree;
use windows_sys::Win32::Networking::ActiveDirectory::{
    DsGetDcNameW, DOMAIN_CONTROLLER_INFOW, DS_DIRECTORY_SERVICE_REQUIRED, DS_RETURN_DNS_NAME,
    DS_WEB_SERVICE_REQUIRED,
};
use windows_sys::Win32::Networking::Ldap::*;
use windows_sys::Win32::Security::Authentication::Identity::{GetUserNameExW, NameSamCompatible};

const OK: u32 = LDAP_SUCCESS as u32;
/// `LDAP_AUTH_NEGOTIATE`: Kerberos, or NTLM where Kerberos cannot be used.
const AUTH_NEGOTIATE: u32 = 0x0486;
const PAGE_SIZE: u32 = 1000;
const CONNECT_SECONDS: i32 = 5;
const SEARCH_SECONDS: i32 = 60;

pub fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

/// # Safety
/// `text` must be null or point to a null-terminated UTF-16 string.
unsafe fn from_wide(text: *const u16) -> String {
    if text.is_null() {
        return String::new();
    }
    let mut length = 0;
    while *text.add(length) != 0 {
        length += 1;
    }
    String::from_utf16_lossy(std::slice::from_raw_parts(text, length))
}

/// Writes a value into a search filter so that no character in it can change
/// what the filter means (RFC 4515).
pub fn escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        match c {
            '\\' | '*' | '(' | ')' | '\0' => out.push_str(&format!("\\{:02x}", c as u32)),
            _ => out.push(c),
        }
    }
    out
}

fn explain(what: &str, code: u32) -> String {
    let text = unsafe { from_wide(ldap_err2stringW(code)) };
    format!("{what}: {text} ({code})")
}

#[derive(Clone, Copy)]
pub enum Scope {
    Base,
    Subtree,
}

pub struct Ldap {
    handle: *mut LDAP,
}

// One thread uses a connection at a time: every method that talks to the
// server runs to the end before it returns, and the type is not Sync.
unsafe impl Send for Ldap {}

impl Drop for Ldap {
    fn drop(&mut self) {
        unsafe { ldap_unbind(self.handle) };
    }
}

impl Ldap {
    pub fn open(server: &str) -> Result<Self, String> {
        let host = wide(server);
        let handle = unsafe { ldap_initW(host.as_ptr(), LDAP_PORT) };
        if handle.is_null() {
            return Err(explain("Could not prepare the connection", unsafe {
                LdapGetLastError()
            }));
        }
        let ldap = Self { handle };

        ldap.set(LDAP_OPT_PROTOCOL_VERSION, 3)?;
        ldap.set(LDAP_OPT_SIGN, 1)?;
        ldap.set(LDAP_OPT_ENCRYPT, 1)?;
        // Stay on the domain controller the user chose. Null means off.
        let code = unsafe { ldap_set_optionW(handle, LDAP_OPT_REFERRALS as i32, null()) };
        if code != OK {
            return Err(explain("Could not turn referrals off", code));
        }

        let mut wait = LDAP_TIMEVAL {
            tv_sec: CONNECT_SECONDS,
            tv_usec: 0,
        };
        let code = unsafe { ldap_connect(handle, &mut wait) };
        if code != OK {
            return Err(explain("Could not reach the domain controller", code));
        }
        let code = unsafe { ldap_bind_sW(handle, null(), null(), AUTH_NEGOTIATE) };
        if code != OK {
            return Err(explain("Could not sign in to the domain controller", code));
        }
        Ok(ldap)
    }

    fn set(&self, option: u32, value: u32) -> Result<(), String> {
        let code = unsafe {
            ldap_set_optionW(
                self.handle,
                option as i32,
                (&value as *const u32).cast::<core::ffi::c_void>(),
            )
        };
        if code == OK {
            Ok(())
        } else {
            Err(explain("Could not set up a secure connection", code))
        }
    }

    /// Runs a search page by page and hands every result to `each`.
    pub fn search(
        &self,
        base: &str,
        scope: Scope,
        filter: &str,
        attributes: &[&str],
        mut each: impl FnMut(Row<'_>),
    ) -> Result<(), String> {
        let base = wide(base);
        let filter = wide(filter);
        let names: Vec<Vec<u16>> = attributes.iter().map(|a| wide(a)).collect();
        let mut name_pointers: Vec<*const u16> = names.iter().map(|n| n.as_ptr()).collect();
        name_pointers.push(null());
        let scope = match scope {
            Scope::Base => LDAP_SCOPE_BASE,
            Scope::Subtree => LDAP_SCOPE_SUBTREE,
        };

        let mut cookie = Cookie(null_mut());
        loop {
            let mut control: *mut LDAPControlW = null_mut();
            let code = unsafe {
                ldap_create_page_controlW(self.handle, PAGE_SIZE, cookie.0, 1, &mut control)
            };
            if code != OK {
                return Err(explain("Could not prepare the search", code));
            }
            let controls = [control as *const LDAPControlW, null()];
            let mut wait = LDAP_TIMEVAL {
                tv_sec: SEARCH_SECONDS,
                tv_usec: 0,
            };
            let mut message = Message(null_mut());
            let code = unsafe {
                ldap_search_ext_sW(
                    self.handle,
                    base.as_ptr(),
                    scope,
                    filter.as_ptr(),
                    name_pointers.as_ptr(),
                    0,
                    controls.as_ptr(),
                    null(),
                    &mut wait,
                    0,
                    &mut message.0,
                )
            };
            unsafe { ldap_control_freeW(control) };
            if code != OK {
                return Err(explain("The search failed", code));
            }

            let mut entry = unsafe { ldap_first_entry(self.handle, message.0) };
            while !entry.is_null() {
                each(Row { ldap: self, entry });
                entry = unsafe { ldap_next_entry(self.handle, entry) };
            }

            cookie = self.next_page(&message)?;
            if cookie.is_last() {
                return Ok(());
            }
        }
    }

    fn next_page(&self, message: &Message) -> Result<Cookie, String> {
        let mut result = 0u32;
        let mut controls: *mut *mut LDAPControlW = null_mut();
        let code = unsafe {
            ldap_parse_resultW(
                self.handle,
                message.0,
                &mut result,
                null_mut(),
                null_mut(),
                null_mut(),
                &mut controls,
                false,
            )
        };
        if code != OK || result != OK {
            unsafe { ldap_controls_freeW(controls) };
            let code = if code != OK { code } else { result };
            return Err(explain("The search ended early", code));
        }
        // A server that sends no page control has sent everything.
        let mut cookie = Cookie(null_mut());
        if !controls.is_null() {
            let mut total = 0u32;
            let code = unsafe {
                ldap_parse_page_controlW(self.handle, controls, &mut total, &mut cookie.0)
            };
            unsafe { ldap_controls_freeW(controls) };
            if code != OK {
                return Err(explain("The search ended early", code));
            }
        }
        Ok(cookie)
    }

    /// The text values of one object, or None when it does not exist.
    pub fn read(&self, dn: &str, attributes: &[&str]) -> Result<Vec<Option<String>>, String> {
        let mut found = None;
        self.search(dn, Scope::Base, "(objectClass=*)", attributes, |row| {
            found = Some(attributes.iter().map(|a| row.text(a)).collect::<Vec<_>>());
        })?;
        found.ok_or_else(|| "The domain controller did not answer".to_string())
    }
}

struct Message(*mut LDAPMessage);

impl Drop for Message {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { ldap_msgfree(self.0) };
        }
    }
}

struct Cookie(*mut LDAP_BERVAL);

impl Cookie {
    fn is_last(&self) -> bool {
        self.0.is_null() || unsafe { (*self.0).bv_len == 0 }
    }
}

impl Drop for Cookie {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { ber_bvfree(self.0) };
        }
    }
}

/// One search result. Only valid while the search hands it out.
pub struct Row<'a> {
    ldap: &'a Ldap,
    entry: *mut LDAPMessage,
}

impl Row<'_> {
    fn values<T>(&self, attribute: &[u16], read: impl Fn(&[u8]) -> T, first_only: bool) -> Vec<T> {
        let list =
            unsafe { ldap_get_values_lenW(self.ldap.handle, self.entry, attribute.as_ptr()) };
        let mut out = Vec::new();
        if list.is_null() {
            return out;
        }
        let mut i = 0;
        unsafe {
            while !(*list.add(i)).is_null() {
                let value = &**list.add(i);
                let bytes = if value.bv_val.is_null() {
                    &[][..]
                } else {
                    std::slice::from_raw_parts(value.bv_val.cast_const(), value.bv_len as usize)
                };
                out.push(read(bytes));
                if first_only {
                    break;
                }
                i += 1;
            }
            ldap_value_free_len(list);
        }
        out
    }

    pub fn text(&self, attribute: &str) -> Option<String> {
        self.values(
            &wide(attribute),
            |b| String::from_utf8_lossy(b).into_owned(),
            true,
        )
        .pop()
        .filter(|text| !text.is_empty())
    }

    /// Every value. Fails when AD sent only part of a long list.
    pub fn texts(&self, attribute: &str) -> Result<Vec<String>, String> {
        if self.count(attribute).more.is_some() {
            return Err(format!("{attribute} is too long for one answer"));
        }
        Ok(self.values(
            &wide(attribute),
            |b| String::from_utf8_lossy(b).into_owned(),
            false,
        ))
    }

    /// Security IDs as text, `S-1-5-21-...`.
    pub fn sids(&self, attribute: &str) -> Vec<String> {
        self.values(&wide(attribute), sid_text, false)
    }

    /// The last part of a security ID, which tells groups of one domain apart.
    pub fn rid(&self, attribute: &str) -> Option<u32> {
        self.values(&wide(attribute), <[u8]>::to_vec, true)
            .pop()
            .and_then(|sid| sid.last_chunk::<4>().copied())
            .map(u32::from_le_bytes)
    }

    pub fn number(&self, attribute: &str) -> Option<i64> {
        self.text(attribute)?.trim().parse().ok()
    }

    /// Counts the values of an attribute. AD sends long lists in parts, as
    /// `member;range=0-1499`: then `more` holds where the next part starts.
    pub fn count(&self, attribute: &str) -> Count {
        let whole = self.values(&wide(attribute), |_| (), false).len();
        if whole > 0 {
            return Count {
                seen: whole,
                more: None,
            };
        }
        let prefix = format!("{};range=", attribute.to_ascii_lowercase());
        let mut position: *mut BerElement = null_mut();
        let mut found = Count {
            seen: 0,
            more: None,
        };
        unsafe {
            let mut name = ldap_first_attributeW(self.ldap.handle, self.entry, &mut position);
            while !name.is_null() {
                let text = from_wide(name);
                ldap_memfreeW(name);
                if let Some(range) = text.to_ascii_lowercase().strip_prefix(&prefix) {
                    let seen = self.values(&wide(&text), |_| (), false).len();
                    let last = range.split('-').next_back().unwrap_or("*");
                    found = Count {
                        seen,
                        more: last.parse::<usize>().ok().map(|n| n + 1),
                    };
                    break;
                }
                name = ldap_next_attributeW(self.ldap.handle, self.entry, position);
            }
            if !position.is_null() {
                ber_free(position, 0);
            }
        }
        found
    }
}

fn sid_text(sid: &[u8]) -> String {
    let (head, parts) = sid.split_at(sid.len().min(8));
    let authority = head
        .iter()
        .skip(2)
        .fold(0u64, |n, b| n << 8 | u64::from(*b));
    let mut text = format!("S-{}-{authority}", head.first().unwrap_or(&0));
    for part in parts.as_chunks::<4>().0 {
        let part = u32::from_le_bytes(*part);
        text.push_str(&format!("-{part}"));
    }
    text
}

pub struct Count {
    pub seen: usize,
    pub more: Option<usize>,
}

/// The nearest domain controller that also answers the PowerShell commands.
pub fn find_server() -> Result<String, String> {
    let mut info: *mut DOMAIN_CONTROLLER_INFOW = null_mut();
    let code = unsafe {
        DsGetDcNameW(
            null(),
            null(),
            null(),
            null(),
            DS_DIRECTORY_SERVICE_REQUIRED | DS_WEB_SERVICE_REQUIRED | DS_RETURN_DNS_NAME,
            &mut info,
        )
    };
    if code != NO_ERROR || info.is_null() {
        return Err(format!("No domain controller was found ({code})"));
    }
    let name = unsafe {
        let name = from_wide((*info).DomainControllerName);
        NetApiBufferFree(info.cast());
        name
    };
    Ok(name
        .trim_start_matches('\\')
        .trim_end_matches('.')
        .to_string())
}

/// The Windows account running Canopy, as `DOMAIN\user`.
pub fn signed_in_as() -> Result<String, String> {
    let mut buffer = [0u16; 512];
    let mut size = buffer.len() as u32;
    if unsafe { GetUserNameExW(NameSamCompatible, buffer.as_mut_ptr(), &mut size) } {
        Ok(String::from_utf16_lossy(&buffer[..size as usize]))
    } else {
        Err("Windows did not say who is signed in".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_security_id_reads_as_windows_writes_it() {
        let admins = [1, 2, 0, 0, 0, 0, 0, 5, 32, 0, 0, 0, 32, 2, 0, 0];
        assert_eq!(sid_text(&admins), "S-1-5-32-544");
    }

    #[test]
    fn filter_values_cannot_change_the_filter() {
        assert_eq!(escape("o'neil"), "o'neil");
        assert_eq!(escape("*)(cn=*"), "\\2a\\29\\28cn=\\2a");
        assert_eq!(escape("a\\b\0"), "a\\5cb\\00");
        assert_eq!(escape("Jos\u{e9}"), "Jos\u{e9}");
    }

    #[test]
    fn a_bad_server_name_fails_without_a_crash() {
        assert!(Ldap::open("canopy-test.invalid").is_err());
    }
}
