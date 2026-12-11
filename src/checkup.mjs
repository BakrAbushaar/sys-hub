// Turns the raw checkup facts (src-tauri/src/health.rs) into plain-English results.
// level: 'ok' | 'warn' | 'bad'. `fix` names a repair tool (or 'scan') the page offers as a button.

// PowerShell gives {} for an empty list and a bare object for a single item.
export const arr = (x) => (Array.isArray(x) ? x : x && typeof x === 'object' && Object.keys(x).length ? [x] : [])

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const uniqueText = (list) => [...new Set(list.map((e) => e.text).filter(Boolean))]

export function gradeCheckup(raw) {
  const out = []
  const add = (id, title, level, summary, items = [], fix) => out.push({ id, title, level, summary, items, fix })

  const disks = arr(raw.disks)
  const sick = disks.filter((d) => ['Warning', 'Unhealthy'].includes(d.health))
  const missing = !disks.length || disks.some((d) => !['Healthy', 'Warning', 'Unhealthy'].includes(d.health))
  add('disks', 'Drive health', sick.length ? 'bad' : missing ? 'warn' : 'ok',
    sick.length ? `${plural(sick.length, 'drive')} report a problem. Back up now.` : missing ? 'Windows could not report health for every drive.' : `${plural(disks.length, 'drive')} reporting Healthy.`,
    sick.map((d) => `${d.name}: ${d.health} (${d.status})`), sick.length ? 'scan' : undefined)

  const diskErr = arr(raw.diskErrors)
  add('diskErrors', 'Disk errors', diskErr.length ? 'bad' : 'ok',
    diskErr.length ? `Windows logged ${plural(diskErr.length, 'disk error')} in the last 30 days. A drive or its cable may be failing.` : 'No disk errors in the last 30 days.',
    uniqueText(diskErr).slice(0, 5), diskErr.length ? 'scan' : undefined)

  const crashes = arr(raw.crashes)
  const bsod = crashes.filter((e) => e.id === 1001).length
  const sudden = crashes.length - bsod
  add('crashes', 'Crashes and sudden shutdowns', crashes.length >= 3 || bsod ? 'bad' : crashes.length ? 'warn' : 'ok',
    crashes.length
      ? [bsod && `${plural(bsod, 'blue screen')}`, sudden && `${plural(sudden, 'unexpected shutdown')}`].filter(Boolean).join(' and ') + ' in the last 30 days.'
      : 'No crashes in the last 30 days.',
    uniqueText(crashes).slice(0, 5), crashes.length ? 'reliability' : undefined)

  const whea = arr(raw.whea)
  add('whea', 'Hardware errors', whea.length ? 'bad' : 'ok',
    whea.length ? `${plural(whea.length, 'hardware error')} reported by the CPU, memory or PCIe. Test the RAM, and undo any overclock.` : 'The CPU, memory and PCIe report no errors.',
    uniqueText(whea).slice(0, 5), whea.length ? 'memtest' : undefined)

  // Device Manager code 22 = disabled on purpose, not a fault.
  const devices = arr(raw.devices).filter((d) => d.code !== 22)
  add('devices', 'Devices and drivers', devices.length ? 'warn' : 'ok',
    devices.length ? `${plural(devices.length, 'device')} not working properly (often a missing driver).` : 'Every device has a working driver.',
    devices.map((d) => `${d.name || 'Unknown device'}${d.code ? ` (code ${d.code})` : ''}`), devices.length ? 'devices' : undefined)

  const def = raw.defender
  if (!def) add('defender', 'Virus protection', 'warn', 'Couldn’t read Windows Security. Another antivirus may be in charge.')
  else if (!def.realtime) add('defender', 'Virus protection', 'bad', 'Real-time protection is OFF.')
  else if (def.signatureAgeDays > 7) add('defender', 'Virus protection', 'warn', `Virus definitions are ${def.signatureAgeDays} days old. Run Windows Update.`)
  else add('defender', 'Virus protection', 'ok', 'Real-time protection is on and up to date.')

  if (raw.rebootPending) add('updates', 'Updates', 'warn', 'Restart to finish installing updates.')
  else if (raw.uptimeHours > 24 * 14) add('updates', 'Updates', 'warn', `Not restarted in ${Math.floor(raw.uptimeHours / 24)} days. A restart often fixes slowness.`)
  else add('updates', 'Updates', 'ok', 'No restart needed.')

  if (!raw.internet && !raw.dns) add('network', 'Internet', 'bad', 'No internet connection.', [], 'netreset')
  else if (!raw.dns) add('network', 'Internet', 'warn', 'Connected, but website names don’t resolve (DNS problem).', [], 'netreset')
  else if (!raw.internet) add('network', 'Internet', 'warn', 'DNS resolved a name. The ping check received no reply.')
  else add('network', 'Internet', 'ok', 'Connected.')

  const rank = { bad: 0, warn: 1, ok: 2 }
  return out.sort((a, b) => rank[a.level] - rank[b.level])
}

// Surface-scan map cells (see worker.rs): count each kind.
export function mapStats(map = '') {
  const s = { fast: 0, ok: 0, slow: 0, weak: 0, bad: 0, left: 0 }
  const key = { 0: 'fast', 1: 'ok', 2: 'slow', 3: 'weak', x: 'bad', '.': 'left' }
  for (const c of map) s[key[c] || 'left']++
  return s
}

/// One-line verdict for a finished scan.
export function scanVerdict(st) {
  const s = mapStats(st.map)
  if (s.bad) return { level: 'bad', text: `${plural(st.errors || s.bad, 'unreadable spot')} found. Back up important files and check the drive and its connection.` }
  if (!st.map?.length || s.left) return { level: 'warn', text: 'The scan has incomplete results.' }
  if (s.weak > 3) return { level: 'warn', text: `${plural(s.weak, 'very slow area')}. Often an early sign of wear on hard drives. Keep backups current.` }
  return { level: 'ok', text: st.mode === 'full' ? 'Full scan completed without read errors.' : 'The sampled areas read back without errors.' }
}
