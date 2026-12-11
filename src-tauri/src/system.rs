//! System information: live metrics from the `sysinfo` crate (all OSes), plus hardware details
//! read once per OS (CIM on Windows, system_profiler on macOS, /sys on Linux).
//! Output shapes match the old Electron backend exactly, so the UI is unchanged.
use crate::util::{gb, round1, round2};
use serde_json::{json, Value};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::{Components, Disks, Networks, ProcessesToUpdate, System, Users};

pub struct Monitor {
    sys: System,
    nets: Networks,
    disks: Disks,
    comps: Components,
    last: Instant,
    avg_load: Option<f64>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn platform() -> &'static str {
    match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        other => other,
    }
}

impl Monitor {
    pub fn new() -> Self {
        let mut sys = System::new();
        sys.refresh_cpu_all();
        sys.refresh_memory();
        Self {
            sys,
            nets: Networks::new_with_refreshed_list(),
            disks: Disks::new_with_refreshed_list(),
            comps: Components::new_with_refreshed_list(),
            last: Instant::now(),
            avg_load: None,
        }
    }

    /// Fast-changing numbers, pushed to the UI on a timer.
    pub fn live(&mut self) -> Value {
        let secs = self.last.elapsed().as_secs_f64().max(0.2);
        self.last = Instant::now();
        self.sys.refresh_cpu_all();
        self.sys.refresh_memory();
        self.nets.refresh(true);
        self.disks.refresh(true);
        self.comps.refresh(false);

        let load = self.sys.global_cpu_usage() as f64;
        let avg = match self.avg_load { Some(a) => a * 0.9 + load * 0.1, None => load }; // smoothed
        self.avg_load = Some(avg);
        let cpus = self.sys.cpus();
        let freq = if cpus.is_empty() { 0.0 } else { cpus.iter().map(|c| c.frequency() as f64).sum::<f64>() / cpus.len() as f64 / 1000.0 };

        // CPU temperature: the package/die sensor when named, else the hottest.
        let temps: Vec<(String, f32)> = self.comps.list().iter().filter_map(|c| c.temperature().map(|t| (c.label().to_lowercase(), t))).filter(|(_, t)| *t > 0.0 && *t < 150.0).collect();
        let cpu_temp = temps.iter().find(|(l, _)| ["package", "tctl", "tdie", "cpu", "coretemp", "k10temp"].iter().any(|k| l.contains(k))).map(|(_, t)| *t as f64);
        let max_temp = temps.iter().map(|(_, t)| *t as f64).fold(None, |m: Option<f64>, t| Some(m.map_or(t, |m| m.max(t))));

        let total = self.sys.total_memory();
        let used = self.sys.used_memory();
        let available = self.sys.available_memory();
        let cached = available.saturating_sub(self.sys.free_memory());

        let (read, written) = self.disks.list().iter().fold((0u64, 0u64), |(r, w), d| {
            let u = d.usage();
            (r + u.read_bytes, w + u.written_bytes)
        });

        json!({
            "ts": now_ms(),
            "cpu": {
                "loadPct": round1(load),
                "avgLoadPct": round1(avg),
                "cores": cpus.iter().enumerate().map(|(i, c)| json!({ "core": i, "loadPct": round1(c.cpu_usage() as f64) })).collect::<Vec<_>>(),
                "speedGhz": round2(freq),
                "tempC": cpu_temp.or(max_temp).map(round1),
                "tempMaxC": max_temp.map(round1),
            },
            "mem": {
                "totalGb": round2(gb(total)),
                "usedGb": round2(gb(used)),
                "availableGb": round2(gb(available)),
                "cachedGb": round2(gb(cached)),
                "swapTotalGb": round2(gb(self.sys.total_swap())),
                "swapUsedGb": round2(gb(self.sys.used_swap())),
            },
            "net": self.nets.list().iter().map(|(name, n)| json!({
                "iface": name,
                "rxSec": (n.received() as f64 / secs).round() as u64,
                "txSec": (n.transmitted() as f64 / secs).round() as u64,
            })).collect::<Vec<_>>(),
            "diskIO": { "readKbSec": round1(read as f64 / 1024.0 / secs), "writeKbSec": round1(written as f64 / 1024.0 / secs) },
        })
    }

    /// Top processes by CPU (heavier; on demand).
    pub fn processes(&mut self, n: usize) -> Value {
        // CPU % needs two samples; the first call after start takes a short second one.
        if self.sys.processes().is_empty() {
            self.sys.refresh_processes(ProcessesToUpdate::All, true);
            std::thread::sleep(Duration::from_millis(300));
        }
        self.sys.refresh_processes(ProcessesToUpdate::All, true);
        let cores = self.sys.cpus().len().max(1) as f64;
        let mut list: Vec<_> = self.sys.processes().values().collect();
        list.sort_by(|a, b| b.cpu_usage().partial_cmp(&a.cpu_usage()).unwrap_or(std::cmp::Ordering::Equal));
        Value::Array(list.into_iter().take(n).map(|p| json!({
            "pid": p.pid().as_u32(),
            "name": p.name().to_string_lossy(),
            "cpuPct": round1(p.cpu_usage() as f64 / cores),
            "memMb": p.memory() / 1_048_576,
        })).collect())
    }
}

/// Slow-changing facts. `extras` (GPUs, RAM sticks, board, displays...) cost a second or two,
/// so the caller caches the result.
pub async fn static_info() -> Value {
    let mut sys = System::new();
    sys.refresh_cpu_all();
    sys.refresh_memory();
    let cpus = sys.cpus();
    let brand = cpus.first().map(|c| c.brand().trim().to_string()).filter(|b| !b.is_empty()).unwrap_or_else(|| "Unknown CPU".into());
    let vendor = cpus.first().map(|c| c.vendor_id().to_string()).unwrap_or_default();
    let base_mhz = cpus.first().map(|c| c.frequency()).unwrap_or(0);
    let user = Users::new_with_refreshed_list().list().iter().map(|u| u.name().to_string()).find(|n| std::env::var("USERNAME").or_else(|_| std::env::var("USER")).map(|me| me.eq_ignore_ascii_case(n)).unwrap_or(false)).or_else(|| std::env::var("USERNAME").or_else(|_| std::env::var("USER")).ok()).unwrap_or_default();

    let disks = Disks::new_with_refreshed_list();
    let partitions: Vec<Value> = disks.list().iter().filter(|d| keep_mount(&d.mount_point().to_string_lossy(), d.total_space())).map(|d| {
        let raw = d.mount_point().to_string_lossy().trim_end_matches('\\').to_string();
        // macOS: the sealed system volume at "/" says little; the Data volume is the real disk.
        let mount = if raw == "/System/Volumes/Data" { "Macintosh HD".to_string() } else { raw };
        let total = d.total_space();
        let used = total.saturating_sub(d.available_space());
        json!({
            "fs": mount, "type": d.file_system().to_string_lossy(), "mount": mount,
            "sizeGb": gb(total), "usedGb": gb(used),
            "usePct": if total > 0 { (used as f64 / total as f64 * 1000.0).round() / 10.0 } else { 0.0 },
        })
    }).collect();

    let nets = Networks::new_with_refreshed_list();
    let interfaces: Vec<Value> = nets.list().iter().map(|(name, n)| {
        let ip4 = n.ip_networks().iter().find(|ip| ip.addr.is_ipv4()).map(|ip| ip.addr.to_string()).unwrap_or_default();
        let ip6 = n.ip_networks().iter().find(|ip| ip.addr.is_ipv6()).map(|ip| ip.addr.to_string()).unwrap_or_default();
        let lname = name.to_lowercase();
        json!({
            "iface": name, "ip4": ip4, "ip6": ip6, "mac": n.mac_address().to_string(),
            "internal": lname.starts_with("lo") || lname.contains("loopback"),
            "wireless": lname.contains("wi-fi") || lname.contains("wlan") || lname.contains("wireless") || lname.starts_with("wl") || lname == "en0" && cfg!(target_os = "macos"),
        })
    }).filter(|i| !i["internal"].as_bool().unwrap_or(false)).collect();

    let x = extras().await;
    json!({
        "ts": now_ms(),
        "os": {
            "platform": platform(),
            "distro": x["distro"].as_str().map(String::from).or_else(System::long_os_version).unwrap_or_default(),
            "release": System::os_version().unwrap_or_default(),
            "kernel": System::kernel_version().unwrap_or_default(),
            "arch": System::cpu_arch(),
            "hostname": System::host_name().unwrap_or_default(),
            "codeName": "",
        },
        "user": user,
        "uptimeSec": System::uptime(),
        "cpu": {
            "brand": brand,
            "manufacturer": vendor,
            "physicalCores": System::physical_core_count().unwrap_or(cpus.len()),
            "logicalCores": cpus.len(),
            "speedGhz": round2(base_mhz as f64 / 1000.0),
            "sockets": 1,
        },
        "memTotalGb": gb(sys.total_memory()),
        "memModules": x["memModules"],
        "board": x["board"],
        "bios": x["bios"],
        "disks": { "physical": x["physical"], "partitions": partitions },
        "gpus": x["gpus"],
        "displays": x["displays"],
        "interfaces": interfaces,
        "gateway": x["gateway"],
        "battery": x["battery"],
    })
}

/// Skip pseudo and system-internal mounts so storage shows what a person thinks of as their drives.
fn keep_mount(mount: &str, total: u64) -> bool {
    if total < 1_000_000_000 {
        return false;
    }
    if cfg!(target_os = "macos") && mount == "/" {
        return false; // shown as "Macintosh HD" via its Data volume instead
    }
    mount == "/System/Volumes/Data" || !["/System/Volumes/", "/private/var/vm", "/Volumes/Recovery", "/boot", "/snap/", "/run", "/dev", "/sys", "/proc", "/var/lib/docker"].iter().any(|p| mount.starts_with(p))
}

fn empty_extras() -> Value {
    json!({ "distro": null, "memModules": [], "board": { "manufacturer": "", "model": "" }, "bios": { "vendor": "", "version": "", "date": "" },
            "physical": [], "gpus": [], "displays": [], "gateway": null, "battery": null })
}

#[cfg(windows)]
async fn extras() -> Value {
    // One PowerShell call for everything sysinfo doesn't cover.
    const PS: &str = r#"$ErrorActionPreference='SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem
$gw = Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1
# AdapterRAM is a 32-bit value (caps at 4 GB); the driver's registry entry has the real VRAM size.
$vram = @(Get-ItemProperty 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' | ForEach-Object { @{ desc=$_.DriverDesc; bytes=[double]$_.'HardwareInformation.qwMemorySize' } })
@{
 distro = $os.Caption
 gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object { $n = $_.Name; $q = ($vram | Where-Object { $_.desc -eq $n } | Select-Object -First 1).bytes; @{ model=$n; vendor=$_.AdapterCompatibility; ram=$(if ($q -gt 0) { $q } else { [double]$_.AdapterRAM }); driver=$_.DriverVersion; w=$_.CurrentHorizontalResolution; h=$_.CurrentVerticalResolution; hz=$_.CurrentRefreshRate } })
 mem = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object { @{ size=[double]$_.Capacity; type=$_.SMBIOSMemoryType; speed=$_.ConfiguredClockSpeed; maker=$_.Manufacturer; part=$_.PartNumber } })
 board = Get-CimInstance Win32_BaseBoard | Select-Object Manufacturer,Product
 bios = Get-CimInstance Win32_BIOS | Select-Object Manufacturer,SMBIOSBIOSVersion,@{n='date';e={ if($_.ReleaseDate){ $_.ReleaseDate.ToString('yyyy-MM-dd') } }}
 disks = @(Get-PhysicalDisk | ForEach-Object { @{ name=$_.FriendlyName; size=[double]$_.Size; media="$($_.MediaType)"; bus="$($_.BusType)" } })
 gateway = if ($gw) { @{ iface=$gw.InterfaceAlias; address=$gw.NextHop } } else { $null }
 battery = @(Get-CimInstance Win32_Battery | ForEach-Object { @{ percent=$_.EstimatedChargeRemaining; status=$_.BatteryStatus } })
} | ConvertTo-Json -Depth 4 -Compress"#;
    let Ok(out) = crate::util::powershell(PS, Duration::from_secs(30)).await else { return empty_extras() };
    let Ok(v) = serde_json::from_str::<Value>(out.trim_start_matches('\u{feff}')) else { return empty_extras() };
    windows_extras(&v)
}

/// Shape the raw CIM JSON (split out so it is unit-testable on any OS).
pub fn windows_extras(v: &Value) -> Value {
    let arr = |x: &Value| -> Vec<Value> { match x { Value::Array(a) => a.clone(), Value::Null => vec![], o => vec![o.clone()] } };
    let s = |x: &Value| x.as_str().unwrap_or("").trim().to_string();
    let mem_type = |t: i64| match t { 20 => "DDR", 21 => "DDR2", 24 => "DDR3", 26 => "DDR4", 34 => "DDR5", 35 => "LPDDR5", _ => "" };
    let gpus = arr(&v["gpus"]);
    let batteries = arr(&v["battery"]);
    json!({
        "distro": v["distro"],
        "gpus": gpus.iter().map(|g| json!({ "model": s(&g["model"]), "vendor": s(&g["vendor"]), "memoryGb": g["ram"].as_f64().unwrap_or(0.0) / 1_073_741_824.0, "driver": s(&g["driver"]) })).collect::<Vec<_>>(),
        "displays": gpus.iter().filter(|g| g["w"].as_f64().unwrap_or(0.0) > 0.0).enumerate().map(|(i, g)| json!({ "vendor": "", "model": s(&g["model"]), "main": i == 0, "width": g["w"], "height": g["h"], "scale": 1, "refreshHz": g["hz"] })).collect::<Vec<_>>(),
        "memModules": arr(&v["mem"]).iter().filter(|m| m["size"].as_f64().unwrap_or(0.0) > 0.0).map(|m| json!({ "sizeGb": m["size"].as_f64().unwrap_or(0.0) / 1_073_741_824.0, "type": mem_type(m["type"].as_i64().unwrap_or(0)), "clockMhz": m["speed"].as_i64().unwrap_or(0), "manufacturer": s(&m["maker"]), "partNum": s(&m["part"]) })).collect::<Vec<_>>(),
        "board": { "manufacturer": s(&v["board"]["Manufacturer"]), "model": s(&v["board"]["Product"]) },
        "bios": { "vendor": s(&v["bios"]["Manufacturer"]), "version": s(&v["bios"]["SMBIOSBIOSVersion"]), "date": s(&v["bios"]["date"]) },
        "physical": arr(&v["disks"]).iter().map(|d| json!({ "name": s(&d["name"]), "device": "", "sizeGb": d["size"].as_f64().unwrap_or(0.0) / 1_073_741_824.0, "type": s(&d["media"]), "protocol": s(&d["bus"]) })).collect::<Vec<_>>(),
        "gateway": if v["gateway"].is_object() { json!({ "iface": s(&v["gateway"]["iface"]), "address": s(&v["gateway"]["address"]) }) } else { Value::Null },
        "battery": batteries.first().map(|b| json!({ "hasBattery": true, "percent": b["percent"], "isCharging": b["status"].as_i64() == Some(2) })).unwrap_or(Value::Null),
    })
}

#[cfg(target_os = "macos")]
async fn extras() -> Value {
    let Ok(out) = crate::util::run("system_profiler", &["-json", "SPDisplaysDataType", "SPMemoryDataType", "SPHardwareDataType", "SPNVMeDataType", "SPPowerDataType"], Duration::from_secs(30)).await else { return empty_extras() };
    let Ok(v) = serde_json::from_str::<Value>(&out) else { return empty_extras() };
    mac_extras(&v)
}

/// "128 GB" / "2 TB" -> GB
fn size_gb(s: &str) -> f64 {
    let mut it = s.split_whitespace();
    let n: f64 = it.next().and_then(|x| x.replace(',', ".").parse().ok()).unwrap_or(0.0);
    match it.next().unwrap_or("").to_uppercase().as_str() { "TB" => n * 1000.0, "MB" => n / 1000.0, _ => n }
}

pub fn mac_extras(v: &Value) -> Value {
    let s = |x: &Value| x.as_str().unwrap_or("").trim().to_string();
    let hw = &v["SPHardwareDataType"][0];
    let mut gpus = vec![];
    let mut displays = vec![];
    for g in v["SPDisplaysDataType"].as_array().into_iter().flatten() {
        gpus.push(json!({ "model": s(&g["sppci_model"]), "vendor": s(&g["spdisplays_vendor"]).replace("sppci_vendor_", ""), "memoryGb": 0, "driver": "" }));
        for d in g["spdisplays_ndrvs"].as_array().into_iter().flatten() {
            // "_spdisplays_resolution": "2560 x 1440 @ 60.00Hz"
            let res = s(&d["_spdisplays_resolution"]);
            let nums: Vec<f64> = res.split(|c: char| !c.is_ascii_digit() && c != '.').filter_map(|x| x.parse().ok()).collect();
            displays.push(json!({ "vendor": "", "model": s(&d["_name"]), "main": s(&d["spdisplays_main"]) == "spdisplays_yes", "width": nums.first().copied().unwrap_or(0.0), "height": nums.get(1).copied().unwrap_or(0.0), "scale": 1, "refreshHz": nums.get(2).map(|x| x.round()).unwrap_or(0.0) }));
        }
    }
    let mem = &v["SPMemoryDataType"][0];
    let modules = if mem["_items"].is_array() {
        mem["_items"].as_array().unwrap().iter().filter(|m| s(&m["dimm_size"]) != "empty").map(|m| json!({ "sizeGb": size_gb(&s(&m["dimm_size"])), "type": s(&m["dimm_type"]), "clockMhz": s(&m["dimm_speed"]).split_whitespace().next().and_then(|x| x.parse::<i64>().ok()).unwrap_or(0), "manufacturer": s(&m["dimm_manufacturer"]), "partNum": s(&m["dimm_part_number"]) })).collect::<Vec<_>>()
    } else if mem.is_object() {
        // Apple Silicon: unified memory reported as one entry.
        vec![json!({ "sizeGb": size_gb(&s(&mem["SPMemoryDataType"])), "type": s(&mem["dimm_type"]), "clockMhz": 0, "manufacturer": s(&mem["dimm_manufacturer"]), "partNum": "" })]
    } else { vec![] };
    let physical: Vec<Value> = v["SPNVMeDataType"].as_array().into_iter().flatten().flat_map(|c| c["_items"].as_array().cloned().unwrap_or_default()).map(|d| json!({ "name": s(&d["_name"]), "device": s(&d["bsd_name"]), "sizeGb": d["size_in_bytes"].as_f64().unwrap_or(0.0) / 1_073_741_824.0, "type": "SSD", "protocol": "NVMe" })).collect();
    let power = v["SPPowerDataType"].as_array().cloned().unwrap_or_default();
    let batt = power.iter().find(|p| p["sppower_battery_charge_info"].is_object());
    let board_model = [s(&hw["machine_name"]), s(&hw["machine_model"])].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ");
    json!({
        "distro": null,
        "gpus": gpus, "displays": displays, "memModules": modules, "physical": physical,
        "board": { "manufacturer": "Apple", "model": board_model },
        "bios": { "vendor": "Apple", "version": s(&hw["boot_rom_version"]), "date": "" },
        "gateway": null,
        "battery": batt.map(|b| json!({ "hasBattery": true, "percent": b["sppower_battery_charge_info"]["sppower_battery_state_of_charge"], "isCharging": s(&b["sppower_battery_charge_info"]["sppower_battery_is_charging"]) == "TRUE" })).unwrap_or(Value::Null),
    })
}

#[cfg(target_os = "linux")]
async fn extras() -> Value {
    let read = |p: &str| std::fs::read_to_string(p).map(|s| s.trim().to_string()).unwrap_or_default();
    let mut x = empty_extras();
    x["board"] = json!({ "manufacturer": read("/sys/class/dmi/id/board_vendor"), "model": read("/sys/class/dmi/id/board_name") });
    x["bios"] = json!({ "vendor": read("/sys/class/dmi/id/bios_vendor"), "version": read("/sys/class/dmi/id/bios_version"), "date": read("/sys/class/dmi/id/bios_date") });
    // Physical disks from /sys/block (skip loop/ram/zram devices).
    let mut physical = vec![];
    if let Ok(rd) = std::fs::read_dir("/sys/block") {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if ["loop", "ram", "zram", "dm-", "sr"].iter().any(|p| name.starts_with(p)) { continue; }
            let base = format!("/sys/block/{name}");
            let sectors: f64 = read(&format!("{base}/size")).parse().unwrap_or(0.0);
            let rotational = read(&format!("{base}/queue/rotational")) == "1";
            physical.push(json!({ "name": read(&format!("{base}/device/model")), "device": format!("/dev/{name}"), "sizeGb": sectors * 512.0 / 1_073_741_824.0, "type": if rotational { "HDD" } else { "SSD" }, "protocol": if name.starts_with("nvme") { "NVMe" } else { "" } }));
        }
    }
    x["physical"] = Value::Array(physical);
    // GPUs from lspci when available.
    if let Ok(out) = crate::util::run("lspci", &[], Duration::from_secs(5)).await {
        x["gpus"] = Value::Array(out.lines().filter(|l| l.contains("VGA") || l.contains("3D controller")).map(|l| {
            let model = l.splitn(2, ": ").nth(1).unwrap_or(l).to_string();
            json!({ "model": model, "vendor": model.split_whitespace().next().unwrap_or(""), "memoryGb": 0, "driver": "" })
        }).collect());
    }
    if let Ok(cap) = std::fs::read_to_string("/sys/class/power_supply/BAT0/capacity") {
        x["battery"] = json!({ "hasBattery": true, "percent": cap.trim().parse::<i64>().unwrap_or(0), "isCharging": read("/sys/class/power_supply/BAT0/status") == "Charging" });
    }
    x
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
async fn extras() -> Value {
    empty_extras()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_cim_shapes() {
        let raw = json!({
            "distro": "Microsoft Windows 11 Pro",
            "gpus": [{ "model": "NVIDIA GeForce RTX 4070", "vendor": "NVIDIA", "ram": 4293918720.0, "driver": "32.0", "w": 2560, "h": 1440, "hz": 165 }],
            "mem": { "size": 34359738368.0, "type": 26, "speed": 3600, "maker": "Mushkin", "part": "MRX4U360 " },
            "board": { "Manufacturer": "ASUS", "Product": "ROG STRIX B550-F" },
            "bios": { "Manufacturer": "AMI", "SMBIOSBIOSVersion": "3002", "date": "2023-02-22" },
            "disks": [{ "name": "WD_BLACK", "size": 2e12, "media": "SSD", "bus": "NVMe" }],
            "gateway": null, "battery": []
        });
        let x = windows_extras(&raw);
        assert_eq!(x["memModules"][0]["type"], "DDR4"); // single object, not array, still works
        assert_eq!(x["memModules"][0]["partNum"], "MRX4U360");
        assert_eq!(x["displays"][0]["refreshHz"], 165);
        assert_eq!(x["board"]["model"], "ROG STRIX B550-F");
        assert!(x["battery"].is_null());
        assert!(x["gateway"].is_null());
    }

    #[test]
    fn mac_profiler_shapes() {
        let raw = json!({
            "SPHardwareDataType": [{ "machine_name": "Mac Studio", "machine_model": "Mac16,9", "boot_rom_version": "13822" }],
            "SPMemoryDataType": [{ "SPMemoryDataType": "128 GB", "dimm_type": "LPDDR5", "dimm_manufacturer": "Hynix" }],
            "SPDisplaysDataType": [{ "sppci_model": "Apple M5 Max", "spdisplays_vendor": "sppci_vendor_Apple", "spdisplays_ndrvs": [{ "_name": "Studio Display", "_spdisplays_resolution": "5120 x 2880 @ 60.00Hz", "spdisplays_main": "spdisplays_yes" }] }],
            "SPNVMeDataType": [{ "_items": [{ "_name": "APPLE SSD", "bsd_name": "disk0", "size_in_bytes": 2e12 }] }],
            "SPPowerDataType": []
        });
        let x = mac_extras(&raw);
        assert_eq!(x["memModules"][0]["sizeGb"], 128.0);
        assert_eq!(x["displays"][0]["width"], 5120.0);
        assert_eq!(x["displays"][0]["refreshHz"], 60.0);
        assert_eq!(x["board"]["model"], "Mac Studio · Mac16,9");
        assert_eq!(x["gpus"][0]["vendor"], "Apple");
    }

    #[test]
    fn hides_system_mounts() {
        assert!(keep_mount("C:\\", 2_000_000_000_000));
        // macOS shows the Data volume as "Macintosh HD" instead of the sealed system volume at "/".
        assert_eq!(keep_mount("/", 500_000_000_000), !cfg!(target_os = "macos"));
        assert!(keep_mount("/System/Volumes/Data", 500_000_000_000));
        assert!(!keep_mount("/System/Volumes/VM", 500_000_000_000));
        assert!(!keep_mount("/boot/efi", 500_000_000));
    }

    #[test]
    fn live_snapshot_has_ui_shape() {
        let mut m = Monitor::new();
        std::thread::sleep(Duration::from_millis(300));
        let l = m.live();
        let load = l["cpu"]["loadPct"].as_f64().unwrap();
        assert!((0.0..=100.0).contains(&load));
        assert!(l["mem"]["totalGb"].as_f64().unwrap() > 0.0);
        assert!(l["net"].is_array());
        assert!(l["diskIO"]["readKbSec"].is_number());
    }
}

#[cfg(test)]
mod real_hardware {
    /// Prints what this machine reports. Run: cargo test --lib real_static -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn real_static() {
        let v = super::static_info().await;
        println!("{}", serde_json::to_string_pretty(&v).unwrap());
        assert!(v["cpu"]["brand"].as_str().unwrap() != "Unknown CPU");
    }
}
