import React from 'react'
import { canInstall, isInstalled } from '../useApps.js'
import AppIcon from './AppIcon.jsx'

const LABEL = { queued: 'Waiting', installing: 'Installing…', done: 'Installed', failed: 'Failed' }

// Ninite-style tiles grouped by category. `picked` is a Set of winget ids.
// tagMode: choosing apps for Personal Setup — installed apps can be ticked too.
export default function AppPicker({ apps, list, picked, setPicked, tagMode = false }) {
  const toggle = (id) => {
    const next = new Set(picked)
    next.has(id) ? next.delete(id) : next.add(id)
    setPicked(next)
  }
  const cats = [...new Set(list.map((a) => a.cat))]

  return cats.map((cat) => (
    <section key={cat}>
      <h2 className="section-title">{cat}</h2>
      <div className="app-grid">
        {list.filter((a) => a.cat === cat).map((a) => {
          const have = isInstalled(apps, a.id)
          const st = apps.status[a.id]
          const locked = tagMode ? false : have || !canInstall || apps.busy
          return (
            <label key={a.id} className={`app-tile ${picked.has(a.id) ? 'is-picked' : ''} ${locked ? 'is-disabled' : ''} ${have ? 'is-installed' : ''}`} title={have && !tagMode ? 'Already installed on this PC' : undefined}>
              {have && !tagMode
                ? <span className="installed-check" aria-label="Installed">✓</span>
                : (canInstall || tagMode) && <input type="checkbox" checked={picked.has(a.id)} disabled={locked} onChange={() => toggle(a.id)} />}
              <AppIcon id={a.id} name={a.name} />
              <div style={{ minWidth: 0 }}>
                <div className="app-name">
                  {a.name}
                  {have && !st && <span className="chip chip-ok">Installed</span>}
                  {st && <span className={`chip ${st.state === 'done' ? 'chip-ok' : st.state === 'failed' ? 'chip-bad' : 'chip-accent'}`}>{LABEL[st.state]}</span>}
                </div>
                <div className="app-desc">{a.desc}</div>
                {st?.state === 'failed' && <div className="app-msg err">{st.message}</div>}
                {!canInstall && !tagMode && <a className="app-msg" href={a.url} target="_blank" rel="noreferrer">Download page ↗</a>}
              </div>
            </label>
          )
        })}
      </div>
    </section>
  ))
}
