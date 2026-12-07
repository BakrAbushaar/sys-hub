// Live diagram of the PC: every part wired to the motherboard, coloured by health.
// Click a part to open its page.
import React from 'react'
import { LEVEL_COLOR, LEVEL_TEXT, levelOf, tempLevel } from '../health.js'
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
              stroke={n.neutral ? 'var(--border-strong)' : LEVEL_COLOR[n.level]}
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
          const color = n.neutral ? 'var(--border-strong)' : LEVEL_COLOR[n.level]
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
              <rect x={x} y={y} width={NODE_W} height={NODE_H} rx="8" style={{ stroke: color }} />
              {!n.neutral && <circle cx={x + 16} cy={y + 20} r="5" fill={color} />}
              <text x={x + (n.neutral ? 14 : 28)} y={y + 25} className="node-title">{n.title}</text>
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
