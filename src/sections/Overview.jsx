import React, { useState } from 'react'
import { BarMeter } from '../components/charts.jsx'
import { fmtGb, fmtPct, fmtUptime, fmtTemp } from '../format.js'
import { mainGpu } from '../oc.mjs'

const MODE_KEY = 'syshub.overviewMode'
function savedMode() {
  try { return localStorage.getItem(MODE_KEY) || 'simple' } catch { return 'simple' }
}

export default function Overview({ staticInfo, live, config }) {
  const [mode, setModeState] = useState(savedMode)
  const setMode = (m) => {
    setModeState(m)
    try { localStorage.setItem(MODE_KEY, m) } catch { /* private mode: not remembered */ }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Overview</h1>
          <p>{mode === 'simple' ? 'What’s inside this PC, in plain words.' : 'The full spec sheet: every part, model and number SysHub can read.'}</p>
        </div>
        <div className="seg" role="tablist" aria-label="Detail level">
          <button role="tab" aria-selected={mode === 'simple'} className={mode === 'simple' ? 'seg-on' : ''} onClick={() => setMode('simple')}>Simple</button>
          <button role="tab" aria-selected={mode === 'advanced'} className={mode === 'advanced' ? 'seg-on' : ''} onClick={() => setMode('advanced')}>Advanced</button>
        </div>
      </header>
      {mode === 'simple' ? <Simple s={staticInfo} live={live} config={config} /> : <Advanced s={staticInfo} live={live} config={config} />}
    </div>
  )
}

function osName(s) {
  return `${s.os.distro || s.os.platform} ${s.os.release}`.trim()
}

function Simple({ s, live, config }) {
  const gpu = mainGpu(s.gpus)
  const parts = s.disks.partitions.filter((p) => p.sizeGb > 0)
  const total = parts.reduce((a, p) => a + p.sizeGb, 0)
  const free = parts.reduce((a, p) => a + (p.sizeGb - p.usedGb), 0)
  const ram = s.memModules?.[0]
  const memPct = live?.mem?.totalGb ? (live.mem.usedGb / live.mem.totalGb) * 100 : 0
  const fullest = parts.slice().sort((a, b) => b.usePct - a.usePct)[0]

  const rows = [
    ['Processor', s.cpu.brand, `${s.cpu.physicalCores} cores · ${s.cpu.logicalCores} threads`],
    ['Memory', `${fmtGb(s.memTotalGb)}${ram?.type ? ` ${ram.type}` : ''}`, ram?.clockMhz ? `${ram.clockMhz} MHz` : ''],
    ['Graphics', gpu?.model || 'Built-in graphics', gpu?.memoryGb ? `${fmtGb(gpu.memoryGb)} video memory` : ''],
    ['Storage', `${fmtGb(total)} total`, `${fmtGb(free)} free`],
    ['Motherboard', s.board?.model || '—', s.board?.manufacturer || ''],
    ['System', osName(s), s.uptimeSec ? `on for ${fmtUptime(s.uptimeSec)}` : '']
  ]

  return (
    <>
      <div className="spec">
        {rows.map(([label, value, hint]) => (
          <div className="spec-row" key={label}>
            <span className="spec-label">{label}</span>
            <span className="spec-value">{value}</span>
            <span className="spec-hint">{hint}</span>
          </div>
        ))}
      </div>

      <h2 className="section-title">Right now</h2>
      <div className="spec" style={{ padding: '8px 16px' }}>
        <Meter label="Processor busy" pct={live?.cpu?.loadPct ?? 0} warn={(live?.cpu?.loadPct ?? 0) >= config.thresholds.cpu} />
        <Meter label="Memory in use" pct={memPct} warn={memPct >= config.thresholds.mem} />
        {fullest && <Meter label={`Drive ${fullest.mount || fullest.fs} used`} pct={fullest.usePct} warn={fullest.usePct >= config.thresholds.disk} />}
        {Number.isFinite(live?.cpu?.tempC) && (
          <div className="meter"><span className="small">CPU temperature</span><span /><span className="meter-val">{fmtTemp(live.cpu.tempC, config.tempUnit)}</span></div>
        )}
      </div>
    </>
  )
}

function Meter({ label, pct, warn }) {
  return (
    <div className="meter">
      <span className="small">{label}</span>
      <BarMeter pct={pct} warn={warn} />
      <span className="meter-val">{fmtPct(pct)}</span>
    </div>
  )
}

function KV({ title, rows }) {
  const shown = rows.filter(([, v]) => v !== undefined && v !== null && v !== '')
  if (!shown.length) return null
  return (
    <>
      <h2 className="section-title">{title}</h2>
      <div className="tbl-wrap">
        <table className="tbl kv"><tbody>
          {shown.map(([k, v]) => <tr key={k}><td>{k}</td><td>{v}</td></tr>)}
        </tbody></table>
      </div>
    </>
  )
}

function Table({ title, cols, rows }) {
  if (!rows.length) return null
  return (
    <>
      <h2 className="section-title">{title}</h2>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c || '—'}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </>
  )
}

function Advanced({ s, live, config }) {
  return (
    <>
      <KV title="System" rows={[
        ['Operating system', osName(s)],
        ['Kernel / build', s.os.kernel],
        ['Architecture', s.os.arch],
        ['Computer name', s.os.hostname],
        ['User', s.user],
        ['Uptime', fmtUptime(s.uptimeSec)]
      ]} />
      <KV title="Processor" rows={[
        ['Model', s.cpu.brand],
        ['Vendor', s.cpu.manufacturer],
        ['Cores / threads', `${s.cpu.physicalCores} / ${s.cpu.logicalCores}`],
        ['Base clock', s.cpu.speedGhz ? `${s.cpu.speedGhz} GHz` : ''],
        ['Current clock', live?.cpu?.speedGhz ? `${live.cpu.speedGhz.toFixed(2)} GHz` : ''],
        ['Temperature', Number.isFinite(live?.cpu?.tempC) ? fmtTemp(live.cpu.tempC, config.tempUnit) : 'not reported'],
        ['Sockets', s.cpu.sockets]
      ]} />
      <KV title="Motherboard & BIOS" rows={[
        ['Board', [s.board?.manufacturer, s.board?.model].filter(Boolean).join(' ')],
        ['BIOS', [s.bios?.vendor, s.bios?.version].filter(Boolean).join(' · ')],
        ['BIOS date', s.bios?.date]
      ]} />
      <Table title={`Memory · ${fmtGb(s.memTotalGb)} total`} cols={['Slot', 'Size', 'Type', 'Speed', 'Brand', 'Part number']}
        rows={(s.memModules || []).map((m, i) => [i + 1, fmtGb(m.sizeGb), m.type, m.clockMhz ? `${m.clockMhz} MHz` : '', m.manufacturer, m.partNum])} />
      <Table title="Graphics" cols={['Model', 'Vendor', 'Video memory', 'Driver']}
        rows={s.gpus.map((g) => [g.model, g.vendor, g.memoryGb ? fmtGb(g.memoryGb) : '', g.driver])} />
      <Table title="Displays" cols={['Display', 'Resolution', 'Refresh', 'Scale', 'Main']}
        rows={s.displays.map((d) => [[d.vendor, d.model].filter(Boolean).join(' '), d.width ? `${d.width} × ${d.height}` : '', d.refreshHz ? `${d.refreshHz} Hz` : '', d.scale ? `${Math.round(d.scale * 100)}%` : '', d.main ? 'Yes' : ''])} />
      <Table title="Drives" cols={['Drive', 'Type', 'Interface', 'Size']}
        rows={s.disks.physical.map((d) => [d.name, d.type, d.protocol, fmtGb(d.sizeGb)])} />
      <Table title="Volumes" cols={['Volume', 'File system', 'Size', 'Used']}
        rows={s.disks.partitions.filter((p) => p.sizeGb > 0).map((p) => [p.mount || p.fs, p.type, fmtGb(p.sizeGb), `${fmtGb(p.usedGb)} (${fmtPct(p.usePct)})`])} />
      <Table title="Network" cols={['Adapter', 'IPv4', 'MAC', 'Kind']}
        rows={s.interfaces.filter((n) => n.ip4 || n.mac).map((n) => [n.iface, n.ip4, n.mac, n.wireless ? 'Wi-Fi' : 'Wired'])} />
      <KV title="Gateway & battery" rows={[
        ['Default gateway', s.gateway?.address],
        ['Battery', s.battery?.hasBattery ? `${s.battery.percent ?? '?'}%${s.battery.isCharging ? ', charging' : ''}` : 'None (desktop)']
      ]} />
    </>
  )
}

export function Fact({ label, value }) {
  return (
    <div className="fact">
      <span className="fact-label">{label}</span>
      <span className="fact-value">{value || '—'}</span>
    </div>
  )
}
