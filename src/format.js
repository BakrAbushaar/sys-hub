// Display formatting helpers shared across sections.

export function fmtBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = bytes
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

export function fmtRate(bytesPerSec) {
  if (!Number.isFinite(bytesPerSec)) return '—'
  return `${fmtBytes(bytesPerSec)}/s`
}

export function fmtGb(gbValue) {
  if (!Number.isFinite(gbValue) || gbValue <= 0) return '—'
  if (gbValue >= 1024) return `${(gbValue / 1024).toFixed(2)} TB`
  return `${gbValue >= 100 ? Math.round(gbValue) : gbValue.toFixed(1)} GB`
}

export function fmtPct(n) {
  if (!Number.isFinite(n)) return '—'
  return `${Math.round(n)}%`
}

export function toTemp(celsius, unit) {
  if (!Number.isFinite(celsius)) return null
  return unit === 'f' ? celsius * 1.8 + 32 : celsius
}

export function fmtTemp(celsius, unit) {
  const t = toTemp(celsius, unit)
  if (t === null) return '—'
  return `${Math.round(t)}°${(unit || 'c').toUpperCase()}`
}

export function fmtUptime(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '—'
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

export function fmtGhz(ghz) {
  if (!Number.isFinite(ghz) || ghz <= 0) return '—'
  return `${ghz.toFixed(2)} GHz`
}