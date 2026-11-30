use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;

static SCRIPT_COUNTER: AtomicU64 = AtomicU64::new(0);
static READ_SESSION: OnceLock<Mutex<Option<ReadPowerShellSession>>> = OnceLock::new();
const SESSION_COMMAND_TIMEOUT: Duration = Duration::from_secs(600);
const SESSION_BOOT_TIMEOUT: Duration = Duration::from_secs(5);

/// Credentials for AD operations
#[derive(Clone, serde::Deserialize)]
pub struct AdCredentials {
    pub domain: String,
    pub username: String,
    pub password: String,
}

// Manual Debug impl so passwords are never printed in logs or panic output.
impl std::fmt::Debug for AdCredentials {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AdCredentials")
            .field("domain", &self.domain)
            .field("username", &self.username)
            .field("password", &"[REDACTED]")
            .finish()
    }
}

/// Fixed PowerShell that reads the elevated credential from standard input
/// and builds `$cred`. The password never appears in script text, in the temp
/// file, or as a cmdlet parameter (which module logging records). It is read
/// as raw bytes, decoded into a char array, copied into a SecureString, and
/// every intermediate buffer is cleared before the action runs.
///
/// Standard input carries two lines: the base64 UTF-8 user name and the
/// base64 UTF-8 password.
const CREDENTIAL_READER: &str = r#"$__canopyIn = [Console]::OpenStandardInput()
$__canopyBuffer = New-Object System.IO.MemoryStream
$__canopyIn.CopyTo($__canopyBuffer)
$__canopyBytes = $__canopyBuffer.ToArray()
$__canopyBuffer.SetLength(0)
$__canopyBuffer.Dispose()
$__canopyFields = New-Object System.Collections.Generic.List[object]
$__canopyStart = 0
for ($__canopyIndex = 0; $__canopyIndex -le $__canopyBytes.Length; $__canopyIndex++) {
    if ($__canopyIndex -eq $__canopyBytes.Length -or $__canopyBytes[$__canopyIndex] -eq 10) {
        $__canopyFields.Add([System.Text.Encoding]::ASCII.GetChars($__canopyBytes, $__canopyStart, $__canopyIndex - $__canopyStart))
        $__canopyStart = $__canopyIndex + 1
    }
}
[Array]::Clear($__canopyBytes, 0, $__canopyBytes.Length)
if ($__canopyFields.Count -lt 2) { throw 'Canopy did not receive the elevated credential.' }
$__canopyUser = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64CharArray($__canopyFields[0], 0, $__canopyFields[0].Length))
$__canopyPwBytes = [Convert]::FromBase64CharArray($__canopyFields[1], 0, $__canopyFields[1].Length)
$__canopyPwChars = [System.Text.Encoding]::UTF8.GetChars($__canopyPwBytes)
$__canopySecure = New-Object System.Security.SecureString
foreach ($__canopyChar in $__canopyPwChars) { $__canopySecure.AppendChar($__canopyChar) }
$__canopySecure.MakeReadOnly()
[Array]::Clear($__canopyPwBytes, 0, $__canopyPwBytes.Length)
[Array]::Clear($__canopyPwChars, 0, $__canopyPwChars.Length)
foreach ($__canopyField in $__canopyFields) { [Array]::Clear($__canopyField, 0, $__canopyField.Length) }
$__canopyChar = $null
$cred = New-Object System.Management.Automation.PSCredential -ArgumentList $__canopyUser, $__canopySecure
Remove-Variable -Name __canopyIn, __canopyBuffer, __canopyBytes, __canopyFields, __canopyStart, __canopyIndex, __canopyUser, __canopyPwBytes, __canopyPwChars, __canopySecure, __canopyChar, __canopyField -ErrorAction SilentlyContinue
"#;

/// The account PowerShell signs in as: `DOMAIN\user`, or the user name
/// unchanged when it already carries a domain prefix.
fn credential_user(creds: &AdCredentials) -> String {
    let username = creds.username.trim();
    if username.contains('\\') {
        username.to_string()
    } else {
        format!("{}\\{}", creds.domain.trim(), username)
    }
}

/// An elevated script ready to run: script text that holds no secret, and
/// the standard input that carries the credential.
struct AdInvocation {
    script: String,
    stdin: Vec<u8>,
}

fn build_ad_invocation(creds: &AdCredentials, script: &str) -> AdInvocation {
    let mut stdin = Vec::new();
    stdin.extend_from_slice(BASE64.encode(credential_user(creds)).as_bytes());
    stdin.push(b'\n');
    stdin.extend_from_slice(BASE64.encode(creds.password.as_bytes()).as_bytes());
    stdin.push(b'\n');

    AdInvocation {
        script: format!("{}\n{}", CREDENTIAL_READER, script),
        stdin,
    }
}

/// Execute a PowerShell script with the elevated credential available as `$cred`.
pub fn execute_ad_script(creds: &AdCredentials, script: &str) -> Result<String, String> {
    let invocation = build_ad_invocation(creds, script);
    run_ps_via_file(&invocation.script, Some(invocation.stdin))
}

/// Execute a simple PowerShell script without credentials.
pub fn execute_ps_script(script: &str) -> Result<String, String> {
    match run_ps_via_session(script) {
        Ok(output) => Ok(output),
        Err(SessionRunError::Script(err)) => Err(err),
        Err(SessionRunError::Infra(err)) => run_ps_via_file(script, None)
            .map_err(|fallback_err| format!("{} (session fallback failed: {})", err, fallback_err)),
    }
}

/// Write the script to a temp file and run it with PowerShell -File.
///
/// The previous approach piped the script via stdin with `-Command -`, but
/// Windows PowerShell 5.1 silently drops stdout for complex scripts when
/// reading from stdin, causing AD commands to return empty output.
///
/// `stdin` is written to PowerShell's standard input and then zeroed. It is
/// how secrets reach the script, so they never touch the temp file.
fn run_ps_via_file(script: &str, stdin: Option<Vec<u8>>) -> Result<String, String> {
    // Ensure script exceptions always terminate PowerShell with a non-zero exit code.
    let wrapped_script = format!(
        r#"$ErrorActionPreference = 'Stop'
try {{
{script}
}} catch {{
    $errText = $_ | Out-String
    [Console]::Error.WriteLine($errText.Trim())
    exit 1
}}"#,
        script = script
    );

    // Write to a temp .ps1 file so PowerShell can execute via -File,
    // which reliably captures stdout (unlike -Command - via stdin).
    let script_path = write_temp_script(&wrapped_script)?;

    let mut cmd = Command::new("powershell");
    cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy", "Bypass",
            "-File",
            &script_path.to_string_lossy(),
        ])
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    // Hide the PowerShell console window on Windows.
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => {
            let _ = std::fs::remove_file(&script_path);
            if let Some(mut payload) = stdin {
                payload.fill(0);
            }
            return Err(format!("Failed to start PowerShell: {}", e));
        }
    };

    // Write standard input on its own thread so a full stdout pipe cannot
    // deadlock against it. The buffer is zeroed once written.
    let writer = match (stdin, child.stdin.take()) {
        (Some(mut payload), Some(mut pipe)) => Some(thread::spawn(move || {
            let result = pipe.write_all(&payload).and_then(|_| pipe.flush());
            payload.fill(0);
            result
        })),
        (Some(mut payload), None) => {
            payload.fill(0);
            None
        }
        (None, _) => None,
    };

    let output = child.wait_with_output();
    if let Some(handle) = writer {
        let _ = handle.join();
    }

    // Clean up the temp file.
    let _ = std::fs::remove_file(&script_path);

    let output = output.map_err(|e| format!("Failed to run PowerShell: {}", e))?;

    if output.status.success() {
        let stdout = decode_ps_output(&output.stdout);
        let stderr = decode_ps_output(&output.stderr);
        if stdout.trim().is_empty() && !stderr.trim().is_empty() {
            return Err(format!("PowerShell error: {}", stderr));
        }
        if stdout.trim().is_empty() {
            Ok("[]".to_string())
        } else {
            Ok(stdout)
        }
    } else {
        let stderr = decode_ps_output(&output.stderr);
        // Also check stdout for errors (some PS errors go to stdout)
        if stderr.trim().is_empty() {
            let stdout = decode_ps_output(&output.stdout);
            if stdout.trim().is_empty() {
                Err("PowerShell command failed with no output".to_string())
            } else {
                Err(format!("PowerShell error: {}", stdout))
            }
        } else {
            Err(format!("PowerShell error: {}", stderr))
        }
    }
}

fn run_ps_via_session(script: &str) -> Result<String, SessionRunError> {
    let store = READ_SESSION.get_or_init(|| Mutex::new(None));
    let mut guard = store
        .lock()
        .map_err(|_| SessionRunError::Infra("PowerShell read session lock was poisoned".to_string()))?;

    if guard.is_none() {
        *guard = Some(ReadPowerShellSession::new()?);
    }

    let result = guard
        .as_mut()
        .expect("read session initialized")
        .run_script(script);

    if matches!(result, Err(SessionRunError::Infra(_))) {
        *guard = None;
    }

    result
}

fn write_temp_script(script: &str) -> Result<std::path::PathBuf, String> {
    let temp_dir = std::env::temp_dir();
    let seq = SCRIPT_COUNTER.fetch_add(1, Ordering::Relaxed);
    let file_name = format!("canopy_{}_{}.ps1", std::process::id(), seq);
    let script_path = temp_dir.join(&file_name);

    std::fs::write(&script_path, script)
        .map_err(|e| format!("Failed to write temp script: {}", e))?;

    Ok(script_path)
}

struct ReadPowerShellSession {
    child: Child,
    stdin: ChildStdin,
    events: Receiver<SessionEvent>,
}

enum SessionEvent {
    Stdout(String),
    Stderr(String),
    Closed,
}

enum SessionRunError {
    Infra(String),
    Script(String),
}

impl ReadPowerShellSession {
    fn new() -> Result<Self, SessionRunError> {
        let mut cmd = Command::new("powershell");
        cmd.args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy", "Bypass",
                "-NoLogo",
                "-NoExit",
                "-Command",
                "-",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| SessionRunError::Infra(format!("Failed to start PowerShell read session: {}", e)))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| SessionRunError::Infra("PowerShell read session stdin was unavailable".to_string()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| SessionRunError::Infra("PowerShell read session stdout was unavailable".to_string()))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| SessionRunError::Infra("PowerShell read session stderr was unavailable".to_string()))?;

        let (tx, rx) = mpsc::channel();
        spawn_reader(stdout, tx.clone(), false);
        spawn_reader(stderr, tx, true);

        let mut session = Self { child, stdin, events: rx };
        session.bootstrap()?;
        Ok(session)
    }

    fn bootstrap(&mut self) -> Result<(), SessionRunError> {
        let marker = format!("__FUZZY_PS_BOOT_{}__", SCRIPT_COUNTER.fetch_add(1, Ordering::Relaxed));
        let bootstrap = [
            "$ProgressPreference = 'SilentlyContinue'",
            "$ErrorActionPreference = 'Continue'",
            "$enc = New-Object System.Text.UTF8Encoding($false)",
            "[Console]::InputEncoding = $enc",
            "[Console]::OutputEncoding = $enc",
            "$OutputEncoding = $enc",
            "Import-Module ActiveDirectory -ErrorAction SilentlyContinue | Out-Null",
            &format!("Write-Output '{}'", marker),
        ];

        self.write_lines(&bootstrap)?;
        self.wait_for_marker(&marker, SESSION_BOOT_TIMEOUT)
    }

    fn run_script(&mut self, script: &str) -> Result<String, SessionRunError> {
        let seq = SCRIPT_COUNTER.fetch_add(1, Ordering::Relaxed);
        let end_marker = format!("__FUZZY_PS_END_{}__", seq);
        let error_marker = format!("__FUZZY_PS_ERROR_{}__", seq);
        let wrapped_script = format!(
            r#"$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {{
{script}
}} catch {{
    $errText = ($_ | Out-String).Trim()
    $payload = @{{ message = $errText }} | ConvertTo-Json -Compress
    Write-Output ('{error_marker}' + $payload)
}}"#,
            script = script,
            error_marker = error_marker,
        );
        let script_path = write_temp_script(&wrapped_script)
            .map_err(SessionRunError::Infra)?;
        let escaped_path = script_path.to_string_lossy().replace('\'', "''");

        let result = (|| {
            self.write_lines(&[
                &format!("& '{}'", escaped_path),
                &format!("Write-Output '{}'", end_marker),
            ])?;

            let mut stdout_lines = Vec::new();
            let mut stderr_lines = Vec::new();
            let mut script_error = None;

            loop {
                match self.events.recv_timeout(SESSION_COMMAND_TIMEOUT) {
                    Ok(SessionEvent::Stdout(line)) => {
                        if line == end_marker {
                            break;
                        }
                        if let Some(payload) = line.strip_prefix(&error_marker) {
                            script_error = Some(parse_session_error(payload));
                            continue;
                        }
                        stdout_lines.push(line);
                    }
                    Ok(SessionEvent::Stderr(line)) => {
                        if !line.trim().is_empty() {
                            stderr_lines.push(line);
                        }
                    }
                    Ok(SessionEvent::Closed) => {
                        return Err(SessionRunError::Infra(
                            "PowerShell read session closed unexpectedly".to_string(),
                        ));
                    }
                    Err(RecvTimeoutError::Timeout) => {
                        return Err(SessionRunError::Infra(
                            "PowerShell read session timed out waiting for output".to_string(),
                        ));
                    }
                    Err(RecvTimeoutError::Disconnected) => {
                        return Err(SessionRunError::Infra(
                            "PowerShell read session disconnected unexpectedly".to_string(),
                        ));
                    }
                }
            }

            if let Some(err) = script_error {
                return Err(SessionRunError::Script(format!("PowerShell error: {}", err)));
            }

            let stdout = stdout_lines.join("\n");
            let stderr = stderr_lines.join("\n");
            if stdout.trim().is_empty() && !stderr.trim().is_empty() {
                return Err(SessionRunError::Script(format!("PowerShell error: {}", stderr)));
            }
            if stdout.trim().is_empty() {
                Ok("[]".to_string())
            } else {
                Ok(stdout)
            }
        })();

        let _ = std::fs::remove_file(&script_path);
        result
    }

    fn write_lines(&mut self, lines: &[&str]) -> Result<(), SessionRunError> {
        for line in lines {
            writeln!(self.stdin, "{}", line).map_err(|e| {
                SessionRunError::Infra(format!("Failed to write to PowerShell read session: {}", e))
            })?;
        }
        self.stdin.flush().map_err(|e| {
            SessionRunError::Infra(format!("Failed to flush PowerShell read session: {}", e))
        })
    }

    fn wait_for_marker(&mut self, marker: &str, timeout: Duration) -> Result<(), SessionRunError> {
        loop {
            match self.events.recv_timeout(timeout) {
                Ok(SessionEvent::Stdout(line)) if line == marker => return Ok(()),
                Ok(SessionEvent::Stdout(_)) => {}
                Ok(SessionEvent::Stderr(line)) if !line.trim().is_empty() => {
                    return Err(SessionRunError::Infra(format!(
                        "PowerShell read session bootstrap error: {}",
                        line
                    )));
                }
                Ok(SessionEvent::Stderr(_)) => {}
                Ok(SessionEvent::Closed) => {
                    return Err(SessionRunError::Infra(
                        "PowerShell read session closed during bootstrap".to_string(),
                    ));
                }
                Err(RecvTimeoutError::Timeout) => {
                    return Err(SessionRunError::Infra(
                        "PowerShell read session bootstrap timed out".to_string(),
                    ));
                }
                Err(RecvTimeoutError::Disconnected) => {
                    return Err(SessionRunError::Infra(
                        "PowerShell read session bootstrap disconnected".to_string(),
                    ));
                }
            }
        }
    }
}

impl Drop for ReadPowerShellSession {
    fn drop(&mut self) {
        let _ = writeln!(self.stdin, "exit");
        let _ = self.stdin.flush();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn spawn_reader<T>(stream: T, tx: Sender<SessionEvent>, stderr: bool)
where
    T: std::io::Read + Send + 'static,
{
    thread::spawn(move || {
        let reader = BufReader::new(stream);
        for line in reader.lines() {
            match line {
                Ok(line) => {
                    let event = if stderr {
                        SessionEvent::Stderr(line)
                    } else {
                        SessionEvent::Stdout(line)
                    };
                    if tx.send(event).is_err() {
                        return;
                    }
                }
                Err(_) => break,
            }
        }
        let _ = tx.send(SessionEvent::Closed);
    });
}

fn parse_session_error(payload: &str) -> String {
    serde_json::from_str::<serde_json::Value>(payload)
        .ok()
        .and_then(|value| value.get("message").and_then(|message| message.as_str()).map(str::to_string))
        .unwrap_or_else(|| payload.to_string())
}

fn decode_ps_output(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return String::new();
    }

    // UTF-8 BOM
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).to_string();
    }

    // UTF-16 BOMs
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return decode_utf16_le(&bytes[2..]);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return decode_utf16_be(&bytes[2..]);
    }

    // Heuristic for UTF-16LE with no BOM (common with redirected PowerShell output).
    let odd_byte_count = bytes.len() / 2;
    if odd_byte_count > 0 {
        let odd_zeroes = bytes
            .iter()
            .skip(1)
            .step_by(2)
            .filter(|b| **b == 0)
            .count();
        if odd_zeroes * 100 / odd_byte_count >= 30 {
            return decode_utf16_le(bytes);
        }
    }

    String::from_utf8_lossy(bytes).to_string()
}

fn decode_utf16_le(bytes: &[u8]) -> String {
    let mut units = Vec::with_capacity((bytes.len() + 1) / 2);
    for chunk in bytes.chunks(2) {
        let lo = chunk[0];
        let hi = if chunk.len() > 1 { chunk[1] } else { 0 };
        units.push(u16::from_le_bytes([lo, hi]));
    }
    String::from_utf16_lossy(&units)
}

fn decode_utf16_be(bytes: &[u8]) -> String {
    let mut units = Vec::with_capacity((bytes.len() + 1) / 2);
    for chunk in bytes.chunks(2) {
        let hi = chunk[0];
        let lo = if chunk.len() > 1 { chunk[1] } else { 0 };
        units.push(u16::from_be_bytes([hi, lo]));
    }
    String::from_utf16_lossy(&units)
}

#[cfg(test)]
mod tests {
    use super::*;

    const AWKWARD_PASSWORD: &str = "P\u{2018}a\u{2019}s\u{201A}s\u{201B}'\"`$(whoami);|&()\u{00e9}";

    fn test_creds() -> AdCredentials {
        AdCredentials {
            domain: "EXAMPLE".to_string(),
            username: "admin".to_string(),
            password: AWKWARD_PASSWORD.to_string(),
        }
    }

    #[test]
    fn elevated_script_text_never_contains_the_password() {
        let invocation = build_ad_invocation(&test_creds(), "Write-Output 'action'");
        let encoded = BASE64.encode(AWKWARD_PASSWORD.as_bytes());

        assert!(!invocation.script.contains(AWKWARD_PASSWORD));
        assert!(!invocation.script.contains(&encoded));
        assert!(!invocation.script.contains("ConvertTo-SecureString"));
        assert!(invocation.script.starts_with(CREDENTIAL_READER));
    }

    #[test]
    fn elevated_stdin_carries_user_and_password() {
        let invocation = build_ad_invocation(&test_creds(), "");
        let text = String::from_utf8(invocation.stdin).expect("stdin is ASCII base64");
        let lines: Vec<&str> = text.split('\n').collect();

        assert_eq!(BASE64.decode(lines[0]).unwrap(), br"EXAMPLE\admin");
        assert_eq!(BASE64.decode(lines[1]).unwrap(), AWKWARD_PASSWORD.as_bytes());
    }

    #[test]
    fn credential_user_keeps_an_existing_domain_prefix() {
        let mut creds = test_creds();
        creds.username = r"OTHER\svc".to_string();
        assert_eq!(credential_user(&creds), r"OTHER\svc");
    }

    #[test]
    fn temp_scripts_use_the_canopy_prefix() {
        let path = write_temp_script("# test").expect("temp script written");
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let _ = std::fs::remove_file(&path);
        assert!(name.starts_with("canopy_"), "unexpected temp name {name}");
    }

    /// Runs the real credential reader in Windows PowerShell and reads back
    /// the credential it built.
    #[cfg(windows)]
    #[test]
    fn powershell_builds_the_credential_from_stdin() {
        let output = execute_ad_script(
            &test_creds(),
            r#"@{
    user = (([int[]][char[]]$cred.UserName) -join ',')
    password = (([int[]][char[]]$cred.GetNetworkCredential().Password) -join ',')
    leftover = @(Get-Variable -Name '__canopy*' -ErrorAction SilentlyContinue).Count
} | ConvertTo-Json -Compress"#,
        )
        .expect("PowerShell should run the elevated script");

        let value: serde_json::Value = serde_json::from_str(output.trim()).expect("JSON output");
        let expected = |s: &str| s.chars().map(|c| (c as u32).to_string()).collect::<Vec<_>>().join(",");
        assert_eq!(value["user"], expected(r"EXAMPLE\admin"));
        assert_eq!(value["password"], expected(AWKWARD_PASSWORD));
        assert_eq!(value["leftover"], 0);
    }
}
