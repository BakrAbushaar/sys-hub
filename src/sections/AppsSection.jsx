import React, { useState } from 'react'
import AppPicker from '../components/AppPicker.jsx'
import { canInstall } from '../useApps.js'

export default function AppsSection({ apps, config, setConfig }) {
  const [picked, setPicked] = useState(new Set())
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const list = apps.catalog.filter((a) => !needle || `${a.name} ${a.desc} ${a.cat}`.toLowerCase().includes(needle))
  const ids = [...picked]

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Apps</h1>
          <p>
            {canInstall
              ? 'Tick what you want and install it all in one go. Installs run silently in the background with no toolbars or extra offers.'
              : 'One-click installs need Windows. Here are the official download pages.'}
          </p>
        </div>
      </header>

      {canInstall && (
        <div className="toolbar">
          <input type="search" placeholder="Search apps" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search apps" />
          <span className="grow muted small">
            {apps.installed === null ? 'Checking what’s installed…' : apps.busy ? 'Installing…' : `${ids.length} selected`}
          </span>
          {ids.length > 0 && !apps.busy && <button className="btn btn-ghost" onClick={() => setPicked(new Set())}>Clear</button>}
          {ids.length > 0 && (
            <button className="btn" title="Save these to Personal Setup so a new PC gets them too"
              onClick={() => setConfig({ personal: { apps: [...new Set([...config.personal.apps, ...ids])] } })}>
              ★ Add to my setup
            </button>
          )}
          <button
            className="btn btn-accent"
            disabled={!ids.length || apps.busy}
            onClick={() => apps.install(ids).then(() => setPicked(new Set()))}
          >
            {apps.busy ? 'Installing…' : `Install ${ids.length || ''} ${ids.length === 1 ? 'app' : 'apps'}`}
          </button>
        </div>
      )}

      <AppPicker apps={apps} list={list} picked={picked} setPicked={setPicked} />
      {!list.length && <p className="muted">No apps match “{q}”.</p>}
    </div>
  )
}
