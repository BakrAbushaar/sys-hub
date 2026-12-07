//! User settings (config.json), validated against an allowlist. Port of electron/config.js:
//! same keys, same limits, same error messages, so the UI behaves identically.
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const CATALOG_JSON: &str = include_str!("../../src/data/catalog.json");
const ACCENTS: [&str; 5] = ["blue", "clay", "violet", "pink", "graphite"]; // no green/yellow/red: those mean health
const KEYS: [&str; 7] = ["refreshMs", "tempUnit", "thresholds", "critical", "ui", "personal", "chat"];

pub fn catalog_ids() -> &'static HashSet<String> {
    static IDS: OnceLock<HashSet<String>> = OnceLock::new();
    IDS.get_or_init(|| {
        let v: Value = serde_json::from_str(CATALOG_JSON).expect("catalog.json");
        v.as_array().unwrap().iter().filter_map(|a| a["id"].as_str().map(String::from)).collect()
    })
}

pub fn defaults() -> Value {
    json!({
        "refreshMs": 2000,
        "tempUnit": "c",
        "thresholds": { "cpu": 85, "mem": 90, "disk": 90 },
        "critical": { "cpu": 95, "mem": 97, "disk": 95 },
        "ui": { "theme": "system", "accent": "blue", "density": "comfortable", "storageView": "map" },
        "personal": { "name": "", "apps": [], "power": "", "applyUi": true },
        "chat": { "endpoint": "", "model": "" }
    })
}

/// JS Number(): numbers as-is, numeric strings parsed, anything else NaN.
fn num(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => s.trim().parse().unwrap_or(f64::NAN),
        Value::Bool(b) => if *b { 1.0 } else { 0.0 },
        _ => f64::NAN,
    }
}
/// JS String(x ?? '').trim()
fn text(v: &Value) -> String {
    match v {
        Value::String(s) => s.trim().to_string(),
        Value::Null => String::new(),
        other => other.to_string().trim().to_string(),
    }
}
fn obj<'a>(v: &'a Value, name: &str) -> Result<&'a Map<String, Value>, String> {
    v.as_object().ok_or_else(|| format!("{name} must be an object"))
}

/// Validate + normalize a patch. Errors on anything invalid so mistakes (including ones the AI
/// assistant suggests) surface to the user instead of being saved.
pub fn sanitize_patch(patch: &Value) -> Result<Value, String> {
    let p = patch.as_object().ok_or("Config patch must be an object")?;
    let mut out = Map::new();

    if let Some(v) = p.get("refreshMs") {
        let n = num(v);
        if n.fract() != 0.0 || !(500.0..=60000.0).contains(&n) {
            return Err("refreshMs must be an integer between 500 and 60000".into());
        }
        out.insert("refreshMs".into(), json!(n as i64));
    }
    if let Some(v) = p.get("tempUnit") {
        let t = text(v).to_lowercase();
        if t != "c" && t != "f" {
            return Err("tempUnit must be 'c' or 'f'".into());
        }
        out.insert("tempUnit".into(), json!(t));
    }
    for group in ["thresholds", "critical"] {
        let Some(v) = p.get(group) else { continue };
        let g = obj(v, group)?;
        let mut t = Map::new();
        for key in ["cpu", "mem", "disk"] {
            if let Some(x) = g.get(key) {
                let n = num(x);
                if !n.is_finite() || !(10.0..=100.0).contains(&n) {
                    return Err(format!("{group}.{key} must be a number between 10 and 100"));
                }
                t.insert(key.into(), json!(n.round() as i64));
            }
        }
        if !t.is_empty() {
            out.insert(group.into(), Value::Object(t));
        }
    }
    if let Some(v) = p.get("ui") {
        let u = obj(v, "ui")?;
        let mut o = Map::new();
        if let Some(x) = u.get("theme") {
            let s = x.as_str().unwrap_or("");
            if !["system", "light", "dark"].contains(&s) {
                return Err("ui.theme must be 'system', 'light' or 'dark'".into());
            }
            o.insert("theme".into(), json!(s));
        }
        if let Some(x) = u.get("accent") {
            let s = x.as_str().unwrap_or("");
            if !ACCENTS.contains(&s) {
                return Err(format!("ui.accent must be one of {}", ACCENTS.join(", ")));
            }
            o.insert("accent".into(), json!(s));
        }
        if let Some(x) = u.get("density") {
            let s = x.as_str().unwrap_or("");
            if !["comfortable", "compact"].contains(&s) {
                return Err("ui.density must be 'comfortable' or 'compact'".into());
            }
            o.insert("density".into(), json!(s));
        }
        if let Some(x) = u.get("storageView") {
            let s = x.as_str().unwrap_or("");
            if !["map", "classic"].contains(&s) {
                return Err("ui.storageView must be 'map' or 'classic'".into());
            }
            o.insert("storageView".into(), json!(s));
        }
        if !o.is_empty() {
            out.insert("ui".into(), Value::Object(o));
        }
    }
    if let Some(v) = p.get("personal") {
        let s = obj(v, "personal")?;
        let mut o = Map::new();
        if let Some(x) = s.get("name") {
            let name = if x.is_string() || x.is_null() { text(x) } else { return Err("personal.name must be text".into()) };
            if name.chars().count() > 60 {
                return Err("personal.name is too long (max 60 chars)".into());
            }
            o.insert("name".into(), json!(name));
        }
        if let Some(x) = s.get("apps") {
            let arr = x.as_array().ok_or("personal.apps must be a list")?;
            let ids = catalog_ids();
            let bad: Vec<String> = arr.iter().filter(|a| !a.as_str().is_some_and(|s| ids.contains(s))).map(text).collect();
            if !bad.is_empty() {
                return Err(format!("personal.apps has unknown apps: {}", bad.join(", ")));
            }
            let mut seen = HashSet::new();
            let uniq: Vec<Value> = arr.iter().filter(|a| seen.insert(a.as_str().unwrap().to_string())).cloned().collect();
            o.insert("apps".into(), Value::Array(uniq));
        }
        if let Some(x) = s.get("power") {
            let p = x.as_str().unwrap_or("?");
            if !["", "gaming", "work"].contains(&p) {
                return Err("personal.power must be '', 'gaming' or 'work'".into());
            }
            o.insert("power".into(), json!(p));
        }
        if let Some(x) = s.get("applyUi") {
            let b = match x { Value::Bool(b) => *b, Value::Null => false, Value::Number(n) => n.as_f64() != Some(0.0), Value::String(s) => !s.is_empty(), _ => true };
            o.insert("applyUi".into(), json!(b));
        }
        if !o.is_empty() {
            out.insert("personal".into(), Value::Object(o));
        }
    }
    if let Some(v) = p.get("chat") {
        let c = obj(v, "chat")?;
        let mut o = Map::new();
        if let Some(x) = c.get("endpoint") {
            let e = text(x);
            let ok = e.is_empty() || regex::Regex::new(r"(?i)^https?://\S+$").unwrap().is_match(&e);
            if !ok {
                return Err("chat.endpoint must be empty or an http(s) URL".into());
            }
            o.insert("endpoint".into(), json!(e));
        }
        if let Some(x) = c.get("model") {
            let m = text(x);
            if m.chars().count() > 200 {
                return Err("chat.model is too long (max 200 chars)".into());
            }
            o.insert("model".into(), json!(m));
        }
        if !o.is_empty() {
            out.insert("chat".into(), Value::Object(o));
        }
    }
    let unknown: Vec<&str> = p.keys().map(String::as_str).filter(|k| !KEYS.contains(k)).collect();
    if !unknown.is_empty() {
        return Err(format!("Unknown config keys: {}", unknown.join(", ")));
    }
    Ok(Value::Object(out))
}

pub fn deep_merge(base: &Value, patch: &Value) -> Value {
    match (base, patch) {
        (Value::Object(b), Value::Object(p)) => {
            let mut out = b.clone();
            for (k, v) in p {
                let merged = match b.get(k) {
                    Some(bv) if bv.is_object() && v.is_object() => deep_merge(bv, v),
                    _ => v.clone(),
                };
                out.insert(k.clone(), merged);
            }
            Value::Object(out)
        }
        (_, p) => p.clone(),
    }
}

pub fn path(dir: &Path) -> PathBuf {
    dir.join("config.json")
}

/// Never fails: a missing or broken file means defaults.
pub fn load(dir: &Path) -> Value {
    let stored = std::fs::read_to_string(path(dir)).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).unwrap_or(json!({}));
    match sanitize_patch(&stored) {
        Ok(clean) => deep_merge(&defaults(), &clean),
        Err(_) => defaults(),
    }
}

pub fn save(dir: &Path, patch: &Value) -> Result<Value, String> {
    let clean = sanitize_patch(patch)?;
    let next = deep_merge(&load(dir), &clean);
    // Checked on the merged result (not in sanitize_patch) so load() never rejects a saved file over it.
    for key in ["cpu", "mem", "disk"] {
        if next["critical"][key].as_i64() < next["thresholds"][key].as_i64() {
            return Err(format!("Red level for {key} must be at or above the yellow level"));
        }
    }
    crate::util::write_atomic(&path(dir), serde_json::to_string_pretty(&next).unwrap().as_bytes())?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("syshub-cfg-{}", crate::util::random_hex(6)));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn defaults_then_round_trip_and_deep_merge() {
        let d = tmp();
        assert_eq!(load(&d)["refreshMs"], 2000);
        save(&d, &json!({ "refreshMs": 5000, "tempUnit": "F" })).unwrap();
        save(&d, &json!({ "thresholds": { "cpu": 70 } })).unwrap();
        let c = load(&d);
        assert_eq!(c["refreshMs"], 5000);
        assert_eq!(c["tempUnit"], "f");
        assert_eq!(c["thresholds"]["cpu"], 70);
        assert_eq!(c["thresholds"]["mem"], 90); // sibling untouched
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn rejects_invalid_values() {
        let d = tmp();
        for (patch, msg) in [
            (json!({ "refreshMs": 10 }), "refreshMs"),
            (json!({ "tempUnit": "k" }), "tempUnit"),
            (json!({ "thresholds": { "cpu": 500 } }), "thresholds.cpu"),
            (json!({ "chat": { "endpoint": "ftp://x" } }), "chat.endpoint"),
            (json!({ "bogusKey": 1 }), "Unknown config keys"),
            (json!({ "ui": { "theme": "neon" } }), "ui.theme"),
            (json!({ "ui": { "accent": "green" } }), "ui.accent"),
            (json!({ "ui": { "storageView": "pie" } }), "ui.storageView"),
            (json!({ "personal": { "apps": ["Valve.Steam", "evil.app"] } }), "unknown apps"),
            (json!({ "personal": { "power": "turbo" } }), "personal.power"),
            (json!({ "personal": { "name": { "a": 1 } } }), "personal.name"),
            (json!({ "critical": { "cpu": 50 } }), "Red level"),
        ] {
            let err = save(&d, &patch).unwrap_err();
            assert!(err.contains(msg), "{patch} -> {err}");
        }
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn corrupt_file_falls_back_and_apps_dedupe() {
        let d = tmp();
        std::fs::write(path(&d), "{not json").unwrap();
        assert_eq!(load(&d)["refreshMs"], 2000);
        let c = save(&d, &json!({ "personal": { "apps": ["Valve.Steam", "Valve.Steam"] } })).unwrap();
        assert_eq!(c["personal"]["apps"], json!(["Valve.Steam"]));
        std::fs::remove_dir_all(d).ok();
    }
}
