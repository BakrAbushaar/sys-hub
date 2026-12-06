// AI assistant backend: builds the system prompt, streams chat completions from
// any OpenAI-compatible local endpoint (Ollama, LM Studio, llama.cpp, ...),
// and can test connectivity. No electron imports — unit-testable.

const ACTION_FENCE = 'syshub-action'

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

async function streamChat({ endpoint, model, messages, signal, onDelta }) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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

// Try to reach an OpenAI-compatible server and list its models.
async function testEndpoint(endpoint) {
  const clean = String(endpoint || '').trim()
  if (!clean) return { ok: false, error: 'No endpoint URL given.' }
  if (!/^https?:\/\//i.test(clean)) return { ok: false, error: 'URL must start with http:// or https://' }

  // Derive the server base from whatever suffix the user pasted.
  const base = clean
    .replace(/\/v1\/chat\/completions\/?$/i, '')
    .replace(/\/chat\/completions\/?$/i, '')
    .replace(/\/+$/, '')

  try {
    const res = await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(5000) })
    if (res.ok) {
      const data = await res.json()
      const models = (data.data || []).map((m) => m.id).filter(Boolean)
      return { ok: true, models }
    }
    // Ollama's native API doesn't serve /v1/models on old versions — try /api/tags.
    if (/localhost|127\.0\.0\.1/.test(base)) {
      const res2 = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(5000) })
      if (res2.ok) {
        const data2 = await res2.json()
        const models = (data2.models || []).map((m) => m.name).filter(Boolean)
        return { ok: true, models }
      }
    }
    return { ok: false, error: `Server replied HTTP ${res.status}.` }
  } catch (err) {
    if (err.name === 'TimeoutError') return { ok: false, error: 'Timed out after 5s — is the server running?' }
    return { ok: false, error: err.message || 'Connection failed.' }
  }
}

module.exports = { buildSystemPrompt, summarize, parseSseLine, streamChat, testEndpoint, ACTION_FENCE }