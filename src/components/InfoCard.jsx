// InfoCard — the heart of SysHub's "explain + edit" idea.
// Every metric lives in a card; the ⓘ button opens a popover that explains
// what the thing actually is (plain language), and hosts any editable
// settings for it plus quick actions.

import React, { useEffect, useRef, useState } from 'react'
import { getDescription } from '../descriptions.js'

export default function InfoCard({
  title,
  infoId,
  value,
  sub,
  warm = false,
  level, // 'ok' | 'warn' | 'bad' — colours the card border
  accent,
  settings = null, // ReactNode: editable controls shown inside the popover
  actions = null, // [{label, onClick}] quick action buttons
  children = null, // chart / body content
  className = '',
  wide = false
}) {
  const [open, setOpen] = useState(false)
  const cardRef = useRef(null)
  const desc = infoId ? getDescription(infoId) : null

  useEffect(() => {
    if (!open) return
    const onDown = (e) => {
      if (cardRef.current && !cardRef.current.contains(e.target)) setOpen(false)
    }
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const copyInfo = async () => {
    if (!desc) return
    const text = `${desc.title}\n\n${desc.what}\n\n• ${desc.details.join('\n• ')}`
    try {
      await navigator.clipboard.writeText(text)
    } catch (_e) { /* clipboard unavailable — ignore */ }
  }

  return (
    <section
      ref={cardRef}
      className={`card ${level === 'bad' ? 'card-bad' : warm || level === 'warn' ? 'card-warm' : ''} ${wide ? 'card-wide' : ''} ${className}`}
      style={accent ? { '--card-accent': accent } : undefined}
    >
      <header className="card-head">
        <div>
          <h3 className="card-title">{title}</h3>
          {sub && <p className="card-sub">{sub}</p>}
        </div>
        {desc && (
          <button
            className={`info-btn ${open ? 'info-btn-open' : ''}`}
            onClick={() => setOpen((v) => !v)}
            aria-label={`What is ${desc.title}?`}
            title="What is this?"
          >
            i
          </button>
        )}
      </header>

      {value !== undefined && value !== null && <div className="card-value">{value}</div>}
      {children}

      {open && desc && (
        <div className="popover" role="dialog" aria-label={desc.title}>
          <h4>{desc.title}</h4>
          <p className="popover-what">{desc.what}</p>
          <ul className="popover-details">
            {desc.details.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>

          {settings && (
            <div className="popover-settings">
              <span className="popover-settings-label">Adjust</span>
              {settings}
            </div>
          )}

          <div className="popover-actions">
            <button className="btn btn-small" onClick={copyInfo}>Copy explanation</button>
            {actions?.map((a) => (
              <button key={a.label} className="btn btn-small" onClick={a.onClick}>
                {a.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

// ---- Shared editable controls used inside popovers --------------------------

export function ThresholdSlider({ label = 'Alert threshold', value, onChange, min = 10, max = 100, suffix = '%' }) {
  return (
    <label className="setting-row">
      <span>
        {label}: <b>{value}{suffix}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  )
}

export function UnitToggle({ unit, onChange }) {
  return (
    <div className="setting-row setting-inline">
      <span>Temperature</span>
      <div className="seg">
        <button className={unit === 'c' ? 'seg-on' : ''} onClick={() => onChange('c')}>°C</button>
        <button className={unit === 'f' ? 'seg-on' : ''} onClick={() => onChange('f')}>°F</button>
      </div>
    </div>
  )
}

export function RefreshSelect({ refreshMs, onChange }) {
  const opts = [
    [1000, '1s'],
    [2000, '2s'],
    [5000, '5s'],
    [10000, '10s']
  ]
  return (
    <div className="setting-row setting-inline">
      <span>Update every</span>
      <div className="seg">
        {opts.map(([ms, label]) => (
          <button key={ms} className={refreshMs === ms ? 'seg-on' : ''} onClick={() => onChange(ms)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}