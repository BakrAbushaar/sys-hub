import React, { useState } from 'react'
import AppPicker from '../components/AppPicker.jsx'
import { canInstall, isInstalled } from '../useApps.js'
import { SETUP_KEYS, encodeSetup, decodeSetup } from '../setupCode.mjs'

const hub = typeof window !== 'undefined' ? window.sysHub : null

// Everything a setup carries to another PC.
function setupFrom(config) {
  const out = {}
  for (const k of SETUP_KEYS) out[k] = config[k]
  return out
}

export default function PersonalSetup({ apps, config, setConfig, showToast, staticInfo }) {
  const p = config.personal
  const picked = new Set(p.apps)
  const [code, setCode] = useState('')
  const [pasted, setPasted] = useState('')
  const [run, setRun] = useState(null) // {apps, power, done, error}
  const todo = p.apps.filter((id) => !isInstalled(apps, id))

  const setPersonal = (patch) => setConfig({ personal: patch })

  // Imported setups are validated by the main process when saved.
  const applySetup = async (setup) => {
    // The setup's own choice decides whether its look comes along.
    const patch = setup.personal.applyUi === false ? { personal: setup.personal } : setup
    await setConfig(patch)
    showToast(`Loaded ${setup.personal.name ? `“${setup.personal.name}”` : 'setup'}: ${setup.personal.apps.length} apps`)
  }

  const exportFile = async () => {
    if (!hub) return showToast('Demo: would save my-syshub-setup.json')
    try {
      const r = await hub.exportSetup(setupFrom(config))
      if (r.ok) showToast(`Saved to ${r.filePath}`)
    } catch (e) { showToast(e.message, true) }
  }
  const importFile = async () => {
    if (!hub) return showToast('Demo: would open a setup file')
    try {
      const r = await hub.importSetup()
      if (r.ok) await applySetup(r.setup)
    } catch (e) { showToast(e.message, true) }
  }
  const makeCode = async () => {
    const c = encodeSetup(setupFrom(config))
    setCode(c)
    try { await navigator.clipboard.writeText(c); showToast('Setup code copied') } catch { /* shown in the box instead */ }
  }
  const importCode = async () => {
    try {
      await applySetup(decodeSetup(pasted))
      setPasted('')
    } catch (e) { showToast(e.message.startsWith('Unexpected') ? 'That code looks damaged. Copy it again.' : e.message, true) }
  }

  const runSetup = async () => {
    setRun({ step: 'apps' })
    try {
      if (todo.length && canInstall) await apps.install(todo)
      if (p.power) {
        setRun({ step: 'power' })
        if (hub) {
          const r = await hub.applyPowerProfile(p.power)
          const failed = r.results.filter((x) => !x.ok)
          if (failed.length) throw new Error(`Power: ${failed.map((f) => f.message).join('; ')}`)
        }
      }
      setRun({ step: 'done' })
    } catch (e) {
      setRun({ step: 'error', error: e.message })
    }
  }

  const steps = [
    { id: 'apps', text: todo.length ? `Install ${todo.length} of your ${p.apps.length} apps (the rest are already here)` : `All ${p.apps.length} apps already installed`, skip: !todo.length },
    { id: 'power', text: p.power ? `Apply the ${p.power === 'gaming' ? 'Gaming (max performance)' : 'Work (battery life)'} power profile` : 'No power profile chosen', skip: !p.power },
    { id: 'look', text: p.applyUi ? 'Your look and health colours come with the setup' : 'Look and health colours are not included', skip: true }
  ]
  const order = ['apps', 'power', 'done']
  const mark = (id) => {
    if (!run) return '·'
    if (run.step === 'error') return id === 'look' ? '·' : '!'
    const cur = order.indexOf(run.step)
    const me = order.indexOf(id)
    return me < cur || run.step === 'done' ? '✓' : me === cur ? '…' : '·'
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Personal Setup</h1>
          <p>Save the apps and settings you always want. On a new PC: install SysHub, load your setup, press Run, and it installs and configures everything for you.</p>
        </div>
      </header>

      <h2 className="section-title">1 · Run my setup on this PC</h2>
      <div className="spec">
        <ul className="checklist">
          {steps.map((s) => (
            <li key={s.id}><span className={`mark ${mark(s.id) === '✓' ? 'ok' : mark(s.id) === '!' ? 'err' : 'muted'}`}>{mark(s.id)}</span><span className={s.skip && !run ? 'muted' : ''}>{s.text}</span></li>
          ))}
        </ul>
      </div>
      {run?.error && <p className="note note-warn">{run.error}</p>}
      <div className="page-actions" style={{ justifyContent: 'flex-start', marginTop: 12 }}>
        <button className="btn btn-accent" disabled={!p.apps.length && !p.power || apps.busy || (run && !['done', 'error'].includes(run.step))} onClick={runSetup}>
          {run && !['done', 'error'].includes(run.step) ? 'Running…' : run?.step === 'done' ? 'Run again' : 'Run my setup'}
        </button>
        {!canInstall && <span className="muted small">App installs need Windows; power profiles too.</span>}
      </div>

      <h2 className="section-title">2 · Take it to another PC</h2>
      <div className="spec">
        <div className="set-row">
          <span>Setup file<small>Save to a USB stick, OneDrive or email.</small></span>
          <div className="page-actions" style={{ justifyContent: 'flex-start' }}>
            <button className="btn" onClick={exportFile}>Save to file…</button>
            <button className="btn" onClick={importFile}>Load from file…</button>
          </div>
        </div>
        <div className="set-row">
          <span>Setup code<small>One line of text: paste it on the new PC.</small></span>
          <div className="stack" style={{ gap: 8 }}>
            <div className="page-actions" style={{ justifyContent: 'flex-start' }}>
              <button className="btn" onClick={makeCode}>Copy my setup code</button>
            </div>
            {code && <textarea readOnly rows={2} value={code} className="mono" aria-label="Your setup code" onFocus={(e) => e.target.select()} />}
            <div style={{ display: 'flex', gap: 8 }}>
              <input type="text" placeholder="Paste a code starting with SYSHUB1:" value={pasted} onChange={(e) => setPasted(e.target.value)} aria-label="Paste a setup code" />
              <button className="btn" disabled={!pasted.trim()} onClick={importCode}>Load code</button>
            </div>
          </div>
        </div>
      </div>

      <h2 className="section-title">3 · What’s in my setup</h2>
      <div className="spec">
        <div className="set-row">
          <span>Name</span>
          <input type="text" maxLength={60} placeholder={`e.g. ${staticInfo.user || 'My'} gaming rig`} defaultValue={p.name} onBlur={(e) => e.target.value !== p.name && setPersonal({ name: e.target.value })} aria-label="Setup name" />
        </div>
        <div className="set-row">
          <span>Power profile</span>
          <div className="seg" role="radiogroup" aria-label="Power profile">
            {[['', 'None'], ['gaming', 'Gaming'], ['work', 'Work']].map(([v, t]) => (
              <button key={v} role="radio" aria-checked={p.power === v} className={p.power === v ? 'seg-on' : ''} onClick={() => setPersonal({ power: v })}>{t}</button>
            ))}
          </div>
        </div>
        <div className="set-row">
          <span>Look &amp; health colours</span>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            <input type="checkbox" checked={p.applyUi} onChange={(e) => setPersonal({ applyUi: e.target.checked })} />
            Bring my theme, accent and yellow/red levels along
          </label>
        </div>
      </div>

      <div className="toolbar" style={{ marginTop: 24 }}>
        <span className="grow small"><b>{p.apps.length}</b> apps tagged. Tick the apps you always want.</span>
        <button className="btn btn-ghost" disabled={!apps.installed?.length} onClick={() => setPersonal({ apps: [...new Set([...p.apps, ...apps.catalog.filter((a) => isInstalled(apps, a.id)).map((a) => a.id)])] })}>
          Tag everything installed here
        </button>
        {p.apps.length > 0 && <button className="btn btn-ghost" onClick={() => setPersonal({ apps: [] })}>Clear</button>}
      </div>
      <AppPicker apps={apps} list={apps.catalog} picked={picked} setPicked={(set) => setPersonal({ apps: [...set] })} tagMode />
    </div>
  )
}
