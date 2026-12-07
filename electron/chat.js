// AI assistant backend: builds the system prompt, streams chat completions from
// any OpenAI-compatible local endpoint (Ollama, LM Studio, llama.cpp, ...),
// and can test connectivity. No electron imports — unit-testable.

const ACTION_FENCE = 'syshub-action'
const CATALOG = require('./catalog.json')

function buildSystemPrompt({ staticInfo, live, config }) {
  const snapshot = summarize(staticInfo, live, config)
  return [
    'You are the SysHub assistant, built into a desktop app that shows live information about the user\'s computer.',
    '',
    'Your jobs:',
    '1. Answer questions about the system using ONLY the snapshot below. If something is missing from the snapshot, say so instead of guessing.',
    '2. Explain hardware and OS concepts in plain language when asked (the user is learning).',
    '3. When the user wants to change an app setting, propose it with an action block (see below). Never claim a change was already applied — the user must click Apply.',
    '',
    `Action format — output exactly one fenced block like this when proposing a settings change:`,
    '```' + ACTION_FENCE,
    '{"path": "refreshMs", "value": 500}',
    '```',
    'Allowed paths and values:',
    '- refreshMs: integer 500..60000 (how often live stats update)',
    "- tempUnit: 'c' or 'f'",
    '- thresholds.cpu / thresholds.mem / thresholds.disk: number 10..100 (percent at which cards turn warm)',
    '- chat.endpoint: http(s) URL of an OpenAI-compatible server',
    '- chat.model: model name string',
    '',
    'To install apps for the user, propose ONE block like this (the user must click Install):',
    '```' + ACTION_FENCE,
    '{"install": ["Valve.Steam", "Discord.Discord"]}',
    '```',
    `Installable app ids (use only these): ${CATALOG.map((a) => `${a.id} (${a.name})`).join(', ')}`,
    '',
    'Keep answers concise. Use short paragraphs or small lists. No markdown headings.',
    '',
    'CURRENT SYSTEM SNAPSHOT (JSON):',
    JSON.stringify(snapshot, null, 1)
  ].join('\n')
}

// Trim the snapshot down to what an assistant actually needs — keeps prompts small.
function summarize(staticInfo, live, config) {
  if (!staticInfo && !live) return { note: 'No system data available yet.' }
  const s = staticInfo || {}
  const l = live || {}
  return {
    os: s.os,
    user: s.user,
    uptimeSec: s.uptimeSec,
    cpu: s.cpu ? { brand: s.cpu.brand, physicalCores: s.cpu.physicalCores, logicalCores: s.cpu.logicalCores } : undefined,
    memTotalGb: s.memTotalGb,
    gpus: (s.gpus || []).map((g) => ({ model: g.model, memoryGb: g.memoryGb })),
    disks: {
      physical: (s.disks?.physical || []).map((d) => ({ name: d.name, sizeGb: Math.round(d.sizeGb), protocol: d.protocol })),
      partitions: (s.disks?.partitions || []).map((p) => ({ mount: p.mount, sizeGb: Math.round(p.sizeGb), usedPct: p.usePct }))
    },
    live: {
      cpuLoadPct: l.cpu?.loadPct,
      cpuTempC: l.cpu?.tempC,
      memUsedGb: l.mem?.usedGb,
      memAvailableGb: l.mem?.availableGb,
      netPerIface: (l.net || []).map((n) => ({ iface: n.iface, rxKBs: Math.round(n.rxSec / 1024), txKBs: Math.round(n.txSec / 1024) })),
      diskIO: l.diskIO
    },
    appConfig: config ? { refreshMs: config.refreshMs, tempUnit: config.tempUnit, thresholds: config.thresholds } : undefined
  }
}

// Parse one SSE line. Returns the delta text, or null for keepalives/[DONE]/junk.
function parseSseLine(line) {
  const trimmed = line.trim()
  if (!trimmed.startsWith('data:')) return null
  const payload = trimmed.slice(5).trim()
  if (!payload || payload === '[DONE]') return null
  try {
    const obj = JSON.parse(payload)
    const delta = obj.choices?.[0]?.delta?.content ?? obj.choices?.[0]?.message?.content ?? ''
    return delta || null
  } catch (_e) {
    return null
  }
}

async function streamChat({ endpoint, apiKey, model, messages, signal, onDelta }) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(apiKey) },
    redirect: apiKey ? 'error' : 'follow', // a redirect must never carry the key elsewhere
    body: JSON.stringify({ model: model || undefined, messages, stream: true }),
    signal
  })

  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.text()).slice(0, 200)
    } catch (_e) { /* ignore */ }
    throw new Error(`Endpoint returned HTTP ${res.status}. ${detail}`.trim())
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || '' // keep the incomplete trailing line
    for (const line of lines) {
      const delta = parseSseLine(line)
      if (delta && onDelta) onDelta(delta)
    }
  }
  // flush anything left in the buffer (some servers don't send a final newline)
  if (buffer.trim()) {
    const delta = parseSseLine(buffer)
    if (delta && onDelta) onDelta(delta)
  }
}

function authHeaders(apiKey) {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {}
}

// ".../chat/completions" -> ".../models" works for Ollama, LM Studio, OpenRouter, Groq and Gemini.
function modelsUrl(endpoint) {
  const clean = String(endpoint || '').trim().replace(/\/+$/, '')
  if (/\/chat\/completions$/i.test(clean)) return clean.replace(/\/chat\/completions$/i, '/models')
  return `${clean.replace(/\/v1$/i, '')}/v1/models`
}

// Try to reach an OpenAI-compatible server and list its models.
async function testEndpoint(endpoint, apiKey) {
  const clean = String(endpoint || '').trim()
  if (!clean) return { ok: false, error: 'No endpoint URL given.' }
  if (!/^https?:\/\//i.test(clean)) return { ok: false, error: 'URL must start with http:// or https://' }
  try {
    const res = await fetch(modelsUrl(clean), { headers: authHeaders(apiKey), redirect: apiKey ? 'error' : 'follow', signal: AbortSignal.timeout(8000) })
    if (res.ok) {
      const data = await res.json()
      const models = (data.data || data.models || []).map((m) => (m.id || m.name || '').replace(/^models\//, '')).filter(Boolean)
      return { ok: true, models }
    }
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'The server refused the API key. Check it and try again.' }
    return { ok: false, error: `Server replied HTTP ${res.status}.` }
  } catch (err) {
    if (err.name === 'TimeoutError') return { ok: false, error: 'Timed out after 8s. Is the server running?' }
    return { ok: false, error: err.message || 'Connection failed.' }
  }
}

module.exports = { buildSystemPrompt, summarize, parseSseLine, streamChat, testEndpoint, modelsUrl, ACTION_FENCE }