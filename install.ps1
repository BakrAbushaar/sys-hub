# SysHub one-line installer for Windows (PowerShell).
#   irm https://raw.githubusercontent.com/BakrAbushaar/sys-hub/main/install.ps1 | iex
$ErrorActionPreference = 'Stop'

$Repo = 'BakrAbushaar/sys-hub'

Write-Host '==> Detecting latest SysHub release…' -ForegroundColor Magenta
try {
  $Release = Invoke-RestMethod "https://api.github.com/repos/$Repo/releases/latest"
} catch {
  Write-Error 'Could not reach the GitHub API. Is there internet?'
}

# Tauri names the installer SysHub_<version>_x64-setup.exe; older Electron releases used SysHub.Setup.<version>.exe.
$Asset = $Release.assets | Where-Object { $_.name -match '_x64-setup\.exe$' } | Select-Object -First 1
if (-not $Asset) { $Asset = $Release.assets | Where-Object { $_.name -match '\.exe$' -and $_.name -notmatch '\.blockmap$' } | Select-Object -First 1 }
if (-not $Asset) {
  Write-Error "No Windows installer asset found in release $($Release.tag_name). Has the build workflow run yet? (Push a v* tag to trigger it.)"
}

Write-Host "==> Installing SysHub $($Release.tag_name)…" -ForegroundColor Magenta
$Tmp = Join-Path $env:TEMP "syshub-setup-$([guid]::NewGuid().ToString('N').Substring(0,8)).exe"
Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $Tmp -UseBasicParsing

Write-Host '==> Launching the installer (follow the prompts)…' -ForegroundColor Magenta
Start-Process -FilePath $Tmp -Wait
Remove-Item $Tmp -ErrorAction SilentlyContinue

Write-Host '==> Done. Launch SysHub from the Start menu.' -ForegroundColor Green
Write-Host 'Note: builds are unsigned for now — if SmartScreen appears, click "More info" → "Run anyway".' -ForegroundColor DarkGray