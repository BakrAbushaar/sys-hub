//! SysHub — Tauri backend. Commands mirror the old Electron IPC one-to-one (see src/bridge.js).
mod ai;
mod apps;
mod chat;
mod config;
mod disks;
mod diskscan;
mod health;
mod iso;
mod power;
mod remote;
mod system;
mod util;
mod worker;

use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

pub struct AppState {
    dir: PathBuf,
    config: Mutex<Value>,
    monitor: Mutex<system::Monitor>,
    static_cache: tokio::sync::Mutex<Option<(Instant, Value)>>,
    last_live: Mutex<Value>,
    chats: Mutex<std::collections::HashMap<String, tauri::async_runtime::JoinHandle<()>>>,
    scan: Mutex<Option<std::sync::Arc<diskscan::Progress>>>,
    job: Mutex<Option<PathBuf>>, // progress file of the running admin job (surface scan / USB write)
    job_launch: tokio::sync::Mutex<()>,
}

impl AppState {
    fn config(&self) -> Value {
        self.config.lock().unwrap().clone()
    }
}

// ---- system info --------------------------------------------------------------------------

#[tauri::command]
async fn snapshot_static(state: State<'_, AppState>) -> Result<Value, String> {
    let mut cache = state.static_cache.lock().await;
    if let Some((at, v)) = cache.as_ref() {
        if at.elapsed() < Duration::from_secs(30) {
            return Ok(v.clone());
        }
    }
    let v = system::static_info().await;
    *cache = Some((Instant::now(), v.clone()));
    Ok(v)
}

/// Async + blocking pool: sync commands run on the window's thread and would freeze the UI.
#[tauri::command]
async fn processes_list(app: AppHandle, n: Option<usize>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().monitor.lock().unwrap().processes(n.unwrap_or(12).clamp(1, 100)))
        .await
        .map_err(|e| e.to_string())
}

// ---- settings -----------------------------------------------------------------------------

#[tauri::command]
fn config_get(state: State<'_, AppState>) -> Value {
    state.config()
}

#[tauri::command]
fn config_set(state: State<'_, AppState>, patch: Value) -> Result<Value, String> {
    let next = config::save(&state.dir, &patch)?;
    *state.config.lock().unwrap() = next.clone();
    Ok(next)
}

// ---- apps (winget) ------------------------------------------------------------------------

#[tauri::command]
async fn apps_installed() -> Vec<String> {
    apps::installed_ids().await
}

#[tauri::command]
async fn apps_install(app: AppHandle, ids: Vec<String>) -> Result<Vec<Value>, String> {
    apps::install(ids, |p| { let _ = app.emit("apps:progress", p); }).await
}

// ---- power profiles -----------------------------------------------------------------------

#[tauri::command]
async fn power_status(state: State<'_, AppState>) -> Result<Value, String> {
    power::status(&state.dir, &power::powercfg).await
}

#[tauri::command]
async fn power_apply(state: State<'_, AppState>, profile: String) -> Result<Value, String> {
    let info = snapshot_static(state.clone()).await.unwrap_or_default();
    let has_battery = info["battery"]["hasBattery"] == true;
    power::apply(&state.dir, &profile, has_battery, &power::powercfg).await
}

#[tauri::command]
async fn power_revert(state: State<'_, AppState>) -> Result<Value, String> {
    power::revert(&state.dir, &power::powercfg).await
}

/// Restart straight into BIOS/UEFI setup (Windows; asks for admin via UAC).
#[tauri::command]
async fn reboot_to_bios() -> Result<Value, String> {
    if !cfg!(windows) {
        return Err("Restart to BIOS is Windows-only for now.".into());
    }
    util::powershell("Start-Process shutdown -Verb RunAs -ArgumentList '/r','/fw','/t','10'", Duration::from_secs(120))
        .await
        .map(|_| json!({ "ok": true }))
        .map_err(|_| "Cancelled or not allowed (needs admin and a UEFI PC).".to_string())
}

// ---- disk setup ---------------------------------------------------------------------------

#[tauri::command]
async fn disks_list() -> Value {
    disks::list().await
}

#[tauri::command]
async fn disks_rename(letter: String, label: String) -> Result<Value, String> {
    disks::run_elevated(&disks::rename_script(&letter, &label)?, true).await
}

#[tauri::command]
async fn disks_letter(from: String, to: String) -> Result<Value, String> {
    disks::run_elevated(&disks::letter_script(&from, &to)?, true).await
}

#[tauri::command]
async fn disks_online(number: String) -> Result<Value, String> {
    disks::run_elevated(&disks::online_script(&number)?, true).await
}

#[tauri::command]
async fn disks_setup(number: String, label: String) -> Result<Value, String> {
    let n = disks::check_disk_number(&number)?;
    // Checked here AND inside the admin script: only a truly empty, non-system, non-USB disk is touched.
    let list = disks::list().await;
    let d = list["disks"].as_array().and_then(|a| a.iter().find(|d| d["number"] == n)).cloned().ok_or("That disk is no longer connected.")?;
    if d["empty"] != true || d["system"] == true {
        return Err("Only a brand-new, empty disk can be set up here.".into());
    }
    if ["USB", "SD", "MMC"].contains(&d["bus"].as_str().unwrap_or("").to_uppercase().as_str()) {
        return Err("USB and SD drives are not set up here. Use Disk Management.".into());
    }
    disks::run_elevated(&disks::setup_script(&number, &label)?, true).await
}

#[tauri::command]
fn disks_manage() -> Result<(), String> {
    util::command("mmc").arg("diskmgmt.msc").spawn().map(|_| ()).map_err(|e| e.to_string())
}

// ---- Personal Setup files -----------------------------------------------------------------

const SETUP_KEYS: [&str; 6] = ["personal", "ui", "thresholds", "critical", "refreshMs", "tempUnit"];

/// The parts of the config a Personal Setup carries between PCs.
fn pick_setup(v: &Value) -> Result<Value, String> {
    let o = v.as_object().ok_or("Not a SysHub setup.")?;
    let mut out = serde_json::Map::new();
    for k in SETUP_KEYS {
        if let Some(x) = o.get(k) {
            out.insert(k.into(), x.clone());
        }
    }
    if !out.contains_key("personal") {
        return Err("Not a SysHub setup (no personal section).".into());
    }
    Ok(Value::Object(out))
}

#[tauri::command]
async fn personal_export(app: AppHandle, setup: Value) -> Result<Value, String> {
    let picked = pick_setup(&setup)?;
    config::sanitize_patch(&picked)?; // only valid setups leave the app
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().set_title("Save my SysHub setup").set_file_name("my-syshub-setup.json").add_filter("SysHub setup", &["json"]).save_file(move |p| { let _ = tx.send(p); });
    let Some(path) = rx.await.ok().flatten().and_then(|p| p.into_path().ok()) else { return Ok(json!({ "ok": false, "canceled": true })) };
    let mut file = json!({ "syshubSetup": 1 });
    for (k, v) in picked.as_object().unwrap() {
        file[k] = v.clone();
    }
    std::fs::write(&path, serde_json::to_string_pretty(&file).unwrap()).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "filePath": path.display().to_string() }))
}

#[tauri::command]
async fn personal_import(app: AppHandle) -> Result<Value, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().set_title("Open a SysHub setup").add_filter("SysHub setup", &["json"]).pick_file(move |p| { let _ = tx.send(p); });
    let Some(path) = rx.await.ok().flatten().and_then(|p| p.into_path().ok()) else { return Ok(json!({ "ok": false, "canceled": true })) };
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 200_000 {
        return Err("That file is too big to be a SysHub setup.".into());
    }
    let raw: Value = serde_json::from_str(&std::fs::read_to_string(&path).map_err(|e| e.to_string())?).map_err(|_| "That file isn’t valid JSON.".to_string())?;
    // Return the cleaned version, not the raw file.
    Ok(json!({ "ok": true, "setup": config::sanitize_patch(&pick_setup(&raw)?)? }))
}

// ---- AI assistant -------------------------------------------------------------------------

/// apiKey: None = use the saved key (for that site), "" = none.
#[tauri::command]
async fn chat_test(endpoint: String, api_key: Option<String>) -> Value {
    let key = api_key.unwrap_or_else(|| chat::read_key(&endpoint));
    chat::test_endpoint(&endpoint, &key).await
}

#[tauri::command]
async fn chat_set_key(key: String, endpoint: String) -> Result<Value, String> {
    chat::save_key(&key, &endpoint)?;
    Ok(json!({ "hasKey": !chat::read_key(&endpoint).is_empty() }))
}

#[tauri::command]
async fn chat_has_key(endpoint: String) -> Value {
    json!({ "hasKey": !chat::read_key(&endpoint).is_empty() })
}

#[tauri::command]
async fn chat_start(app: AppHandle, state: State<'_, AppState>, id: String, messages: Vec<Value>) -> Result<Value, String> {
    let cfg = state.config();
    let endpoint = cfg["chat"]["endpoint"].as_str().unwrap_or("").to_string();
    if endpoint.is_empty() {
        return Err("No AI endpoint configured. Open the assistant settings and add one.".into());
    }
    let model = cfg["chat"]["model"].as_str().unwrap_or("").to_string();
    let info = snapshot_static(state.clone()).await.unwrap_or(Value::Null);
    let live = state.last_live.lock().unwrap().clone();
    let mut all = vec![json!({ "role": "system", "content": chat::system_prompt(&info, &live, &cfg) })];
    all.extend(messages);
    let key = chat::read_key(&endpoint); // only to the https site the key was saved for
    let (app2, id2) = (app.clone(), id.clone());
    let task = tauri::async_runtime::spawn(async move {
        let emit_app = app2.clone();
        let eid = id2.clone();
        let r = chat::stream_chat(&endpoint, &key, &model, Value::Array(all), move |text| {
            let _ = emit_app.emit("chat:chunk", json!({ "id": eid, "text": text }));
        }).await;
        match r {
            Ok(()) => { let _ = app2.emit("chat:done", json!({ "id": id2 })); }
            Err(e) => { let _ = app2.emit("chat:error", json!({ "id": id2, "message": e })); }
        }
        app2.state::<AppState>().chats.lock().unwrap().remove(&id2);
    });
    state.chats.lock().unwrap().insert(id, task);
    Ok(json!({ "ok": true }))
}

/// Stop pressed: cancel the stream (not an error).
#[tauri::command]
fn chat_stop(state: State<'_, AppState>, id: String) -> Value {
    if let Some(t) = state.chats.lock().unwrap().remove(&id) {
        t.abort();
    }
    json!({ "ok": true })
}

#[tauri::command]
async fn ai_status() -> Value {
    ai::status().await
}

#[tauri::command]
async fn ai_pull(app: AppHandle, tag: String) -> Result<Value, String> {
    let t = tag.clone();
    ai::pull(&tag, move |p| {
        let mut p = p;
        p["tag"] = json!(t);
        let _ = app.emit("ai:pullProgress", p);
    }).await
}

#[tauri::command]
fn ai_open_ollama() -> Value {
    json!({ "ok": ai::open_ollama() })
}

// ---- other PCs and VMs --------------------------------------------------------------------

#[tauri::command]
fn machines_list(state: State<'_, AppState>) -> Vec<Value> {
    remote::load(&state.dir).iter().map(remote::public).collect()
}

#[tauri::command]
fn machines_ssh_hosts() -> Vec<String> {
    remote::ssh_hosts()
}

#[tauri::command]
fn machines_add(state: State<'_, AppState>, machine: Value) -> Result<Value, String> {
    remote::add(&state.dir, &machine)
}

#[tauri::command]
fn machines_remove(state: State<'_, AppState>, id: String) -> Result<(), String> {
    remote::remove(&state.dir, &id)
}

#[tauri::command]
async fn machines_probe(state: State<'_, AppState>, id: String) -> Result<Value, String> {
    remote::probe(&state.dir, &id).await
}

/// Where settings live without Tauri (agent mode): the same folder the app uses.
fn config_dir_headless() -> PathBuf {
    let base = if cfg!(windows) {
        PathBuf::from(std::env::var("APPDATA").unwrap_or_default())
    } else if cfg!(target_os = "macos") {
        PathBuf::from(std::env::var("HOME").unwrap_or_default()).join("Library").join("Application Support")
    } else {
        std::env::var("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".config"))
    };
    base.join("SysHub")
}

/// `syshub --job ...`: an elevated surface scan or USB write (see worker.rs).
pub fn job_entry() -> bool {
    worker::entry()
}

/// `syshub --agent [--port N]`: headless stats server for other SysHub apps. Returns false if not asked for.
pub fn agent_entry() -> bool {
    let args: Vec<String> = std::env::args().collect();
    if !args.iter().any(|a| a == "--agent") {
        return false;
    }
    let port = args.iter().position(|a| a == "--port").and_then(|i| args.get(i + 1)).and_then(|p| p.parse().ok()).unwrap_or(47800);
    if let Err(e) = remote::run_agent(&config_dir_headless(), port) {
        eprintln!("{e}");
        std::process::exit(1);
    }
    true
}

// ---- what's using space (disk treemap) ----------------------------------------------------

#[tauri::command]
async fn disk_scan_points() -> Result<Vec<Value>, String> {
    tauri::async_runtime::spawn_blocking(diskscan::starting_points).await.map_err(|e| e.to_string())
}

/// Read-only folder-size scan; progress arrives as `scan:progress` events.
#[tauri::command]
async fn disk_scan(app: AppHandle, state: State<'_, AppState>, path: String) -> Result<Value, String> {
    let progress = std::sync::Arc::new(diskscan::Progress::new());
    {
        let mut slot = state.scan.lock().unwrap();
        if slot.is_some() {
            return Err("A scan is already running.".into());
        }
        *slot = Some(progress.clone());
    }
    let (p2, app2) = (progress.clone(), app.clone());
    let result = tauri::async_runtime::spawn_blocking(move || {
        diskscan::scan(std::path::Path::new(&path), &p2, |p| {
            use std::sync::atomic::Ordering::Relaxed;
            let _ = app2.emit("scan:progress", json!({ "files": p.files.load(Relaxed), "bytes": p.bytes.load(Relaxed), "skipped": p.skipped.load(Relaxed) }));
        })
        .map(|n| diskscan::to_json(&n))
    })
    .await
    .map_err(|e| e.to_string());
    *state.scan.lock().unwrap() = None;
    let mut v = result??;
    v["skipped"] = json!(progress.skipped.load(std::sync::atomic::Ordering::Relaxed));
    Ok(v)
}

#[tauri::command]
fn disk_scan_cancel(state: State<'_, AppState>) {
    if let Some(p) = state.scan.lock().unwrap().as_ref() {
        p.cancel.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

// ---- health checks ------------------------------------------------------------------------

#[tauri::command]
async fn health_checkup() -> Result<Value, String> {
    health::checkup().await
}

/// SMART counters need admin: one UAC prompt, results come back through the admin runner.
#[tauri::command]
async fn health_smart() -> Result<Value, String> {
    Ok(disks::run_elevated(health::SMART, true).await?["data"].clone())
}

#[tauri::command]
async fn health_tool(id: String) -> Result<Value, String> {
    health::run_tool(&id).await
}

// ---- admin jobs: surface scan, USB writer ---------------------------------------------------

async fn start_job(state: &AppState, args: Vec<String>) -> Result<Value, String> {
    // Reserve the launch slot while the asynchronous UAC prompt is open.
    let _launch = state.job_launch.try_lock().map_err(|_| "A job is already starting.")?;
    if let Some(out) = state.job.lock().unwrap().as_ref() {
        let st = worker::status(out);
        if matches!(st["state"].as_str(), Some("running" | "starting")) {
            return Err("Another scan or USB write is still running.".into());
        }
    }
    let out = worker::launch(&args).await?;
    if let Some(old) = state.job.lock().unwrap().replace(out) {
        worker::cleanup(&old);
    }
    Ok(json!({ "ok": true }))
}

#[tauri::command]
async fn job_scan_start(state: State<'_, AppState>, number: String, size: u64, mode: String) -> Result<Value, String> {
    let n = disks::check_disk_number(&number)?;
    let mode = if mode == "full" { "full" } else { "quick" };
    start_job(&state, ["--job", "scan", "--disk", &n.to_string(), "--size", &size.to_string(), "--mode", mode].map(String::from).to_vec()).await
}

/// Erases the USB drive. Checked here, and again inside the elevated job right before writing.
#[tauri::command]
async fn job_usb_start(state: State<'_, AppState>, number: String, iso: String) -> Result<Value, String> {
    let n = disks::check_disk_number(&number)?;
    let list = disks::list().await;
    let d = list["disks"].as_array().and_then(|a| a.iter().find(|d| d["number"] == n)).cloned().ok_or("That drive is no longer connected.")?;
    if d["system"] == true || !["USB", "SD", "MMC"].contains(&d["bus"].as_str().unwrap_or("").to_uppercase().as_str()) {
        return Err("Only a USB or SD drive can be turned into an installer.".into());
    }
    if !std::path::Path::new(&iso).is_file() || !iso.to_lowercase().ends_with(".iso") {
        return Err("Pick an ISO file first.".into());
    }
    start_job(&state, vec!["--job".into(), "usb".into(), "--disk".into(), n.to_string(), "--iso".into(), iso]).await
}

#[tauri::command]
fn job_status(state: State<'_, AppState>) -> Value {
    state.job.lock().unwrap().as_ref().map(|p| worker::status(p)).unwrap_or(Value::Null)
}

#[tauri::command]
fn job_cancel(state: State<'_, AppState>) {
    if let Some(p) = state.job.lock().unwrap().as_ref() {
        worker::cancel(p);
    }
}

/// Forget a finished job (the UI dismissed its result).
#[tauri::command]
fn job_clear(state: State<'_, AppState>) {
    let mut slot = state.job.lock().unwrap();
    if slot.as_ref().is_some_and(|p| !matches!(worker::status(p)["state"].as_str(), Some("running" | "starting"))) {
        worker::cleanup(&slot.take().unwrap());
    }
}

// ---- OS images ----------------------------------------------------------------------------

#[tauri::command]
async fn iso_local() -> Vec<Value> {
    tauri::async_runtime::spawn_blocking(iso::local).await.unwrap_or_default()
}

#[tauri::command]
async fn iso_download(app: AppHandle, id: String) -> Result<Value, String> {
    iso::download(&id, |p| { let _ = app.emit("iso:progress", p); }).await
}

#[tauri::command]
fn iso_cancel() {
    iso::CANCEL.store(true, std::sync::atomic::Ordering::SeqCst);
}

#[tauri::command]
async fn iso_pick(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().set_title("Choose an ISO file").add_filter("Disk image", &["iso"]).pick_file(move |p| { let _ = tx.send(p); });
    Ok(rx.await.ok().flatten().and_then(|p| p.into_path().ok()).map(|p| p.display().to_string()))
}

/// Push live metrics to the window at the user's refresh rate.
fn start_live_loop(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            let state = app.state::<AppState>();
            let ms = state.config()["refreshMs"].as_u64().unwrap_or(2000).max(500);
            tokio::time::sleep(Duration::from_millis(ms)).await;
            let snap = state.monitor.lock().unwrap().live();
            *state.last_live.lock().unwrap() = snap.clone();
            let _ = app.emit("snapshot:live", snap);
        }
    });
}

pub fn main_entry() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Same folder Electron used (…/SysHub), so existing settings carry over.
            let dir = app.path().config_dir()?.join("SysHub");
            let cfg = config::load(&dir);
            app.manage(AppState {
                dir,
                config: Mutex::new(cfg),
                monitor: Mutex::new(system::Monitor::new()),
                static_cache: tokio::sync::Mutex::new(None),
                last_live: Mutex::new(Value::Null),
                chats: Mutex::new(Default::default()),
                scan: Mutex::new(None),
                job: Mutex::new(None),
                job_launch: tokio::sync::Mutex::new(()),
            });
            start_live_loop(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            snapshot_static, processes_list, config_get, config_set,
            apps_installed, apps_install,
            power_status, power_apply, power_revert, reboot_to_bios,
            disks_list, disks_rename, disks_letter, disks_online, disks_setup, disks_manage,
            personal_export, personal_import,
            chat_test, chat_set_key, chat_has_key, chat_start, chat_stop,
            ai_status, ai_pull, ai_open_ollama,
            machines_list, machines_ssh_hosts, machines_add, machines_remove, machines_probe,
            disk_scan_points, disk_scan, disk_scan_cancel,
            health_checkup, health_smart, health_tool,
            job_scan_start, job_usb_start, job_status, job_cancel, job_clear,
            iso_local, iso_download, iso_cancel, iso_pick
        ])
        .run(tauri::generate_context!())
        .expect("error while running SysHub");
}
