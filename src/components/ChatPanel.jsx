// The AI assistant slide-over panel. Talks to a local OpenAI-compatible
// endpoint through the Electron main process (never directly from the page),
// streams replies token-by-token, and turns `syshub-action` blocks in replies
// into "Apply" chips so settings changes always need an explicit click.

import React, { useEffect, useRef, useState } from 'react'

const isElectron = typeof window !== 'undefined' && !!window.sysHub

const ALLOWED_PATHS = new Set([
  'refreshMs',
  'tempUnit',
  'thresholds.cpu',
  'thresholds.mem',
  'thresholds.disk',
  'chat.endpoint',
  'chat.model'
])

function nestedPatch(path, value) {
  const parts = path.split('.')
  let patch = value
  for (let i = parts.length - 1; i >= 0; i--) {
    patch = { [parts[i]]: patch }
  }
  return patch
}

// Split assistant text into prose segments and syshub-action blocks.
function parseSegments(content) {
  const segments = []
  const re = /```syshub-action\s*\n?([\s\S]*?)```/g
  let last = 0
  let m
  while ((m = re.exec(content)) !== null) {
    if (m.index > last) segments.push({ type: 'text', text: content.slice(last, m.index) })
    let action = null
    try {
      action = JSON.parse(m[1].trim())
    } catch (_e) { /* show as raw */ }
    segments.push(action ? { type: 'action', action } : { type: 'text', text: m[0] })
    last = m.index + m[0].length
  }
  if (last < content.length) segments.push({ type: 'text', text: content.slice(last) })
  return segments
}

export default function ChatPanel({ config, setConfig, onClose }) {
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(!config?.chat?.endpoint)
  const [draftEndpoint, setDraftEndpoint] = useState(config?.chat?.endpoint || '')
  const [draftModel, setDraftModel] = useState(config?.chat?.model || '')
  const [testResult, setTestResult] = useState(null)
  const [applied, setApplied] = useState({}) // actionKey -> 'ok' | error message

  const currentIdRef = useRef(null)
  const listRef = useRef(null)
  const inputRef = useRef(null)

  // Subscribe to stream events once.
  useEffect(() => {
    if (!isElectron) return
    const unChunk = window.sysHub.onChatChunk(({ id, text }) => {
      if (id !== currentIdRef.current) return
      setMessages((msgs) => {
        const next = [...msgs]
        const last = next[next.length - 1]
        if (last && last.role === 'assistant' && last.id === id) {
          next[next.length - 1] = { ...last, content: last.content + text }
        }
        return next
      })
    })
    const unDone = window.sysHub.onChatDone(({ id }) => {
      if (id !== currentIdRef.current) return
      setStreaming(false)
      currentIdRef.current = null
    })
    const unErr = window.sysHub.onChatError(({ id, message }) => {
      if (id !== currentIdRef.current) return
      setMessages((msgs) => {
        const next = [...msgs]
        const last = next[next.length - 1]
        if (last && last.role === 'assistant' && last.id === id) {
          next[next.length - 1] = { ...last, content: `⚠️ ${message}`, error: true }
        }
        return next
      })
      setStreaming(false)
      currentIdRef.current = null
    })
    return () => { unChunk(); unDone(); unErr() }
  }, [])

  // Keep the view pinned to the newest message.
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, streaming])

  useEffect(() => { inputRef.current?.focus() }, [])

  async function send() {
    const text = input.trim()
    if (!text || streaming) return
    setInput('')

    const history = messages
      .filter((m) => !m.error)
      .map(({ role, content }) => ({ role, content }))

    if (!isElectron) {
      // Preview mode: canned reply so the UI is demonstrable without a backend.
      const id = `mock-${Date.now()}`
      setMessages((m) => [...m, { role: 'user', content: text }, { role: 'assistant', content: '', id }])
      setStreaming(true)
      let i = 0
      const reply = 'I’m running in browser preview mode with demo data. In the installed app I talk to a local AI model of your choice (Ollama, LM Studio, or any OpenAI-compatible server) and can see live stats about your machine. Add an endpoint in the ⚙ settings above to enable me.'
      const t = setInterval(() => {
        i += 7
        setMessages((msgs) => {
          const next = [...msgs]
          const last = next[next.length - 1]
          if (last && last.id === id) next[next.length - 1] = { ...last, content: reply.slice(0, i) }
          return next
        })
        if (i >= reply.length) {
          clearInterval(t)
          setStreaming(false)
        }
      }, 24)
      return
    }

    const id = `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    currentIdRef.current = id
    setMessages((m) => [...m, { role: 'user', content: text }, { role: 'assistant', content: '', id }])
    setStreaming(true)
    try {
      await window.sysHub.startChat(id, [...history, { role: 'user', content: text }])
    } catch (err) {
      setMessages((msgs) => {
        const next = [...msgs]
        const last = next[next.length - 1]
        if (last && last.id === id) next[next.length - 1] = { ...last, content: `⚠️ ${err.message}`, error: true }
        return next
      })
      setStreaming(false)
      currentIdRef.current = null
    }
  }

  function stop() {
    if (isElectron && currentIdRef.current) window.sysHub.stopChat(currentIdRef.current)
    setStreaming(false)
  }

  async function saveSettings() {
    setTestResult(null)
    try {
      await setConfig({ chat: { endpoint: draftEndpoint.trim(), model: draftModel.trim() } })
      if (draftEndpoint.trim()) {
        setTestResult({ pending: true })
        const res = await window.sysHub.testEndpoint(draftEndpoint.trim())
        setTestResult(res)
      } else {
        setTestResult({ ok: true, models: [], cleared: true })
      }
    } catch (err) {
      setTestResult({ ok: false, error: err.message })
    }
  }

  async function applyAction(key, action) {
    if (!action || typeof action !== 'object') return
    const { path, value } = action
    if (!path || !ALLOWED_PATHS.has(path)) return
    try {
      await setConfig(nestedPatch(path, value))
      setApplied((a) => ({ ...a, [key]: 'ok' }))
    } catch (err) {
      setApplied((a) => ({ ...a, [key]: err.message }))
    }
  }

  const endpointSet = !!config?.chat?.endpoint

  return (
    <div className="chat-panel">
      <header className="chat-head">
        <div>
          <h2>✦ Assistant</h2>
          <p className="muted small">
            {endpointSet ? `Connected to ${shorten(config.chat.endpoint)}` : 'No AI endpoint configured yet'}
          </p>
        </div>
        <div className="chat-head-btns">
          <button className={`icon-btn ${settingsOpen ? 'icon-btn-on' : ''}`} onClick={() => setSettingsOpen((v) => !v)} title="Assistant settings">⚙</button>
          <button className="icon-btn" onClick={onClose} title="Close">✕</button>
        </div>
      </header>

      {settingsOpen && (
        <div className="chat-settings">
          <label>
            Endpoint URL (OpenAI-compatible)
            <input
              type="text"
              placeholder="http://127.0.0.1:11434/v1/chat/completions"
              value={draftEndpoint}
              onChange={(e) => setDraftEndpoint(e.target.value)}
              spellCheck={false}
            />
          </label>
          <label>
            Model (optional for some servers)
            <input
              type="text"
              placeholder="e.g. qwen2.5:14b / leave blank to use server default"
              value={draftModel}
              onChange={(e) => setDraftModel(e.target.value)}
              spellCheck={false}
            />
          </label>
          <div className="chat-settings-row">
            <button className="btn btn-accent btn-small" onClick={saveSettings}>Save & test</button>
            {testResult?.pending && <span className="muted small">Testing…</span>}
            {testResult && !testResult.pending && testResult.ok && (
              <span className="ok small">
                ✓ Connected{testResult.cleared ? '' : ` — ${testResult.models.length} model(s)`}
                {!testResult.cleared && testResult.models.length > 0 && (
                  <span className="muted"> ({testResult.models.slice(0, 3).join(', ')}…)</span>
                )}
              </span>
            )}
            {testResult && !testResult.pending && !testResult.ok && <span className="err small">✗ {testResult.error}</span>}
          </div>
          {!endpointSet && (
            <p className="muted tiny">
              Works with Ollama (<code>http://127.0.0.1:11434/v1/chat/completions</code>), LM Studio (<code>http://127.0.0.1:1234/v1/chat/completions</code>) or any OpenAI-compatible server on your network.
            </p>
          )}
        </div>
      )}

      <div className="chat-list" ref={listRef}>
        {messages.length === 0 && (
          <div className="chat-empty">
            <p>Ask about your machine — “why is RAM so full?”, “what does my GPU do?”</p>
            <p className="muted small">The assistant can also propose settings changes; nothing applies until you click Apply.</p>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg msg-${m.role} ${m.error ? 'msg-error' : ''}`}>
            {m.role === 'assistant'
              ? parseSegments(m.content).map((seg, j) =>
                  seg.type === 'text' ? (
                    <p key={j} className="msg-text">{seg.text}</p>
                  ) : (
                    <ActionChip
                      key={j}
                      action={seg.action}
                      state={applied[`${i}-${j}`]}
                      onApply={() => applyAction(`${i}-${j}`, seg.action)}
                    />
                  )
                )
              : <p className="msg-text">{m.content}</p>}
          </div>
        ))}
        {streaming && <div className="msg msg-assistant"><span className="typing">●●●</span></div>}
      </div>

      <footer className="chat-input-row">
        <textarea
          ref={inputRef}
          rows={1}
          placeholder={endpointSet ? 'Ask anything about this machine…' : 'Add an endpoint in ⚙ to start chatting'}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
        />
        {streaming ? (
          <button className="btn btn-small" onClick={stop}>Stop</button>
        ) : (
          <button className="btn btn-accent btn-small" onClick={send} disabled={!input.trim()}>Send</button>
        )}
      </footer>
    </div>
  )
}

function ActionChip({ action, state, onApply }) {
  const valid = action && typeof action.path === 'string' && ALLOWED_PATHS.has(action.path)
  if (!valid) return <p className="msg-text muted small">(unrecognized action proposal)</p>

  if (state === 'ok') return <div className="action-chip action-done">✓ Applied: {action.path} → {String(action.value)}</div>

  return (
    <div className={`action-chip ${state ? 'action-err' : ''}`}>
      <span>⚙ Set <b>{action.path}</b> → <b>{String(action.value)}</b></span>
      {!state && <button className="btn btn-small btn-accent" onClick={onApply}>Apply</button>}
      {state && state !== 'ok' && <span className="err small">{state}</span>}
    </div>
  )
}

function shorten(url) {
  try {
    const u = new URL(url)
    return `${u.host}`
  } catch (_e) {
    return url
  }
}