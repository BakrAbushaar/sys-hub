//! AI assistant backend: system prompt, streaming OpenAI-compatible chat, endpoint test,
//! and the cloud API key (OS keychain, bound to one https site). Port of electron/chat.js.
use crate::config::CATALOG_JSON;
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::time::Duration;

pub const ACTION_FENCE: &str = "syshub-action";

/// Trim the snapshot down to what an assistant actually needs (keeps prompts small).
pub fn summarize(s: &Value, l: &Value, config: &Value) -> Value {
    if s.is_null() && l.is_null() {
        return json!({ "note": "No system data available yet." });
    }
    json!({
        "os": s["os"], "user": s["user"], "uptimeSec": s["uptimeSec"],
        "cpu": { "brand": s["cpu"]["brand"], "physicalCores": s["cpu"]["physicalCores"], "logicalCores": s["cpu"]["logicalCores"] },
        "memTotalGb": s["memTotalGb"],
        "gpus": s["gpus"].as_array().into_iter().flatten().map(|g| json!({ "model": g["model"], "memoryGb": g["memoryGb"] })).collect::<Vec<_>>(),
        "disks": {
            "physical": s["disks"]["physical"].as_array().into_iter().flatten().map(|d| json!({ "name": d["name"], "sizeGb": d["sizeGb"].as_f64().unwrap_or(0.0).round(), "protocol": d["protocol"] })).collect::<Vec<_>>(),
            "partitions": s["disks"]["partitions"].as_array().into_iter().flatten().map(|p| json!({ "mount": p["mount"], "sizeGb": p["sizeGb"].as_f64().unwrap_or(0.0).round(), "usedPct": p["usePct"] })).collect::<Vec<_>>(),
        },
        "live": {
            "cpuLoadPct": l["cpu"]["loadPct"], "cpuTempC": l["cpu"]["tempC"],
            "memUsedGb": l["mem"]["usedGb"], "memAvailableGb": l["mem"]["availableGb"],
            "netPerIface": l["net"].as_array().into_iter().flatten().map(|n| json!({ "iface": n["iface"], "rxKBs": (n["rxSec"].as_f64().unwrap_or(0.0) / 1024.0).round(), "txKBs": (n["txSec"].as_f64().unwrap_or(0.0) / 1024.0).round() })).collect::<Vec<_>>(),
            "diskIO": l["diskIO"],
        },
        "appConfig": if config.is_null() { Value::Null } else { json!({ "refreshMs": config["refreshMs"], "tempUnit": config["tempUnit"], "thresholds": config["thresholds"] }) },
    })
}

pub fn system_prompt(static_info: &Value, live: &Value, config: &Value) -> String {
    let catalog: Value = serde_json::from_str(CATALOG_JSON).unwrap();
    let apps = catalog.as_array().unwrap().iter().map(|a| format!("{} ({})", a["id"].as_str().unwrap(), a["name"].as_str().unwrap())).collect::<Vec<_>>().join(", ");
    let fence = format!("```{ACTION_FENCE}");
    [
        "You are the SysHub assistant, built into a desktop app that shows live information about the user's computer.".to_string(),
        String::new(),
        "Your jobs:".into(),
        "1. Answer questions about the system using ONLY the snapshot below. If something is missing from the snapshot, say so instead of guessing.".into(),
        "2. Explain hardware and OS concepts in plain language when asked (the user is learning).".into(),
        "3. When the user wants to change an app setting, propose it with an action block (see below). Never claim a change was already applied — the user must click Apply.".into(),
        String::new(),
        "Action format — output exactly one fenced block like this when proposing a settings change:".into(),
        fence.clone(), r#"{"path": "refreshMs", "value": 500}"#.into(), "```".into(),
        "Allowed paths and values:".into(),
        "- refreshMs: integer 500..60000 (how often live stats update)".into(),
        "- tempUnit: 'c' or 'f'".into(),
        "- thresholds.cpu / thresholds.mem / thresholds.disk: number 10..100 (percent at which cards turn warm)".into(),
        "- chat.endpoint: http(s) URL of an OpenAI-compatible server".into(),
        "- chat.model: model name string".into(),
        String::new(),
        "To install apps for the user, propose ONE block like this (the user must click Install):".into(),
        fence, r#"{"install": ["Valve.Steam", "Discord.Discord"]}"#.into(), "```".into(),
        format!("Installable app ids (use only these): {apps}"),
        String::new(),
        "Keep answers concise. Use short paragraphs or small lists. No markdown headings.".into(),
        String::new(),
        "CURRENT SYSTEM SNAPSHOT (JSON):".into(),
        serde_json::to_string_pretty(&summarize(static_info, live, config)).unwrap(),
    ]
    .join("\n")
}

/// One SSE line -> delta text (None for keepalives, [DONE] and junk).
pub fn parse_sse_line(line: &str) -> Option<String> {
    let payload = line.trim().strip_prefix("data:")?.trim();
    if payload.is_empty() || payload == "[DONE]" {
        return None;
    }
    let v: Value = serde_json::from_str(payload).ok()?;
    let delta = v["choices"][0]["delta"]["content"].as_str().or_else(|| v["choices"][0]["message"]["content"].as_str()).unwrap_or("");
    (!delta.is_empty()).then(|| delta.to_string())
}

/// ".../chat/completions" -> ".../models": works for Ollama, LM Studio, OpenRouter, Groq and Gemini.
pub fn models_url(endpoint: &str) -> String {
    let clean = endpoint.trim().trim_end_matches('/');
    let lower = clean.to_lowercase();
    if lower.ends_with("/chat/completions") {
        format!("{}/models", &clean[..clean.len() - "/chat/completions".len()])
    } else {
        let base = if lower.ends_with("/v1") { &clean[..clean.len() - 3] } else { clean };
        format!("{base}/v1/models")
    }
}

/// A request carrying the key never follows redirects (they could leak it to another host).
fn client(with_key: bool) -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(if with_key { reqwest::redirect::Policy::none() } else { reqwest::redirect::Policy::limited(5) })
        .build()
        .expect("http client")
}

pub async fn test_endpoint(endpoint: &str, api_key: &str) -> Value {
    let clean = endpoint.trim();
    if clean.is_empty() {
        return json!({ "ok": false, "error": "No endpoint URL given." });
    }
    if !(clean.starts_with("http://") || clean.starts_with("https://")) {
        return json!({ "ok": false, "error": "URL must start with http:// or https://" });
    }
    let mut req = client(!api_key.is_empty()).get(models_url(clean)).timeout(Duration::from_secs(8));
    if !api_key.is_empty() {
        req = req.bearer_auth(api_key);
    }
    match req.send().await {
        Ok(res) if res.status().is_success() => {
            let v: Value = res.json().await.unwrap_or(Value::Null);
            let list = v["data"].as_array().or(v["models"].as_array()).cloned().unwrap_or_default();
            let models: Vec<String> = list.iter().filter_map(|m| m["id"].as_str().or(m["name"].as_str())).map(|s| s.trim_start_matches("models/").to_string()).filter(|s| !s.is_empty()).collect();
            json!({ "ok": true, "models": models })
        }
        Ok(res) if res.status().as_u16() == 401 || res.status().as_u16() == 403 => json!({ "ok": false, "error": "The server refused the API key. Check it and try again." }),
        Ok(res) => json!({ "ok": false, "error": format!("Server replied HTTP {}.", res.status().as_u16()) }),
        Err(e) if e.is_timeout() => json!({ "ok": false, "error": "Timed out after 8s. Is the server running?" }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

/// Stream a chat completion; `on_delta` gets each text piece. Cancel by dropping/aborting the task.
pub async fn stream_chat(endpoint: &str, api_key: &str, model: &str, messages: Value, on_delta: impl Fn(String)) -> Result<(), String> {
    let mut body = json!({ "messages": messages, "stream": true });
    if !model.is_empty() {
        body["model"] = json!(model);
    }
    let mut req = client(!api_key.is_empty()).post(endpoint).json(&body);
    if !api_key.is_empty() {
        req = req.bearer_auth(api_key);
    }
    let res = req.send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        let code = res.status().as_u16();
        let detail: String = res.text().await.unwrap_or_default().chars().take(200).collect();
        return Err(format!("Endpoint returned HTTP {code}. {detail}").trim().to_string());
    }
    let mut stream = res.bytes_stream();
    let mut buffer = String::new();
    while let Some(chunk) = stream.next().await {
        buffer.push_str(&String::from_utf8_lossy(&chunk.map_err(|e| e.to_string())?));
        while let Some(i) = buffer.find('\n') {
            let line: String = buffer.drain(..=i).collect();
            if let Some(d) = parse_sse_line(&line) {
                on_delta(d);
            }
        }
    }
    if let Some(d) = parse_sse_line(&buffer) {
        on_delta(d); // some servers don't send a final newline
    }
    Ok(())
}

// ---- cloud API key: OS keychain, tied to the https site it was made for -------------------

fn origin_of(url: &str) -> Option<String> {
    let u = url::Url::parse(url.trim()).ok()?;
    (u.scheme() == "https").then(|| u.origin().ascii_serialization())
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new("SysHub", "cloud-api-key").map_err(|e| e.to_string())
}

/// The saved key, but only for the site it was saved for.
pub fn read_key(endpoint: &str) -> String {
    let Some(origin) = origin_of(endpoint) else { return String::new() };
    entry().ok().and_then(|e| e.get_password().ok()).and_then(|s| serde_json::from_str::<Value>(&s).ok()).filter(|v| v["origin"] == origin.as_str()).and_then(|v| v["key"].as_str().map(String::from)).unwrap_or_default()
}

pub fn save_key(key: &str, endpoint: &str) -> Result<(), String> {
    let k = key.trim();
    if k.is_empty() {
        let _ = entry()?.delete_credential();
        return Ok(());
    }
    if k.len() > 500 || k.chars().any(char::is_whitespace) {
        return Err("That doesn’t look like an API key.".into());
    }
    let origin = origin_of(endpoint).ok_or("Keys are only saved for https servers.")?;
    entry()?.set_password(&json!({ "origin": origin, "key": k }).to_string()).map_err(|e| format!("Couldn't save the key in the system keychain: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sse_parsing() {
        assert_eq!(parse_sse_line(r#"data: {"choices":[{"delta":{"content":"hi"}}]}"#).as_deref(), Some("hi"));
        assert_eq!(parse_sse_line("data: [DONE]"), None);
        assert_eq!(parse_sse_line(": keepalive"), None);
        assert_eq!(parse_sse_line("garbage"), None);
        assert_eq!(parse_sse_line("data: {broken json"), None);
    }

    #[test]
    fn models_urls() {
        assert_eq!(models_url("http://127.0.0.1:11434/v1/chat/completions"), "http://127.0.0.1:11434/v1/models");
        assert_eq!(models_url("https://openrouter.ai/api/v1/chat/completions"), "https://openrouter.ai/api/v1/models");
        assert_eq!(models_url("https://api.groq.com/openai/v1/chat/completions"), "https://api.groq.com/openai/v1/models");
        assert_eq!(models_url("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"), "https://generativelanguage.googleapis.com/v1beta/openai/models");
        assert_eq!(models_url("http://host:1234/v1"), "http://host:1234/v1/models");
    }

    #[test]
    fn prompt_has_snapshot_actions_and_catalog() {
        let p = system_prompt(&json!({ "os": { "platform": "darwin" }, "cpu": { "brand": "Test CPU" } }), &json!({ "cpu": { "loadPct": 42 } }), &json!({ "refreshMs": 2000 }));
        assert!(p.contains("syshub-action") && p.contains("Test CPU") && p.contains("refreshMs"));
        assert!(p.contains(r#""install""#) && p.contains("Valve.Steam (Steam)"));
        assert!(system_prompt(&Value::Null, &Value::Null, &Value::Null).contains("No system data"));
    }

    #[test]
    fn keys_only_for_https_origins() {
        assert_eq!(origin_of("https://openrouter.ai/api/v1/chat/completions").as_deref(), Some("https://openrouter.ai"));
        assert_eq!(origin_of("http://evil.example/v1"), None);
        assert!(save_key("abc", "http://evil.example/v1").unwrap_err().contains("only saved for https"));
        assert!(save_key("has space", "https://x.example").unwrap_err().contains("doesn’t look"));
        assert_eq!(read_key("http://127.0.0.1:11434/v1/chat/completions"), ""); // never for plain http
    }
}
