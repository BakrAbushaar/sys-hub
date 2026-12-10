// Health levels: green = healthy, yellow = almost bad (at the warning level),
// red = full / critical. Every chart colours itself through these.
export const LEVEL_COLOR = { ok: 'var(--ok)', warn: 'var(--warn)', bad: 'var(--bad)' }
export const LEVEL_TEXT = { ok: 'Healthy', warn: 'Getting high', bad: 'Critical' }
export const TEMP_LEVELS = { warn: 80, crit: 90 } // °C, CPU

export function level(value, warn, crit) {
  if (!Number.isFinite(value)) return 'ok'
  return value >= crit ? 'bad' : value >= warn ? 'warn' : 'ok'
}

// kind: 'cpu' | 'mem' | 'disk', using the user's yellow/red levels from Settings.
export function levelOf(kind, pct, config) {
  return level(pct, config.thresholds[kind], config.critical?.[kind] ?? 100)
}

export const tempLevel = (c) => level(c, TEMP_LEVELS.warn, TEMP_LEVELS.crit)

function worstLevel(levels) {
  return ['bad', 'warn', 'ok'].find((severity) => levels.includes(severity))
}

export function machineHealth(staticInfo, live, config) {
  const cpu = live?.cpu?.loadPct
  const temp = live?.cpu?.tempC
  const mem = live?.mem
  const memPct = Number.isFinite(mem?.usedGb) && mem.totalGb > 0
    ? mem.usedGb / mem.totalGb * 100 : null
  const parts = (staticInfo?.disks?.partitions || []).filter(p => p.sizeGb > 0 && Number.isFinite(p.usePct))
  const fullest = parts.reduce((best, p) => !best || p.usePct > best.usePct ? p : best, null)
  const cpuLevel = worstLevel([
    Number.isFinite(cpu) && levelOf('cpu', cpu, config),
    Number.isFinite(temp) && tempLevel(temp)
  ])
  const memLevel = Number.isFinite(memPct) ? levelOf('mem', memPct, config) : undefined
  const diskLevel = fullest ? levelOf('disk', fullest.usePct, config) : undefined
  return { cpu, cpuLevel, memPct, memLevel, fullest, diskLevel, worst: worstLevel([cpuLevel, memLevel, diskLevel]) }
}
