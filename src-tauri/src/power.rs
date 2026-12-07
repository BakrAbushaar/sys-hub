//! Power profiles for Fresh Setup (Windows powercfg). Port of electron/power.js:
//! the active plan AND the original value of every setting we touch are saved before any change,
//! so Revert puts the PC back exactly as it was.
use crate::util::write_atomic;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const PROFILES_JSON: &str = include_str!("../../src/data/power-profiles.json");

fn profiles() -> Value {
    serde_json::from_str(PROFILES_JSON).expect("power-profiles.json")
}

pub fn available() -> bool {
    cfg!(windows)
}

/// "Power Scheme GUID: 8c5e...  (High performance)" -> {guid, name}
pub fn parse_active(out: &str) -> Option<Value> {
    let re = Regex::new(r"(?i)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*\(([^)]*)\)").unwrap();
    re.captures(out).map(|c| json!({ "guid": c[1].to_lowercase(), "name": &c[2] }))
}

/// "Current AC Power Setting Index: 0x00003840" -> 14400 (None when the setting doesn't exist here)
pub fn parse_index(out: &str, power: &str) -> Option<u64> {
    let re = Regex::new(&format!(r"(?i)Current {power} Power Setting Index:\s*0x([0-9a-f]+)")).unwrap();
    re.captures(out).and_then(|c| u64::from_str_radix(&c[1], 16).ok())
}

pub fn set_args(scheme: &str, sub: &str, setting: &str, power: &str, value: u64) -> Vec<String> {
    vec![format!("/set{power}valueindex"), scheme.into(), sub.into(), setting.into(), value.to_string()]
}

fn key_of(scheme: &str, s: &Value) -> String {
    format!("{scheme}|{}|{}|{}", s["sub"].as_str().unwrap_or(""), s["setting"].as_str().unwrap_or(""), s["power"].as_str().unwrap_or(""))
}

fn backup_file(dir: &Path) -> PathBuf {
    dir.join("power-backup.json")
}
fn read_backup(dir: &Path) -> Option<Value> {
    std::fs::read_to_string(backup_file(dir)).ok().and_then(|s| serde_json::from_str(&s).ok())
}
fn write_backup(dir: &Path, b: &Value) -> Result<(), String> {
    write_atomic(&backup_file(dir), serde_json::to_string_pretty(b).unwrap().as_bytes())
}

pub async fn powercfg(args: Vec<String>) -> Result<String, String> {
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    crate::util::run("powercfg", &refs, Duration::from_secs(15)).await
}

pub async fn status<F, Fut>(dir: &Path, run: &F) -> Result<Value, String>
where
    F: Fn(Vec<String>) -> Fut,
    Fut: Future<Output = Result<String, String>>,
{
    if !available() && !cfg!(test) {
        return Ok(json!({ "available": false }));
    }
    let active = parse_active(&run(vec!["/getactivescheme".into()]).await?);
    Ok(json!({ "available": true, "active": active, "backup": read_backup(dir) }))
}

pub async fn apply<F, Fut>(dir: &Path, profile_id: &str, has_battery: bool, run: &F) -> Result<Value, String>
where
    F: Fn(Vec<String>) -> Fut,
    Fut: Future<Output = Result<String, String>>,
{
    let all = profiles();
    let profile = all.get(profile_id).ok_or_else(|| format!("Unknown power profile: {profile_id}"))?;
    if !available() && !cfg!(test) {
        return Err("Power profiles need Windows for now.".into());
    }
    let scheme = profile["scheme"].as_str().unwrap_or_default().to_string();

    // The first backup keeps the user's original plan; later applies only add settings not saved yet.
    let mut backup = match read_backup(dir) {
        Some(b) => b,
        None => {
            let active = parse_active(&run(vec!["/getactivescheme".into()]).await?).ok_or("Could not read the current power plan, so nothing was changed.")?;
            let mut b = active;
            b["values"] = json!({});
            b["savedAt"] = json!(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0));
            b
        }
    };
    if !backup["values"].is_object() {
        backup["values"] = Value::Object(Map::new()); // backups from v0.1.1 only stored the plan
    }

    let mut results = vec![];
    for step in profile["steps"].as_array().into_iter().flatten() {
        let label = step["label"].clone();
        if step["battery"] == true && !has_battery {
            results.push(json!({ "label": label, "ok": true, "skipped": true, "message": "No battery: skipped" }));
            continue;
        }
        let r: Result<(), String> = async {
            if step["activate"] == true {
                run(vec!["/setactive".into(), scheme.clone()]).await?;
            } else {
                let key = key_of(&scheme, step);
                let (sub, setting, power) = (step["sub"].as_str().unwrap_or(""), step["setting"].as_str().unwrap_or(""), step["power"].as_str().unwrap_or(""));
                if backup["values"].get(&key).is_none() {
                    let original = parse_index(&run(vec!["/query".into(), scheme.clone(), sub.into(), setting.into()]).await?, power).ok_or("This setting isn’t available on this PC.")?;
                    backup["values"][&key] = json!(original);
                    write_backup(dir, &backup)?; // saved before the change, never after
                }
                run(set_args(&scheme, sub, setting, power, step["value"].as_u64().unwrap_or(0))).await?;
            }
            Ok(())
        }
        .await;
        results.push(match r {
            Ok(()) => json!({ "label": label, "ok": true }),
            Err(e) => json!({ "label": label, "ok": false, "message": e }),
        });
    }
    write_backup(dir, &backup)?;
    let _ = run(vec!["/setactive".into(), scheme.clone()]).await; // re-apply so changed values take effect
    let mut out = status(dir, run).await?;
    out["profile"] = json!(profile_id);
    out["results"] = Value::Array(results);
    Ok(out)
}

pub async fn revert<F, Fut>(dir: &Path, run: &F) -> Result<Value, String>
where
    F: Fn(Vec<String>) -> Fut,
    Fut: Future<Output = Result<String, String>>,
{
    let backup = read_backup(dir).ok_or("Nothing to revert: no saved power settings.")?;
    let mut failed = vec![];
    for (key, value) in backup["values"].as_object().cloned().unwrap_or_default() {
        let parts: Vec<&str> = key.split('|').collect();
        if parts.len() != 4 {
            continue;
        }
        if let Err(e) = run(set_args(parts[0], parts[1], parts[2], parts[3], value.as_u64().unwrap_or(0))).await {
            failed.push(format!("{} ({}): {e}", parts[2], parts[3]));
        }
    }
    run(vec!["/setactive".into(), backup["guid"].as_str().unwrap_or_default().into()]).await?;
    // Keep the backup if anything failed so the user can retry.
    if !failed.is_empty() {
        return Err(format!("Some settings couldn't be restored: {}", failed.join("; ")));
    }
    let _ = std::fs::remove_file(backup_file(dir));
    status(dir, run).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    #[test]
    fn parsing() {
        assert_eq!(parse_active("Power Scheme GUID: 8C5E7FDA-e8bf-4a96-9a85-a6e23a8c635c  (High performance)").unwrap(), json!({ "guid": "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c", "name": "High performance" }));
        assert!(parse_active("garbage").is_none());
        let out = "Current AC Power Setting Index: 0x00003840\n    Current DC Power Setting Index: 0x00000000";
        assert_eq!(parse_index(out, "AC"), Some(14400));
        assert_eq!(parse_index(out, "dc"), Some(0));
        assert_eq!(parse_index("nothing", "ac"), None);
        assert_eq!(set_args("S", "SUB_SLEEP", "STANDBYIDLE", "ac", 0), vec!["/setacvalueindex", "S", "SUB_SLEEP", "STANDBYIDLE", "0"]);
    }

    #[test]
    fn profiles_are_well_formed() {
        let p = profiles();
        assert_eq!(p["gaming"]["scheme"], "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c");
        assert_eq!(p["work"]["scheme"], "381b4222-f694-41f0-9685-ff5bb260df2e");
        for prof in p.as_object().unwrap().values() {
            for s in prof["steps"].as_array().unwrap() {
                assert!(s["activate"] == true || (s["sub"].is_string() && s["setting"].is_string() && ["ac", "dc"].contains(&s["power"].as_str().unwrap()) && s["value"].is_u64()), "{s}");
            }
        }
    }

    /// Fake powercfg: in-memory settings + active plan.
    #[tokio::test]
    async fn apply_then_revert_restores_every_original_value() {
        let store: Arc<Mutex<(String, HashMap<String, u64>)>> = Arc::new(Mutex::new(("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa".into(), HashMap::from([
            ("SUB_SLEEP|STANDBYIDLE|ac".to_string(), 14400), ("SUB_DISK|DISKIDLE|ac".to_string(), 1200),
            ("SUB_PROCESSOR|PROCTHROTTLEMAX|dc".to_string(), 100), ("SUB_ENERGYSAVER|ESBATTTHRESHOLD|dc".to_string(), 20),
            ("SUB_VIDEO|VIDEOIDLE|dc".to_string(), 600), ("SUB_SLEEP|STANDBYIDLE|dc".to_string(), 1800),
        ]))));
        let s = store.clone();
        let fake = move |args: Vec<String>| {
            let s = s.clone();
            async move {
                let mut st = s.lock().unwrap();
                match args[0].as_str() {
                    "/getactivescheme" => Ok(format!("Power Scheme GUID: {}  (Plan)", st.0)),
                    "/setactive" => { st.0 = args[1].clone(); Ok(String::new()) }
                    "/query" => {
                        let ac = st.1.get(&format!("{}|{}|ac", args[2], args[3]));
                        let dc = st.1.get(&format!("{}|{}|dc", args[2], args[3]));
                        if ac.is_none() && dc.is_none() { return Ok(String::new()) }
                        Ok(format!("Current AC Power Setting Index: 0x{:x}\nCurrent DC Power Setting Index: 0x{:x}", ac.unwrap_or(&0), dc.unwrap_or(&0)))
                    }
                    v if v.starts_with("/set") && v.ends_with("valueindex") => {
                        let power = &v[4..6];
                        st.1.insert(format!("{}|{}|{power}", args[2], args[3]), args[4].parse().unwrap());
                        Ok(String::new())
                    }
                    other => Err(format!("unexpected {other}")),
                }
            }
        };
        let dir = std::env::temp_dir().join(format!("syshub-power-{}", crate::util::random_hex(6)));
        let r = apply(&dir, "gaming", false, &fake).await.unwrap();
        assert!(r["results"].as_array().unwrap().iter().all(|x| x["ok"] == true), "{r}");
        assert_eq!(store.lock().unwrap().1["SUB_SLEEP|STANDBYIDLE|ac"], 0);
        apply(&dir, "gaming", false, &fake).await.unwrap(); // twice: must keep the ORIGINAL values
        let w = apply(&dir, "work", true, &fake).await.unwrap();
        assert!(w["results"].as_array().unwrap().iter().all(|x| x["ok"] == true), "{w}");
        assert_eq!(store.lock().unwrap().1["SUB_PROCESSOR|PROCTHROTTLEMAX|dc"], 80);
        revert(&dir, &fake).await.unwrap();
        let st = store.lock().unwrap();
        assert_eq!(st.0, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
        for (k, v) in [("SUB_SLEEP|STANDBYIDLE|ac", 14400), ("SUB_DISK|DISKIDLE|ac", 1200), ("SUB_PROCESSOR|PROCTHROTTLEMAX|dc", 100), ("SUB_ENERGYSAVER|ESBATTTHRESHOLD|dc", 20), ("SUB_VIDEO|VIDEOIDLE|dc", 600), ("SUB_SLEEP|STANDBYIDLE|dc", 1800)] {
            assert_eq!(st.1[k], v, "{k}");
        }
        assert!(!backup_file(&dir).exists());
        drop(st);
        // A v0.1.1-format backup (no values) must not break apply.
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(backup_file(&dir), r#"{"guid":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","name":"Old"}"#).unwrap();
        let old = apply(&dir, "gaming", false, &fake).await.unwrap();
        assert!(old["results"].as_array().unwrap().iter().all(|x| x["ok"] == true), "{old}");
        std::fs::remove_dir_all(dir).ok();
    }
}
