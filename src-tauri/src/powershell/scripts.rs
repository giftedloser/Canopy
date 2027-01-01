//! PowerShell helpers shared by several command scripts. Like every script
//! in Canopy, they hold no values: they read `$params` and variables only.

/// Builds an AD `-Filter` string that matches any of `$Terms` against any of
/// `$Properties` with `-like '*term*'`.
///
/// Each term is stored in a script-scope variable and the filter refers to it
/// by name (`Name -like $canopySearchTerm0`). The AD module resolves those
/// variables itself, so the term is never parsed as filter text or as
/// PowerShell. The filter string holds only fixed property names and
/// variable names.
pub const SEARCH_FILTER_HELPER: &str = r#"function New-CanopySearchFilter([object[]] $Terms, [string[]] $Properties) {
    $clauses = @()
    $index = 0
    foreach ($term in @($Terms)) {
        $text = [string]$term
        if ([string]::IsNullOrEmpty($text)) { continue }
        $name = 'canopySearchTerm' + $index
        Set-Variable -Name $name -Value ('*' + $text + '*') -Scope Script
        foreach ($property in $Properties) {
            $clauses += ($property + ' -like $' + $name)
        }
        $index++
    }
    if ($clauses.Count -eq 0) { return '*' }
    return ($clauses -join ' -or ')
}
"#;

/// Reads the plain name out of a distinguished name. A comma inside a name is
/// escaped (`CN=Doe\, Jane,OU=Staff`), so splitting on every comma would cut
/// the name short.
pub const DN_NAME_HELPER: &str = r#"function Get-CanopyDnName([string] $Dn) {
    $match = [regex]::Match($Dn, '^[^=,]+=((?:\\.|[^,\\])*)')
    if (-not $match.Success) { return $Dn }
    return [regex]::Replace($match.Groups[1].Value, '\\(.)', '$1')
}
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::powershell::executor::{execute_ps_script, test_support::*};
    use serde_json::{json, Value};

    /// The filter names only variables, and each variable holds its term
    /// exactly, wrapped in wildcards.
    #[cfg(windows)]
    #[test]
    fn search_filter_keeps_terms_out_of_filter_text() {
        let canary = canary_path("search");
        let terms = hostile_values(&canary);
        let script = format!(
            r#"{SEARCH_FILTER_HELPER}
{PS_CODE_POINTS}
$filter = New-CanopySearchFilter @($params.terms) @('Name', 'Description')
$held = @()
for ($i = 0; $i -lt @($params.terms).Count; $i++) {{
    $held += ConvertTo-CodePoints (Get-Variable -Name ('canopySearchTerm' + $i) -ValueOnly)
}}
@{{ filter = $filter; held = $held }} | ConvertTo-Json -Compress"#
        );

        let output = execute_ps_script(&script, &json!({ "terms": terms })).expect("script runs");
        let value: Value = serde_json::from_str(output.trim()).expect("JSON output");
        let filter = value["filter"].as_str().expect("filter string");

        assert!(filter
            .starts_with("Name -like $canopySearchTerm0 -or Description -like $canopySearchTerm0"));
        assert!(filter
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == ' ' || c == '-' || c == '$'));
        let expected: Vec<String> = terms
            .iter()
            .map(|t| code_points(&format!("*{t}*")))
            .collect();
        assert_eq!(value["held"], json!(expected));
        assert!(!canary.exists());
    }

    #[cfg(windows)]
    #[test]
    fn search_filter_without_terms_matches_everything() {
        let script =
            format!("{SEARCH_FILTER_HELPER}\nNew-CanopySearchFilter @($params.terms) @('Name')");
        let output = execute_ps_script(&script, &json!({ "terms": [] })).expect("script runs");
        assert_eq!(output.trim(), "*");
    }
}
