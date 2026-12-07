// Disk setup (Windows Storage cmdlets). No electron imports — unit-testable.
// Reading is unprivileged. Changes run in ONE elevated PowerShell (UAC prompt) built from
// validated values only; destructive setup re-checks inside that script that the disk is empty.
const { execFile } = require('child_process')
const fs = require('fs')
const os = require('os')
const crypto = require('crypto')
const path = require('path')

function available() {
  return process.platform === 'win32'
}

function ps(command, timeout = 60000) {
  return new Promise((resolve, reject) => {
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split('\n')[0]))
      else resolve(stdout)
    })
  })
}

const LIST_CMD = [
  '$ErrorActionPreference = "SilentlyContinue";',
  '@{',
  ' disks = @(Get-Disk | Select-Object Number,FriendlyName,Size,@{n="PartitionStyle";e={"$($_.PartitionStyle)"}},@{n="HealthStatus";e={"$($_.HealthStatus)"}},@{n="BusType";e={"$($_.BusType)"}},IsBoot,IsSystem,IsOffline,IsReadOnly,NumberOfPartitions);',
  ' parts = @(Get-Partition | Select-Object DiskNumber,PartitionNumber,@{n="DriveLetter";e={if($_.DriveLetter){"$($_.DriveLetter)"}else{""}}},Size,@{n="Type";e={"$($_.Type)"}});',
  ' vols = @(Get-Volume | Where-Object DriveLetter | Select-Object @{n="DriveLetter";e={"$($_.DriveLetter)"}},FileSystemLabel,FileSystem,@{n="DriveType";e={"$($_.DriveType)"}},@{n="HealthStatus";e={"$($_.HealthStatus)"}},Size,SizeRemaining)',
  '} | ConvertTo-Json -Depth 4 -Compress'
].join(' ')

// Shape PowerShell's output into disks -> partitions (with their volume).
function shape(raw) {
  const data = JSON.parse(raw.replace(/^﻿/, ''))
  const arr = (x) => (Array.isArray(x) ? x : x ? [x] : [])
  const vols = new Map(arr(data.vols).map((v) => [v.DriveLetter, v]))
  return arr(data.disks)
    .sort((a, b) => a.Number - b.Number)
    .map((d) => ({
      number: d.Number,
      name: (d.FriendlyName || `Disk ${d.Number}`).trim(),
      sizeGb: (d.Size || 0) / 1e9,
      style: d.PartitionStyle || '',
      health: d.HealthStatus || '',
      bus: d.BusType || '',
      system: !!(d.IsBoot || d.IsSystem),
      offline: !!d.IsOffline,
      readOnly: !!d.IsReadOnly,
      empty: d.PartitionStyle === 'RAW' && !d.NumberOfPartitions,
      partitions: arr(data.parts)
        .filter((p) => p.DiskNumber === d.Number)
        .sort((a, b) => a.PartitionNumber - b.PartitionNumber)
        .map((p) => {
          const v = p.DriveLetter ? vols.get(p.DriveLetter) : null
          return {
            number: p.PartitionNumber,
            letter: p.DriveLetter || '',
            type: p.Type || '',
            sizeGb: (p.Size || 0) / 1e9,
            label: v?.FileSystemLabel || '',
            fs: v?.FileSystem || '',
            usedPct: v && v.Size ? Math.round(((v.Size - v.SizeRemaining) / v.Size) * 100) : null
          }
        })
    }))
}

async function list() {
  if (!available()) return { available: false, disks: [] }
  return { available: true, disks: shape(await ps(LIST_CMD)) }
}

// ---- validation (trust boundary: values come from the renderer) ----
const LETTER = /^[A-Z]$/
const LABEL = /^[A-Za-z0-9 _.\-]{0,32}$/
function checkLetter(l, what = 'Drive letter') {
  const v = String(l || '').toUpperCase()
  if (!LETTER.test(v)) throw new Error(`${what} must be a single letter A–Z`)
  return v
}
function checkLabel(label) {
  const v = String(label ?? '').trim()
  if (!LABEL.test(v)) throw new Error('Name can use letters, numbers, spaces, _ . - (max 32)')
  return v
}

// Scripts for each action. Inputs are already validated, so they can't contain quotes.
function renameScript(letter, label) {
  return `Set-Volume -DriveLetter ${checkLetter(letter)} -NewFileSystemLabel '${checkLabel(label)}'`
}
function letterScript(from, to) {
  const f = checkLetter(from, 'Current letter')
  const t = checkLetter(to, 'New letter')
  if (f === 'C') throw new Error('The Windows drive (C:) keeps its letter.')
  if (f === t) throw new Error('Pick a different letter.')
  return `if (Get-Volume -DriveLetter ${t} -ErrorAction SilentlyContinue) { throw 'Letter ${t}: is already in use' }; Get-Partition -DriveLetter ${f} | Set-Partition -NewDriveLetter ${t}`
}
function onlineScript(number) {
  const n = checkDiskNumber(number)
  return `Set-Disk -Number ${n} -IsOffline $false; Set-Disk -Number ${n} -IsReadOnly $false`
}
function setupScript(number, label) {
  const n = checkDiskNumber(number)
  const l = checkLabel(label) || 'New Volume'
  // Re-checked inside the elevated script, right before anything is written.
  return [
    `$d = Get-Disk -Number ${n}`,
    `if ("$($d.PartitionStyle)" -ne 'RAW' -or $d.NumberOfPartitions -gt 0 -or $d.IsBoot -or $d.IsSystem) { throw 'Disk ${n} is not empty, so it was left untouched.' }`,
    // USB/SD sticks can hold data without a partition table and still look RAW.
    `if ("$($d.BusType)" -in 'USB','SD','MMC') { throw 'USB and SD drives are not set up here. Use Disk Management.' }`,
    `Initialize-Disk -Number ${n} -PartitionStyle GPT -PassThru | New-Partition -UseMaximumSize -AssignDriveLetter | Format-Volume -FileSystem NTFS -NewFileSystemLabel '${l}' -Confirm:$false | Out-Null`
  ].join('; ')
}
// Plain digits only: Number('') is 0, which would silently mean "disk 0".
function checkDiskNumber(number) {
  if (!/^\d{1,2}$/.test(String(number))) throw new Error('Invalid disk number')
  const n = Number(number)
  if (n > 64) throw new Error('Invalid disk number')
  return n
}

// Run one script as admin and read its result from a temp file (elevated output can't be piped back).
function runElevated(body, { elevate = true } = {}) {
  if (!available()) return Promise.reject(new Error('Disk setup is Windows-only for now.'))
  const id = `syshub-disk-${crypto.randomBytes(12).toString('hex')}` // unguessable
  const script = path.join(os.tmpdir(), `${id}.ps1`)
  const out = path.join(os.tmpdir(), `${id}.json`)
  fs.rmSync(out, { force: true }) // a stale result must never look like success
  fs.writeFileSync(script, [
    "$ErrorActionPreference = 'Stop'",
    `try { ${body}; @{ ok = $true } | ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath '${out}' }`,
    `catch { @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath '${out}' }`
  ].join('\r\n'), { encoding: 'utf8', flag: 'wx' })
  const launch = `Start-Process powershell${elevate ? ' -Verb RunAs' : ''} -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','"${script}"'`
  return ps(launch, 10 * 60 * 1000)
    .then(() => {
      let r
      try { r = JSON.parse(fs.readFileSync(out, 'utf8').replace(/^﻿/, '')) } catch { throw new Error('The admin step didn’t report back. Nothing may have changed.') }
      if (!r.ok) throw new Error(r.error || 'The change failed.')
      return { ok: true }
    }, (err) => {
      throw new Error(/cancel/i.test(err.message) ? 'Cancelled: admin permission was not given.' : err.message)
    })
    .finally(() => {
      fs.rm(script, { force: true }, () => {})
      fs.rm(out, { force: true }, () => {})
    })
}

module.exports = {
  available, list, shape, runElevated,
  renameScript, letterScript, onlineScript, setupScript,
  rename: (letter, label) => runElevated(renameScript(letter, label)),
  changeLetter: (from, to) => runElevated(letterScript(from, to)),
  bringOnline: (n) => runElevated(onlineScript(n)),
  setupNewDisk: (n, label) => runElevated(setupScript(n, label))
}
