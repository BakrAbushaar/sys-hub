import React, { useEffect, useState } from 'react'
import AppPicker from '../components/AppPicker.jsx'
import { canInstall, isInstalled } from '../useApps.js'
import { mainGpu } from '../oc.mjs'
import PROFILES from '../../electron/power-profiles.json'

const hub = typeof window !== 'undefined' ? window.sysHub : null

const PURPOSES = {
  gaming: {
    title: 'Gaming',
    lead: 'Maximum frames, minimum stutter.',
    points: ['Game launchers, Discord, OBS and the basics', 'High performance power plan: CPU stays at full speed', 'Driver, Game Mode and refresh-rate checklist']
  },
  work: {
    title: 'Work',
    lead: 'Quiet, efficient, all-day battery.',
    points: ['Browser, office, notes, password manager and meeting apps', 'Balanced plan, CPU capped on battery, Battery saver at 30%', 'Backup, encryption and update checklist']
  }
}

const STEPS = ['Purpose', 'Apps', 'Power', 'Finish']

const DRIVER_LINKS = {
  nvidia: 'https://www.nvidia.com/en-us/drivers/',
  amd: 'https://www.amd.com/en/support/download/drivers.html',
  intel: 'https://www.intel.com/content/www/us/en/download-center/home.html'
}

export default function FreshSetup({ apps, staticInfo, setSection }) {
  const [step, setStep] = useState(0)
  const [purpose, setPurpose] = useState(null)
  const [picked, setPicked] = useState(new Set())

  const choose = (p) => {
    setPurpose(p)
    setPicked(new Set(apps.catalog.filter((a) => a.for.includes(p)).map((a) => a.id)))
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Fresh Setup</h1>
          <p>New PC or clean Windows install? Pick what it’s for. SysHub installs the right apps and tunes the power settings to match.</p>
        </div>
      </header>

      <nav className="steps" aria-label="Setup steps">
        {STEPS.map((s, i) => (
          <button
            key={s}
            className={`step ${i === step ? 'step-on' : ''} ${i < step ? 'step-done' : ''}`}
            disabled={i > 0 && !purpose}
            onClick={() => setStep(i)}
            aria-current={i === step ? 'step' : undefined}
          >
            <b>Step {i + 1}</b>
            {s}
          </button>
        ))}
      </nav>

      {step === 0 && (
        <div className="choices">
          {Object.entries(PURPOSES).map(([id, p]) => (
            <button key={id} className={`choice ${purpose === id ? 'choice-on' : ''}`} onClick={() => choose(id)} aria-pressed={purpose === id}>
              <h3>{p.title}</h3>
              <div className="muted">{p.lead}</div>
              <ul>{p.points.map((x) => <li key={x}>{x}</li>)}</ul>
            </button>
          ))}
        </div>
      )}

      {step === 1 && purpose && <AppsStep apps={apps} purpose={purpose} picked={picked} setPicked={setPicked} />}
      {step === 2 && purpose && <PowerStep purpose={purpose} hasBattery={!!staticInfo.battery?.hasBattery} />}
      {step === 3 && purpose && <FinishStep purpose={purpose} staticInfo={staticInfo} apps={apps} setSection={setSection} />}

      <div className="wizard-nav">
        <button className="btn" disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button>
        {step < STEPS.length - 1 && (
          <button className="btn btn-accent" disabled={!purpose} onClick={() => setStep(step + 1)}>Next</button>
        )}
      </div>
    </div>
  )
}

function AppsStep({ apps, purpose, picked, setPicked }) {
  const recommended = apps.catalog.filter((a) => a.for.includes(purpose))
  const [showAll, setShowAll] = useState(false)
  const todo = [...picked].filter((id) => !isInstalled(apps, id))

  return (
    <div>
      <div className="toolbar">
        <span className="grow small">
          {canInstall
            ? `Recommended for ${PURPOSES[purpose].title.toLowerCase()}. Untick anything you don’t want.`
            : 'One-click installs need Windows. Use the download links.'}
        </span>
        <button className="btn btn-ghost" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show recommended only' : 'Show all apps'}</button>
        {canInstall && (
          <button className="btn btn-accent" disabled={!todo.length || apps.busy} onClick={() => apps.install(todo)}>
            {apps.busy ? 'Installing…' : todo.length ? `Install ${todo.length} ${todo.length === 1 ? 'app' : 'apps'}` : 'All installed'}
          </button>
        )}
      </div>
      <AppPicker apps={apps} list={showAll ? apps.catalog : recommended} picked={picked} setPicked={setPicked} />
    </div>
  )
}

function PowerStep({ purpose, hasBattery }) {
  const profile = PROFILES[purpose]
  const [st, setSt] = useState(null)
  const [result, setResult] = useState(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (hub) hub.getPowerStatus().then(setSt).catch((e) => setError(e.message))
    else setSt({ available: true, active: { name: 'Balanced' }, backup: null })
  }, [])

  const run = async (fn) => {
    setWorking(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e.message)
    } finally {
      setWorking(false)
    }
  }

  const apply = () => run(async () => {
    const r = hub
      ? await hub.applyPowerProfile(purpose)
      : { results: profile.steps.map((s) => ({ label: s.label, ok: true, skipped: s.battery && !hasBattery })), active: { name: purpose === 'gaming' ? 'High performance' : 'Balanced' }, backup: { name: 'Balanced' } }
    setResult(r.results)
    setSt((s) => ({ ...s, ...r }))
  })

  const revert = () => run(async () => {
    const r = hub ? await hub.revertPowerProfile() : { available: true, active: st.backup, backup: null }
    setResult(null)
    setSt(r)
  })

  if (st && !st.available) {
    return <p className="note">Power profiles are Windows-only for now. On a Mac, use System Settings → Battery.</p>
  }

  return (
    <div className="stack">
      <div className="spec">
        <div className="spec-row">
          <span className="spec-label">Current power plan</span>
          <span className="spec-value">{st?.active?.name || '…'}</span>
          <span className="spec-hint">{st?.backup ? `Saved to revert: ${st.backup.name}` : ''}</span>
        </div>
      </div>

      <div>
        <h2 className="section-title" style={{ marginTop: 8 }}>What this changes · {profile.title}</h2>
        <ul className="checklist spec">
          {profile.steps.map((s, i) => {
            const r = result?.[i]
            return (
              <li key={i}>
                <span className={`mark ${r ? (r.skipped ? 'muted' : r.ok ? 'ok' : 'err') : 'muted'}`}>{r ? (r.skipped ? '–' : r.ok ? '✓' : '✕') : '·'}</span>
                <span>
                  {s.label}
                  {s.battery && !hasBattery && <span className="muted"> (no battery here, so this is skipped)</span>}
                  {r && !r.ok && <span className="err"> {r.message}</span>}
                </span>
              </li>
            )
          })}
        </ul>
      </div>

      {error && <p className="note note-warn">{error}</p>}

      <div className="page-actions" style={{ justifyContent: 'flex-start' }}>
        <button className="btn btn-accent" disabled={working || !st} onClick={apply}>
          {working ? 'Applying…' : result ? 'Apply again' : `Apply ${PURPOSES[purpose].title.toLowerCase()} settings`}
        </button>
        {st?.backup && <button className="btn" disabled={working} onClick={revert}>Revert to {st.backup.name}</button>}
      </div>
      <p className="muted small">Revert switches back to the power plan you had before. Sleep and screen timeouts stay as set; change them in Windows Settings → System → Power.</p>
    </div>
  )
}

function FinishStep({ purpose, staticInfo, apps, setSection }) {
  const gpu = mainGpu(staticInfo.gpus)
  const vendor = /nvidia/i.test(`${gpu?.vendor} ${gpu?.model}`) ? 'nvidia' : /amd|radeon|advanced micro/i.test(`${gpu?.vendor} ${gpu?.model}`) ? 'amd' : gpu ? 'intel' : null
  const display = staticInfo.displays.find((d) => d.main) || staticInfo.displays[0]
  const installedCount = apps.catalog.filter((a) => a.for.includes(purpose) && isInstalled(apps, a.id)).length

  const items = purpose === 'gaming'
    ? [
        { text: <>Update your graphics driver{gpu ? ` (${gpu.model})` : ''}.</>, link: vendor && DRIVER_LINKS[vendor] },
        { text: 'Turn on Game Mode: Settings → Gaming → Game Mode.' },
        { text: 'Turn on Hardware-accelerated GPU scheduling: Settings → System → Display → Graphics.' },
        { text: display?.refreshHz ? `Your main display runs at ${display.refreshHz} Hz. If it supports more, raise it: Settings → System → Display → Advanced display.` : 'Set your monitor to its highest refresh rate: Settings → System → Display → Advanced display.' },
        { text: 'Turn on XMP/EXPO so your RAM runs at its rated speed.', go: 'overclock' },
        { text: 'Run Windows Update until nothing is left.' }
      ]
    : [
        { text: 'Run Windows Update until nothing is left.' },
        { text: 'Turn on device encryption: Settings → Privacy & security → Device encryption.' },
        { text: 'Set up backups: OneDrive folder backup or File History.' },
        { text: 'Turn on Night light to reduce eye strain: Settings → System → Display.' },
        { text: 'Save your passwords in Bitwarden (on the Apps step).' }
      ]

  return (
    <div className="stack">
      <p className="note">{installedCount} recommended {installedCount === 1 ? 'app is' : 'apps are'} installed. A few last things Windows only lets you change yourself:</p>
      <ul className="checklist spec">
        {items.map((it, i) => (
          <li key={i}>
            <span className="mark muted">{i + 1}</span>
            <span>
              {it.text}{' '}
              {it.link && <a href={it.link} target="_blank" rel="noreferrer">Download page ↗</a>}
              {it.go && <button className="btn btn-small" onClick={() => setSection(it.go)}>Open Overclocking</button>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
