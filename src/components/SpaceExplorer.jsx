// "What's using space": pick a drive or folder, scan it, then click through a treemap of folders.
import React, { useEffect, useState } from 'react'
import Treemap, { SLOTS } from './Treemap.jsx'
import { fmtBytes } from '../treemap.mjs'

const hub = typeof window !== 'undefined' ? window.sysHub : null

// Browser preview: a believable C: drive.
const demoNode = (name, size, kids = []) => ({ name, path: `C:\\${name}`, size, files: Math.round(size / 4e6), isDir: true, children: kids })
const DEMO = {
  name: 'C:\\', path: 'C:\\', size: 0, isDir: true, children: [
    demoNode('Users', 182e9, [demoNode('bakr', 176e9, [demoNode('Videos', 64e9), demoNode('AppData', 48e9), demoNode('Downloads', 31e9), demoNode('Documents', 18e9), demoNode('Pictures', 9e9), demoNode('Desktop', 6e9)]), demoNode('Public', 6e9)]),
    demoNode('Program Files', 96e9, [demoNode('Steam', 61e9), demoNode('NVIDIA Corporation', 9e9), demoNode('Microsoft Office', 7e9), demoNode('Adobe', 5e9)]),
    demoNode('Windows', 38e9), demoNode('Program Files (x86)', 24e9), demoNode('ProgramData', 14e9), demoNode('pagefile + hiberfil', 34e9), demoNode('$Recycle.Bin', 4e9), demoNode('Games', 3e9)
  ]
}
DEMO.size = DEMO.children.reduce((s, c) => s + c.size, 0)

export default function SpaceExplorer() {
  const [points, setPoints] = useState([])
  const [root, setRoot] = useState(null) // scanned tree
  const [trail, setTrail] = useState([]) // drill-down path (nodes)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!hub) return setPoints([{ label: 'C:', path: 'C:\\', kind: 'drive' }, { label: 'My files', path: 'C:\\Users\\bakr', kind: 'home' }])
    hub.scanPoints().then(setPoints).catch(() => {})
    return hub.onScanProgress(setProgress)
  }, [])

  const scan = async (path) => {
    setError(null)
    setProgress({ files: 0, bytes: 0 })
    try {
      const tree = hub ? await hub.scanFolder(path) : await new Promise((r) => setTimeout(() => r(DEMO), 900))
      setRoot(tree)
      setTrail([tree])
    } catch (e) {
      setError(e.message)
    } finally {
      setProgress(null)
    }
  }

  const node = trail[trail.length - 1]
  const open = (tile) => {
    const child = node.children.find((c) => `${c.path}|${c.name}` === tile.key)
    if (!child) return
    if (child.children?.length) setTrail([...trail, child])
    else scan(child.path) // deeper than the kept levels: scan just that folder
  }
  const items = (node?.children || []).map((c) => ({
    key: `${c.path}|${c.name}`, name: c.name, value: c.size, other: !c.isDir || c.name.startsWith('Other ('),
    openable: c.isDir && !c.name.startsWith('Other ('), sub: c.isDir ? `${c.files.toLocaleString()} files` : 'files directly in this folder'
  }))
  const ranked = [...items].sort((a, b) => b.value - a.value)
  const colored = ranked.filter((r) => !r.other).slice(0, SLOTS.length).map((r) => r.key)
  const slotOf = (it) => (colored.indexOf(it.key) >= 0 ? SLOTS[colored.indexOf(it.key)] : null)

  return (
    <div className="space">
      <div className="space-bar">
        <span className="small muted">Scan</span>
        {points.map((p) => (
          <button key={p.path} className="btn btn-small" disabled={!!progress} onClick={() => scan(p.path)}>
            {p.label}{p.total ? <span className="muted"> · {fmtBytes(p.used)} used</span> : null}
          </button>
        ))}
        {progress && hub && <button className="btn btn-small btn-ghost" onClick={() => hub.cancelScan()}>Cancel</button>}
      </div>

      {progress && (
        <div className="scan-progress" role="status">
          <span className="scan-pulse" /> Scanning… {progress.files.toLocaleString()} files, {fmtBytes(progress.bytes)} so far
        </div>
      )}
      {error && <p className="note note-warn">{error}</p>}

      {node && !progress && (
        <>
          <nav className="crumbs" aria-label="Folder path">
            {trail.map((n, i) => (
              <React.Fragment key={n.path + i}>
                {i > 0 && <span className="muted">›</span>}
                <button className="crumb" disabled={i === trail.length - 1} onClick={() => setTrail(trail.slice(0, i + 1))}>{i === 0 ? n.name : n.name}</button>
              </React.Fragment>
            ))}
            <span className="muted small crumb-total">{fmtBytes(node.size)}{root?.skipped ? ` · ${root.skipped} folders couldn’t be read` : ''}</span>
          </nav>
          {items.length ? (
            <Treemap key={node.path + node.name} items={items} onOpen={open} colorOf={(it) => slotOf(it)} label={`What's using space in ${node.name}`} />
          ) : (
            <p className="muted small">This folder is empty.</p>
          )}
          <ol className="space-list">
            {ranked.slice(0, 12).map((it) => (
              <li key={it.key + it.name}>
                <i className="space-swatch" style={{ background: slotOf(it) || 'var(--track)' }} />
                <button className="space-name" disabled={!it.openable} onClick={() => open(it)}>{it.name}</button>
                <span className="space-bar-track"><span style={{ width: `${(it.value / (ranked[0]?.value || 1)) * 100}%`, background: slotOf(it) || 'var(--faint)' }} /></span>
                <span className="space-size">{fmtBytes(it.value)}</span>
              </li>
            ))}
          </ol>
        </>
      )}
      {!node && !progress && !error && <p className="muted small">Pick a drive to see which folders take the most space. Scanning only reads folder sizes; nothing is changed or uploaded.</p>}
    </div>
  )
}
