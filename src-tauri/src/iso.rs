//! OS images: download catalog ISOs (checked against the distro's own SHA-256 list) into
//! Downloads\SysHub ISOs, and find ISOs already on the PC (including Windows ISOs the user
//! downloaded from Microsoft, who don't allow direct links).
use futures_util::StreamExt;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const ISOS_JSON: &str = include_str!("../../src/data/isos.json");
pub static CANCEL: AtomicBool = AtomicBool::new(false);
static RUNNING: AtomicBool = AtomicBool::new(false);

/// Trust boundary: the UI sends a version id; the URL and checksum come from the bundled catalog.
pub fn find_version(id: &str) -> Option<Value> {
    let all: Value = serde_json::from_str(ISOS_JSON).ok()?;
    all.as_array()?.iter().flat_map(|os| os["versions"].as_array().cloned().unwrap_or_default()).find(|v| v["id"] == id && v["url"].is_string())
}

pub fn downloads_dir() -> PathBuf {
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default();
    PathBuf::from(home).join("Downloads")
}
pub fn iso_dir() -> PathBuf {
    downloads_dir().join("SysHub ISOs")
}

/// Find `name`'s hash in a checksum list. Handles both `hash *name` / `hash  name`
/// and Fedora's `SHA256 (name) = hash`.
pub fn hash_from_sums(text: &str, name: &str) -> Option<String> {
    let is_hash = |h: &str| h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit());
    for line in text.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("SHA256 (") {
            if let Some((file, hash)) = rest.split_once(") = ") {
                if file == name && is_hash(hash.trim()) {
                    return Some(hash.trim().to_lowercase());
                }
            }
        } else if let Some((hash, file)) = line.split_once(char::is_whitespace) {
            if file.trim().trim_start_matches('*') == name && is_hash(hash) {
                return Some(hash.to_lowercase());
            }
        }
    }
    None
}

/// ISOs in Downloads and Downloads\SysHub ISOs, newest first.
pub fn local() -> Vec<Value> {
    let mut out = vec![];
    for dir in [iso_dir(), downloads_dir()] {
        for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let p = e.path();
            let Ok(m) = e.metadata() else { continue };
            if m.is_file() && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("iso")) {
                let modified = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
                out.push(json!({ "path": p.display().to_string(), "name": e.file_name().to_string_lossy(), "sizeBytes": m.len(), "modified": modified }));
            }
        }
    }
    out.sort_by_key(|v| std::cmp::Reverse(v["modified"].as_u64().unwrap_or(0)));
    out
}

struct Running;
impl Drop for Running {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::SeqCst);
    }
}

pub async fn download(id: &str, progress: impl Fn(Value)) -> Result<Value, String> {
    let v = find_version(id).ok_or("That image isn’t in the list.")?;
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err("A download is already running.".into());
    }
    let _running = Running;
    CANCEL.store(false, Ordering::SeqCst);
    let url = v["url"].as_str().unwrap();
    let name = url.rsplit('/').next().unwrap_or("image.iso").to_string();
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(20)).build().map_err(|e| e.to_string())?;

    // Expected hash: pinned in the catalog, or read from the distro's checksum list.
    let expected = match (v["sha256"].as_str(), v["sums"].as_str()) {
        (Some(h), _) => h.to_lowercase(),
        (None, Some(sums)) => {
            let response = client.get(sums).timeout(Duration::from_secs(30)).send().await
                .and_then(|r| r.error_for_status())
                .map_err(|e| format!("Cannot verify this image: checksum list unavailable ({e})."))?;
            let list = response.text().await.map_err(|e| format!("Cannot read checksum list: {e}"))?;
            hash_from_sums(&list, &name).ok_or("The checksum list has no SHA-256 entry for this image.")?
        }
        _ => return Err("This image has no published checksum in the catalog.".into()),
    };

    let dir = iso_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join(&name);
    let part = dir.join(format!("{name}.part"));
    let res = client.get(url).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("Download failed ({e}). The mirror may have moved this version: try “Official page”."))?;
    let total = res.content_length().unwrap_or(v["sizeBytes"].as_u64().unwrap_or(0));
    let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let (mut done, mut last, started) = (0u64, Instant::now(), Instant::now());
    let mut stream = res.bytes_stream();
    let fail = |e: String, part: &Path| {
        let _ = std::fs::remove_file(part);
        Err(e)
    };
    while let Some(chunk) = stream.next().await {
        if CANCEL.load(Ordering::SeqCst) {
            drop(file);
            return fail("Download cancelled.".into(), &part);
        }
        let chunk = match chunk {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                return fail(format!("Download interrupted: {e}"), &part);
            }
        };
        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            return fail(format!("Couldn’t save the file: {e}"), &part);
        }
        hasher.update(&chunk);
        done += chunk.len() as u64;
        if last.elapsed() > Duration::from_millis(250) {
            last = Instant::now();
            progress(json!({ "id": id, "done": done, "total": total, "mbps": done as f64 / 1e6 / started.elapsed().as_secs_f64().max(0.001) }));
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    let got = format!("{:x}", hasher.finalize());
    if got != expected {
        return fail("The download was damaged (checksum didn’t match) and was deleted. Try again.".into(), &part);
    }
    std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
    Ok(json!({ "path": dest.display().to_string(), "sizeBytes": done, "sha256": got, "verified": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checksum_lists() {
        let gnu = "487f87faaf547ea30e0aba4d5b53346292571256b25333a978db1692bcee9dd2 *ubuntu-26.04-desktop-amd64.iso\n\
                   dec49008a71f6098d0bcfc822021f4d042d5f2db279e4d75bdd981304f1ca5d9 *ubuntu-26.04-live-server-amd64.iso";
        assert_eq!(hash_from_sums(gnu, "ubuntu-26.04-live-server-amd64.iso").unwrap(), "dec49008a71f6098d0bcfc822021f4d042d5f2db279e4d75bdd981304f1ca5d9");
        assert!(hash_from_sums(gnu, "ubuntu-26.04-live-server-amd64.iso.torrent").is_none());
        let two_space = "db9cbed33edb45727d16911813c2434fcd1419585007884153be22a03b30ec2f  kali-linux-2026.3-installer-amd64.iso";
        assert!(hash_from_sums(two_space, "kali-linux-2026.3-installer-amd64.iso").is_some());
        let bsd = "-----BEGIN PGP SIGNED MESSAGE-----\n# Fedora-Workstation-Live-45-1.4.x86_64.iso: 2925092864 bytes\n\
                   SHA256 (Fedora-Workstation-Live-45-1.4.x86_64.iso) = 68338c6bfe4f0d64151f2e47efe9f44a8855ad05b460e56b844fb3fa2c9a3beb";
        assert_eq!(&hash_from_sums(bsd, "Fedora-Workstation-Live-45-1.4.x86_64.iso").unwrap()[..8], "68338c6b");
    }

    #[test]
    fn catalog_lookup_is_the_only_source_of_urls() {
        assert!(find_version("ubuntu-26.04.1").unwrap()["url"].as_str().unwrap().starts_with("https://"));
        assert!(find_version("windows11-x64").is_none()); // Microsoft: page only, no direct URL
        assert!(find_version("https://evil.example/x.iso").is_none());
    }
}
