import React from 'react'
import { LEVEL_TEXT, machineHealth } from '../health.js'
import { mainGpu } from '../oc.mjs'
import { fmtGb, fmtPct, fmtRate, fmtTemp } from '../format.js'
import { BarMeter } from './charts.jsx'
import Icon from './Icon.jsx'

function totalRate(interfaces, key) {
  if (!interfaces?.length || !interfaces.every(n => Number.isFinite(n[key]) && n[key] >= 0)) return null
  return interfaces.reduce((sum, n) => sum + n[key], 0)
}

function buildNodes(staticInfo, live, config) {
  const { cpu: cpuPct, memPct, fullest, cpuLevel, memLevel, diskLevel } = machineHealth(staticInfo, live, config)
  const gpu = mainGpu(staticInfo.gpus)
  const rx = totalRate(live?.net, 'rxSec')
  const tx = totalRate(live?.net, 'txSec')
  const temp = live?.cpu?.tempC

  return [
    { id: 'cpu', title: 'Processor', sub: staticInfo.cpu.brand, value: fmtPct(cpuPct), extra: Number.isFinite(temp) ? fmtTemp(temp, config.tempUnit) : '', pct: cpuPct, level: cpuLevel },
    { id: 'memory', title: 'Memory', sub: live?.mem ? `${fmtGb(live.mem.usedGb)} of ${fmtGb(live.mem.totalGb)}` : fmtGb(staticInfo.memTotalGb), value: fmtPct(memPct), pct: memPct, level: memLevel },
    { id: 'gpu', title: 'Graphics', sub: gpu?.model || 'No adapter reported', value: gpu?.memoryGb ? fmtGb(gpu.memoryGb) : '', neutral: true },
    { id: 'storage', title: 'Storage', sub: fullest ? `Fullest: ${fullest.mount || fullest.fs}` : 'No volume readings', value: fullest ? fmtPct(fullest.usePct) : '', pct: fullest?.usePct, level: diskLevel },
    { id: 'network', title: 'Network', sub: rx === null && tx === null ? 'Throughput unavailable' : `↓ ${fmtRate(rx)}  ↑ ${fmtRate(tx)}`, neutral: true },
    { id: 'software', title: 'System', sub: staticInfo.os.distro || staticInfo.os.platform, neutral: true }
  ]
}

export default function HealthCards({ staticInfo, live, config, onOpen }) {
  const Card = onOpen ? 'button' : 'article'
  return (
    <div className="health-grid">
      {buildNodes(staticInfo, live, config).map(n => (
        <Card className="health-tile" key={n.id} onClick={onOpen ? () => onOpen(n.id) : undefined}>
          <span><Icon name={n.id} size={16} /> {n.title}</span>
          <strong>{n.value || n.sub}</strong>
          {n.value && <small>{n.sub}</small>}
          {Number.isFinite(n.pct) && <BarMeter pct={n.pct} level={n.level} />}
          {!n.neutral && <small>{LEVEL_TEXT[n.level] || 'Unavailable'} {n.extra}</small>}
        </Card>
      ))}
    </div>
  )
}
