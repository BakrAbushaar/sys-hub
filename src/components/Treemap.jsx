// Treemap: area = size. The 5 biggest items wear the colour-blind-safe category hues (fixed
// order, validated); everything else is neutral "other". Labels sit inside tiles, a tooltip shows
// on hover/focus, and a plain list underneath doubles as the table view.
import React, { useEffect, useRef, useState } from 'react'
import { squarify, fmtBytes } from '../treemap.mjs'

export const SLOTS = ['var(--c-cpu)', 'var(--c-disk)', 'var(--c-net)', 'var(--c-mem)', 'var(--c-gpu)'] // validated order
const GAP = 2

export default function Treemap({ items, height = 360, onOpen, label = 'Treemap', colorOf }) {
  const box = useRef(null)
  const [width, setWidth] = useState(0)
  const [tip, setTip] = useState(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const total = items.reduce((s, i) => s + i.value, 0)
  // Layout returns copies, so match by key (never by object identity).
  const rank = new Map([...items].sort((a, b) => b.value - a.value).filter((i) => !i.other).map((it, i) => [it.key, i]))
  const color = (it) => (colorOf ? colorOf(it) : rank.get(it.key) < SLOTS.length ? SLOTS[rank.get(it.key)] : null)
  const tiles = width ? squarify(items, { x: 0, y: 0, w: width, h: height }) : []

  return (
    <div className="tm" ref={box} style={{ height }} role="list" aria-label={label} onMouseLeave={() => setTip(null)}>
      {tiles.map((t, i) => {
        const c = color(t)
        const big = t.w > 74 && t.h > 38
        const show = (e) => setTip({ t, x: t.x + t.w / 2, y: t.y })
        return (
          <button
            key={t.key ?? i}
            role="listitem"
            className={`tm-tile ${c ? '' : 'tm-other'} ${onOpen && t.openable ? 'tm-open' : ''}`}
            style={{ left: t.x + GAP / 2, top: t.y + GAP / 2, width: Math.max(0, t.w - GAP), height: Math.max(0, t.h - GAP), '--tc': c || 'var(--faint)' }}
            onMouseEnter={show}
            onFocus={show}
            onBlur={() => setTip(null)}
            onClick={() => onOpen && t.openable && onOpen(t)}
            aria-label={`${t.name}: ${fmtBytes(t.value)}, ${((t.value / total) * 100).toFixed(1)}%${onOpen && t.openable ? '. Open' : ''}`}
          >
            {big && (
              <span className="tm-label">
                <b>{t.name}</b>
                <small>{t.detail || `${fmtBytes(t.value)} · ${((t.value / total) * 100).toFixed(0)}%`}</small>
              </span>
            )}
          </button>
        )
      })}
      {tip && (
        <div className="tm-tip" style={{ left: Math.min(Math.max(tip.x, 90), width - 90), top: Math.max(tip.y - 8, 0) }}>
          <b>{tip.t.name}</b>
          <span>{tip.t.detail || `${fmtBytes(tip.t.value)} · ${((tip.t.value / total) * 100).toFixed(1)}%`}{tip.t.sub ? ` · ${tip.t.sub}` : ''}</span>
          {onOpen && tip.t.openable && <span className="muted">Click to look inside</span>}
        </div>
      )}
    </div>
  )
}
