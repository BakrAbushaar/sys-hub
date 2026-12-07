// Power profiles for Fresh Setup (Windows powercfg). No electron imports — unit-testable.
// Before changing anything, the active plan AND the original value of every setting
// we touch are saved, so "Revert" puts the PC back exactly as it was.
const { execFile } = require('child_process')
const fs = require('fs')
const path = require('path')

const SCHEMES = {
  balanced: '381b4222-f694-41f0-9685-ff5bb260df2e',
  high: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'
}

// Steps are either {activate: true} or one setting {sub, setting, power: 'ac'|'dc', value}.
// Shared with the renderer, which shows the labels.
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

// "Current AC Power Setting Index: 0x00003840" -> 14400 (null when the setting doesn't exist here)
function parseIndex(out, power) {
  const m = new RegExp(`Current ${power} Power Setting Index:\\s*0x([0-9a-f]+)`, 'i').exec(out || '')
  return m ? parseInt(m[1], 16) : null
}

const setArgs = (scheme, s, value) => [`/set${s.power}valueindex`, scheme, s.sub, s.setting, String(value)]
const keyOf = (scheme, s) => `${scheme}|${s.sub}|${s.setting}|${s.power}`

const backupFile = (dataDir) => path.join(dataDir, 'power-backup.json')

function readBackup(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(backupFile(dataDir), 'utf8'))
  } catch (_e) {
    return null
  }
}

// Write to a temp file then rename, so a crash mid-write can't leave a truncated backup.
function writeBackup(dataDir, backup) {
  fs.mkdirSync(dataDir, { recursive: true })
  const tmp = backupFile(dataDir) + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(backup, null, 1))
  fs.renameSync(tmp, backupFile(dataDir))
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

  // The first backup keeps the user's original plan; later applies only add settings not saved yet.
  let backup = readBackup(dataDir)
  if (!backup) {
    const active = parseActive(await powercfg(['/getactivescheme']))
    if (!active) throw new Error('Could not read the current power plan, so nothing was changed.')
    backup = { ...active, values: {}, savedAt: Date.now() }
  }
  backup.values ||= {} // backups from v0.1.1 only stored the plan

  const results = []
  for (const step of profile.steps) {
    if (step.battery && !hasBattery) {
      results.push({ label: step.label, ok: true, skipped: true, message: 'No battery: skipped' })
      continue
    }
    try {
      if (step.activate) {
        await powercfg(['/setactive', profile.scheme])
      } else {
        const key = keyOf(profile.scheme, step)
        if (!(key in backup.values)) {
          const original = parseIndex(await powercfg(['/query', profile.scheme, step.sub, step.setting]), step.power)
          if (original === null) throw new Error('This setting isn’t available on this PC.')
          backup.values[key] = original
          writeBackup(dataDir, backup) // saved before the change, never after
        }
        await powercfg(setArgs(profile.scheme, step, step.value))
      }
      results.push({ label: step.label, ok: true })
    } catch (err) {
      results.push({ label: step.label, ok: false, message: err.message })
    }
  }
  writeBackup(dataDir, backup)
  await powercfg(['/setactive', profile.scheme]).catch(() => {}) // re-apply so changed values take effect
  return { profile: profileId, results, ...(await status(dataDir)) }
}

async function revert(dataDir) {
  const backup = readBackup(dataDir)
  if (!backup) throw new Error('Nothing to revert: no saved power settings.')
  const failed = []
  for (const [key, value] of Object.entries(backup.values || {})) {
    const [scheme, sub, setting, power] = key.split('|')
    try {
      await powercfg(setArgs(scheme, { sub, setting, power }, value))
    } catch (err) {
      failed.push(`${setting} (${power}): ${err.message}`)
    }
  }
  await powercfg(['/setactive', backup.guid])
  // Keep the backup if anything failed so the user can retry.
  if (failed.length) throw new Error(`Some settings couldn't be restored: ${failed.join('; ')}`)
  fs.rmSync(backupFile(dataDir), { force: true })
  return status(dataDir)
}

module.exports = { PROFILES, SCHEMES, available, parseActive, parseIndex, setArgs, status, apply, revert }
