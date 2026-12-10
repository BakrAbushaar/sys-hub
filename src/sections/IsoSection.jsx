import React, { useCallback, useEffect, useRef, useState } from 'react'
import AppIcon from '../components/AppIcon.jsx'
import OSES from '../data/isos.json'
import { useJob } from '../useJob.js'
import { fmtBytes } from '../format.js'

const hub = typeof window !== 'undefined' ? window.sysHub : null
const USB_BUS = ['USB', 'SD', 'MMC']

// Browser preview data.
const DEMO_ISOS = [{ path: 'C:\\Users\\you\\Downloads\\Win11_25H2_English_x64.iso', name: 'Win11_25H2_English_x64.iso', sizeBytes: 7.4e9 }]
const DEMO_USB = [{ number: 3, name: 'SanDisk Ultra USB 3.0', sizeGb: 64, bus: 'USB', system: false, partitions: [{ letter: 'E', label: 'SANDISK' }] }]

export default function IsoSection({ showToast }) {
  const [pick, setPick] = useState(() => Object.fromEntries(OSES.map((o) => [o.id, o.versions[0].id])))
  const [dl, setDl] = useState(null) // { id, done, total, mbps }
  const [isos, setIsos] = useState(null)
  const [pickedFiles, setPickedFiles] = useState([])
  const previewDownload = useRef(null)
  const [iso, setIso] = useState(null) // chosen ISO path
  const [usbs, setUsbs] = useState(null)
  const [usb, setUsb] = useState(null) // chosen disk number
  const job = useJob()

  const refreshIsos = useCallback(() => {
    if (!hub) return setIsos((v) => v || DEMO_ISOS)
    hub.localIsos().then(setIsos).catch(() => setIsos([]))
  }, [])
  const refreshUsbs = useCallback(() => {
    if (!hub) return setUsbs(DEMO_USB)
    hub.listDisks().then((r) => setUsbs((r.disks || []).filter((d) => !d.system && USB_BUS.includes((d.bus || '').toUpperCase())))).catch(() => setUsbs([]))
  }, [])

  // Coming back from the browser (e.g. after Microsoft's download) re-checks for new ISOs and sticks.
  useEffect(() => {
    refreshIsos()
    refreshUsbs()
    const onFocus = () => { refreshIsos(); refreshUsbs() }
    window.addEventListener('focus', onFocus)
    const unsub = hub?.onIsoProgress((p) => setDl(p))
    return () => { window.removeEventListener('focus', onFocus); unsub?.(); previewDownload.current?.abort() }
  }, [refreshIsos, refreshUsbs])

  const download = async (v) => {
    setDl({ id: v.id, done: 0, total: v.sizeBytes })
    try {
      let r
      if (hub) r = await hub.downloadIso(v.id)
      else {
        const controller = new AbortController()
        previewDownload.current = controller
        for (let i = 1; i <= 10; i++) {
          await new Promise((res) => setTimeout(res, 250))
          if (controller.signal.aborted) return
          setDl({ id: v.id, done: (v.sizeBytes * i) / 10, total: v.sizeBytes, mbps: 85 })
        }
        r = { path: `C:\\Users\\you\\Downloads\\SysHub ISOs\\${v.url.split('/').pop()}`, sizeBytes: v.sizeBytes, verified: true }
        setIsos((list) => [{ path: r.path, name: v.url.split('/').pop(), sizeBytes: v.sizeBytes }, ...(list || []).filter(x => x.path !== r.path)])
      }
      showToast(r.verified ? 'Downloaded and verified ✓' : 'Downloaded (no checksum to verify against)')
      setIso(r.path)
      refreshIsos()
    } catch (e) {
      showToast(e.message, true)
    } finally {
      previewDownload.current = null
      setDl(null)
    }
  }

  const addOwn = async () => {
    const p = hub ? await hub.pickIso().catch((e) => showToast(e.message, true)) : 'C:\\Users\\you\\Desktop\\my-custom.iso'
    if (!p) return
    setPickedFiles((list) => list.some((x) => x.path === p) ? list : [{ path: p, name: p.split(/[\\/]/).pop() }, ...list])
    setIso(p)
  }

  const files = [...pickedFiles.filter(p => !isos?.some(x => x.path === p.path)), ...(isos || [])]
  const chosenIso = files.find((x) => x.path === iso)
  const chosenUsb = usbs?.find((d) => d.number === usb)
  const tooSmall = chosenIso?.sizeBytes && chosenUsb && chosenUsb.sizeGb * 1e9 < chosenIso.sizeBytes
  const usbJob = job.job?.kind === 'usb' ? job.job : null

  const write = async () => {
    const what = chosenUsb.partitions?.map((p) => p.letter && `${p.letter}:`).filter(Boolean).join(' ')
    if (!window.confirm(`Erase “${chosenUsb.name}” (${fmtBytes(chosenUsb.sizeGb * 1e9)}${what ? `, ${what}` : ''}) and turn it into an installer for ${chosenIso.name}?\n\nEVERYTHING on this USB drive will be deleted. Windows will ask for admin permission.`)) return
    try {
      await job.writeUsb(chosenUsb.number, chosenIso.path, chosenIso.sizeBytes)
    } catch (e) {
      showToast(e.message, true)
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Install an OS</h1>
          <p>Make a USB stick that installs Windows or Linux on any PC, in three steps: pick a system, download it, write it to a USB drive.</p>
        </div>
      </header>

      <p className="note">
        <b>What’s an ISO?</b> One file that holds a whole installer disc. You can’t run it directly: it has to be written onto a USB stick in a special way, which SysHub does for you (like Rufus). The PC then starts from the stick and installs the system.
      </p>

      <h2 className="section-title">1 · Pick a system</h2>
      <div className="os-grid">
        {OSES.map((os) => {
          const v = os.versions.find((x) => x.id === pick[os.id]) || os.versions[0]
          const mine = dl?.id && os.versions.some((x) => x.id === dl.id)
          return (
            <div key={os.id} className={`os-card ${mine ? 'is-on' : ''}`}>
              <div className="os-head">
                <AppIcon id={os.icon} name={os.name} size={36} />
                <div><b>{os.name}</b><div className="tiny muted">{os.family === 'windows' ? 'Windows' : 'Linux'} · about {fmtBytes(v.sizeBytes)}</div></div>
              </div>
              <p className="small muted">{os.desc}</p>
              <select value={v.id} aria-label={`${os.name} version`} disabled={!!dl} onChange={(e) => setPick({ ...pick, [os.id]: e.target.value })}>
                {os.versions.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
              {mine ? (
                <>
                  <div className="bar-track"><div className="bar-fill" style={{ width: `${dl.total ? (dl.done / dl.total) * 100 : 0}%` }} /></div>
                  <div className="os-actions tiny muted">
                    <span style={{ flex: 1 }}>{fmtBytes(dl.done)} of {fmtBytes(dl.total)}{dl.mbps ? ` · ${Math.round(dl.mbps)} MB/s` : ''}</span>
                    <button className="btn btn-small" onClick={() => hub ? hub.cancelIsoDownload().catch(e => showToast(e.message, true)) : previewDownload.current?.abort()}>Cancel</button>
                  </div>
                </>
              ) : (
                <div className="os-actions">
                  {v.url
                    ? <button className="btn btn-small btn-accent" disabled={!!dl} onClick={() => download(v)}>Download</button>
                    : <a className="btn btn-small btn-accent" href={v.page} target="_blank" rel="noreferrer">Get from Microsoft ↗</a>}
                  <a className="btn btn-small btn-ghost" href={os.page} target="_blank" rel="noreferrer">Official page ↗</a>
                </div>
              )}
              {!v.url && <p className="tiny muted">Microsoft only allows downloads from its own page. Choose “Download Windows Disk Image (ISO)”, then come back: the file shows up in step 2 by itself.</p>}
            </div>
          )
        })}
      </div>

      <h2 className="section-title">2 · Choose the ISO</h2>
      <div className="toolbar">
        <span className="grow small muted">ISOs in your Downloads folder. Have your own? Add it.</span>
        <button className="btn" onClick={refreshIsos}>Refresh</button>
        <button className="btn" onClick={addOwn}>Use another ISO…</button>
      </div>
      <div className="spec" role="radiogroup" aria-label="ISO files">
        {isos === null && <p className="muted small" style={{ padding: 12, margin: 0 }}>Looking…</p>}
        {isos !== null && files.length === 0 && <p className="muted small" style={{ padding: 12, margin: 0 }}>No ISO files yet. Download one above.</p>}
        {files.map((x) => (
          <label key={x.path} className={`iso-row ${iso === x.path ? 'is-on' : ''}`}>
            <input type="radio" name="iso" checked={iso === x.path} onChange={() => setIso(x.path)} />
            <AppIcon id={guessIcon(x.name)} name={x.name} size={22} />
            <span className="iso-name" title={x.path}>{x.name}</span>
            <span className="muted">{x.sizeBytes ? fmtBytes(x.sizeBytes) : ''}</span>
            {hub && <button className="btn btn-small btn-ghost" onClick={(e) => { e.preventDefault(); hub.revealFile(x.path) }}>Show</button>}
          </label>
        ))}
      </div>

      <h2 className="section-title">3 · Write it to a USB drive</h2>
      <div className="toolbar">
        <span className="grow small muted">Plug in a USB stick of 8 GB or more (16 GB for Windows). Only USB and SD drives are shown, never your PC’s own disks.</span>
        <button className="btn" onClick={refreshUsbs}>Refresh</button>
      </div>
      <div className="spec" role="radiogroup" aria-label="USB drives">
        {usbs === null && <p className="muted small" style={{ padding: 12, margin: 0 }}>Looking for USB drives…</p>}
        {usbs?.length === 0 && <p className="muted small" style={{ padding: 12, margin: 0 }}>No USB drive found. Plug one in, then press Refresh.</p>}
        {usbs?.map((d) => (
          <label key={d.number} className={`iso-row ${usb === d.number ? 'is-on' : ''}`}>
            <input type="radio" name="usb" checked={usb === d.number} disabled={job.running} onChange={() => setUsb(d.number)} />
            <span className="iso-name">{d.name} <span className="muted">{d.partitions?.map((p) => p.letter && `${p.letter}:${p.label ? ` ${p.label}` : ''}`).filter(Boolean).join(', ')}</span></span>
            <span className="muted">{fmtBytes(d.sizeGb * 1e9)}</span>
          </label>
        ))}
      </div>

      {tooSmall && <p className="note note-warn">This USB drive is smaller than the ISO. Use a bigger one.</p>}
      <div className="wizard-nav">
        <span className="small muted" style={{ flex: 1 }}>{chosenUsb && chosenIso ? <>Everything on <b>{chosenUsb.name}</b> will be erased.</> : 'Pick an ISO and a USB drive.'}</span>
        <button className="btn btn-accent" disabled={!chosenIso || !chosenUsb || tooSmall || job.running} onClick={write}>Write USB</button>
      </div>

      {usbJob && <UsbProgress st={usbJob} onCancel={job.cancel} onClose={() => { job.clear(); refreshUsbs() }} />}
    </div>
  )
}

function guessIcon(name) {
  const n = name.toLowerCase()
  const hit = [['win', 'os-windows'], ['ubuntu', 'os-ubuntu'], ['mint', 'os-mint'], ['fedora', 'os-fedora'], ['debian', 'os-debian'], ['pop-os', 'os-popos'], ['kali', 'os-kali'], ['arch', 'os-arch']].find(([k]) => n.includes(k))
  return hit ? hit[1] : 'disc'
}

function UsbProgress({ st, onCancel, onClose }) {
  const pct = st.total ? Math.min(100, (st.done / st.total) * 100) : 0
  const running = st.state === 'running' || st.state === 'starting'
  return (
    <section className={`card scan-card ${st.state === 'error' ? 'card-bad' : ''}`} aria-live="polite">
      <div className="card-head">
        <div>
          <h3 className="card-title">{st.state === 'done' ? 'Your USB installer is ready' : 'Making the USB installer'}</h3>
          <p className="card-sub">
            {st.state === 'starting' && 'Waiting for admin permission…'}
            {st.state === 'running' && `${st.phase || 'Working'}… ${pct.toFixed(0)}%${st.mode === 'windows' ? ' (Windows layout)' : st.mode === 'image' ? ' (exact copy)' : ''}`}
            {st.state === 'cancelled' && 'Stopped. The USB drive is incomplete: write it again before using it.'}
            {st.state === 'error' && <span className="err">{st.error}</span>}
          </p>
        </div>
        {running ? <button className="btn btn-small" onClick={onCancel}>Stop</button> : <button className="btn btn-small btn-ghost" onClick={onClose}>Close</button>}
      </div>
      {running && <div className="bar-track" style={{ marginTop: 12 }}><div className="bar-fill" style={{ width: `${pct}%` }} /></div>}
      {st.state === 'done' && (
        <ol className="small" style={{ margin: '12px 0 0', paddingLeft: 18 }}>
          <li>Eject the USB drive (right-click it in File Explorer → Eject) and unplug it.</li>
          <li>Plug it into the PC you want to install on, and turn that PC on.</li>
          <li>Tap the boot-menu key while it starts (usually <b>F12</b>, <b>F11</b>, <b>F8</b> or <b>Esc</b>) and choose the USB drive.</li>
          <li>Follow the installer. Installing erases the PC’s disk if you tell it to, so back up first.</li>
        </ol>
      )}
    </section>
  )
}
