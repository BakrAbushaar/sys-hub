// Power profiles for Fresh Setup (Windows powercfg). No electron imports — unit-testable.
// Before applying, the current plan's GUID is saved so "Revert" can switch back.
const { execFile } = require('child_process')
const fs = require('fs')
const path = require('path')

const SCHEMES = {
  balanced: '381b4222-f694-41f0-9685-ff5bb260df2e',
  high: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'
}

// Each step: what the user sees + the exact powercfg arguments. Shared with the renderer.
const PROFILES = require('./power-profiles.json')

function available() {
  return process.platform === 'win32'
}

function powercfg(args) {
  return new Promise((resolve, reject) => {
    execFile('powercfg', args, { windowsHide: true, timeout: 15000 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || stdout || err.message).trim()))
      else resolve(stdout)
    })
  })
}

// "Power Scheme GUID: 8c5e...  (High performance)" -> {guid, name}
function parseActive(out) {
  const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*\(([^)]*)\)/i.exec(out || '')
  return m ? { guid: m[1].toLowerCase(), name: m[2] } : null
}

const backupFile = (dataDir) => path.join(dataDir, 'power-backup.json')

function readBackup(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(backupFile(dataDir), 'utf8'))
  } catch (_e) {
    return null
  }
}

async function status(dataDir) {
  if (!available()) return { available: false }
  const active = parseActive(await powercfg(['/getactivescheme']))
  return { available: true, active, backup: readBackup(dataDir) }
}

async function apply(dataDir, profileId, { hasBattery = true } = {}) {
  const profile = PROFILES[profileId]
  if (!profile) throw new Error(`Unknown power profile: ${profileId}`)
  if (!available()) throw new Error('Power profiles need Windows for now.')
  // Keep the very first backup so applying twice still reverts to the user's original plan.
  if (!readBackup(dataDir)) {
    const active = parseActive(await powercfg(['/getactivescheme']))
    if (active) {
      fs.mkdirSync(dataDir, { recursive: true })
      fs.writeFileSync(backupFile(dataDir), JSON.stringify({ ...active, savedAt: Date.now() }))
    }
  }
  const results = []
  for (const step of profile.steps) {
    if (step.battery && !hasBattery) {
      results.push({ label: step.label, ok: true, skipped: true, message: 'No battery: skipped' })
      continue
    }
    try {
      await powercfg(step.args)
      results.push({ label: step.label, ok: true })
    } catch (err) {
      results.push({ label: step.label, ok: false, message: err.message })
    }
  }
  return { profile: profileId, results, ...(await status(dataDir)) }
}

async function revert(dataDir) {
  const backup = readBackup(dataDir)
  if (!backup) throw new Error('Nothing to revert: no saved power plan.')
  await powercfg(['/setactive', backup.guid])
  fs.rmSync(backupFile(dataDir), { force: true })
  return status(dataDir)
}

module.exports = { PROFILES, SCHEMES, available, parseActive, status, apply, revert }
