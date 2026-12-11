//! Other PCs and VMs. Two ways in, one result shape:
//!  - SSH (nothing to install): one read-only script per check, using the user's own SSH keys/aliases.
//!  - SysHub agent: `syshub --agent` on the target serves read-only stats, protected by a pairing code.
//! Both produce {staticInfo, live} in the same shapes as this PC, so the UI draws them identically.
use crate::util::{random_hex, run, write_atomic};
use regex::Regex;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

// ---- saved machines ---------------------------------------------------------------------------

// Serialize read-modify-write operations from simultaneous probes and UI commands.
static MACHINE_UPDATES: Mutex<()> = Mutex::new(());

fn file(dir: &Path) -> PathBuf {
    dir.join("machines.json")
}

pub fn load(dir: &Path) -> Vec<Value> {
    std::fs::read_to_string(file(dir)).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).and_then(|v| v.as_array().cloned()).unwrap_or_default()
}

fn store(dir: &Path, list: &[Value]) -> Result<(), String> {
    write_atomic(&file(dir), serde_json::to_string_pretty(list).unwrap().as_bytes())
}

/// SSH target: an alias from ~/.ssh/config or user@host, optionally :port. No spaces or shell characters,
/// and never starting with '-' (it would be read as an ssh option).
pub fn check_ssh_target(t: &str) -> Result<String, String> {
    let v = t.trim();
    let ok = Regex::new(r"^[A-Za-z0-9_][A-Za-z0-9_.\-]*(@[A-Za-z0-9_.\-\[\]:]+)?(:\d{1,5})?$").unwrap().is_match(v);
    if ok { Ok(v.to_string()) } else { Err("Use an SSH alias or user@host (letters, digits, . _ - only).".into()) }
}

pub fn check_agent_url(u: &str) -> Result<String, String> {
    let v = u.trim().trim_end_matches('/');
    let with_scheme = if v.starts_with("http://") || v.starts_with("https://") { v.to_string() } else { format!("http://{v}") };
    let url = url::Url::parse(&with_scheme).map_err(|_| "Use an address like 192.168.1.50:47800")?;
    if url.host_str().is_none() {
        return Err("Use an address like 192.168.1.50:47800".into());
    }
    let port = url.port().unwrap_or(47800);
    Ok(format!("{}://{}:{}", url.scheme(), url.host_str().unwrap(), port))
}

/// Validate a machine from the UI and save it with a fresh id.
pub fn add(dir: &Path, m: &Value) -> Result<Value, String> {
    let name: String = m["name"].as_str().unwrap_or("").trim().chars().take(60).collect();
    let mut saved = match m["kind"].as_str() {
        Some("ssh") => json!({ "kind": "ssh", "target": check_ssh_target(m["target"].as_str().unwrap_or(""))? }),
        Some("agent") => {
            let token = m["token"].as_str().unwrap_or("").trim().to_lowercase();
            if !Regex::new(r"^[0-9a-f]{32}$").unwrap().is_match(&token) {
                return Err("The pairing code is the 32-character code the agent printed.".into());
            }
            json!({ "kind": "agent", "url": check_agent_url(m["url"].as_str().unwrap_or(""))?, "token": token })
        }
        _ => return Err("Pick SSH or SysHub agent.".into()),
    };
    let fallback = saved["target"].as_str().or(saved["url"].as_str()).unwrap_or("Machine").to_string();
    saved["id"] = json!(random_hex(6));
    saved["name"] = json!(if name.is_empty() { fallback } else { name });
    let _guard = MACHINE_UPDATES.lock().unwrap_or_else(|e| e.into_inner());
    let mut list = load(dir);
    if list.len() >= 50 {
        return Err("That's a lot of machines! Remove one first.".into());
    }
    list.push(saved.clone());
    store(dir, &list)?;
    Ok(public(&saved))
}

pub fn remove(dir: &Path, id: &str) -> Result<(), String> {
    let _guard = MACHINE_UPDATES.lock().unwrap_or_else(|e| e.into_inner());
    let mut list = load(dir);
    list.retain(|m| m["id"] != id);
    store(dir, &list)
}

/// What the UI sees: never the agent token.
pub fn public(m: &Value) -> Value {
    let mut p = m.clone();
    if let Some(o) = p.as_object_mut() {
        o.remove("token");
    }
    p
}

/// Hosts from ~/.ssh/config (skipping wildcard patterns), for the "Add machine" picker.
pub fn ssh_hosts() -> Vec<String> {
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default();
    let text = std::fs::read_to_string(Path::new(&home).join(".ssh").join("config")).unwrap_or_default();
    parse_ssh_config(&text)
}

pub fn parse_ssh_config(text: &str) -> Vec<String> {
    let mut out = vec![];
    for line in text.lines() {
        let l = line.trim();
        let mut parts = l.split_whitespace();
        if parts.next().is_some_and(|k| k.eq_ignore_ascii_case("host")) {
            for h in parts {
                if !h.contains(['*', '?', '!']) && !out.iter().any(|x| x == h) && check_ssh_target(h).is_ok() {
                    out.push(h.to_string());
                }
            }
        }
    }
    out
}

// ---- probing ---------------------------------------------------------------------------------

/// Linux + macOS: key=value lines. CPU % comes from two samples one second apart.
pub const POSIX_SCRIPT: &str = r#"export LC_ALL=C
echo "os=$(uname -s)"; echo "host=$(hostname)"; echo "arch=$(uname -m)"
if [ "$(uname -s)" = Darwin ]; then
  echo "model=$(sysctl -n machdep.cpu.brand_string)"; echo "cores=$(sysctl -n hw.ncpu)"; echo "pcores=$(sysctl -n hw.physicalcpu)"
  echo "memtotal=$(sysctl -n hw.memsize)"; echo "osname=$(sw_vers -productName) $(sw_vers -productVersion)"; echo "kernel=$(uname -r)"
  echo "cpuline=$(top -l 2 -n 0 -s 1 | grep 'CPU usage' | tail -1)"
  ps=$(sysctl -n hw.pagesize); vm_stat | awk -v ps="$ps" '/Pages active/ {a=$3} /Pages wired/ {w=$4} /occupied by compressor/ {c=$5} END {gsub(/\./,"",a); gsub(/\./,"",w); gsub(/\./,"",c); print "memused=" (a+w+c)*ps}'
  echo "boot=$(sysctl -n kern.boottime | sed 's/^{ sec = \([0-9]*\).*/\1/')"; echo "now=$(date +%s)"
  echo "board=$(sysctl -n hw.model)"
else
  echo "model=$(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2- | sed 's/^ *//')"; echo "cores=$(nproc)"
  echo "pcores=$(grep '^core id' /proc/cpuinfo | sort -u | wc -l)"
  awk '/MemTotal/ {t=$2} /MemAvailable/ {a=$2} END {print "memtotal=" t*1024; print "memused=" (t-a)*1024}' /proc/meminfo
  echo "osname=$(. /etc/os-release 2>/dev/null; echo "$PRETTY_NAME")"; echo "kernel=$(uname -r)"
  a=$(head -1 /proc/stat); sleep 1; b=$(head -1 /proc/stat); echo "stat1=$a"; echo "stat2=$b"
  echo "uptime=$(cut -d' ' -f1 /proc/uptime)"
  t=$(cat /sys/class/thermal/thermal_zone*/temp 2>/dev/null | sort -n | tail -1); [ -n "$t" ] && echo "temp=$t"
  echo "board=$(cat /sys/class/dmi/id/board_name 2>/dev/null)"; echo "vendor=$(cat /sys/class/dmi/id/sys_vendor 2>/dev/null)"
fi
df -kP 2>/dev/null | awk 'NR>1 && $1 ~ /^\/dev\// {print "df=" $6 "|" $2 "|" $3}'
"#;

/// Windows targets (OpenSSH server): one JSON object.
pub const WINDOWS_SCRIPT: &str = "$ErrorActionPreference='SilentlyContinue'; $o=Get-CimInstance Win32_OperatingSystem; $c=@(Get-CimInstance Win32_Processor); @{ os='Windows'; host=$env:COMPUTERNAME; osname=$o.Caption; kernel=$o.Version; model=$c[0].Name; cores=($c | Measure-Object NumberOfLogicalProcessors -Sum).Sum; pcores=($c | Measure-Object NumberOfCores -Sum).Sum; load=($c | Measure-Object LoadPercentage -Average).Average; memtotal=[double]$o.TotalVisibleMemorySize*1024; memused=([double]$o.TotalVisibleMemorySize-[double]$o.FreePhysicalMemory)*1024; uptime=((Get-Date)-$o.LastBootUpTime).TotalSeconds; board=(Get-CimInstance Win32_BaseBoard).Product; vols=@(Get-Volume | Where-Object DriveLetter | ForEach-Object { @{ mount=\"$($_.DriveLetter):\"; size=[double]$_.Size; used=[double]($_.Size-$_.SizeRemaining) } }) } | ConvertTo-Json -Compress -Depth 3";

fn kv(out: &str) -> Vec<(String, String)> {
    out.lines().filter_map(|l| l.split_once('=')).map(|(k, v)| (k.trim().to_string(), v.trim().to_string())).collect()
}
fn get<'a>(kv: &'a [(String, String)], k: &str) -> &'a str {
    kv.iter().find(|(a, _)| a == k).map(|(_, b)| b.as_str()).unwrap_or("")
}

/// CPU busy % from two /proc/stat "cpu ..." lines.
pub fn cpu_from_stat(a: &str, b: &str) -> Option<f64> {
    let nums = |s: &str| -> Vec<f64> { s.split_whitespace().skip(1).filter_map(|x| x.parse().ok()).collect() };
    let (x, y) = (nums(a), nums(b));
    if x.len() < 4 || y.len() < 4 {
        return None;
    }
    let idle = |v: &[f64]| v[3] + v.get(4).copied().unwrap_or(0.0);
    let total = |v: &[f64]| v.iter().sum::<f64>();
    let dt = total(&y) - total(&x);
    (dt > 0.0).then(|| ((1.0 - (idle(&y) - idle(&x)) / dt) * 100.0).clamp(0.0, 100.0))
}

/// "CPU usage: 5.12% user, 3.40% sys, 91.48% idle" -> 8.5
pub fn cpu_from_top(line: &str) -> Option<f64> {
    let idle: f64 = Regex::new(r"([\d.]+)% idle").unwrap().captures(line)?[1].parse().ok()?;
    Some((100.0 - idle).clamp(0.0, 100.0))
}

/// Shape a POSIX probe into {staticInfo, live}.
pub fn from_posix(out: &str) -> Result<Value, String> {
    let k = kv(out);
    let os = get(&k, "os");
    if os.is_empty() {
        return Err("Unexpected reply (not Linux or macOS?)".into());
    }
    let mac = os == "Darwin";
    let mem_total: f64 = get(&k, "memtotal").parse().unwrap_or(0.0);
    let mem_used: f64 = get(&k, "memused").parse().unwrap_or(0.0);
    let load = if mac { cpu_from_top(get(&k, "cpuline")) } else { cpu_from_stat(get(&k, "stat1"), get(&k, "stat2")) };
    let uptime: f64 = if mac { get(&k, "now").parse::<f64>().unwrap_or(0.0) - get(&k, "boot").parse::<f64>().unwrap_or(0.0) } else { get(&k, "uptime").parse().unwrap_or(0.0) };
    let temp = get(&k, "temp").parse::<f64>().ok().map(|t| t / 1000.0);
    let parts: Vec<Value> = k.iter().filter(|(a, _)| a == "df").filter_map(|(_, v)| {
        let f: Vec<&str> = v.split('|').collect();
        let (size, used) = (f.get(1)?.parse::<f64>().ok()? * 1024.0, f.get(2)?.parse::<f64>().ok()? * 1024.0);
        let mount = f[0].to_string();
        // macOS: the sealed system volume at "/" says little; the Data volume is the real disk.
        let mount = if mac && mount == "/System/Volumes/Data" { "Macintosh HD".to_string() } else { mount };
        if size < 1e9 || mount.starts_with("/boot") || mount.starts_with("/snap") || mount.starts_with("/System/Volumes/") || mount.starts_with("/Volumes/Recovery") || (mac && mount == "/") { return None }
        Some(json!({ "fs": mount, "type": "", "mount": mount, "sizeGb": size / 1_073_741_824.0, "usedGb": used / 1_073_741_824.0, "usePct": (used / size * 1000.0).round() / 10.0 }))
    }).collect();
    let cores: u64 = get(&k, "cores").parse().unwrap_or(0);
    let board = [get(&k, "vendor"), get(&k, "board")].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(" ");
    Ok(shape(
        if mac { "darwin" } else { "linux" }, get(&k, "host"), get(&k, "osname"), get(&k, "kernel"), get(&k, "arch"),
        get(&k, "model"), get(&k, "pcores").parse().unwrap_or(cores), cores, mem_total, mem_used, load, temp, uptime, parts, &board,
    ))
}

pub fn from_windows(out: &str) -> Result<Value, String> {
    let v: Value = serde_json::from_str(out.trim().trim_start_matches('\u{feff}')).map_err(|_| "Unexpected reply from the Windows machine".to_string())?;
    let vols = match &v["vols"] { Value::Array(a) => a.clone(), Value::Null => vec![], o => vec![o.clone()] };
    let parts = vols.iter().filter(|p| p["size"].as_f64().unwrap_or(0.0) > 1e9).map(|p| {
        let (size, used) = (p["size"].as_f64().unwrap_or(0.0), p["used"].as_f64().unwrap_or(0.0));
        json!({ "fs": p["mount"], "type": "NTFS", "mount": p["mount"], "sizeGb": size / 1_073_741_824.0, "usedGb": used / 1_073_741_824.0, "usePct": (used / size * 1000.0).round() / 10.0 })
    }).collect();
    let s = |k: &str| v[k].as_str().unwrap_or("").trim().to_string();
    Ok(shape("win32", &s("host"), &s("osname"), &s("kernel"), "x86_64", &s("model"), v["pcores"].as_u64().unwrap_or(0), v["cores"].as_u64().unwrap_or(0),
        v["memtotal"].as_f64().unwrap_or(0.0), v["memused"].as_f64().unwrap_or(0.0), v["load"].as_f64(), None, v["uptime"].as_f64().unwrap_or(0.0), parts, &s("board")))
}

#[allow(clippy::too_many_arguments)]
fn shape(platform: &str, host: &str, osname: &str, kernel: &str, arch: &str, model: &str, pcores: u64, cores: u64, mem_total: f64, mem_used: f64, load: Option<f64>, temp: Option<f64>, uptime: f64, parts: Vec<Value>, board: &str) -> Value {
    let gbs = |b: f64| b / 1_073_741_824.0;
    json!({
        "staticInfo": {
            "os": { "platform": platform, "distro": osname, "release": "", "kernel": kernel, "arch": arch, "hostname": host, "codeName": "" },
            "user": "", "uptimeSec": uptime.max(0.0).round(),
            "cpu": { "brand": if model.is_empty() { "Unknown CPU" } else { model }, "manufacturer": "", "physicalCores": pcores, "logicalCores": cores, "speedGhz": 0, "sockets": 1 },
            "memTotalGb": gbs(mem_total), "memModules": [],
            "board": { "manufacturer": "", "model": board }, "bios": { "vendor": "", "version": "", "date": "" },
            "disks": { "physical": [], "partitions": parts },
            "gpus": [], "displays": [], "interfaces": [], "gateway": null, "battery": null,
        },
        "live": {
            "cpu": { "loadPct": load.map(|l| (l * 10.0).round() / 10.0), "avgLoadPct": load, "cores": [], "speedGhz": 0, "tempC": temp, "tempMaxC": temp },
            "mem": { "totalGb": gbs(mem_total), "usedGb": gbs(mem_used), "availableGb": gbs(mem_total - mem_used), "cachedGb": 0, "swapTotalGb": 0, "swapUsedGb": 0 },
            "net": [], "diskIO": { "readKbSec": 0, "writeKbSec": 0 },
        }
    })
}

/// "user@host:2222" -> ("user@host", Some("2222")); ssh itself doesn't accept host:port.
pub fn split_port(target: &str) -> (&str, Option<&str>) {
    match target.rsplit_once(':') {
        Some((host, port)) if !host.contains(':') && !port.is_empty() && port.chars().all(|c| c.is_ascii_digit()) => (host, Some(port)),
        _ => (target, None),
    }
}

async fn ssh(target: &str, remote_cmd: &str) -> Result<String, String> {
    let (host, port) = split_port(target);
    // BatchMode: never prompt for a password inside the app; keys/agent only.
    let mut args = vec!["-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "StrictHostKeyChecking=accept-new"];
    if let Some(p) = port {
        args.extend(["-p", p]);
    }
    args.extend(["--", host, remote_cmd]);
    run("ssh", &args, Duration::from_secs(20)).await
}

/// Probe one saved machine. Remembers whether an SSH target is Windows to skip the POSIX try next time.
pub async fn probe(dir: &Path, id: &str) -> Result<Value, String> {
    let list = load(dir);
    let m = list.iter().find(|m| m["id"] == id).cloned().ok_or("That machine was removed.")?;
    let data = match m["kind"].as_str() {
        Some("ssh") => {
            let target = check_ssh_target(m["target"].as_str().unwrap_or(""))?;
            if m["os"] != "windows" {
                match ssh(&target, POSIX_SCRIPT).await {
                    Ok(out) if !get(&kv(&out), "os").is_empty() => {
                        if m["os"] != "posix" {
                            remember_os(dir, id, "posix");
                        }
                        from_posix(&out)?
                    }
                    Ok(_) | Err(_) if m["os"] != "posix" => {
                        let encoded = encode_ps(WINDOWS_SCRIPT);
                        let out = ssh(&target, &format!("powershell -NoProfile -EncodedCommand {encoded}")).await.map_err(friendly_ssh)?;
                        remember_os(dir, id, "windows");
                        from_windows(&out)?
                    }
                    Err(e) => return Err(friendly_ssh(e)),
                    Ok(_) => return Err("Unexpected reply from the machine.".into()),
                }
            } else {
                from_windows(&ssh(&target, &format!("powershell -NoProfile -EncodedCommand {}", encode_ps(WINDOWS_SCRIPT))).await.map_err(friendly_ssh)?)?
            }
        }
        Some("agent") => {
            let url = format!("{}/v1/stats", check_agent_url(m["url"].as_str().unwrap_or(""))?);
            let res = reqwest::Client::new().get(url).bearer_auth(m["token"].as_str().unwrap_or("")).timeout(Duration::from_secs(6)).send().await.map_err(|e| if e.is_timeout() || e.is_connect() { "Can't reach the agent. Is it running and is the port open?".to_string() } else { e.to_string() })?;
            if res.status().as_u16() == 401 {
                return Err("The agent refused the pairing code.".into());
            }
            let res = res.error_for_status().map_err(|e| e.to_string())?;
            let stats = res.json::<Value>().await.map_err(|e| e.to_string())?;
            validate_agent_stats(&stats)?;
            stats
        }
        _ => return Err("Unknown machine type.".into()),
    };
    Ok(json!({ "id": id, "ok": true, "at": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0), "staticInfo": data["staticInfo"], "live": data["live"] }))
}

fn validate_agent_stats(stats: &Value) -> Result<(), String> {
    let info = &stats["staticInfo"];
    let valid = info["os"]["platform"].is_string()
        && info["cpu"]["brand"].is_string()
        && info["disks"]["partitions"].as_array().is_some_and(|parts| parts.iter().all(Value::is_object))
        && info["gpus"].as_array().is_some_and(|gpus| gpus.iter().all(Value::is_object))
        && stats["live"]["cpu"].is_object()
        && stats["live"]["mem"].is_object()
        && stats["live"]["net"].as_array().is_some_and(|nets| nets.iter().all(Value::is_object));
    if valid { Ok(()) } else { Err("The agent returned an incomplete or incompatible snapshot.".into()) }
}

fn remember_os(dir: &Path, id: &str, os: &str) {
    let _guard = MACHINE_UPDATES.lock().unwrap_or_else(|e| e.into_inner());
    let mut list = load(dir);
    for m in list.iter_mut() {
        if m["id"] == id {
            m["os"] = json!(os);
        }
    }
    let _ = store(dir, &list);
}

/// PowerShell -EncodedCommand takes UTF-16LE base64: no quoting problems through ssh + cmd.
pub fn encode_ps(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { T[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

fn friendly_ssh(e: String) -> String {
    let l = e.to_lowercase();
    if l.contains("permission denied") {
        "SSH key not accepted. Add your key to the machine (ssh-copy-id) and try again.".into()
    } else if l.contains("could not resolve") {
        "Can't find that host name.".into()
    } else if l.contains("timed out") || l.contains("connection refused") || l.contains("no route") {
        "Can't reach the machine over SSH (is it on, and is SSH enabled?).".into()
    } else if l.contains("could not start ssh") {
        "No ssh program found on this computer.".into()
    } else {
        e.lines().last().unwrap_or("SSH failed").to_string()
    }
}

// ---- agent mode: `syshub --agent [--port N]` ----------------------------------------------------

pub fn agent_token(dir: &Path) -> String {
    let f = dir.join("agent.json");
    if let Some(t) = std::fs::read_to_string(&f).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).and_then(|v| v["token"].as_str().map(String::from)) {
        return t;
    }
    let t = random_hex(16);
    let _ = write_atomic(&f, json!({ "token": t }).to_string().as_bytes());
    t
}

fn same(a: &str, b: &str) -> bool {
    // Constant-time compare so the code can't be guessed byte by byte.
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Headless read-only stats server. Blocks forever.
pub fn run_agent(dir: &Path, port: u16) -> Result<(), String> {
    let token = agent_token(dir);
    let server = tiny_http::Server::http(("0.0.0.0", port)).map_err(|e| format!("Can't listen on port {port}: {e}"))?;
    println!("SysHub agent running on port {port}.");
    println!("Pairing code: {token}");
    println!("On the other computer: Machines > Add machine > SysHub agent > this PC's address:{port} + the code.");
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| e.to_string())?;
    let mut monitor = crate::system::Monitor::new();
    let mut static_cache: Option<(std::time::Instant, Value)> = None;
    for req in server.incoming_requests() {
        let auth = req.headers().iter().find(|h| h.field.equiv("Authorization")).map(|h| h.value.as_str().to_string()).unwrap_or_default();
        let ok = auth.strip_prefix("Bearer ").is_some_and(|t| same(t.trim(), &token));
        let (code, body) = if req.url() != "/v1/stats" {
            (404, json!({ "error": "not found" }))
        } else if !ok {
            (401, json!({ "error": "bad pairing code" }))
        } else {
            if static_cache.as_ref().is_none_or(|(at, _)| at.elapsed() > Duration::from_secs(60)) {
                static_cache = Some((std::time::Instant::now(), rt.block_on(crate::system::static_info())));
            }
            (200, json!({ "staticInfo": static_cache.as_ref().unwrap().1, "live": monitor.live() }))
        };
        let resp = tiny_http::Response::from_string(body.to_string()).with_status_code(code).with_header("Content-Type: application/json".parse::<tiny_http::Header>().unwrap());
        let _ = req.respond(resp);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_targets() {
        for ok in ["pve", "minecraft-vm", "groupc-dev-app", "bakra@192.168.1.151", "root@host:2222"] {
            assert!(check_ssh_target(ok).is_ok(), "{ok}");
        }
        for bad in ["-oProxyCommand=calc", "a b", "host;rm -rf /", "x$(id)", "", "@host"] {
            assert!(check_ssh_target(bad).is_err(), "{bad}");
        }
        assert_eq!(split_port("root@host:2222"), ("root@host", Some("2222")));
        assert_eq!(split_port("pve"), ("pve", None));
        assert_eq!(check_agent_url("192.168.1.50").unwrap(), "http://192.168.1.50:47800");
        assert_eq!(check_agent_url("http://mac.local:9000/").unwrap(), "http://mac.local:9000");
    }

    #[test]
    fn ssh_config_hosts() {
        let cfg = "Host mac\n  HostName 192.168.1.240\nHost pve minecraft-vm\nHost *\n  ForwardAgent no\nhost groupc-*\nHost groupc-dev-app";
        assert_eq!(parse_ssh_config(cfg), vec!["mac", "pve", "minecraft-vm", "groupc-dev-app"]);
    }

    #[test]
    fn missing_cpu_sample_and_incompatible_agent() {
        let mut stats = from_posix("os=Linux\nhost=vm\n").unwrap();
        assert!(stats["live"]["cpu"]["loadPct"].is_null());
        assert!(validate_agent_stats(&stats).is_ok());
        stats["staticInfo"]["disks"]["partitions"] = json!(null);
        assert!(validate_agent_stats(&stats).is_err());
        assert!(validate_agent_stats(&json!({"error": "offline"})).is_err());
    }

    #[test]
    fn linux_probe() {
        let out = "os=Linux\nhost=minecraft\narch=x86_64\nmodel=AMD EPYC 7302\ncores=4\npcores=4\nmemtotal=8589934592\nmemused=4294967296\nosname=Ubuntu 24.04 LTS\nkernel=6.8.0\nstat1=cpu  100 0 100 800 0 0 0 0 0 0\nstat2=cpu  150 0 150 900 0 0 0 0 0 0\nuptime=3600.5\ntemp=54000\nboard=Standard PC\nvendor=QEMU\ndf=/|100000000|50000000\ndf=/boot|500000|1000\n";
        let v = from_posix(out).unwrap();
        assert_eq!(v["live"]["cpu"]["loadPct"], 50.0); // 100 busy of 200 ticks
        assert_eq!(v["live"]["mem"]["usedGb"], 4.0);
        assert_eq!(v["live"]["cpu"]["tempC"], 54.0);
        assert_eq!(v["staticInfo"]["os"]["platform"], "linux");
        assert_eq!(v["staticInfo"]["board"]["model"], "QEMU Standard PC");
        assert_eq!(v["staticInfo"]["disks"]["partitions"].as_array().unwrap().len(), 1); // /boot hidden
        assert_eq!(v["staticInfo"]["disks"]["partitions"][0]["usePct"], 50.0);
    }

    #[test]
    fn mac_probe() {
        let out = "os=Darwin\nhost=Mac-Studio\narch=arm64\nmodel=Apple M5 Max\ncores=18\npcores=18\nmemtotal=137438953472\nmemused=68719476736\nosname=macOS 26.1\nkernel=25.1.0\ncpuline=CPU usage: 5.12% user, 3.40% sys, 91.48% idle\nboot=1764000000\nnow=1764003600\nboard=Mac16,9\ndf=/|2000000000|50000000\ndf=/System/Volumes/Data|2000000000|500000000\ndf=/System/Volumes/VM|2000000000|1000\n";
        let v = from_posix(out).unwrap();
        assert!((v["live"]["cpu"]["loadPct"].as_f64().unwrap() - 8.5).abs() < 0.11);
        assert_eq!(v["staticInfo"]["memTotalGb"], 128.0);
        assert_eq!(v["staticInfo"]["uptimeSec"], 3600.0);
        assert_eq!(v["staticInfo"]["disks"]["partitions"].as_array().unwrap().len(), 1);
        assert_eq!(v["staticInfo"]["disks"]["partitions"][0]["mount"], "Macintosh HD");
        assert_eq!(v["staticInfo"]["disks"]["partitions"][0]["usePct"], 25.0);
    }

    #[test]
    fn windows_probe_and_encoding() {
        let out = r#"{"os":"Windows","host":"GAMING","osname":"Microsoft Windows 11 Pro","kernel":"10.0.26100","model":"Intel i7","cores":16,"pcores":8,"load":12,"memtotal":17179869184,"memused":8589934592,"uptime":7200,"board":"Z790","vols":{"mount":"C:","size":1000000000000,"used":250000000000}}"#;
        let v = from_windows(out).unwrap();
        assert_eq!(v["live"]["cpu"]["loadPct"], 12.0);
        assert_eq!(v["staticInfo"]["disks"]["partitions"][0]["usePct"], 25.0);
        assert_eq!(encode_ps("hi"), "aABpAA=="); // UTF-16LE base64, as PowerShell expects
    }

    #[test]
    fn saving_validates_and_hides_tokens() {
        let d = std::env::temp_dir().join(format!("syshub-m-{}", random_hex(6)));
        assert!(add(&d, &json!({ "kind": "ssh", "target": "-oProxyCommand=x" })).is_err());
        assert!(add(&d, &json!({ "kind": "agent", "url": "10.0.0.5", "token": "short" })).unwrap_err().contains("pairing code"));
        let a = add(&d, &json!({ "kind": "agent", "url": "10.0.0.5", "token": "0123456789abcdef0123456789ABCDEF", "name": "NAS" })).unwrap();
        assert!(a.get("token").is_none());
        let s = add(&d, &json!({ "kind": "ssh", "target": "pve" })).unwrap();
        assert_eq!(s["name"], "pve");
        assert_eq!(load(&d).len(), 2);
        remove(&d, a["id"].as_str().unwrap()).unwrap();
        assert_eq!(load(&d).len(), 1);
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn constant_time_compare() {
        assert!(same("abc", "abc"));
        assert!(!same("abc", "abd"));
        assert!(!same("abc", "ab"));
    }
}

#[cfg(test)]
mod real_machines {
    /// Read-only probe of real hosts. Run: SYSHUB_PROBE=mac,minecraft-vm cargo test --lib real_probe -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn real_probe() {
        for host in std::env::var("SYSHUB_PROBE").unwrap_or_default().split(',').filter(|h| !h.is_empty()) {
            let out = super::ssh(host, super::POSIX_SCRIPT).await.expect("ssh");
            let v = super::from_posix(&out).expect("parse");
            let (s, l) = (&v["staticInfo"], &v["live"]);
            println!("{host}: {} | {} | {} cores | cpu {}% | mem {:.1}/{:.1} GB | temp {} | up {}h | disks {}",
                s["os"]["distro"], s["cpu"]["brand"], s["cpu"]["logicalCores"], l["cpu"]["loadPct"], l["mem"]["usedGb"].as_f64().unwrap(), l["mem"]["totalGb"].as_f64().unwrap(),
                l["cpu"]["tempC"], (s["uptimeSec"].as_f64().unwrap() / 3600.0).round(),
                s["disks"]["partitions"].as_array().unwrap().iter().map(|p| format!("{} {}%", p["mount"].as_str().unwrap(), p["usePct"])).collect::<Vec<_>>().join(", "));
        }
    }
}
