// User-editable app configuration.
// Deliberately free of any `electron` import so it can be unit-tested with plain node.
const fs = require('fs')
const path = require('path')
const CATALOG_IDS = new Set(require('./catalog.json').map((a) => a.id))

const ACCENTS = ['blue', 'violet', 'pink', 'graphite'] // no green/yellow/red: those mean health

const DEFAULTS = {
  refreshMs: 2000,                 // live metrics poll interval (500..60000)
  tempUnit: 'c',                   // 'c' | 'f' — display conversion happens in the renderer
  thresholds: { cpu: 85, mem: 90, disk: 90 }, // percent where things turn yellow (almost bad)
  critical: { cpu: 95, mem: 97, disk: 95 },    // percent where things turn red (full / critical)
  ui: { theme: 'system', accent: 'blue', density: 'comfortable' },
  personal: { name: '', apps: [], power: '', applyUi: true }, // "Personal Setup" saved preferences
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

  for (const group of ['thresholds', 'critical']) {
    if (!(group in patch)) continue
    if (!isPlainObject(patch[group])) throw new Error(`${group} must be an object`)
    const t = {}
    for (const key of ['cpu', 'mem', 'disk']) {
      if (key in patch[group]) {
        const v = Number(patch[group][key])
        if (!Number.isFinite(v) || v < 10 || v > 100) {
          throw new Error(`${group}.${key} must be a number between 10 and 100`)
        }
        t[key] = Math.round(v)
      }
    }
    if (Object.keys(t).length) out[group] = t
  }
  if ('ui' in patch) {
    if (!isPlainObject(patch.ui)) throw new Error('ui must be an object')
    const u = {}
    if ('theme' in patch.ui) {
      if (!['system', 'light', 'dark'].includes(patch.ui.theme)) throw new Error("ui.theme must be 'system', 'light' or 'dark'")
      u.theme = patch.ui.theme
    }
    if ('accent' in patch.ui) {
      if (!ACCENTS.includes(patch.ui.accent)) throw new Error(`ui.accent must be one of ${ACCENTS.join(', ')}`)
      u.accent = patch.ui.accent
    }
    if ('density' in patch.ui) {
      if (!['comfortable', 'compact'].includes(patch.ui.density)) throw new Error("ui.density must be 'comfortable' or 'compact'")
      u.density = patch.ui.density
    }
    if (Object.keys(u).length) out.ui = u
  }

  if ('personal' in patch) {
    if (!isPlainObject(patch.personal)) throw new Error('personal must be an object')
    const p = {}
    if ('name' in patch.personal) {
      const v = String(patch.personal.name || '').trim()
      if (v.length > 60) throw new Error('personal.name is too long (max 60 chars)')
      p.name = v
    }
    if ('apps' in patch.personal) {
      if (!Array.isArray(patch.personal.apps)) throw new Error('personal.apps must be a list')
      const bad = patch.personal.apps.filter((id) => !CATALOG_IDS.has(id))
      if (bad.length) throw new Error(`personal.apps has unknown apps: ${bad.join(', ')}`)
      p.apps = [...new Set(patch.personal.apps)]
    }
    if ('power' in patch.personal) {
      if (!['', 'gaming', 'work'].includes(patch.personal.power)) throw new Error("personal.power must be '', 'gaming' or 'work'")
      p.power = patch.personal.power
    }
    if ('applyUi' in patch.personal) p.applyUi = !!patch.personal.applyUi
    if (Object.keys(p).length) out.personal = p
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
    (k) => !['refreshMs', 'tempUnit', 'thresholds', 'critical', 'ui', 'personal', 'chat'].includes(k)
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
    return JSON.parse(JSON.stringify(DEFAULTS))
  }
}

function save(dataDir, patch) {
  const clean = sanitizePatch(patch)
  const next = deepMerge(load(dataDir), clean)
  // Checked on the merged result (not in sanitizePatch) so load() can never reject a saved file over it.
  for (const key of ['cpu', 'mem', 'disk']) {
    if (next.critical[key] < next.thresholds[key]) throw new Error(`Red level for ${key} must be at or above the yellow level`)
  }
  fs.mkdirSync(dataDir, { recursive: true })
  fs.writeFileSync(configPath(dataDir), JSON.stringify(next, null, 2))
  return next
}

module.exports = { DEFAULTS, ACCENTS, load, save, sanitizePatch, configPath }