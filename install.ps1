# Dashboard one-line installer for Windows (PowerShell).
#   irm https://raw.githubusercontent.com/BakrAbushaar/sys-hub/main/install.ps1 | iex
$ErrorActionPreference = 'Stop'

$Repo = 'BakrAbushaar/sys-hub'

Write-Host '==> Detecting latest Dashboard release...' -ForegroundColor Magenta
try {
  $Release = Invoke-RestMethod "https://api.github.com/repos/$Repo/releases/latest"
} catch {
  Write-Error 'Could not reach the GitHub API. Is there internet?'
}

# Older Electron releases used SysHub.Setup.<version>.exe.
$Asset = $Release.assets | Where-Object { $_.name -match '_x64-setup\.exe$' } | Select-Object -First 1
if (-not $Asset) { $Asset = $Release.assets | Where-Object { $_.name -match '^SysHub\.Setup\.[0-9.]+\.exe$' } | Select-Object -First 1 }
if (-not $Asset) {
  Write-Error "No Windows installer asset found in release $($Release.tag_name). Has the build workflow run yet? (Push a v* tag to trigger it.)"
}

$Product = if ($Asset.name -like 'Dashboard*') { 'Dashboard' } else { 'SysHub' }
Write-Host "==> Installing $Product $($Release.tag_name)..." -ForegroundColor Magenta
$Tmp = Join-Path $env:TEMP "syshub-setup-$([guid]::NewGuid().ToString('N').Substring(0,8)).exe"
try {
  Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $Tmp -UseBasicParsing
  Write-Host '==> Launching the installer (follow the prompts)...' -ForegroundColor Magenta
  $Installer = Start-Process -FilePath $Tmp -Wait -PassThru
  if ($Installer.ExitCode -ne 0) {
    throw "Installer exited with code $($Installer.ExitCode)."
  }
} finally {
  Remove-Item -LiteralPath $Tmp -ErrorAction SilentlyContinue
}

Write-Host "==> Done. Launch $Product from the Start menu." -ForegroundColor Green
