//! Health checks (Windows): a quick checkup that needs no admin, disk SMART counters (admin),
//! and the repair tools IT staff reach for, each opened in its own admin console so the user
//! sees exactly what runs. Grading happens in the UI (src/checkup.mjs); this only gathers facts.
use crate::util::powershell;
use serde_json::{json, Value};
use std::time::Duration;

/// Unprivileged facts: problem devices, crashes, hardware/disk errors from the event log,
/// disk health, Defender, pending restart, uptime, internet. Each part fails on its own.
const CHECKUP: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$since = (Get-Date).AddDays(-30)
function Ev($ids, $provider) {
  $f = @{ LogName = 'System'; Id = $ids; StartTime = $since }
  if ($provider) { $f.ProviderName = $provider }
  @(Get-WinEvent -FilterHashtable $f -MaxEvents 50 | ForEach-Object { @{ time = $_.TimeCreated.ToString('o'); id = $_.Id; source = $_.ProviderName; text = (("$($_.Message)" -split "`n")[0]).Trim() } })
}
$os = Get-CimInstance Win32_OperatingSystem
$mp = Get-MpComputerStatus
@{
  devices = @(Get-PnpDevice -PresentOnly | Where-Object { $_.Status -in 'Error','Degraded','Unknown' } | ForEach-Object { @{ name = "$($_.FriendlyName)"; class = "$($_.Class)"; status = "$($_.Status)"; code = $_.ConfigManagerErrorCode } })
  crashes = Ev @(41, 1001, 6008) $null
  whea = Ev @(17, 18, 19, 20, 46, 47) 'Microsoft-Windows-WHEA-Logger'
  diskErrors = @((Ev @(7, 11, 51, 153) $null) | Where-Object { $_.source -match 'disk|stor|nvme|iaStor|ntfs' })
  disks = @(Get-PhysicalDisk | ForEach-Object { @{ number = "$($_.DeviceId)"; name = "$($_.FriendlyName)"; media = "$($_.MediaType)"; bus = "$($_.BusType)"; health = "$($_.HealthStatus)"; status = "$($_.OperationalStatus)"; sizeBytes = [int64]$_.Size } })
  defender = if ($mp) { @{ realtime = [bool]$mp.RealTimeProtectionEnabled; signatureAgeDays = [int]$mp.AntivirusSignatureAge } } else { $null }
  rebootPending = (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') -or (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending')
  uptimeHours = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)
  internet = [bool](Test-Connection -ComputerName 1.1.1.1 -Count 1 -Quiet)
  dns = [bool]([System.Net.Dns]::GetHostAddresses('www.microsoft.com'))
} | ConvertTo-Json -Depth 5 -Compress
"#;

/// SMART-style counters. Windows only hands these out to admins.
pub const SMART: &str = "@(Get-PhysicalDisk | ForEach-Object { $r = $_ | Get-StorageReliabilityCounter; [pscustomobject]@{ number = \"$($_.DeviceId)\"; name = \"$($_.FriendlyName)\"; media = \"$($_.MediaType)\"; bus = \"$($_.BusType)\"; health = \"$($_.HealthStatus)\"; sizeBytes = [int64]$_.Size; tempC = $r.Temperature; tempMaxC = $r.TemperatureMax; wearPct = $r.Wear; powerOnHours = $r.PowerOnHours; startStops = $r.StartStopCycleCount; readErrors = $r.ReadErrorsTotal; readErrorsUncorrected = $r.ReadErrorsUncorrected; writeErrors = $r.WriteErrorsTotal; writeErrorsUncorrected = $r.WriteErrorsUncorrected; readLatencyMaxMs = $r.ReadLatencyMax; writeLatencyMaxMs = $r.WriteLatencyMax } })";

pub async fn checkup() -> Result<Value, String> {
    if !cfg!(windows) {
        return Err("Health checks are Windows-only for now.".into());
    }
    let out = powershell(CHECKUP, Duration::from_secs(90)).await?;
    serde_json::from_str(out.trim_start_matches('\u{feff}').trim()).map_err(|e| format!("Couldn’t read the checkup results: {e}"))
}

/// Repair tools. Fixed command lines only: the UI sends an id, never a command.
/// (id, program, args, elevate)
const TOOLS: &[(&str, &str, &str, bool)] = &[
    ("sfc", "cmd", "/k sfc /scannow", true),
    ("dism", "cmd", "/k DISM /Online /Cleanup-Image /RestoreHealth", true),
    ("chkdsk", "cmd", "/k chkdsk C: /scan", true),
    ("memtest", "mdsched.exe", "", true),
    ("netreset", "cmd", "/k ipconfig /flushdns && netsh winsock reset && netsh int ip reset && echo. && echo Done. Restart the PC to finish.", true),
    ("battery", "cmd", "/k powercfg /batteryreport /output \"%USERPROFILE%\\Desktop\\battery-report.html\" && start \"\" \"%USERPROFILE%\\Desktop\\battery-report.html\"", false),
    ("reliability", "perfmon", "/rel", false),
    ("events", "eventvwr.msc", "", false),
    ("devices", "devmgmt.msc", "", false),
    ("resmon", "resmon", "", false),
];

pub fn tool_launch_script(id: &str) -> Result<String, String> {
    let (_, prog, args, elevate) = TOOLS.iter().find(|t| t.0 == id).ok_or("Unknown tool")?;
    let args = if args.is_empty() { String::new() } else { format!(" -ArgumentList '{}'", args.replace('\'', "''")) };
    Ok(format!("Start-Process '{prog}'{args}{}", if *elevate { " -Verb RunAs" } else { "" }))
}

pub async fn run_tool(id: &str) -> Result<Value, String> {
    if !cfg!(windows) {
        return Err("These tools are Windows-only.".into());
    }
    let script = tool_launch_script(id)?;
    powershell(&script, Duration::from_secs(120)).await.map(|_| json!({ "ok": true })).map_err(|e| {
        if e.to_lowercase().contains("cancel") { "Cancelled: admin permission was not given.".into() } else { e }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tools_are_fixed_commands() {
        assert!(tool_launch_script("rm -rf").is_err());
        assert_eq!(tool_launch_script("sfc").unwrap(), "Start-Process 'cmd' -ArgumentList '/k sfc /scannow' -Verb RunAs");
        assert_eq!(tool_launch_script("devices").unwrap(), "Start-Process 'devmgmt.msc'");
    }
}
