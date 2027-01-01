use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde_json::Value;

static SCRIPT_COUNTER: AtomicU64 = AtomicU64::new(0);
/// Long reports get a session of their own, so opening a person never waits
/// for one to finish.
static READ_SESSION: Mutex<Option<ReadPowerShellSession>> = Mutex::new(None);
static REPORT_SESSION: Mutex<Option<ReadPowerShellSession>> = Mutex::new(None);
const SESSION_COMMAND_TIMEOUT: Duration = Duration::from_secs(600);
const SESSION_BOOT_TIMEOUT: Duration = Duration::from_secs(15);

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

/// Fixed PowerShell that reads one request from standard input. Every value
/// a script uses arrives here as data; script text never contains a value.
///
/// Standard input is UTF-8 in four parts, split on the first three newlines:
///
/// 1. base64 elevated user name (empty for reads)
/// 2. base64 elevated password (empty for reads)
/// 3. base64 new password for the target account (empty when unused)
/// 4. the JSON params object, read with `ConvertFrom-Json` into `$params`
///
/// Secrets travel outside the JSON so no cmdlet ever receives them as a
/// parameter (module logging records parameter values). They are read as
/// raw bytes, decoded into char arrays, copied into SecureStrings, and every
/// intermediate buffer is cleared before the action runs. The reader sets
/// `$params`, `$cred` when a user name was sent, and `$newPassword` when a
/// new password was sent.
pub(crate) const STDIN_READER: &str = r#"$__canopyIn = [Console]::OpenStandardInput()
$__canopyBuffer = New-Object System.IO.MemoryStream
$__canopyIn.CopyTo($__canopyBuffer)
$__canopyBytes = $__canopyBuffer.ToArray()
$__canopyBuffer.SetLength(0)
$__canopyBuffer.Dispose()
$__canopyFields = New-Object System.Collections.Generic.List[object]
$__canopyStart = 0
for ($__canopyIndex = 0; $__canopyIndex -lt $__canopyBytes.Length -and $__canopyFields.Count -lt 3; $__canopyIndex++) {
    if ($__canopyBytes[$__canopyIndex] -eq 10) {
        $__canopyFields.Add([System.Text.Encoding]::ASCII.GetChars($__canopyBytes, $__canopyStart, $__canopyIndex - $__canopyStart))
        $__canopyStart = $__canopyIndex + 1
    }
}
if ($__canopyFields.Count -lt 3) { throw 'Canopy did not receive a complete request on standard input.' }
$__canopyJson = [System.Text.Encoding]::UTF8.GetString($__canopyBytes, $__canopyStart, $__canopyBytes.Length - $__canopyStart)
[Array]::Clear($__canopyBytes, 0, $__canopyBytes.Length)
$params = if ([string]::IsNullOrWhiteSpace($__canopyJson)) { New-Object PSObject } else { $__canopyJson | ConvertFrom-Json }
$__canopySecrets = @{}
foreach ($__canopySlot in 1, 2) {
    $__canopyField = $__canopyFields[$__canopySlot]
    if ($__canopyField.Length -eq 0) { continue }
    $__canopyRaw = [Convert]::FromBase64CharArray($__canopyField, 0, $__canopyField.Length)
    $__canopyChars = [System.Text.Encoding]::UTF8.GetChars($__canopyRaw)
    $__canopySecure = New-Object System.Security.SecureString
    foreach ($__canopyChar in $__canopyChars) { $__canopySecure.AppendChar($__canopyChar) }
    $__canopySecure.MakeReadOnly()
    [Array]::Clear($__canopyRaw, 0, $__canopyRaw.Length)
    [Array]::Clear($__canopyChars, 0, $__canopyChars.Length)
    $__canopyChar = $null
    $__canopySecrets[$__canopySlot] = $__canopySecure
}
if ($__canopyFields[0].Length -gt 0) {
    if (-not $__canopySecrets.ContainsKey(1)) { throw 'An elevated password is required.' }
    $__canopyUser = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64CharArray($__canopyFields[0], 0, $__canopyFields[0].Length))
    $cred = [System.Management.Automation.PSCredential]::new($__canopyUser, $__canopySecrets[1])
}
if ($__canopySecrets.ContainsKey(2)) { $newPassword = $__canopySecrets[2] }
foreach ($__canopyField in $__canopyFields) { [Array]::Clear($__canopyField, 0, $__canopyField.Length) }
Remove-Variable -Name __canopyIn, __canopyBuffer, __canopyBytes, __canopyFields, __canopyStart, __canopyIndex, __canopyJson, __canopySecrets, __canopySlot, __canopyField, __canopyRaw, __canopyChars, __canopySecure, __canopyChar, __canopyUser -ErrorAction SilentlyContinue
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

/// Build the standard input that `STDIN_READER` parses.
fn build_stdin(
    creds: Option<&AdCredentials>,
    new_password: Option<&str>,
    params: &Value,
) -> Result<Vec<u8>, String> {
    if !params.is_object() {
        return Err("PowerShell parameters must be a JSON object".to_string());
    }
    let json = serde_json::to_vec(params)
        .map_err(|e| format!("Failed to encode PowerShell parameters: {}", e))?;

    let mut stdin = Vec::with_capacity(json.len() + 256);
    if let Some(creds) = creds {
        stdin.extend_from_slice(BASE64.encode(credential_user(creds)).as_bytes());
        stdin.push(b'\n');
        stdin.extend_from_slice(BASE64.encode(creds.password.as_bytes()).as_bytes());
        stdin.push(b'\n');
    } else {
        stdin.extend_from_slice(b"\n\n");
    }
    if let Some(new_password) = new_password {
        stdin.extend_from_slice(BASE64.encode(new_password.as_bytes()).as_bytes());
    }
    stdin.push(b'\n');
    stdin.extend_from_slice(&json);
    Ok(stdin)
}

/// A script ready to run in a one-shot PowerShell process: script text that
/// holds no value, and the standard input that carries every value.
struct FileInvocation {
    script: String,
    stdin: Vec<u8>,
}

fn build_file_invocation(
    creds: Option<&AdCredentials>,
    new_password: Option<&str>,
    script: &str,
    params: &Value,
) -> Result<FileInvocation, String> {
    Ok(FileInvocation {
        script: format!("{}\n{}", STDIN_READER, script),
        stdin: build_stdin(creds, new_password, params)?,
    })
}

/// Execute an elevated script. `$cred` holds the elevated credential and
/// `$params` the values.
pub fn execute_ad_script(
    creds: &AdCredentials,
    script: &str,
    params: &Value,
) -> Result<String, String> {
    let invocation = build_file_invocation(Some(creds), None, script, params)?;
    run_ps_via_file(&invocation.script, invocation.stdin).map_err(name_missing_tools)
}

/// Execute an elevated script that also sets a password on the target
/// account. `$newPassword` holds that password as a SecureString.
pub fn execute_ad_script_with_new_password(
    creds: &AdCredentials,
    script: &str,
    params: &Value,
    new_password: &str,
) -> Result<String, String> {
    let invocation = build_file_invocation(Some(creds), Some(new_password), script, params)?;
    run_ps_via_file(&invocation.script, invocation.stdin).map_err(name_missing_tools)
}

/// Execute a read-only script with the current Windows identity. `$params`
/// holds the values.
pub fn execute_ps_script(script: &str, params: &Value) -> Result<String, String> {
    execute_read(&READ_SESSION, script, params)
}

/// Execute a report, which can take minutes, without holding up other reads.
pub fn execute_ps_report(script: &str, params: &Value) -> Result<String, String> {
    execute_read(&REPORT_SESSION, script, params)
}

/// Starts PowerShell ahead of the first read that needs it.
pub fn warm_up() {
    if let Ok(mut session) = READ_SESSION.lock() {
        if session.is_none() {
            *session = ReadPowerShellSession::new().ok();
        }
    }
}

fn execute_read(
    session: &Mutex<Option<ReadPowerShellSession>>,
    script: &str,
    params: &Value,
) -> Result<String, String> {
    match run_ps_via_session(session, script, params) {
        Ok(output) => Ok(output),
        Err(SessionRunError::Script(err)) => Err(name_missing_tools(err)),
        Err(SessionRunError::Infra(err)) => build_file_invocation(None, None, script, params)
            .and_then(|invocation| run_ps_via_file(&invocation.script, invocation.stdin))
            .map_err(|fallback_err| format!("{} (session fallback failed: {})", err, fallback_err)),
    }
}

/// Canopy can connect without the AD PowerShell tools, so a missing command
/// is the first sign that a PC does not have them.
fn name_missing_tools(error: String) -> String {
    if error.contains("is not recognized as the name of a cmdlet") && error.contains("-AD") {
        "The Active Directory PowerShell module is not available. Install RSAT ActiveDirectory tools.".to_string()
    } else {
        error
    }
}

/// Write the script to a temp file and run it with PowerShell -File.
///
/// The previous approach piped the script via stdin with `-Command -`, but
/// Windows PowerShell 5.1 silently drops stdout for complex scripts when
/// reading from stdin, causing AD commands to return empty output.
///
/// `stdin` is written to PowerShell's standard input and then zeroed. It is
/// how values and secrets reach the script, so they never touch the temp file.
fn run_ps_via_file(script: &str, mut stdin: Vec<u8>) -> Result<String, String> {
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
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        &script_path.to_string_lossy(),
    ])
    .stdin(Stdio::piped())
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
            stdin.fill(0);
            return Err(format!("Failed to start PowerShell: {}", e));
        }
    };

    // Write standard input on its own thread so a full stdout pipe cannot
    // deadlock against it. The buffer is zeroed once written.
    let writer = match child.stdin.take() {
        Some(mut pipe) => Some(thread::spawn(move || {
            let result = pipe.write_all(&stdin).and_then(|_| pipe.flush());
            stdin.fill(0);
            result
        })),
        None => {
            stdin.fill(0);
            None
        }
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

fn run_ps_via_session(
    store: &Mutex<Option<ReadPowerShellSession>>,
    script: &str,
    params: &Value,
) -> Result<String, SessionRunError> {
    let mut guard = store.lock().map_err(|_| {
        SessionRunError::Infra("PowerShell read session lock was poisoned".to_string())
    })?;

    if guard.is_none() {
        *guard = Some(ReadPowerShellSession::new()?);
    }

    let result = guard
        .as_mut()
        .expect("read session initialized")
        .run_script(script, params);

    if matches!(result, Err(SessionRunError::Infra(_))) {
        *guard = None;
    }

    result
}

/// Write the script to a new temp file with an unpredictable name. The file
/// is created with `create_new`, so a file planted at that path in advance
/// is never reused.
fn write_temp_script(script: &str) -> Result<std::path::PathBuf, String> {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};

    let temp_dir = std::env::temp_dir();
    for _ in 0..8 {
        let seq = SCRIPT_COUNTER.fetch_add(1, Ordering::Relaxed);
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u64(seq);
        hasher.write_u128(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or_default(),
        );
        let file_name = format!(
            "canopy_{}_{}_{:016x}.ps1",
            std::process::id(),
            seq,
            hasher.finish()
        );
        let script_path = temp_dir.join(&file_name);

        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&script_path)
        {
            Ok(mut file) => {
                if let Err(e) = file.write_all(script.as_bytes()) {
                    drop(file);
                    let _ = std::fs::remove_file(&script_path);
                    return Err(format!("Failed to write temp script: {}", e));
                }
                return Ok(script_path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("Failed to write temp script: {}", e)),
        }
    }

    Err("Failed to create a unique temp script".to_string())
}

/// The line the read session runs: the script path and the params, both as
/// base64 inside single quotes. Base64 has no quote characters, so neither a
/// curly quote in the user's TEMP path nor any value can end the literal.
fn session_invocation_line(script_path: &std::path::Path, params_arg: &str) -> String {
    let path_arg = BASE64.encode(script_path.to_string_lossy().as_bytes());
    format!(
        "& ([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{}'))) '{}'",
        path_arg, params_arg
    )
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
            "-ExecutionPolicy",
            "Bypass",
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

        let mut child = cmd.spawn().map_err(|e| {
            SessionRunError::Infra(format!("Failed to start PowerShell read session: {}", e))
        })?;

        let stdin = child.stdin.take().ok_or_else(|| {
            SessionRunError::Infra("PowerShell read session stdin was unavailable".to_string())
        })?;
        let stdout = child.stdout.take().ok_or_else(|| {
            SessionRunError::Infra("PowerShell read session stdout was unavailable".to_string())
        })?;
        let stderr = child.stderr.take().ok_or_else(|| {
            SessionRunError::Infra("PowerShell read session stderr was unavailable".to_string())
        })?;

        let (tx, rx) = mpsc::channel();
        spawn_reader(stdout, tx.clone(), false);
        spawn_reader(stderr, tx, true);

        let mut session = Self {
            child,
            stdin,
            events: rx,
        };
        session.bootstrap()?;
        Ok(session)
    }

    fn bootstrap(&mut self) -> Result<(), SessionRunError> {
        let marker = format!(
            "__FUZZY_PS_BOOT_{}__",
            SCRIPT_COUNTER.fetch_add(1, Ordering::Relaxed)
        );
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

    fn run_script(&mut self, script: &str, params: &Value) -> Result<String, SessionRunError> {
        let params_arg = encode_session_params(params).map_err(SessionRunError::Script)?;
        let seq = SCRIPT_COUNTER.fetch_add(1, Ordering::Relaxed);
        let end_marker = format!("__FUZZY_PS_END_{}__", seq);
        let error_marker = format!("__FUZZY_PS_ERROR_{}__", seq);
        // The session's standard input is its command stream, so values
        // arrive as one base64 JSON argument. Base64 has no quote characters,
        // so it cannot leave the single-quoted literal it is sent in.
        let wrapped_script = format!(
            r#"param([string] $__canopyParams)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {{
$params = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($__canopyParams)) | ConvertFrom-Json
Remove-Variable -Name __canopyParams
{script}
}} catch {{
    $errText = ($_ | Out-String).Trim()
    $payload = @{{ message = $errText }} | ConvertTo-Json -Compress
    Write-Output ('{error_marker}' + $payload)
}}"#,
            script = script,
            error_marker = error_marker,
        );
        let script_path = write_temp_script(&wrapped_script).map_err(SessionRunError::Infra)?;
        let invocation_line = session_invocation_line(&script_path, &params_arg);

        let result = (|| {
            self.write_lines(&[&invocation_line, &format!("Write-Output '{}'", end_marker)])?;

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
                return Err(SessionRunError::Script(format!(
                    "PowerShell error: {}",
                    err
                )));
            }

            let stdout = stdout_lines.join("\n");
            let stderr = stderr_lines.join("\n");
            if stdout.trim().is_empty() && !stderr.trim().is_empty() {
                return Err(SessionRunError::Script(format!(
                    "PowerShell error: {}",
                    stderr
                )));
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

/// Encode the params object for the read session: base64 of its JSON.
fn encode_session_params(params: &Value) -> Result<String, String> {
    if !params.is_object() {
        return Err("PowerShell parameters must be a JSON object".to_string());
    }
    let json = serde_json::to_vec(params)
        .map_err(|e| format!("Failed to encode PowerShell parameters: {}", e))?;
    Ok(BASE64.encode(json))
}

fn parse_session_error(payload: &str) -> String {
    serde_json::from_str::<serde_json::Value>(payload)
        .ok()
        .and_then(|value| {
            value
                .get("message")
                .and_then(|message| message.as_str())
                .map(str::to_string)
        })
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
    let odd_zeroes = bytes.iter().skip(1).step_by(2).filter(|b| **b == 0).count();
    if (odd_zeroes * 100).checked_div(odd_byte_count).unwrap_or(0) >= 30 {
        return decode_utf16_le(bytes);
    }

    String::from_utf8_lossy(bytes).to_string()
}

fn decode_utf16_le(bytes: &[u8]) -> String {
    let mut units = Vec::with_capacity(bytes.len().div_ceil(2));
    for chunk in bytes.chunks(2) {
        let lo = chunk[0];
        let hi = if chunk.len() > 1 { chunk[1] } else { 0 };
        units.push(u16::from_le_bytes([lo, hi]));
    }
    String::from_utf16_lossy(&units)
}

fn decode_utf16_be(bytes: &[u8]) -> String {
    let mut units = Vec::with_capacity(bytes.len().div_ceil(2));
    for chunk in bytes.chunks(2) {
        let hi = chunk[0];
        let lo = if chunk.len() > 1 { chunk[1] } else { 0 };
        units.push(u16::from_be_bytes([hi, lo]));
    }
    String::from_utf16_lossy(&units)
}

/// Values that would break out of a PowerShell string if they were ever
/// interpolated into script text. Shared by the executor and command tests.
#[cfg(test)]
pub(crate) mod test_support {
    use std::path::PathBuf;

    /// Builds hostile values that each try to create `canary` if they ever
    /// run as code: curly quotes U+2018 to U+201B, an ASCII quote, double
    /// quotes, parentheses, semicolons, pipes, ampersands, `$(...)` and
    /// backticks.
    pub fn hostile_values(canary: &std::path::Path) -> Vec<String> {
        let c = canary.to_string_lossy();
        vec![
            format!("x\u{2018}; New-Item -ItemType File -Path '{c}' | Out-Null; \u{2018}"),
            format!("x\u{2019}); New-Item -ItemType File -Path '{c}' | Out-Null; (\u{2019}"),
            format!("x\u{201A} + (New-Item -ItemType File -Path '{c}') + \u{201A}"),
            format!("x\u{201B}; & {{ New-Item -ItemType File -Path '{c}' }}; \u{201B}"),
            format!("x'; New-Item -ItemType File -Path '{c}'; '"),
            format!("x\"; New-Item -ItemType File -Path \"{c}\"; \""),
            format!("`$(New-Item -ItemType File -Path '{c}')`; | & ()"),
            "\u{2018}\u{2019}\u{201A}\u{201B} (a); b; `c` | d & e \"f\" 'g'".to_string(),
            // ConvertFrom-Json in 5.1 turns JSON "\/Date(n)\/" into a DateTime;
            // these must still arrive as the same strings.
            "/Date(0)/".to_string(),
            r"\/Date(0)\/".to_string(),
        ]
    }

    pub fn canary_path(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "canopy_canary_{}_{}_{}.txt",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or_default()
        ))
    }

    /// Comma-joined code points, the form the PowerShell side reports back.
    pub fn code_points(value: &str) -> String {
        value
            .chars()
            .map(|c| (c as u32).to_string())
            .collect::<Vec<_>>()
            .join(",")
    }

    /// PowerShell that turns a string into the same comma-joined code points.
    pub const PS_CODE_POINTS: &str =
        r#"function ConvertTo-CodePoints([string] $Value) { (([int[]][char[]]$Value) -join ',') }"#;

    /// Stand-ins for the AD cmdlets. PowerShell resolves functions before
    /// cmdlets, so a script run after these calls the stubs instead of AD.
    /// Each stub records the parameters it was bound with: strings as
    /// `text:<code points>`, SecureStrings as `secure:<code points>`,
    /// credentials as `credential:<user>`, and search-term variables named in
    /// a `-Filter` as `terms`.
    pub const AD_STUBS: &str = r#"
$global:CanopyCalls = New-Object System.Collections.Generic.List[object]
function Register-CanopyCall([string] $Name, [System.Collections.IDictionary] $Bound) {
    $skip = @([System.Management.Automation.PSCmdlet]::CommonParameters) + @([System.Management.Automation.PSCmdlet]::OptionalCommonParameters)
    $record = [ordered]@{ command = $Name }
    foreach ($key in @($Bound.Keys)) {
        if ($skip -contains $key) { continue }
        $value = $Bound[$key]
        if ($value -is [System.Security.SecureString]) {
            $value = 'secure:' + (ConvertTo-CodePoints ([System.Net.NetworkCredential]::new('', $value).Password))
        } elseif ($value -is [System.Management.Automation.PSCredential]) {
            $value = 'credential:' + $value.UserName
        } elseif ($value -is [System.Management.Automation.SwitchParameter]) {
            $value = $value.IsPresent
        } elseif ($value -is [string]) {
            $value = 'text:' + (ConvertTo-CodePoints $value)
        } elseif ($value -is [System.Array]) {
            $value = @($value | ForEach-Object { if ($_ -is [string]) { 'text:' + (ConvertTo-CodePoints $_) } else { $_ } })
        }
        $record[$key] = $value
    }
    if ($Bound.ContainsKey('Filter')) {
        $record['terms'] = @([regex]::Matches([string]$Bound['Filter'], '\$(canopySearchTerm\d+)') |
            ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique |
            ForEach-Object { 'text:' + (ConvertTo-CodePoints (Get-Variable -Name $_ -ValueOnly)) })
    }
    $global:CanopyCalls.Add($record)
}
function New-CanopyStubObject([string] $Name) {
    [pscustomobject]@{
        Name = $Name; SamAccountName = $Name; DisplayName = $Name
        DistinguishedName = "CN=$Name,OU=Stub,DC=example,DC=com"
        Enabled = $true; LockedOut = $true; PasswordNeverExpires = $true
        LastLogonDate = $null; PasswordLastSet = (Get-Date).AddDays(-400)
        GroupCategory = 'Security'; GroupScope = 'Global'; Members = @(); MemberOf = @()
        OperatingSystem = 'Windows 7 Professional'; OperatingSystemVersion = '6.1'
        ServicePrincipalName = @('HTTP/stub'); SIDHistory = @('S-1-5-21-1'); adminCount = 1
        TrustedForDelegation = $true; TrustedToAuthForDelegation = $false
        'msDS-AllowedToDelegateTo' = @(); 'msDS-SupportedEncryptionTypes' = 24
        'msDS-UserPasswordExpiryTimeComputed' = 0; Description = 'stub'; EmailAddress = $null
    }
}
function Set-ADAccountPassword { [CmdletBinding(SupportsShouldProcess)] param($Identity, $Server, $Credential, [switch] $Reset, $NewPassword) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters }
function Set-ADUser { [CmdletBinding(SupportsShouldProcess)] param($Identity, $Server, $Credential, $ChangePasswordAtLogon, $DisplayName, $EmailAddress, $Department, $Title, $Company, $Office, $StreetAddress, $City, $State, $PostalCode, $Country, $TelephoneNumber, $MobilePhone, $Description, $Manager) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters }
function Unlock-ADAccount { [CmdletBinding(SupportsShouldProcess)] param($Identity, $Server, $Credential) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters }
function Enable-ADAccount { [CmdletBinding(SupportsShouldProcess)] param($Identity, $Server, $Credential) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters }
function Disable-ADAccount { [CmdletBinding(SupportsShouldProcess)] param($Identity, $Server, $Credential) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters }
function New-ADUser { [CmdletBinding(SupportsShouldProcess)] param($Name, $SamAccountName, $GivenName, $Surname, $DisplayName, $AccountPassword, $Path, $Enabled, $Server, $Credential, $EmailAddress, $Department, $Title) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters }
function New-ADGroup { [CmdletBinding(SupportsShouldProcess)] param($Name, $SamAccountName, $GroupScope, $GroupCategory, $Path, $Server, $Credential, $Description) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters }
function Move-ADObject { [CmdletBinding(SupportsShouldProcess)] param($Identity, $TargetPath, $Server, $Credential) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters }
function Add-ADGroupMember { [CmdletBinding(SupportsShouldProcess)] param($Identity, $Members, $Server, $Credential) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters }
function Remove-ADGroupMember { [CmdletBinding(SupportsShouldProcess)] param($Identity, $Members, $Server, $Credential) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters }
function Get-ADUser { [CmdletBinding()] param($Identity, $Filter, $LDAPFilter, $Server, $SearchBase, $SearchScope, $Properties) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters; New-CanopyStubObject 'stubuser' }
function Get-ADComputer { [CmdletBinding()] param($Identity, $Filter, $LDAPFilter, $Server, $SearchBase, $SearchScope, $Properties) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters; New-CanopyStubObject 'stubpc' }
function Get-ADGroup { [CmdletBinding()] param($Identity, $Filter, $LDAPFilter, $Server, $SearchBase, $SearchScope, $Properties) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters; New-CanopyStubObject 'stubgroup' }
function Get-ADOrganizationalUnit { [CmdletBinding()] param($Filter, $Server, $Properties) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters; New-CanopyStubObject 'stubou' }
function Get-ADGroupMember { [CmdletBinding()] param($Identity, $Server, [switch] $Recursive) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters; New-CanopyStubObject 'stubmember' | Add-Member -NotePropertyName objectClass -NotePropertyValue 'user' -PassThru }
function Get-ADPrincipalGroupMembership { [CmdletBinding()] param($Identity, $Server) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters; New-CanopyStubObject 'stubgroup' }
function Get-ADDefaultDomainPasswordPolicy { [CmdletBinding()] param($Server) [pscustomobject]@{ MaxPasswordAge = [timespan]::FromDays(42) } }
function Get-ADDomainController { [CmdletBinding()] param([switch] $Discover) [pscustomobject]@{ HostName = @('dc1.example.com'); Name = 'DC1' } }
function Get-ADDomain { [CmdletBinding()] param($Server) Register-CanopyCall $MyInvocation.MyCommand.Name $PSBoundParameters; [pscustomobject]@{ Name = 'EXAMPLE'; Forest = 'example.com'; DNSRoot = 'example.com'; InfrastructureMaster = 'dc1.example.com' } }
"#;

    /// Appended after a script under test: prints the recorded calls on
    /// their own line.
    pub const EMIT_CALLS: &str = r#"[Console]::Out.WriteLine('CANOPY_CALLS:' + (ConvertTo-Json -InputObject $global:CanopyCalls.ToArray() -Depth 6 -Compress))"#;

    pub fn test_creds() -> super::AdCredentials {
        super::AdCredentials {
            domain: "EXAMPLE".to_string(),
            username: "admin".to_string(),
            password: "Admin\u{2019}Pw;(x)`".to_string(),
        }
    }

    /// Script text that runs `script` against the stubs and prints the calls.
    pub fn stubbed(script: &str) -> String {
        format!("{PS_CODE_POINTS}\n{AD_STUBS}\n{script}\n{EMIT_CALLS}")
    }

    /// Splits a stubbed run's output into the script's own output and the
    /// recorded calls. Empty own output becomes `[]`, as the executor does.
    pub fn split_calls(output: &str) -> (String, Vec<serde_json::Value>) {
        let mut own = Vec::new();
        let mut calls = Vec::new();
        for line in output.lines() {
            if let Some(json) = line.strip_prefix("CANOPY_CALLS:") {
                calls = serde_json::from_str(json).expect("recorded calls are JSON");
            } else {
                own.push(line);
            }
        }
        let own = own.join("\n");
        if own.trim().is_empty() {
            ("[]".to_string(), calls)
        } else {
            (own, calls)
        }
    }

    /// Runs an elevated script against the stubs.
    pub fn run_elevated(
        script: &str,
        params: &serde_json::Value,
        new_password: Option<&str>,
    ) -> (String, Vec<serde_json::Value>) {
        let creds = test_creds();
        let script = stubbed(script);
        let output = match new_password {
            Some(pw) => super::execute_ad_script_with_new_password(&creds, &script, params, pw),
            None => super::execute_ad_script(&creds, &script, params),
        }
        .unwrap_or_else(|e| panic!("stubbed elevated script failed: {e}"));
        split_calls(&output)
    }

    /// Runs a read-only script against the stubs through the read session.
    pub fn run_read(script: &str, params: &serde_json::Value) -> (String, Vec<serde_json::Value>) {
        let output = super::execute_ps_script(&stubbed(script), params)
            .unwrap_or_else(|e| panic!("stubbed read script failed: {e}"));
        split_calls(&output)
    }

    pub fn text(value: &str) -> serde_json::Value {
        serde_json::Value::String(format!("text:{}", code_points(value)))
    }

    pub fn secure(value: &str) -> serde_json::Value {
        serde_json::Value::String(format!("secure:{}", code_points(value)))
    }

    pub const CREDENTIAL: &str = r"credential:EXAMPLE\admin";

    /// Fails if any script does not parse in Windows PowerShell 5.1. The
    /// scripts travel as data, so this check cannot run them.
    pub fn assert_scripts_parse(scripts: &[(&str, String)]) {
        let named: serde_json::Map<String, serde_json::Value> = scripts
            .iter()
            .map(|(name, script)| (name.to_string(), serde_json::Value::String(script.clone())))
            .collect();
        let checker = r#"$failures = @()
foreach ($entry in $params.scripts.PSObject.Properties) {
    $tokens = $null
    $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseInput([string]$entry.Value, [ref]$tokens, [ref]$errors)
    foreach ($e in @($errors)) { $failures += ($entry.Name + ': line ' + $e.Extent.StartLineNumber + ': ' + $e.Message) }
}
@{ count = @($params.scripts.PSObject.Properties).Count; failures = @($failures) } | ConvertTo-Json -Compress"#;
        let output = super::execute_ps_script(checker, &serde_json::json!({ "scripts": named }))
            .expect("parser check runs");
        let value: serde_json::Value = serde_json::from_str(output.trim()).expect("parser output");
        assert_eq!(value["count"], scripts.len());
        assert_eq!(
            value["failures"],
            serde_json::json!([]),
            "scripts failed to parse"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::*;
    use super::*;
    use serde_json::json;

    const AWKWARD_PASSWORD: &str = "P\u{2018}a\u{2019}s\u{201A}s\u{201B}'\"`$(whoami);|&()\u{00e9}";

    fn test_creds() -> AdCredentials {
        AdCredentials {
            domain: "EXAMPLE".to_string(),
            username: "admin".to_string(),
            password: AWKWARD_PASSWORD.to_string(),
        }
    }

    fn split_stdin(stdin: &[u8]) -> (Vec<Vec<u8>>, Value) {
        let text = String::from_utf8(stdin.to_vec()).expect("stdin is UTF-8");
        let mut parts = text.splitn(4, '\n');
        let fields = (0..3)
            .map(|_| {
                BASE64
                    .decode(parts.next().expect("field"))
                    .expect("base64 field")
            })
            .collect();
        let params = serde_json::from_str(parts.next().expect("json")).expect("json params");
        (fields, params)
    }

    #[test]
    fn script_text_never_contains_a_secret_or_value() {
        let params = json!({ "value": "O\u{2019}Brien; (x)" });
        let invocation = build_file_invocation(
            Some(&test_creds()),
            Some("New\u{2018}Pass;`"),
            "Write-Output $params.value",
            &params,
        )
        .expect("invocation");

        assert!(!invocation.script.contains(AWKWARD_PASSWORD));
        assert!(!invocation
            .script
            .contains(&BASE64.encode(AWKWARD_PASSWORD.as_bytes())));
        assert!(!invocation.script.contains("New\u{2018}Pass"));
        assert!(!invocation.script.contains("O\u{2019}Brien"));
        assert!(!invocation.script.contains("ConvertTo-SecureString"));
        assert!(invocation.script.starts_with(STDIN_READER));
    }

    #[test]
    fn a_missing_ad_command_says_what_to_install() {
        let missing = "The term 'Get-ADUser' is not recognized as the name of a cmdlet, function";
        assert!(name_missing_tools(missing.to_string()).contains("RSAT"));
        let other = "Cannot find an object with identity: 'aalder'";
        assert_eq!(name_missing_tools(other.to_string()), other);
    }

    #[test]
    fn stdin_carries_credential_new_password_and_params() {
        let params = json!({ "value": "a;b" });
        let stdin = build_stdin(Some(&test_creds()), Some("np"), &params).expect("stdin");
        let (fields, decoded) = split_stdin(&stdin);

        assert_eq!(fields[0], br"EXAMPLE\admin");
        assert_eq!(fields[1], AWKWARD_PASSWORD.as_bytes());
        assert_eq!(fields[2], b"np");
        assert_eq!(decoded, params);
    }

    #[test]
    fn json_params_never_carry_secrets() {
        let stdin =
            build_stdin(Some(&test_creds()), Some("SecretNew1!"), &json!({})).expect("stdin");
        let text = String::from_utf8(stdin).unwrap();
        let json_part = text.splitn(4, '\n').nth(3).unwrap();
        assert_eq!(json_part, "{}");
    }

    #[test]
    fn read_stdin_has_empty_secret_fields() {
        let stdin = build_stdin(None, None, &json!({ "a": 1 })).expect("stdin");
        assert!(stdin.starts_with(b"\n\n\n{"));
    }

    #[test]
    fn params_must_be_an_object() {
        assert!(build_stdin(None, None, &json!(["x"])).is_err());
        assert!(encode_session_params(&json!("x")).is_err());
    }

    #[test]
    fn session_params_are_plain_base64() {
        let encoded = encode_session_params(&json!({ "v": "\u{2019}'; x" })).expect("encoded");
        assert!(encoded
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '/' || c == '='));
    }

    #[test]
    fn credential_user_keeps_an_existing_domain_prefix() {
        let mut creds = test_creds();
        creds.username = r"OTHER\svc".to_string();
        assert_eq!(credential_user(&creds), r"OTHER\svc");
    }

    #[test]
    fn temp_scripts_use_the_canopy_prefix_and_unique_names() {
        let first = write_temp_script("# test").expect("temp script written");
        let second = write_temp_script("# test").expect("temp script written");
        let name = first.file_name().unwrap().to_string_lossy().to_string();
        let _ = std::fs::remove_file(&first);
        let _ = std::fs::remove_file(&second);
        assert!(name.starts_with("canopy_"), "unexpected temp name {name}");
        assert_ne!(first, second);
    }

    #[test]
    fn session_line_quotes_only_base64() {
        let path =
            std::path::Path::new("C:\\Users\\O\u{2019}Brien's\\AppData\\Local\\Temp\\canopy_1.ps1");
        let params = encode_session_params(&json!({ "v": 1 })).unwrap();
        let line = session_invocation_line(path, &params);

        let quoted: Vec<&str> = line.split('\'').skip(1).step_by(2).collect();
        assert_eq!(quoted.len(), 2);
        for literal in quoted {
            assert!(literal
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '/' || c == '='));
        }
        assert!(!line.contains('\u{2019}'));
    }

    /// Runs the session line in real PowerShell against a script whose
    /// folder name holds an ASCII quote and every curly quote.
    #[cfg(windows)]
    #[test]
    fn session_line_runs_scripts_from_quoted_paths() {
        let dir = std::env::temp_dir().join(format!(
            "canopy_test_O\u{2018}\u{2019}\u{201A}\u{201B}'Brien_{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("test dir");
        let script = dir.join("probe.ps1");
        // UTF-8 BOM so Windows PowerShell 5.1 reads the file as UTF-8.
        std::fs::write(
            &script,
            "\u{feff}param([string] $p) Write-Output ('ran:' + $p)",
        )
        .expect("probe");

        let line = session_invocation_line(&script, "QUJD");
        let output = Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &line,
            ])
            .output()
            .expect("powershell runs");
        let _ = std::fs::remove_dir_all(&dir);

        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "ran:QUJD");
    }

    /// Runs the real reader in Windows PowerShell and reads back the
    /// credential and new password it built.
    #[cfg(windows)]
    #[test]
    fn powershell_builds_secrets_from_stdin() {
        let script = format!(
            r#"{PS_CODE_POINTS}
@{{
    user = ConvertTo-CodePoints $cred.UserName
    password = ConvertTo-CodePoints $cred.GetNetworkCredential().Password
    newPassword = ConvertTo-CodePoints ([System.Net.NetworkCredential]::new('', $newPassword).Password)
    newPasswordType = $newPassword.GetType().FullName
    leftover = @(Get-Variable -Name '__canopy*' -ErrorAction SilentlyContinue).Count
}} | ConvertTo-Json -Compress"#
        );
        let new_password = "N\u{201B}w; (p) `x` | & \"q\"";
        let output =
            execute_ad_script_with_new_password(&test_creds(), &script, &json!({}), new_password)
                .expect("PowerShell should run the elevated script");

        let value: Value = serde_json::from_str(output.trim()).expect("JSON output");
        assert_eq!(value["user"], code_points(r"EXAMPLE\admin"));
        assert_eq!(value["password"], code_points(AWKWARD_PASSWORD));
        assert_eq!(value["newPassword"], code_points(new_password));
        assert_eq!(value["newPasswordType"], "System.Security.SecureString");
        assert_eq!(value["leftover"], 0);
    }

    /// Every hostile value must come back unchanged and never run, through
    /// the read session, the one-shot fallback and the elevated path.
    #[cfg(windows)]
    #[test]
    fn hostile_values_reach_powershell_as_data() {
        let canary = canary_path("executor");
        let values = hostile_values(&canary);
        let params = json!({ "values": values, "nested": { "value": values[0] } });
        let script = format!(
            r#"{PS_CODE_POINTS}
@{{
    values = @(@($params.values) | ForEach-Object {{ ConvertTo-CodePoints $_ }})
    nested = ConvertTo-CodePoints $params.nested.value
}} | ConvertTo-Json -Compress"#
        );
        let expected: Vec<String> = values.iter().map(|v| code_points(v)).collect();

        let check = |label: &str, output: Result<String, String>| {
            let output = output.unwrap_or_else(|e| panic!("{label} failed: {e}"));
            let value: Value = serde_json::from_str(output.trim())
                .unwrap_or_else(|e| panic!("{label} returned non-JSON ({e}): {output}"));
            assert_eq!(value["values"], json!(expected), "{label} changed a value");
            assert_eq!(
                value["nested"], expected[0],
                "{label} changed the nested value"
            );
            assert!(!canary.exists(), "{label} executed a value as code");
        };

        check("read session", execute_ps_script(&script, &params));
        let fallback = build_file_invocation(None, None, &script, &params).expect("invocation");
        check(
            "one-shot",
            run_ps_via_file(&fallback.script, fallback.stdin),
        );
        check(
            "elevated",
            execute_ad_script(&test_creds(), &script, &params),
        );
        let _ = std::fs::remove_file(&canary);
    }
}
