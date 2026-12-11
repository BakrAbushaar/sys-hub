import React, { useCallback, useEffect, useState } from 'react'
import More from '../components/More.jsx'
import AppIcon from '../components/AppIcon.jsx'
import { gradeCheckup, mapStats, scanVerdict, arr } from '../checkup.mjs'
import { useJob } from '../useJob.js'
import { canInstall, isInstalled } from '../useApps.js'
import { fmtBytes } from '../format.js'

const hub = typeof window !== 'undefined' ? window.sysHub : null

// Browser preview: a PC with a few real-world problems.
const DEMO = {
  disks: [
    { number: '0', name: 'Samsung SSD 990 PRO 2TB', media: 'SSD', bus: 'NVMe', health: 'Healthy', status: 'OK', sizeBytes: 2000398934016 },
    { number: '1', name: 'Seagate Barracuda 4TB', media: 'HDD', bus: 'SATA', health: 'Healthy', status: 'OK', sizeBytes: 4000787030016 }
  ],
  diskErrors: [{ id: 7, source: 'disk', text: 'The device, \\Device\\Harddisk1\\DR1, has a bad block.' }],
  crashes: [{ id: 41, text: 'The system has rebooted without cleanly shutting down first.' }],
  whea: {},
  devices: [{ name: 'Generic Bluetooth Adapter', code: 43, status: 'Error' }],
  defender: { realtime: true, signatureAgeDays: 0 },
  rebootPending: true,
  uptimeHours: 30,
  internet: true,
  dns: true
}
const DEMO_SMART = [
  { number: '0', tempC: 41, tempMaxC: 70, wearPct: 3, powerOnHours: 5210, readErrorsUncorrected: 0, writeErrorsUncorrected: 0 },
  { number: '1', tempC: 38, tempMaxC: 52, wearPct: null, powerOnHours: 31877, startStops: 4410, readErrorsUncorrected: 12, writeErrorsUncorrected: 0 }
]

// Tools technicians reach for. `admin` ones ask Windows for permission and open in their own window.
const TOOLS = [
  { id: 'sfc', name: 'Repair Windows files', how: 'sfc /scannow', what: 'Finds and replaces damaged Windows system files. Takes 5–15 minutes.', admin: true },
  { id: 'dism', name: 'Repair the Windows image', how: 'DISM /RestoreHealth', what: 'Downloads clean copies of Windows parts. Run this first if “Repair Windows files” can’t fix everything.', admin: true },
  { id: 'chkdsk', name: 'Check the file system', how: 'chkdsk C: /scan', what: 'Looks for file-system damage on C: while Windows keeps running.', admin: true },
  { id: 'memtest', name: 'Test the memory (RAM)', how: 'Windows Memory Diagnostic', what: 'Restarts the PC and tests every stick of RAM. Use it after random crashes or blue screens.', admin: true },
  { id: 'netreset', name: 'Reset networking', how: 'flushdns + winsock reset', what: 'Fixes “connected but no internet” and broken DNS. Restart afterwards.', admin: true },
  { id: 'battery', name: 'Battery report', how: 'powercfg /batteryreport', what: 'Saves a report to your Desktop: original vs. current capacity, and charge history.' },
  { id: 'reliability', name: 'Reliability history', how: 'perfmon /rel', what: 'A day-by-day timeline of crashes, failed updates and app errors.' },
  { id: 'events', name: 'Event Viewer', how: 'eventvwr', what: 'Windows’ full error log, for digging into a specific problem.' },
  { id: 'devices', name: 'Device Manager', how: 'devmgmt', what: 'See and fix devices with missing or broken drivers.' },
  { id: 'resmon', name: 'Resource Monitor', how: 'resmon', what: 'What is using the disk, network and memory right now, per program.' }
]

// Catalog apps IT people install to dig deeper.
const PRO_TOOLS = ['CrystalDewWorld.CrystalDiskInfo', 'CrystalDewWorld.CrystalDiskMark', 'REALiX.HWiNFO', 'OCBase.OCCT.Personal', 'CPUID.CPU-Z', 'TechPowerUp.GPU-Z', 'Malwarebytes.Malwarebytes']

export default function HealthSection({ apps, showToast }) {
  const [raw, setRaw] = useState(null)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState(null)
  const [smart, setSmart] = useState(null)
  const job = useJob()

  const runCheckup = useCallback(async () => {
    setChecking(true)
    setError(null)
    try {
      setRaw(hub ? await hub.healthCheckup() : DEMO)
    } catch (e) {
      setError(e.message)
    } finally {
      setChecking(false)
    }
  }, [])
  useEffect(() => { runCheckup() }, [runCheckup])

  const readSmart = async () => {
    try {
      setSmart(arr(hub ? await hub.healthSmart() : DEMO_SMART))
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const runTool = async (id) => {
    if (id === 'scan') return document.getElementById('drives')?.scrollIntoView({ behavior: 'smooth' })
    try {
      if (hub) await hub.runTool(id)
      showToast(hub ? 'Opened' : `Demo: would open ${TOOLS.find((t) => t.id === id)?.name}`)
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const startScan = async (d, mode) => {
    const msg = mode === 'full'
      ? `Full surface scan of “${d.name}”?\n\nReads every part of the drive (nothing is changed). This can take hours on a big hard drive; you can keep using the PC. Windows will ask for admin permission.`
      : `Quick surface scan of “${d.name}”?\n\nReads 1,000 spots spread across the drive (nothing is changed). Takes a minute or two. Windows will ask for admin permission.`
    if (!window.confirm(msg)) return
    try {
      await job.scan(d.number, d.sizeBytes, mode)
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const results = raw ? gradeCheckup(raw) : []
  const problems = results.filter((r) => r.level !== 'ok').length
  const disks = arr(raw?.disks)
  const scanJob = job.job?.kind === 'scan' ? job.job : null

  return (
    <div className="page" data-cat="disk">
      <header className="page-head">
        <div>
          <h1>Health check</h1>
          <p>The checks an IT technician would run, in plain words: drive health, crashes, hardware errors, drivers, virus protection and network. Plus one-click repair tools.</p>
        </div>
        <div className="page-actions">
          <button className="btn btn-accent" disabled={checking} onClick={runCheckup}>{checking ? 'Checking…' : 'Run checkup again'}</button>
        </div>
      </header>

      {!hub?.platform || hub.platform === 'win32' ? null : <p className="note note-warn">Health checks are Windows-only for now.</p>}
      {error && <p className="note note-warn">{error}</p>}

      <h2 className="section-title">Checkup {raw && <span className={problems ? 'warn-text' : 'ok'}>· {problems ? `${problems} to look at` : 'all good'}</span>}</h2>
      {!raw && !error && <p className="muted">Checking your PC… (about 5 seconds)</p>}
      <div className="spec">
        {results.map((r) => (
          <More key={r.id} label={r.title} value={r.summary} level={r.level} defaultOpen={r.level === 'bad'}>
            {r.items.length > 0 && <ul className="check-items">{r.items.map((x) => <li key={x}>{x}</li>)}</ul>}
            {r.fix && <button className="btn btn-small" onClick={() => runTool(r.fix)}>{r.fix === 'scan' ? 'Scan the drive ↓' : `Open ${TOOLS.find((t) => t.id === r.fix)?.name}`}</button>}
            {!r.items.length && !r.fix && <p className="muted small" style={{ margin: 0 }}>Nothing to do.</p>}
          </More>
        ))}
      </div>

      <h2 className="section-title" id="drives">Drives</h2>
      <div className="toolbar">
        <span className="grow small muted">SMART is the drive’s own health record: temperature, wear and errors. Windows only shows it to admins.</span>
        <button className="btn" onClick={readSmart}>{smart ? 'Refresh SMART details' : 'Read SMART details (admin)'}</button>
      </div>
      <div className="grid">
        {disks.map((d) => (
          <DriveCard key={d.number} d={d} s={smart?.find((x) => String(x.number) === String(d.number))} busy={job.running} onScan={(mode) => startScan(d, mode)} />
        ))}
      </div>

      {scanJob && <SurfaceScan st={scanJob} disk={disks.find((d) => String(d.number) === String(scanJob.disk))} onCancel={job.cancel} onClose={job.clear} />}

      <h2 className="section-title">Repair tools</h2>
      <div className="tool-grid">
        {TOOLS.map((t) => (
          <div key={t.id} className="tool-card">
            <div className="tool-head">
              <b>{t.name}</b>
              {t.admin && <span className="chip">admin</span>}
            </div>
            <p className="muted small">{t.what}</p>
            <div className="tool-foot">
              <code className="tiny muted">{t.how}</code>
              <button className="btn btn-small" onClick={() => runTool(t.id)}>Run</button>
            </div>
          </div>
        ))}
      </div>

      <h2 className="section-title">Pro tools</h2>
      <p className="muted small" style={{ marginTop: 0 }}>Free apps technicians use to dig deeper.</p>
      <div className="app-grid">
        {PRO_TOOLS.map((id) => apps.catalog.find((a) => a.id === id)).filter(Boolean).map((a) => {
          const have = isInstalled(apps, a.id)
          return (
            <div key={a.id} className={`app-tile ${have ? 'is-installed' : ''}`}>
              <AppIcon id={a.id} name={a.name} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="app-name">{a.name}{have && <span className="chip chip-ok">Installed ✓</span>}</div>
                <div className="app-desc">{a.desc}</div>
              </div>
              {!have && (canInstall
                ? <button className="btn btn-small" disabled={apps.busy} onClick={() => apps.install([a.id])}>{apps.status[a.id]?.state === 'installing' ? 'Installing…' : 'Install'}</button>
                : <a className="btn btn-small" href={a.url} target="_blank" rel="noreferrer">Get ↗</a>)}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function DriveCard({ d, s, busy, onScan }) {
  const temp = s?.tempC
  const tempLevel = temp == null ? null : temp >= (d.media === 'HDD' ? 50 : 70) ? 'bad' : temp >= (d.media === 'HDD' ? 45 : 60) ? 'warn' : 'ok'
  const wearLevel = s?.wearPct == null ? null : s.wearPct >= 90 ? 'bad' : s.wearPct >= 70 ? 'warn' : 'ok'
  const errs = (s?.readErrorsUncorrected || 0) + (s?.writeErrorsUncorrected || 0)
  const reportedProblem = ['Warning', 'Unhealthy'].includes(d.health)
  const healthChip = reportedProblem ? 'chip-bad' : d.health === 'Healthy' ? 'chip-ok' : ''
  return (
    <div className={`card ${reportedProblem || errs ? 'card-bad' : ''}`}>
      <div className="card-head">
        <div>
          <h3 className="card-title">{d.name}</h3>
          <p className="card-sub">Disk {d.number} · {d.media === 'Unspecified' ? '' : `${d.media} · `}{d.bus} · {fmtBytes(d.sizeBytes)}</p>
        </div>
        <span className={`chip ${healthChip}`}>{d.health || 'Unknown'}</span>
      </div>
      {s && (
        <dl className="details" style={{ marginTop: 12 }}>
          <dt>Temperature</dt><dd>{temp == null ? 'not reported' : <><i className={`dot dot-${tempLevel}`} /> {temp} °C</>}{s.tempMaxC ? <span className="muted"> (max {s.tempMaxC} °C)</span> : null}</dd>
          {d.media !== 'HDD' && <><dt>Life used</dt><dd>{s.wearPct == null ? 'not reported' : <><i className={`dot dot-${wearLevel}`} /> {s.wearPct}%</>}</dd></>}
          <dt>Powered on</dt><dd>{s.powerOnHours == null ? 'not reported' : `${s.powerOnHours.toLocaleString()} h (${(s.powerOnHours / 24 / 365).toFixed(1)} years)`}</dd>
          {s.startStops != null && <><dt>Start/stops</dt><dd>{s.startStops.toLocaleString()}</dd></>}
          <dt>Unfixable errors</dt><dd>{errs ? <span className="err"><i className="dot dot-bad" /> {errs}: back up this drive</span> : <span className="ok">none</span>}</dd>
        </dl>
      )}
      <div className="card-actions">
        <button className="btn btn-small" disabled={busy} onClick={() => onScan('quick')}>Quick surface scan</button>
        <button className="btn btn-small btn-ghost" disabled={busy} onClick={() => onScan('full')}>Full scan</button>
      </div>
    </div>
  )
}

const CELL_TEXT = { 0: 'Fast', 1: 'OK', 2: 'Slow', 3: 'Very slow (weak spot)', x: 'Unreadable (bad sector)', '.': 'Not scanned yet' }

function SurfaceScan({ st, disk, onCancel, onClose }) {
  const map = st.map || '.'.repeat(1000)
  const s = mapStats(map)
  const pct = st.total ? Math.min(100, (st.done / st.total) * 100) : 0
  const running = st.state === 'running' || st.state === 'starting'
  const verdict = st.state === 'done' ? scanVerdict(st) : null
  const gbAt = (i) => (st.blockBytes ? ((i * st.blockBytes) / 1e9).toFixed(1) : '?')
  const eta = running && st.mbps && st.total > st.done ? Math.round((st.total - st.done) / 1e6 / st.mbps / 60) : null

  return (
    <section className="card scan-card" aria-live="polite">
      <div className="card-head">
        <div>
          <h3 className="card-title">Surface scan · {disk?.name || `Disk ${st.disk}`} <span className="muted">({st.mode === 'full' ? 'full' : 'quick'})</span></h3>
          <p className="card-sub">
            {st.state === 'starting' && 'Waiting for admin permission…'}
            {st.state === 'running' && `${pct.toFixed(1)}% · ${st.mbps ? `${Math.round(st.mbps)} MB/s` : ''}${eta != null ? ` · about ${eta < 1 ? 'a minute' : `${eta} min`} left` : ''}`}
            {st.state === 'cancelled' && 'Stopped. The map shows what was read so far.'}
            {st.state === 'error' && <span className="err">{st.error}</span>}
            {st.state === 'done' && 'Finished.'}
          </p>
        </div>
        {running ? <button className="btn btn-small" onClick={onCancel}>Stop</button> : <button className="btn btn-small btn-ghost" onClick={onClose}>Close</button>}
      </div>

      {running && <div className="bar-track" style={{ margin: '12px 0' }}><div className="bar-fill" style={{ width: `${pct}%` }} /></div>}
      {verdict && <p className={`note ${verdict.level === 'ok' ? '' : 'note-warn'}`} style={{ margin: '12px 0' }}><i className={`dot dot-${verdict.level}`} /> {verdict.text}</p>}

      <div className="scan-map" role="img" aria-label={`Drive map: ${s.fast + s.ok} good, ${s.slow} slow, ${s.weak} very slow, ${s.bad} unreadable areas`}>
        {[...map].map((c, i) => <i key={i} className={`cell cell-${c === '.' ? 'n' : c}`} title={`${gbAt(i)} GB: ${CELL_TEXT[c] || ''}`} />)}
      </div>
      <p className="tiny muted" style={{ margin: '4px 0 0' }}>Each square is one slice of the drive, from the start (top left) to the end (bottom right).</p>

      <div className="scan-legend">
        {[['0', 'Fast', s.fast], ['1', 'OK', s.ok], ['2', 'Slow', s.slow], ['3', 'Very slow', s.weak], ['x', 'Unreadable', s.bad]].map(([c, label, n]) => (
          <span key={c}><i className={`cell cell-${c}`} /> {label} <b>{n}</b></span>
        ))}
      </div>

      {st.bad?.length > 0 && (
        <details className="small" style={{ marginTop: 8 }}>
          <summary>Where the bad spots are ({st.bad.length})</summary>
          <ul className="check-items mono">{st.bad.slice(0, 50).map((b) => <li key={b.offset}>at {(b.offset / 1e9).toFixed(2)} GB (sector {Math.floor(b.offset / 512).toLocaleString()})</li>)}</ul>
        </details>
      )}
    </section>
  )
}
