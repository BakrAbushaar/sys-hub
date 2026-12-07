// Local AI via Ollama: is it running, which models are there, download one with progress.
// No electron imports — unit-testable.
const OLLAMA = 'http://127.0.0.1:11434'
const CHAT_ENDPOINT = `${OLLAMA}/v1/chat/completions`

// Only models SysHub recommends can be downloaded from the UI (sizes checked on registry.ollama.ai).
const MODELS = [
  { tag: 'qwen3:0.6b', sizeGb: 0.52 },
  { tag: 'qwen3:1.7b', sizeGb: 1.36 },
  { tag: 'qwen3:4b', sizeGb: 2.5 },
  { tag: 'qwen3:8b', sizeGb: 5.23 }
]
const TAGS = new Set(MODELS.map((m) => m.tag))

async function status() {
  try {
    const res = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(3000) })
    if (!res.ok) return { running: false, models: [] }
    const data = await res.json()
    return { running: true, models: (data.models || []).map((m) => m.name) }
  } catch (_e) {
    return { running: false, models: [] }
  }
}

// One NDJSON line from /api/pull -> {status, pct|null}
function parsePullLine(line) {
  try {
    const o = JSON.parse(line)
    if (o.error) return { error: o.error }
    const pct = o.total ? Math.floor((o.completed || 0) / o.total * 100) : null
    return { status: o.status || '', pct }
  } catch (_e) {
    return null
  }
}

async function pull(tag, onProgress, signal) {
  if (!TAGS.has(tag)) throw new Error(`SysHub only downloads its recommended models (${[...TAGS].join(', ')}).`)
  const res = await fetch(`${OLLAMA}/api/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: tag, stream: true }),
    signal
  }).catch(() => { throw new Error('Ollama isn’t running. Install it (or open it), then try again.') })
  if (!res.ok) throw new Error(`Ollama replied HTTP ${res.status}`)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const line of lines) {
      const p = line.trim() && parsePullLine(line)
      if (p?.error) throw new Error(p.error)
      if (p) onProgress?.(p)
    }
  }
  return { ok: true, endpoint: CHAT_ENDPOINT, model: tag }
}

module.exports = { MODELS, OLLAMA, CHAT_ENDPOINT, status, pull, parsePullLine }
