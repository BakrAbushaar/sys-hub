import React, { useCallback, useEffect, useState } from 'react'
import { LEVEL_COLOR, levelOf } from '../health.js'
import { fmtGb } from '../format.js'
import More, { Details } from '../components/More.jsx'

const hub = typeof window !== 'undefined' ? window.sysHub : null

// Browser preview: a PC with a fresh, empty disk plugged in.
const DEMO = {
  available: true,
  disks: [
    { number: 0, name: 'Samsung SSD 990 PRO 2TB', sizeGb: 2000, style: 'GPT', health: 'Healthy', bus: 'NVMe', system: true, offline: false, empty: false, partitions: [
      { number: 1, letter: '', type: 'System', sizeGb: 0.1, label: '', fs: '', usedPct: null },
      { number: 3, letter: 'C', type: 'Basic', sizeGb: 1998, label: 'Windows', fs: 'NTFS', usedPct: 63 },
      { number: 4, letter: '', type: 'Recovery', sizeGb: 1, label: '', fs: '', usedPct: null }] },
    { number: 1, name: 'Seagate Barracuda 4TB', sizeGb: 4000, style: 'GPT', health: 'Healthy', bus: 'SATA', system: false, offline: false, empty: false, partitions: [
      { number: 1, letter: 'D', type: 'Basic', sizeGb: 4000, label: 'Games', fs: 'NTFS', usedPct: 96 }] },
    { number: 2, name: 'Crucial P3 1TB', sizeGb: 1000, style: 'RAW', health: 'Healthy', bus: 'NVMe', system: false, offline: false, empty: true, partitions: [] }
  ]
}

const LETTERS = 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('')

export default function DisksSection({ config, showToast }) {
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(null)

  const refresh = useCallback(() => {
    if (!hub) return setData(DEMO)
    hub.listDisks().then(setData).catch((e) => setData({ available: true, disks: [], error: e.message }))
  }, [])
  useEffect(refresh, [refresh])

  const act = async (key, fn, okText) => {
    setBusy(key)
    try {
      if (hub) await fn()
      showToast(hub ? okText : `Demo: ${okText}`)
      refresh()
    } catch (e) {
      showToast(e.message, true)
    } finally {
      setBusy(null)
    }
  }

  const used = new Set((data?.disks || []).flatMap((d) => d.partitions.map((p) => p.letter)).filter(Boolean))
  const freeLetters = LETTERS.filter((l) => !used.has(l))

  return (
    <div className="page" data-cat="disk">
      <header className="page-head">
        <div>
          <h1>Disk setup</h1>
          <p>See every drive at a glance. Name drives, change their letters, and get a newly installed disk ready to use. Changes ask Windows for admin permission.</p>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}>Refresh</button>
          {hub && <button className="btn" onClick={() => hub.openDiskManagement()}>Disk Management ↗</button>}
        </div>
      </header>

      {!data && <p className="muted">Reading your drives…</p>}
      {data && !data.available && <p className="note">Disk setup is Windows-only for now. On a Mac, use Disk Utility.</p>}
      {data?.error && <p className="note note-warn">{data.error}</p>}

      {data?.disks.map((d) => (
        <section key={d.number} className="disk">
          <div className="disk-head">
            <div>
              <b>{d.name}</b>
              <span className="muted small"> · {d.bus} · {fmtGb(d.sizeGb)}</span>
            </div>
            <div className="disk-tags">
              {d.system && <span className="chip">Windows disk</span>}
              {d.empty && <span className="chip chip-accent">New · empty</span>}
              {d.offline && <span className="chip chip-warn">Offline</span>}
              <span className={`chip ${d.health === 'Healthy' ? 'chip-ok' : 'chip-bad'}`}>{d.health || 'Unknown'}</span>
            </div>
          </div>

          {/* Diagram: the disk as a bar, each partition sized to scale, filled by how full it is. */}
          <div className="disk-bar" role="img" aria-label={`${d.name} layout`}>
            {d.empty || !d.partitions.length ? (
              <div className="part part-empty" style={{ flex: 1 }}>Unallocated · {fmtGb(d.sizeGb)}</div>
            ) : d.partitions.map((p) => {
              const lvl = p.usedPct == null ? null : levelOf('disk', p.usedPct, config)
              const tiny = p.sizeGb / d.sizeGb < 0.04
              return (
                <div key={p.number} className={`part ${p.letter ? '' : 'part-hidden'}`} style={{ flex: `${Math.max(p.sizeGb / d.sizeGb, 0.012)} 0 0` }} title={`${p.letter ? p.letter + ': ' : ''}${p.label || p.type} · ${fmtGb(p.sizeGb)}${p.usedPct != null ? ` · ${p.usedPct}% used` : ''}`}>
                  {lvl && <i className="part-fill" style={{ width: `${p.usedPct}%`, background: LEVEL_COLOR[lvl] }} />}
                  {!tiny && <span className="part-text">{p.letter ? <b>{p.letter}:</b> : null} {p.label || p.type}<small>{fmtGb(p.sizeGb)}{p.usedPct != null ? ` · ${p.usedPct}%` : ''}</small></span>}
                </div>
              )
            })}
          </div>

          {d.offline && (
            <div className="disk-action">
              <span className="small">Windows has this disk switched off.</span>
              <button className="btn btn-small" disabled={!!busy} onClick={() => act(`on${d.number}`, () => hub.bringDiskOnline(d.number), `Disk ${d.number} is online`)}>Bring online</button>
            </div>
          )}

          {d.empty && !d.offline && <NewDisk disk={d} busy={busy} act={act} />}

          {d.partitions.filter((p) => p.letter).length > 0 && (
            <div className="spec" style={{ marginTop: 8 }}>
              {d.partitions.filter((p) => p.letter).map((p) => (
                <More key={p.number} label={`${p.letter}:  ${p.label || 'No name'}`} value={`${p.fs} · ${fmtGb(p.sizeGb)}${p.usedPct != null ? ` · ${p.usedPct}% full` : ''}`}
                  level={p.usedPct != null ? levelOf('disk', p.usedPct, config) : undefined} hint="Rename or change letter">
                  <VolumeTools p={p} busy={busy} act={act} freeLetters={freeLetters} />
                </More>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  )
}

function VolumeTools({ p, busy, act, freeLetters }) {
  const [name, setName] = useState(p.label)
  const [letter, setLetter] = useState('')
  return (
    <div className="stack" style={{ gap: 12 }}>
      <Details rows={[['Partition type', p.type], ['File system', p.fs]]} />
      <div className="tool-row">
        <label className="small" htmlFor={`n-${p.letter}`}>Name</label>
        <input id={`n-${p.letter}`} type="text" maxLength={32} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-small" disabled={!!busy || name === p.label} onClick={() => act(`r${p.letter}`, () => window.sysHub.renameVolume(p.letter, name), `Renamed ${p.letter}: to “${name}”`)}>
          {busy === `r${p.letter}` ? 'Waiting for admin…' : 'Rename'}
        </button>
      </div>
      {p.letter !== 'C' && (
        <div className="tool-row">
          <label className="small" htmlFor={`l-${p.letter}`}>Letter</label>
          <select id={`l-${p.letter}`} value={letter} onChange={(e) => setLetter(e.target.value)}>
            <option value="">{p.letter}: (current)</option>
            {freeLetters.map((l) => <option key={l} value={l}>{l}:</option>)}
          </select>
          <button className="btn btn-small" disabled={!!busy || !letter} onClick={() => act(`l${p.letter}`, () => window.sysHub.changeDriveLetter(p.letter, letter), `${p.letter}: is now ${letter}:`)}>
            {busy === `l${p.letter}` ? 'Waiting for admin…' : 'Change letter'}
          </button>
        </div>
      )}
      {p.letter !== 'C' && <p className="muted tiny">Programs installed on this drive may stop working after a letter change.</p>}
    </div>
  )
}

function NewDisk({ disk, busy, act }) {
  const [name, setName] = useState('New Drive')
  const [confirm, setConfirm] = useState('')
  const ok = confirm.trim().toUpperCase() === 'ERASE'
  return (
    <div className="note" style={{ marginTop: 8 }}>
      <b>New disk found.</b> It needs to be set up before Windows can use it. SysHub will create one partition using the whole disk, format it as NTFS and give it a letter.
      <div className="tool-row" style={{ marginTop: 12 }}>
        <label className="small" htmlFor={`nd-${disk.number}`}>Name</label>
        <input id={`nd-${disk.number}`} type="text" maxLength={32} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="tool-row">
        <label className="small" htmlFor={`nc-${disk.number}`}>Type ERASE</label>
        <input id={`nc-${disk.number}`} type="text" placeholder="ERASE" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <button className="btn btn-small btn-accent" disabled={!ok || !!busy} onClick={() => act(`s${disk.number}`, () => window.sysHub.setupNewDisk(disk.number, name), `“${name}” is ready`)}>
          {busy === `s${disk.number}` ? 'Setting up…' : 'Set up disk'}
        </button>
      </div>
      <p className="muted tiny">Only disks that are completely empty can be set up here. Disks with data are never touched.</p>
    </div>
  )
}
