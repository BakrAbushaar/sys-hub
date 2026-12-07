// Live diagram of the PC: every part wired to the motherboard, coloured by health.
// Click a part to open its page.
import React from 'react'
import { LEVEL_COLOR, LEVEL_TEXT, levelOf, tempLevel } from '../health.js'

const CAT = { cpu: 'var(--c-cpu)', memory: 'var(--c-mem)', gpu: 'var(--c-gpu)', storage: 'var(--c-disk)', network: 'var(--c-net)', software: 'var(--c-sys)' }
const ICON = { cpu: 'M7 7h10v10H7zM10 10h4v4h-4zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4', memory: 'M3 7h18v8H3zM6 15v3M10 15v3M14 15v3M18 15v3', gpu: 'M3 5h18v11H3zM8 20h8M12 16v4', storage: 'M3 13h18v6H3zM5 13l2-8h10l2 8', network: 'M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0', software: 'M4 5h16v14H4zM7 9l3 3-3 3M12 15h5' }
import { mainGpu } from '../oc.mjs'
import { fmtGb, fmtPct, fmtRate, fmtTemp } from '../format.js'

const W = 820
const H = 340
const NODE_W = 210
const NODE_H = 78
const BOARD = { x: W / 2, y: H / 2 }

// Positions around the board (centre points).
const SLOTS = {
  cpu: { x: 130, y: 64 },
  memory: { x: W - 130, y: 64 },
  gpu: { x: 130, y: H / 2 },
  storage: { x: W - 130, y: H / 2 },
  network: { x: 130, y: H - 64 },
  software: { x: W - 130, y: H - 64 }
}

const short = (s, n = 26) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '')

export function buildNodes(staticInfo, live, config) {
  const cpuPct = live?.cpu?.loadPct ?? 0
  const memPct = live?.mem?.totalGb ? (live.mem.usedGb / live.mem.totalGb) * 100 : 0
  const parts = staticInfo.disks.partitions.filter((p) => p.sizeGb > 0)
  const fullest = parts.slice().sort((a, b) => b.usePct - a.usePct)[0]
  const gpu = mainGpu(staticInfo.gpus)
  const rx = (live?.net || []).reduce((s, n) => s + n.rxSec, 0)
  const tx = (live?.net || []).reduce((s, n) => s + n.txSec, 0)
  const temp = live?.cpu?.tempC
  const cpuLevel = [levelOf('cpu', cpuPct, config), tempLevel(temp)].sort((a, b) => rank(b) - rank(a))[0]

  return [
    { id: 'cpu', title: 'Processor', sub: short(staticInfo.cpu.brand), value: fmtPct(cpuPct), extra: Number.isFinite(temp) ? fmtTemp(temp, config.tempUnit) : '', pct: cpuPct, level: cpuLevel },
    { id: 'memory', title: 'Memory', sub: live?.mem ? `${fmtGb(live.mem.usedGb)} of ${fmtGb(live.mem.totalGb)}` : fmtGb(staticInfo.memTotalGb), value: fmtPct(memPct), pct: memPct, level: levelOf('mem', memPct, config) },
    { id: 'gpu', title: 'Graphics', sub: short(gpu?.model || 'Built-in graphics'), value: gpu?.memoryGb ? fmtGb(gpu.memoryGb) : '', level: 'ok', neutral: true },
    { id: 'storage', title: 'Storage', sub: fullest ? `Fullest: ${fullest.mount || fullest.fs}` : 'No drives', value: fullest ? fmtPct(fullest.usePct) : '', pct: fullest?.usePct, level: fullest ? levelOf('disk', fullest.usePct, config) : 'ok' },
    { id: 'network', title: 'Network', sub: `↓ ${fmtRate(rx)}  ↑ ${fmtRate(tx)}`, value: '', level: 'ok', neutral: true, active: rx + tx > 50_000 },
    { id: 'software', title: 'System', sub: short(`${staticInfo.os.distro || staticInfo.os.platform}`), value: '', level: 'ok', neutral: true }
  ]
}

const rank = (l) => ({ ok: 0, warn: 1, bad: 2 })[l]

export default function SystemMap({ staticInfo, live, config, onOpen }) {
  const nodes = buildNodes(staticInfo, live, config)
  const worst = nodes.filter((n) => n.level !== 'ok').sort((a, b) => rank(b.level) - rank(a.level))
  const headline = !worst.length
    ? 'Everything looks healthy'
    : `${worst.map((n) => n.title).join(', ')} ${worst.length === 1 ? 'is' : 'are'} ${worst[0].level === 'bad' ? 'critical' : 'getting high'}`

  return (
    <div className="map">
      <div className="map-head">
        <span className={`map-status map-${worst[0]?.level || 'ok'}`}>{headline}</span>
        <span className="legend">
          {['ok', 'warn', 'bad'].map((l) => (
            <span key={l}><i style={{ background: LEVEL_COLOR[l] }} />{LEVEL_TEXT[l]}</span>
          ))}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="map-svg" role="group" aria-label="System diagram">
        {nodes.map((n) => {
          const s = SLOTS[n.id]
          const fromX = s.x < BOARD.x ? s.x + NODE_W / 2 : s.x - NODE_W / 2
          const toX = s.x < BOARD.x ? BOARD.x - 105 : BOARD.x + 105
          const midX = (fromX + toX) / 2
          return (
            <path
              key={`w-${n.id}`}
              d={`M${fromX},${s.y} C${midX},${s.y} ${midX},${BOARD.y} ${toX},${BOARD.y}`}
              className={`wire ${n.active ? 'wire-active' : ''}`}
              stroke={CAT[n.id]}
            />
          )
        })}

        <g className="board">
          <rect x={BOARD.x - 105} y={BOARD.y - 44} width="210" height="88" rx="8" />
          <text x={BOARD.x} y={BOARD.y - 8} textAnchor="middle" className="node-title">Motherboard</text>
          <text x={BOARD.x} y={BOARD.y + 14} textAnchor="middle" className="node-sub">{short(staticInfo.board?.model || 'Unknown', 30)}</text>
        </g>

        {nodes.map((n) => {
          const s = SLOTS[n.id]
          const x = s.x - NODE_W / 2
          const y = s.y - NODE_H / 2
          const color = n.neutral ? 'var(--text)' : LEVEL_COLOR[n.level]
          const border = n.level === 'ok' || n.neutral ? 'var(--border)' : LEVEL_COLOR[n.level]
          return (
            <g
              key={n.id}
              className="node"
              tabIndex={0}
              role="button"
              aria-label={`${n.title}: ${n.value || n.sub}. ${n.neutral ? '' : LEVEL_TEXT[n.level]}. Open details`}
              onClick={() => onOpen(n.id)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpen(n.id)}
            >
              <rect x={x} y={y} width={NODE_W} height={NODE_H} rx="12" style={{ stroke: border, strokeWidth: n.level === 'ok' || n.neutral ? 1 : 2 }} />
              <rect x={x + 12} y={y + 11} width="24" height="24" rx="7" fill={CAT[n.id]} opacity="0.16" />
              <g transform={`translate(${x + 16} ${y + 15}) scale(0.6667)`}><path d={ICON[n.id]} fill="none" stroke={CAT[n.id]} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></g>
              {!n.neutral && <circle cx={x + 44} cy={y + 23} r="4" fill={color} />}
              <text x={x + (n.neutral ? 44 : 54)} y={y + 28} className="node-title">{n.title}</text>
              <text x={x + NODE_W - 14} y={y + 25} textAnchor="end" className="node-value" fill={n.neutral ? 'var(--text)' : color}>{n.value}</text>
              <text x={x + 14} y={y + 47} className="node-sub">{n.sub}</text>
              {Number.isFinite(n.pct) && (
                <>
                  <rect x={x + 14} y={y + 58} width={NODE_W - 28} height="5" rx="2.5" className="node-track" />
                  <rect x={x + 14} y={y + 58} width={Math.max(0, Math.min(1, n.pct / 100)) * (NODE_W - 28)} height="5" rx="2.5" fill={color} style={{ transition: 'width .4s' }} />
                </>
              )}
              {n.extra && <text x={x + NODE_W - 14} y={y + 47} textAnchor="end" className="node-sub">{n.extra}</text>}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
