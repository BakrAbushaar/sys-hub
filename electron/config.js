// User-editable app configuration.
// Deliberately free of any `electron` import so it can be unit-tested with plain node.
const fs = require('fs')
const path = require('path')

const DEFAULTS = {
  refreshMs: 2000,                 // live metrics poll interval (500..60000)
  tempUnit: 'c',                   // 'c' | 'f' — display conversion happens in the renderer
  thresholds: { cpu: 85, mem: 90, disk: 90 }, // percent values that turn cards "warm"
  chat: {
    endpoint: '',                  // OpenAI-compatible chat completions URL, e.g. http://127.0.0.1:11434/v1/chat/completions
    model: ''                      // model name (optional for some servers)
  }
}

const FILENAME = 'config.json'

function configPath(dataDir) {
  return path.join(dataDir, FILENAME)
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

// Validate + normalize a patch against the allowlist. Throws on anything invalid
// so mistakes (including ones suggested by the AI assistant) surface to the user.
function sanitizePatch(patch) {
  if (!isPlainObject(patch)) throw new Error('Config patch must be an object')
  const out = {}

  if ('refreshMs' in patch) {
    const v = Number(patch.refreshMs)
    if (!Number.isInteger(v) || v < 500 || v > 60000) {
      throw new Error('refreshMs must be an integer between 500 and 60000')
    }
    out.refreshMs = v
  }

  if ('tempUnit' in patch) {
    const v = String(patch.tempUnit).toLowerCase()
    if (v !== 'c' && v !== 'f') throw new Error("tempUnit must be 'c' or 'f'")
    out.tempUnit = v
  }

  if ('thresholds' in patch) {
    if (!isPlainObject(patch.thresholds)) throw new Error('thresholds must be an object')
    const t = {}
    for (const key of ['cpu', 'mem', 'disk']) {
      if (key in patch.thresholds) {
        const v = Number(patch.thresholds[key])
        if (!Number.isFinite(v) || v < 10 || v > 100) {
          throw new Error(`thresholds.${key} must be a number between 10 and 100`)
        }
        t[key] = Math.round(v)
      }
    }
    if (Object.keys(t).length) out.thresholds = t
  }

  if ('chat' in patch) {
    if (!isPlainObject(patch.chat)) throw new Error('chat must be an object')
    const c = {}
    if ('endpoint' in patch.chat) {
      const v = String(patch.chat.endpoint || '').trim()
      if (v && !/^https?:\/\/\S+$/i.test(v)) {
        throw new Error('chat.endpoint must be empty or an http(s) URL')
      }
      c.endpoint = v
    }
    if ('model' in patch.chat) {
      const v = String(patch.chat.model || '').trim()
      if (v.length > 200) throw new Error('chat.model is too long (max 200 chars)')
      c.model = v
    }
    if (Object.keys(c).length) out.chat = c
  }

  const unknown = Object.keys(patch).filter(
    (k) => !['refreshMs', 'tempUnit', 'thresholds', 'chat'].includes(k)
  )
  if (unknown.length) throw new Error(`Unknown config keys: ${unknown.join(', ')}`)

  return out
}

function deepMerge(base, patch) {
  const out = { ...base }
  for (const [k, v] of Object.entries(patch)) {
    out[k] = isPlainObject(v) && isPlainObject(base[k]) ? deepMerge(base[k], v) : v
  }
  return out
}

function load(dataDir) {
  let stored = {}
  try {
    stored = JSON.parse(fs.readFileSync(configPath(dataDir), 'utf8'))
  } catch (_e) {
    // first run or unreadable file — fall back to defaults
  }
  try {
    return deepMerge(DEFAULTS, sanitizePatch(stored))
  } catch (_e) {
    return { ...DEFAULTS, thresholds: { ...DEFAULTS.thresholds }, chat: { ...DEFAULTS.chat } }
  }
}

function save(dataDir, patch) {
  const clean = sanitizePatch(patch)
  const next = deepMerge(load(dataDir), clean)
  fs.mkdirSync(dataDir, { recursive: true })
  fs.writeFileSync(configPath(dataDir), JSON.stringify(next, null, 2))
  return next
}

module.exports = { DEFAULTS, load, save, sanitizePatch, configPath }