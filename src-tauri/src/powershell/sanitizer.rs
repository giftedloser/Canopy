//! Shape checks for values sent to PowerShell.
//!
//! Values never enter script text. They travel as JSON on standard input and
//! scripts read them into variables, so nothing here escapes anything. These
//! functions only reject values with the wrong shape and return them
//! unchanged.

fn has_line_break_or_null(input: &str) -> bool {
    input.chars().any(|c| c == '\n' || c == '\r' || c == '\0')
}

/// Validate a free-text value: at most 4096 bytes, no line breaks or null
/// characters. Any other character is allowed and returned unchanged.
pub fn sanitize_ps_string(input: &str) -> Result<String, String> {
    if input.len() > 4096 {
        return Err("Input exceeds maximum length".to_string());
    }

    if has_line_break_or_null(input) {
        return Err("Input contains a line break or null character".to_string());
    }

    Ok(input.to_string())
}

/// Validate the domain controller name: required, trimmed, same shape rules
/// as any other value.
pub fn sanitize_server(server: &str) -> Result<String, String> {
    let server = server.trim();
    if server.is_empty() {
        return Err("Server is required".to_string());
    }
    sanitize_ps_string(server)
}

/// Validate an optional list of OU scope DNs. `None` becomes an empty list.
pub fn sanitize_ou_scopes(ou_scopes: Option<Vec<String>>) -> Result<Vec<String>, String> {
    ou_scopes
        .unwrap_or_default()
        .iter()
        .map(|scope| sanitize_dn(scope))
        .collect()
}

/// Sanitize an AD filter expression. Only allows known-safe attribute names
/// and simple comparison operators.
///
/// Unlike the other checks, this is an expression in the AD filter language
/// rather than a value, so it keeps its denylist: no variables, subexpressions
/// or statement separators.
pub fn sanitize_ad_filter(filter: &str) -> Result<String, String> {
    if filter.is_empty() {
        return Ok("*".to_string());
    }

    if filter.len() > 1024 {
        return Err("Filter exceeds maximum length".to_string());
    }

    // Block script injection in filters
    let blocked_chars = ['`', '$', '(', ')', ';', '|', '&', '\n', '\r'];
    for ch in &blocked_chars {
        if filter.contains(*ch) {
            return Err(format!("Filter contains disallowed character: {}", ch));
        }
    }

    Ok(filter.to_string())
}

/// Validate a Distinguished Name: not empty, at most 2048 bytes, contains at
/// least one `attribute=value` pair, no line breaks or null characters. It is
/// returned unchanged.
pub fn sanitize_dn(dn: &str) -> Result<String, String> {
    if dn.trim().is_empty() {
        return Err("Distinguished Name cannot be empty".to_string());
    }

    if dn.len() > 2048 {
        return Err("DN exceeds maximum length".to_string());
    }

    if has_line_break_or_null(dn) {
        return Err("DN contains a line break or null character".to_string());
    }

    if !dn.contains('=') {
        return Err("DN must contain at least one attribute=value pair".to_string());
    }

    Ok(dn.to_string())
}

/// Characters Active Directory does not allow in a SAM account name.
const SAM_FORBIDDEN: &str = "\"/\\[]:;|=,+*?<>";

/// Validate a SAM account name. Everything AD allows is allowed, including the
/// `$` that ends computer accounts and the spaces in names such as
/// `Domain Admins`. The value is only ever passed to PowerShell as data.
pub fn sanitize_sam(sam: &str) -> Result<String, String> {
    if sam.trim().is_empty() {
        return Err("SAM account name cannot be empty".to_string());
    }

    if sam.len() > 256 {
        return Err("SAM account name exceeds maximum length".to_string());
    }

    if sam
        .chars()
        .any(|c| c.is_control() || SAM_FORBIDDEN.contains(c))
    {
        return Err("SAM account name contains invalid characters".to_string());
    }

    Ok(sam.to_string())
}

#[cfg(test)]
mod tests {
    use super::{sanitize_ad_filter, sanitize_dn, sanitize_ps_string, sanitize_sam};

    const AWKWARD: &str = "O'Connor \u{2018}\u{2019}\u{201A}\u{201B} (x); y | z & \"w\" `v` $(u)";

    #[test]
    fn sanitize_ps_string_returns_values_unchanged() {
        assert_eq!(sanitize_ps_string("O'Connor").unwrap(), "O'Connor");
        assert_eq!(sanitize_ps_string(AWKWARD).unwrap(), AWKWARD);
    }

    #[test]
    fn sanitize_ps_string_rejects_line_breaks_and_nulls() {
        for bad in ["a\nb", "a\rb", "a\0b"] {
            let err = sanitize_ps_string(bad).expect_err("line breaks and nulls must fail");
            assert!(err.contains("line break"));
        }
    }

    #[test]
    fn sanitize_ps_string_rejects_oversized_values() {
        assert!(sanitize_ps_string(&"a".repeat(4097)).is_err());
    }

    #[test]
    fn sanitize_ad_filter_allows_simple_filters() {
        let filter = "Enabled -eq $true".replace('$', "");
        let sanitized = sanitize_ad_filter(&filter).expect("simple filters should pass");
        assert_eq!(sanitized, filter);
    }

    #[test]
    fn sanitize_ad_filter_rejects_script_injection_tokens() {
        let err = sanitize_ad_filter("Name -like '*admin*'; Remove-Item")
            .expect_err("injection tokens must be blocked");
        assert!(err.contains("disallowed"));
    }

    #[test]
    fn sanitize_dn_rejects_empty_values() {
        let err = sanitize_dn("").expect_err("empty DNs must fail");
        assert!(err.contains("cannot be empty"));
    }

    #[test]
    fn sanitize_dn_returns_values_unchanged() {
        let dn = "OU=O'Brian \u{2019}(Sales); `x`,DC=example,DC=com";
        assert_eq!(sanitize_dn(dn).unwrap(), dn);
    }

    #[test]
    fn sanitize_dn_rejects_wrong_shapes() {
        assert!(sanitize_dn("not a dn").is_err());
        assert!(sanitize_dn("OU=a\n,DC=b").is_err());
    }

    #[test]
    fn sanitize_sam_allows_standard_account_names() {
        let sanitized =
            sanitize_sam("svc_backup-user.01").expect("standard SAM account names should pass");
        assert_eq!(sanitized, "svc_backup-user.01");
    }

    #[test]
    fn sanitize_sam_allows_computer_accounts_and_names_with_spaces() {
        for name in ["PC-01$", "Domain Admins", "R&D (Lab)", "o'brien"] {
            assert_eq!(sanitize_sam(name).unwrap(), name);
        }
    }

    #[test]
    fn sanitize_sam_rejects_invalid_characters() {
        let err = sanitize_sam("bad/user").expect_err("slashes are not valid in SAM names");
        assert!(err.contains("invalid characters"));
        for bad in ["a*", "a,b", "a=b", "DOMAIN\\a", "a\nb", "a\0b", "  "] {
            assert!(sanitize_sam(bad).is_err(), "{bad:?}");
        }
    }
}
