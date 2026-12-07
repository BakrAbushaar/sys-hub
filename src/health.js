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
