//! Ninite-style installs through winget (Windows). Port of electron/apps.js.
use crate::config::catalog_ids;
use crate::util::{command, run};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio::io::AsyncReadExt;

const FLAGS: [&str; 2] = ["--accept-source-agreements", "--disable-interactivity"];
const INSTALL_TIMEOUT: Duration = Duration::from_secs(30 * 60); // a hung installer must not block the queue forever
static RUNNING: AtomicBool = AtomicBool::new(false);

pub fn available() -> bool {
    cfg!(windows)
}

/// Trust boundary: only catalog apps, de-duplicated, at least one.
pub fn validate_ids(ids: &[String]) -> Result<Vec<String>, String> {
    if ids.is_empty() {
        return Err("Pick at least one app".into());
    }
    let known = catalog_ids();
    let bad: Vec<&str> = ids.iter().filter(|i| !known.contains(*i)).map(String::as_str).collect();
    if !bad.is_empty() {
        return Err(format!("Not in the catalog: {}", bad.join(", ")));
    }
    let mut out: Vec<String> = vec![];
    for i in ids {
        if !out.contains(i) {
            out.push(i.clone());
        }
    }
    Ok(out)
}

/// `winget export` gives full ids (`winget list` truncates them).
pub fn parse_export(json_text: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<Value>(json_text.trim_start_matches('\u{feff}')) else { return vec![] };
    let known = catalog_ids();
    let mut found = vec![];
    for src in v["Sources"].as_array().into_iter().flatten() {
        for p in src["Packages"].as_array().into_iter().flatten() {
            if let Some(id) = p["PackageIdentifier"].as_str() {
                if known.contains(id) && !found.iter().any(|f| f == id) {
                    found.push(id.to_string());
                }
            }
        }
    }
    found
}

pub async fn installed_ids() -> Vec<String> {
    if !available() {
        return vec![];
    }
    let out = std::env::temp_dir().join(format!("syshub-winget-{}.json", crate::util::random_hex(8)));
    let path = out.to_string_lossy().to_string();
    let mut args = vec!["export", "-o", path.as_str()];
    args.extend(FLAGS);
    let _ = run("winget", &args, Duration::from_secs(120)).await; // exits non-zero when some apps can't be exported
    let ids = std::fs::read_to_string(&out).map(|s| parse_export(&s)).unwrap_or_default();
    let _ = std::fs::remove_file(&out);
    ids
}

pub fn result_for(id: &str, code: Option<i32>, output: &str) -> Value {
    if code == Some(0) {
        return json!({ "id": id, "ok": true, "message": "Installed" });
    }
    let lower = output.to_lowercase();
    if ["already installed", "no available upgrade", "no newer package"].iter().any(|s| lower.contains(s)) {
        return json!({ "id": id, "ok": true, "message": "Already installed" });
    }
    let last = output
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.chars().all(|c| "-\\|/█▒ ".contains(c)))
        .last()
        .map(String::from)
        .unwrap_or_else(|| format!("winget exited with code {}", code.map(|c| c.to_string()).unwrap_or("?".into())));
    json!({ "id": id, "ok": false, "message": last })
}

async fn install_one(id: &str) -> Value {
    let mut args = vec!["install", "--id", id, "-e", "--silent", "--accept-package-agreements"];
    args.extend(FLAGS);
    let mut child = match command("winget").args(&args).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).spawn() {
        Ok(c) => c,
        Err(e) => return json!({ "id": id, "ok": false, "message": format!("winget not found: {e}") }),
    };
    let pid = child.id();
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let work = async {
        let (mut a, mut b) = (Vec::new(), Vec::new());
        let _ = tokio::join!(stdout.read_to_end(&mut a), stderr.read_to_end(&mut b));
        let status = child.wait().await.ok();
        (status.and_then(|s| s.code()), format!("{}\n{}", String::from_utf8_lossy(&a), String::from_utf8_lossy(&b)))
    };
    match tokio::time::timeout(INSTALL_TIMEOUT, work).await {
        Ok((code, out)) => {
            let tail: String = out.chars().rev().take(2000).collect::<Vec<_>>().into_iter().rev().collect();
            result_for(id, code, &tail)
        }
        Err(_) => {
            // Kill the whole tree: winget's installer child would otherwise keep running.
            if let Some(pid) = pid {
                let _ = run("taskkill", &["/PID", &pid.to_string(), "/T", "/F"], Duration::from_secs(10)).await;
            }
            json!({ "id": id, "ok": false, "message": "Timed out after 30 min" })
        }
    }
}

/// Installs one after another (winget can't run installers in parallel).
pub async fn install(ids: Vec<String>, progress: impl Fn(Value)) -> Result<Vec<Value>, String> {
    let list = validate_ids(&ids)?;
    if !available() {
        return Err("One-click installs need Windows (winget). Use the download links instead.".into());
    }
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err("An install is already running. Wait for it to finish.".into());
    }
    let mut results = vec![];
    for id in &list {
        progress(json!({ "id": id, "state": "installing" }));
        let r = install_one(id).await;
        progress(json!({ "id": id, "state": if r["ok"] == true { "done" } else { "failed" }, "message": r["message"] }));
        results.push(r);
    }
    RUNNING.store(false, Ordering::SeqCst);
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_ids_outside_catalog() {
        assert!(validate_ids(&["Valve.Steam".into(), "x & calc.exe".into()]).unwrap_err().contains("Not in the catalog"));
        assert!(validate_ids(&[]).unwrap_err().contains("at least one"));
        assert_eq!(validate_ids(&["Valve.Steam".into(), "Valve.Steam".into()]).unwrap(), vec!["Valve.Steam"]);
    }

    #[test]
    fn export_parsing_keeps_catalog_apps_only() {
        let j = "\u{feff}{\"Sources\":[{\"Packages\":[{\"PackageIdentifier\":\"Valve.Steam\"},{\"PackageIdentifier\":\"Some.Other\"}]}]}";
        assert_eq!(parse_export(j), vec!["Valve.Steam"]);
    }

    #[test]
    fn winget_results() {
        assert_eq!(result_for("a", Some(0), "")["ok"], true);
        assert_eq!(result_for("a", Some(1), "Found an existing package already installed.")["message"], "Already installed");
        let r = result_for("a", Some(1), "Downloading\n  ████▒▒\nInstaller failed with exit code: 1603\n");
        assert_eq!(r["ok"], false);
        assert!(r["message"].as_str().unwrap().contains("1603"));
    }
}
