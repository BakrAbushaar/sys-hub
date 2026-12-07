//! Disk setup (Windows Storage cmdlets). Port of electron/disks.js.
//! Reading is unprivileged. Changes run in ONE elevated PowerShell (UAC) built from validated
//! values only; destructive setup re-checks inside that script that the disk is empty.
use crate::util::{powershell, random_hex};
use regex::Regex;
use serde_json::{json, Value};
use std::io::Write;
use std::time::Duration;

pub fn available() -> bool {
    cfg!(windows)
}

const LIST_CMD: &str = concat!(
    r#"$ErrorActionPreference = "SilentlyContinue"; @{ "#,
    r#"disks = @(Get-Disk | Select-Object Number,FriendlyName,Size,@{n="PartitionStyle";e={"$($_.PartitionStyle)"}},@{n="HealthStatus";e={"$($_.HealthStatus)"}},@{n="BusType";e={"$($_.BusType)"}},IsBoot,IsSystem,IsOffline,IsReadOnly,NumberOfPartitions); "#,
    r#"parts = @(Get-Partition | Select-Object DiskNumber,PartitionNumber,@{n="DriveLetter";e={if($_.DriveLetter){"$($_.DriveLetter)"}else{""}}},Size,@{n="Type";e={"$($_.Type)"}}); "#,
    r#"vols = @(Get-Volume | Where-Object DriveLetter | Select-Object @{n="DriveLetter";e={"$($_.DriveLetter)"}},FileSystemLabel,FileSystem,@{n="DriveType";e={"$($_.DriveType)"}},@{n="HealthStatus";e={"$($_.HealthStatus)"}},Size,SizeRemaining) "#,
    r#"} | ConvertTo-Json -Depth 4 -Compress"#
);

fn arr(v: &Value) -> Vec<Value> {
    match v {
        Value::Array(a) => a.clone(),
        Value::Null => vec![],
        o => vec![o.clone()],
    }
}

/// Shape PowerShell's output into disks -> partitions (with their volume).
pub fn shape(raw: &str) -> Result<Value, String> {
    let data: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}').trim()).map_err(|e| e.to_string())?;
    let s = |x: &Value| x.as_str().unwrap_or("").trim().to_string();
    let vols = arr(&data["vols"]);
    let parts = arr(&data["parts"]);
    let mut disks = arr(&data["disks"]);
    disks.sort_by_key(|d| d["Number"].as_i64().unwrap_or(0));
    Ok(Value::Array(disks.iter().map(|d| {
        let n = d["Number"].as_i64().unwrap_or(-1);
        let style = s(&d["PartitionStyle"]);
        let friendly = s(&d["FriendlyName"]);
        let name = if friendly.is_empty() { format!("Disk {n}") } else { friendly };
        let mut ps: Vec<&Value> = parts.iter().filter(|p| p["DiskNumber"].as_i64() == Some(n)).collect();
        ps.sort_by_key(|p| p["PartitionNumber"].as_i64().unwrap_or(0));
        json!({
            "number": n,
            "name": name,
            "sizeGb": d["Size"].as_f64().unwrap_or(0.0) / 1e9,
            "style": style,
            "health": s(&d["HealthStatus"]),
            "bus": s(&d["BusType"]),
            "system": d["IsBoot"] == true || d["IsSystem"] == true,
            "offline": d["IsOffline"] == true,
            "readOnly": d["IsReadOnly"] == true,
            "empty": style == "RAW" && d["NumberOfPartitions"].as_i64().unwrap_or(0) == 0,
            "partitions": ps.iter().map(|p| {
                let letter = s(&p["DriveLetter"]);
                let v = vols.iter().find(|v| !letter.is_empty() && s(&v["DriveLetter"]) == letter);
                let used = v.and_then(|v| {
                    let size = v["Size"].as_f64()?;
                    (size > 0.0).then(|| ((size - v["SizeRemaining"].as_f64().unwrap_or(0.0)) / size * 100.0).round())
                });
                json!({
                    "number": p["PartitionNumber"], "letter": letter, "type": s(&p["Type"]),
                    "sizeGb": p["Size"].as_f64().unwrap_or(0.0) / 1e9,
                    "label": v.map(|v| s(&v["FileSystemLabel"])).unwrap_or_default(),
                    "fs": v.map(|v| s(&v["FileSystem"])).unwrap_or_default(),
                    "usedPct": used,
                })
            }).collect::<Vec<_>>(),
        })
    }).collect()))
}

pub async fn list() -> Value {
    if !available() {
        return json!({ "available": false, "disks": [] });
    }
    match powershell(LIST_CMD, Duration::from_secs(60)).await.and_then(|out| shape(&out)) {
        Ok(d) => json!({ "available": true, "disks": d }),
        Err(e) => json!({ "available": true, "disks": [], "error": e }),
    }
}

// ---- validation (trust boundary: values come from the UI) ----
pub fn check_letter(l: &str, what: &str) -> Result<String, String> {
    let v = l.trim().to_uppercase();
    if v.len() == 1 && v.chars().all(|c| c.is_ascii_uppercase()) { Ok(v) } else { Err(format!("{what} must be a single letter A–Z")) }
}
pub fn check_label(label: &str) -> Result<String, String> {
    let v = label.trim().to_string();
    if Regex::new(r"^[A-Za-z0-9 _.\-]{0,32}$").unwrap().is_match(&v) { Ok(v) } else { Err("Name can use letters, numbers, spaces, _ . - (max 32)".into()) }
}
/// Plain digits only: "" must never quietly mean disk 0.
pub fn check_disk_number(n: &str) -> Result<u32, String> {
    if !Regex::new(r"^\d{1,2}$").unwrap().is_match(n) {
        return Err("Invalid disk number".into());
    }
    let v: u32 = n.parse().map_err(|_| "Invalid disk number")?;
    if v > 64 { Err("Invalid disk number".into()) } else { Ok(v) }
}

// Scripts for each action. Inputs are validated, so they can't contain quotes.
pub fn rename_script(letter: &str, label: &str) -> Result<String, String> {
    Ok(format!("Set-Volume -DriveLetter {} -NewFileSystemLabel '{}'", check_letter(letter, "Drive letter")?, check_label(label)?))
}
pub fn letter_script(from: &str, to: &str) -> Result<String, String> {
    let f = check_letter(from, "Current letter")?;
    let t = check_letter(to, "New letter")?;
    if f == "C" {
        return Err("The Windows drive (C:) keeps its letter.".into());
    }
    if f == t {
        return Err("Pick a different letter.".into());
    }
    Ok(format!("if (Get-Volume -DriveLetter {t} -ErrorAction SilentlyContinue) {{ throw 'Letter {t}: is already in use' }}; Get-Partition -DriveLetter {f} | Set-Partition -NewDriveLetter {t}"))
}
pub fn online_script(number: &str) -> Result<String, String> {
    let n = check_disk_number(number)?;
    Ok(format!("Set-Disk -Number {n} -IsOffline $false; Set-Disk -Number {n} -IsReadOnly $false"))
}
pub fn setup_script(number: &str, label: &str) -> Result<String, String> {
    let n = check_disk_number(number)?;
    let l = check_label(label)?;
    let l = if l.is_empty() { "New Volume".to_string() } else { l };
    // Re-checked inside the elevated script, right before anything is written.
    Ok([
        format!("$d = Get-Disk -Number {n}"),
        format!("if (\"$($d.PartitionStyle)\" -ne 'RAW' -or $d.NumberOfPartitions -gt 0 -or $d.IsBoot -or $d.IsSystem) {{ throw 'Disk {n} is not empty, so it was left untouched.' }}"),
        // USB/SD sticks can hold data without a partition table and still look RAW.
        "if (\"$($d.BusType)\" -in 'USB','SD','MMC') { throw 'USB and SD drives are not set up here. Use Disk Management.' }".to_string(),
        format!("Initialize-Disk -Number {n} -PartitionStyle GPT -PassThru | New-Partition -UseMaximumSize -AssignDriveLetter | Format-Volume -FileSystem NTFS -NewFileSystemLabel '{l}' -Confirm:$false | Out-Null"),
    ].join("; "))
}

/// Run one script as admin; the result comes back through a temp file (elevated output can't be piped).
pub async fn run_elevated(body: &str, elevate: bool) -> Result<Value, String> {
    if !available() {
        return Err("Disk setup is Windows-only for now.".into());
    }
    let id = format!("syshub-disk-{}", random_hex(12)); // unguessable
    let script = std::env::temp_dir().join(format!("{id}.ps1"));
    let out = std::env::temp_dir().join(format!("{id}.json"));
    let _ = std::fs::remove_file(&out); // a stale result must never look like success
    let text = [
        "$ErrorActionPreference = 'Stop'".to_string(),
        format!("try {{ $data = & {{ {body} }}; @{{ ok = $true; data = $data }} | ConvertTo-Json -Depth 5 -Compress | Set-Content -Encoding UTF8 -LiteralPath '{}' }}", out.display()),
        format!("catch {{ @{{ ok = $false; error = $_.Exception.Message }} | ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath '{}' }}", out.display()),
    ].join("\r\n");
    std::fs::OpenOptions::new().write(true).create_new(true).open(&script).and_then(|mut f| f.write_all(text.as_bytes())).map_err(|e| e.to_string())?;
    let launch = format!(
        "Start-Process powershell{} -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','\"{}\"'",
        if elevate { " -Verb RunAs" } else { "" },
        script.display()
    );
    let ran = powershell(&launch, Duration::from_secs(10 * 60)).await;
    let result = std::fs::read_to_string(&out).ok();
    let _ = std::fs::remove_file(&script);
    let _ = std::fs::remove_file(&out);
    if let Err(e) = ran {
        return Err(if e.to_lowercase().contains("cancel") { "Cancelled: admin permission was not given.".into() } else { e });
    }
    let r: Value = result.and_then(|s| serde_json::from_str(s.trim_start_matches('\u{feff}')).ok()).ok_or("The admin step didn’t report back. Nothing may have changed.")?;
    if r["ok"] == true { Ok(json!({ "ok": true, "data": r["data"] })) } else { Err(r["error"].as_str().unwrap_or("The change failed.").to_string()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guards() {
        assert!(rename_script("E", "x'; Format-Volume").unwrap_err().contains("Name can use"));
        assert!(rename_script("EE", "ok").unwrap_err().contains("single letter"));
        assert!(letter_script("C", "D").unwrap_err().contains("keeps its letter"));
        assert!(setup_script("1; rm", "x").unwrap_err().contains("Invalid disk number"));
        for bad in ["", "0x10", "-1", "65", " 1"] {
            assert!(online_script(bad).is_err(), "{bad:?}");
        }
        assert_eq!(rename_script("e", "Games 2").unwrap(), "Set-Volume -DriveLetter E -NewFileSystemLabel 'Games 2'");
        let s = setup_script("3", "New").unwrap();
        assert!(s.find("-ne 'RAW'").unwrap() < s.find("Initialize-Disk").unwrap());
        assert!(s.contains("'USB','SD','MMC'"));
    }

    #[test]
    fn shaping() {
        let raw = r#"{"disks":{"Number":1,"FriendlyName":"Test","Size":1e12,"PartitionStyle":"RAW","NumberOfPartitions":0,"IsBoot":false,"IsSystem":false},"parts":[],"vols":[]}"#;
        assert_eq!(shape(raw).unwrap()[0]["empty"], true);
        let raw2 = r#"{"disks":[{"Number":0,"FriendlyName":"Sys","Size":2e12,"PartitionStyle":"GPT","NumberOfPartitions":2,"IsBoot":true,"IsSystem":true}],
          "parts":[{"DiskNumber":0,"PartitionNumber":1,"DriveLetter":"","Size":1e8,"Type":"System"},{"DiskNumber":0,"PartitionNumber":2,"DriveLetter":"C","Size":2e12,"Type":"Basic"}],
          "vols":[{"DriveLetter":"C","FileSystemLabel":"Windows","FileSystem":"NTFS","Size":1000,"SizeRemaining":250}]}"#;
        let d = &shape(raw2).unwrap()[0];
        assert_eq!(d["system"], true);
        assert_eq!(d["empty"], false);
        assert_eq!(d["partitions"][1]["usedPct"], 75.0);
        assert!(d["partitions"][0]["usedPct"].is_null());
    }

    /// The elevation mechanics with a harmless command and no UAC prompt.
    #[cfg(windows)]
    #[tokio::test]
    async fn runner_reports_success_and_errors() {
        assert_eq!(run_elevated("Get-Date | Out-Null", false).await.unwrap()["ok"], true);
        assert_eq!(run_elevated("throw 'boom'", false).await.unwrap_err(), "boom");
    }
}
