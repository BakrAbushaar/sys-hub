// Lightweight SVG/CSS charts — no chart library needed. Everything is pure
// props-in, pixels-out, and colors come from CSS variables so the theme stays
// consistent.

import React, { useId } from 'react'
import { LEVEL_COLOR, level as levelFn } from '../health.js'

// ---- Sparkline with soft area fill ---------------------------------------
export function Sparkline({ data = [], color = 'var(--accent)', height = 48, max }) {
  const gid = useId().replace(/[:]/g, '')
  if (!data.length) return <div className="spark-empty" style={{ height }} />

  const top = Math.max(max || 0, ...data, 1)
  const n = data.length
  const pts = data.map((v, i) => {
    const x = (i / Math.max(1, n - 1)) * 100
    const y = height - 3 - (v / top) * (height - 8)
    return `${x.toFixed(2)},${y.toFixed(2)}`
  })
  const areaPath = `M0,${height} L${pts.join(' L')} L100,${height} Z`

  return (
    <svg className="spark" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" style={{ height }}>
      <defs>
        <linearGradient id={`g${gid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.12" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#g${gid})`} stroke="none" />
      <polyline
        points={pts.join(' ')}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
          </svg>
  )
}

// ---- Circular gauge -------------------------------------------------------
export function GaugeRing({ pct = 0, size = 132, stroke = 8, level, color, label, sub }) {
  color = color || LEVEL_COLOR[level || 'ok']
  const gid = useId().replace(/[:]/g, '')
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const clamped = Math.max(0, Math.min(100, pct))
  return (
    <div className="gauge" style={{ width: size, height: size }}>
      <svg width={size} height={size}>
        <defs>
          <linearGradient id={`rg${gid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={color} />
            <stop offset="100%" stopColor={color} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#rg${gid})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(clamped / 100) * c} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dasharray 0.6s cubic-bezier(.4,0,.2,1)' }}
        />
      </svg>
      <div className="gauge-center">
        <span className="gauge-value">{Math.round(clamped)}%</span>
        {label && <span className="gauge-label">{label}</span>}
        {sub && <span className="gauge-sub">{sub}</span>}
      </div>
    </div>
  )
}

// ---- Horizontal meter bar --------------------------------------------------
export function BarMeter({ pct = 0, color, warn = false, level }) {
  const clamped = Math.max(0, Math.min(100, pct))
  const lvl = level || (warn ? 'warn' : 'ok')
  return (
    <div className="bar-track">
      <div
        className={`bar-fill bar-${lvl}`}
        style={{ width: `${clamped}%`, background: color || undefined }}
      />
    </div>
  )
}

// ---- Per-core heatmap grid --------------------------------------------------
export function CoreGrid({ cores = [], threshold = 85, critical = 95 }) {
  if (!cores.length) return <div className="muted small">No per-core data.</div>
  return (
    <div className="core-grid">
      {cores.map((c) => {
        const intensity = Math.max(0.06, Math.min(1, c.loadPct / 100))
        const lvl = levelFn(c.loadPct, threshold, critical)
        const hot = lvl !== 'ok'
        return (
          <div
            key={c.core}
            className={`core-cell ${hot ? 'core-hot' : ''}`}
            title={`Core ${c.core}: ${Math.round(c.loadPct)}%`}
            style={{ background: `color-mix(in srgb, ${LEVEL_COLOR[lvl]} ${Math.round(intensity * 70)}%, var(--surface))` }}
          >
            <span>{c.core}</span>
          </div>
        )
      })}
    </div>
  )
}

// ---- Stacked breakdown bar (memory composition etc.) ------------------------
export function StackBar({ segments = [] }) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0) || 1
  return (
    <div className="stack-bar">
      {segments.map((seg, i) => (
        <div
          key={i}
          className="stack-seg"
          style={{ width: `${(Math.max(0, seg.value) / total) * 100}%`, background: seg.color }}
          title={`${seg.label}: ${seg.text || seg.value}`}
        />
      ))}
    </div>
  )
}