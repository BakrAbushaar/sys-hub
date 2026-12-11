// "Connect an AI" for the assistant: a free cloud model, a small local model sized to this PC, or a custom server.
import React, { useEffect, useState } from 'react'
import { CLOUD, LOCAL_MODELS, recommendModel } from '../ai.mjs'
import { mainGpu } from '../oc.mjs'
import { canInstall, isInstalled } from '../useApps.js'

const hub = typeof window !== 'undefined' ? window.sysHub : null
const OLLAMA_CHAT = 'http://127.0.0.1:11434/v1/chat/completions'

export default function ConnectAI({ config, setConfig, staticInfo, apps, onConnected }) {
  const local = config.chat.endpoint.startsWith('http://127.0.0.1:11434')
  const [tab, setTab] = useState(local || !config.chat.endpoint ? 'local' : CLOUD.some((c) => c.endpoint === config.chat.endpoint) ? 'cloud' : 'custom')
  return (
    <div className="chat-settings">
      <div className="seg" role="tablist" aria-label="How to connect" style={{ alignSelf: 'flex-start' }}>
        {[['local', 'On this PC'], ['cloud', 'Free cloud'], ['custom', 'Custom']].map(([id, t]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'seg-on' : ''} onClick={() => setTab(id)}>{t}</button>
        ))}
      </div>
      {tab === 'local' && <Local config={config} setConfig={setConfig} staticInfo={staticInfo} apps={apps} onConnected={onConnected} />}
      {tab === 'cloud' && <Cloud config={config} setConfig={setConfig} onConnected={onConnected} />}
      {tab === 'custom' && <Custom config={config} setConfig={setConfig} onConnected={onConnected} />}
    </div>
  )
}

function Local({ config, setConfig, staticInfo, apps, onConnected }) {
  const rec = recommendModel({ ramGb: staticInfo.memTotalGb, vramGb: mainGpu(staticInfo.gpus)?.memoryGb || 0 })
  const [tag, setTag] = useState(rec.tag)
  const [st, setSt] = useState(null) // {running, models}
  const [pull, setPull] = useState(null) // {status, pct} | {error}
  const model = LOCAL_MODELS.find((m) => m.tag === tag)
  const have = st?.models?.some((m) => m === tag || m === `${tag}:latest`)
  const ollamaInstalled = isInstalled(apps, 'Ollama.Ollama')
  const inUse = config.chat.endpoint === OLLAMA_CHAT && config.chat.model === tag

  const check = () => (hub ? hub.getOllamaStatus().then(setSt) : setSt({ running: true, models: [] }))
  useEffect(() => { check() }, [])
  useEffect(() => hub?.onPullProgress((p) => p.tag === tag && setPull(p)), [tag])

  const download = async () => {
    setPull({ status: 'starting', pct: 0 })
    try {
      if (hub) await hub.pullModel(tag)
      else for (let i = 0; i <= 100; i += 20) { setPull({ status: 'downloading (demo)', pct: i }); await new Promise((r) => setTimeout(r, 250)) }
      setPull({ status: 'done', pct: 100 })
      await check()
      if (!hub) setSt({ running: true, models: [tag] })
    } catch (e) {
      setPull({ error: e.message })
    }
  }
  const use = async () => {
    await setConfig({ chat: { endpoint: OLLAMA_CHAT, model: tag } })
    onConnected?.()
  }

  return (
    <div className="stack" style={{ gap: 12 }}>
      <p className="small" style={{ margin: 0 }}>
        Runs privately on this PC with <b>Ollama</b>: free, offline, nothing leaves your computer.
      </p>
      <div className="ai-rec">
        <div className="small muted">Recommended for your PC</div>
        <b>{LOCAL_MODELS.find((m) => m.tag === rec.tag).label}</b> · {rec.sizeGb} GB download
        <div className="tiny muted">{rec.tooSmall ? 'This PC is low on memory; the tiniest model may still be slow.' : rec.why}</div>
      </div>
      <label className="small">
        Model
        <select value={tag} onChange={(e) => { setTag(e.target.value); setPull(null) }} style={{ width: '100%', marginTop: 4 }}>
          {LOCAL_MODELS.map((m) => <option key={m.tag} value={m.tag}>{m.label} · {m.sizeGb} GB{m.tag === rec.tag ? ' (recommended)' : ''} · {m.note}</option>)}
        </select>
      </label>

      <ol className="ai-steps">
        <li className={st?.running ? 'done' : ''}>
          <span>Ollama {st?.running ? 'is running ✓' : ollamaInstalled ? 'is installed, but not running' : 'isn’t installed yet'}</span>
          {!st?.running && (
            canInstall && !ollamaInstalled
              ? <button className="btn btn-small" disabled={apps.busy} onClick={() => apps.install(['Ollama.Ollama']).then(check)}>{apps.busy ? 'Installing…' : 'Install Ollama'}</button>
              : ollamaInstalled && hub
                ? <button className="btn btn-small" onClick={() => hub.openOllama().then(() => setTimeout(check, 3000))}>Open Ollama</button>
                : <a className="small" href="https://ollama.com/download" target="_blank" rel="noreferrer">Download Ollama ↗</a>
          )}
          {!st?.running && <button className="btn btn-small btn-ghost" onClick={check}>Check again</button>}
        </li>
        <li className={have ? 'done' : ''}>
          <span>{have ? `${model.label} is downloaded ✓` : `Download ${model.label} (${model.sizeGb} GB)`}</span>
          {!have && <button className="btn btn-small" disabled={!st?.running || (pull && !pull.error && pull.status !== 'done')} onClick={download}>Download</button>}
        </li>
        {pull && !pull.error && pull.status !== 'done' && (
          <div className="ai-progress"><div style={{ width: `${pull.pct ?? 0}%` }} /><span className="tiny muted">{pull.status} {pull.pct != null ? `${pull.pct}%` : ''}</span></div>
        )}
        {pull?.error && <p className="err small" style={{ margin: 0 }}>{pull.error}</p>}
        <li className={inUse ? 'done' : ''}>
          <span>{inUse ? 'The assistant uses it ✓' : 'Use it for the assistant'}</span>
          {!inUse && <button className="btn btn-small btn-accent" disabled={!have} onClick={use}>Use</button>}
        </li>
      </ol>
      <details className="tiny muted">
        <summary>Prefer doing it yourself?</summary>
        <code className="mono">winget install Ollama.Ollama</code><br />
        <code className="mono">ollama pull {tag}</code>
      </details>
    </div>
  )
}

function Cloud({ config, setConfig, onConnected }) {
  const [pid, setPid] = useState(CLOUD.find((c) => c.endpoint === config.chat.endpoint)?.id || 'openrouter')
  const provider = CLOUD.find((c) => c.id === pid)
  const [key, setKey] = useState('')
  const [hasKey, setHasKey] = useState(false)
  const [models, setModels] = useState(null)
  const [model, setModel] = useState(config.chat.model || '')
  const [msg, setMsg] = useState(null)

  useEffect(() => { hub?.hasApiKey(provider.endpoint).then((r) => setHasKey(r.hasKey)) }, [provider.endpoint])

  const connect = async () => {
    setMsg({ pending: true })
    try {
      if (!hub) {
        setModels(['demo-model:free', 'another-model:free'])
        setModel('demo-model:free')
        return setMsg({ ok: 'Demo: connected' })
      }
      if (key.trim()) {
        await hub.setApiKey(key.trim(), provider.endpoint)
        setHasKey(true)
        setKey('')
      }
      const r = await hub.testEndpoint(provider.endpoint)
      if (!r.ok) return setMsg({ error: r.error })
      const list = provider.freeFilter ? r.models.filter(provider.freeFilter) : r.models
      setModels(list)
      setModel(list.includes(model) ? model : list[0] || '')
      setMsg({ ok: `Connected: ${list.length} ${provider.freeFilter ? 'free ' : ''}models` })
    } catch (e) {
      setMsg({ error: e.message })
    }
  }
  const use = async () => {
    await setConfig({ chat: { endpoint: provider.endpoint, model } })
    onConnected?.()
  }

  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="seg" role="radiogroup" aria-label="Provider" style={{ alignSelf: 'flex-start' }}>
        {CLOUD.map((c) => <button key={c.id} role="radio" aria-checked={pid === c.id} className={pid === c.id ? 'seg-on' : ''} onClick={() => { setPid(c.id); setModels(null); setMsg(null) }}>{c.name}</button>)}
      </div>
      <p className="small" style={{ margin: 0 }}>{provider.note} Sign up free, then <a href={provider.keyUrl} target="_blank" rel="noreferrer">create an API key ↗</a> and paste it here.</p>
      <label className="small">
        API key {hasKey && <span className="ok">· your {provider.name} key is saved (encrypted)</span>}
        <input type="password" autoComplete="off" spellCheck={false} placeholder={hasKey ? 'Leave empty to keep the saved key' : 'Paste your free key'} value={key} onChange={(e) => setKey(e.target.value)} style={{ marginTop: 4 }} />
      </label>
      <div className="chat-settings-row">
        <button className="btn btn-small" disabled={!key.trim() && !hasKey} onClick={connect}>Connect</button>
        {msg?.pending && <span className="muted small">Connecting…</span>}
        {msg?.ok && <span className="ok small">✓ {msg.ok}</span>}
        {msg?.error && <span className="err small">✗ {msg.error}</span>}
      </div>
      {models && (
        <>
          <label className="small">
            Model
            <select value={model} onChange={(e) => setModel(e.target.value)} style={{ width: '100%', marginTop: 4 }}>
              {models.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <button className="btn btn-small btn-accent" style={{ alignSelf: 'flex-start' }} disabled={!model} onClick={use}>Use {provider.name}</button>
        </>
      )}
      <p className="tiny muted" style={{ margin: 0 }}>Your messages and a summary of your PC’s specs are sent to {provider.name}. For full privacy, use “On this PC”.</p>
    </div>
  )
}

function Custom({ config, setConfig, onConnected }) {
  const [endpoint, setEndpoint] = useState(config.chat.endpoint)
  const [model, setModel] = useState(config.chat.model)
  const [res, setRes] = useState(null)
  const save = async () => {
    setRes({ pending: true })
    try {
      await setConfig({ chat: { endpoint: endpoint.trim(), model: model.trim() } })
      if (!endpoint.trim()) return setRes({ ok: 'Assistant disconnected' })
      const r = hub ? await hub.testEndpoint(endpoint.trim()) : { ok: true, models: [] }
      setRes(r.ok ? { ok: `Connected: ${r.models.length} model(s)` } : { error: r.error })
      if (r.ok) onConnected?.()
    } catch (e) {
      setRes({ error: e.message })
    }
  }
  return (
    <div className="stack" style={{ gap: 12 }}>
      <label className="small">Endpoint URL (OpenAI-compatible)
        <input type="text" spellCheck={false} placeholder="http://192.168.1.10:1234/v1/chat/completions" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} style={{ marginTop: 4 }} />
      </label>
      <label className="small">Model (optional)
        <input type="text" spellCheck={false} value={model} onChange={(e) => setModel(e.target.value)} style={{ marginTop: 4 }} />
      </label>
      <div className="chat-settings-row">
        <button className="btn btn-small btn-accent" onClick={save}>Save &amp; test</button>
        {res?.pending && <span className="muted small">Testing…</span>}
        {res?.ok && <span className="ok small">✓ {res.ok}</span>}
        {res?.error && <span className="err small">✗ {res.error}</span>}
      </div>
      <p className="tiny muted" style={{ margin: 0 }}>LM Studio, llama.cpp, vLLM or any server that speaks the OpenAI chat API. A saved cloud key is only ever sent to the site it was made for.</p>
    </div>
  )
}
