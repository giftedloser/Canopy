//! Reading values back out of the checked parameters a script gets.

use serde_json::Value;

/// A text parameter, or an empty string when there is none.
pub fn text(params: &Value, key: &str) -> String {
    params[key].as_str().unwrap_or_default().to_string()
}
