//! Small shared helpers: running programs without a console window, atomic writes, rounding.
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;

/// A command with no console window on Windows.
pub fn command(program: &str) -> Command {
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c.stdin(Stdio::null()).kill_on_drop(true);
    c
}

/// Run a program and return stdout; Err carries stderr (or stdout) so callers can show it.
pub async fn run(program: &str, args: &[&str], timeout: Duration) -> Result<String, String> {
    let fut = command(program).args(args).output();
    let out = tokio::time::timeout(timeout, fut)
        .await
        .map_err(|_| format!("{program} timed out"))?
        .map_err(|e| format!("Could not start {program}: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.status.success() {
        Ok(stdout)
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let msg = if stderr.trim().is_empty() { stdout.trim().to_string() } else { stderr.trim().to_string() };
        Err(if msg.is_empty() { format!("{program} failed ({})", out.status) } else { msg })
    }
}

/// PowerShell one-liner (Windows only callers).
pub async fn powershell(script: &str, timeout: Duration) -> Result<String, String> {
    run("powershell", &["-NoProfile", "-NonInteractive", "-Command", script], timeout).await
}

/// Write to a temp file then rename, so a crash mid-write can't leave a truncated file.
pub fn write_atomic(path: &Path, contents: &[u8]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, contents).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

pub fn round1(n: f64) -> f64 {
    if n.is_finite() { (n * 10.0).round() / 10.0 } else { 0.0 }
}
pub fn round2(n: f64) -> f64 {
    if n.is_finite() { (n * 100.0).round() / 100.0 } else { 0.0 }
}
pub fn gb(bytes: u64) -> f64 {
    bytes as f64 / 1_073_741_824.0
}

/// Random hex id (temp files, pairing tokens).
pub fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    getrandom::fill(&mut buf).expect("OS random source");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}
