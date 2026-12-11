//! Local AI via Ollama: is it running, which models are there, download one with progress.
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::time::Duration;

const OLLAMA: &str = "http://127.0.0.1:11434";
pub const CHAT_ENDPOINT: &str = "http://127.0.0.1:11434/v1/chat/completions";
/// Only models SysHub recommends can be downloaded from the UI (sizes checked on registry.ollama.ai).
pub const MODELS: [&str; 4] = ["qwen3:0.6b", "qwen3:1.7b", "qwen3:4b", "qwen3:8b"];

pub async fn status() -> Value {
    let res = reqwest::Client::new().get(format!("{OLLAMA}/api/tags")).timeout(Duration::from_secs(3)).send().await;
    match res {
        Ok(r) if r.status().is_success() => {
            let v: Value = r.json().await.unwrap_or(Value::Null);
            json!({ "running": true, "models": v["models"].as_array().into_iter().flatten().filter_map(|m| m["name"].as_str()).collect::<Vec<_>>() })
        }
        _ => json!({ "running": false, "models": [] }),
    }
}

/// One NDJSON line from /api/pull -> {status, pct} | {error}
pub fn parse_pull_line(line: &str) -> Option<Value> {
    let o: Value = serde_json::from_str(line.trim()).ok()?;
    if let Some(e) = o["error"].as_str() {
        return Some(json!({ "error": e }));
    }
    let pct = match (o["total"].as_f64(), o["completed"].as_f64()) {
        (Some(t), c) if t > 0.0 => json!((c.unwrap_or(0.0) / t * 100.0).floor() as i64),
        _ => Value::Null,
    };
    Some(json!({ "status": o["status"].as_str().unwrap_or(""), "pct": pct }))
}

pub async fn pull(tag: &str, progress: impl Fn(Value)) -> Result<Value, String> {
    if !MODELS.contains(&tag) {
        return Err(format!("SysHub only downloads its recommended models ({}).", MODELS.join(", ")));
    }
    let res = reqwest::Client::new()
        .post(format!("{OLLAMA}/api/pull"))
        .json(&json!({ "model": tag, "stream": true }))
        .send()
        .await
        .map_err(|_| "Ollama isn’t running. Install it (or open it), then try again.".to_string())?;
    if !res.status().is_success() {
        return Err(format!("Ollama replied HTTP {}", res.status().as_u16()));
    }
    let mut stream = res.bytes_stream();
    let mut buffer = String::new();
    while let Some(chunk) = stream.next().await {
        buffer.push_str(&String::from_utf8_lossy(&chunk.map_err(|e| e.to_string())?));
        while let Some(i) = buffer.find('\n') {
            let line: String = buffer.drain(..=i).collect();
            if let Some(p) = parse_pull_line(&line) {
                if let Some(e) = p["error"].as_str() {
                    return Err(e.to_string());
                }
                progress(p);
            }
        }
    }
    Ok(json!({ "ok": true, "endpoint": CHAT_ENDPOINT, "model": tag }))
}

/// Start the Ollama app if it's installed but not running.
pub fn open_ollama() -> bool {
    #[cfg(windows)]
    {
        let exe = std::path::PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_default()).join("Programs").join("Ollama").join("ollama app.exe");
        return exe.exists() && crate::util::command(&exe.to_string_lossy()).spawn().is_ok();
    }
    #[cfg(target_os = "macos")]
    {
        return crate::util::command("open").args(["-a", "Ollama"]).spawn().is_ok();
    }
    #[allow(unreachable_code)]
    crate::util::command("ollama").arg("serve").spawn().is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pull_progress() {
        assert_eq!(parse_pull_line(r#"{"status":"pulling abc","total":200,"completed":50}"#).unwrap(), json!({ "status": "pulling abc", "pct": 25 }));
        assert_eq!(parse_pull_line(r#"{"status":"success"}"#).unwrap(), json!({ "status": "success", "pct": null }));
        assert_eq!(parse_pull_line(r#"{"error":"no space"}"#).unwrap(), json!({ "error": "no space" }));
        assert!(parse_pull_line("junk").is_none());
    }

    #[tokio::test]
    async fn only_recommended_models() {
        assert!(pull("evil:1b", |_| {}).await.unwrap_err().contains("only downloads"));
    }
}
