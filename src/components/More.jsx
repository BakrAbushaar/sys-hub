// A row with a › arrow: hovering shows what's inside, clicking opens the details.
import React, { useId, useState } from 'react'

export default function More({ label, value, hint, level, children, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  return (
    <div className={`more ${open ? 'more-open' : ''}`}>
      <button className="more-row" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} data-hint={open ? undefined : hint}>
        <span className="spec-label">{label}</span>
        <span className="spec-value">
          {level && <i className={`dot dot-${level}`} />}
          {value}
        </span>
        <span className="more-arrow" aria-hidden>›</span>
      </button>
      {open && <div className="more-body" id={id}>{children}</div>}
    </div>
  )
}

// Simple label/value list for inside a More body.
export function Details({ rows }) {
  return (
    <dl className="details">
      {rows.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => (
        <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>
      ))}
    </dl>
  )
}
