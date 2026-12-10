import React, { useState } from 'react'
import { BarMeter } from '../components/charts.jsx'
import { fmtGb, fmtPct, fmtUptime, fmtTemp } from '../format.js'
import { mainGpu } from '../oc.mjs'
import { levelOf, machineHealth } from '../health.js'
import HealthCards from '../components/HealthCards.jsx'
import More, { Details } from '../components/More.jsx'

const MODE_KEY = 'syshub.overviewMode'
function savedMode() {
  try { return localStorage.getItem(MODE_KEY) === 'advanced' ? 'advanced' : 'simple' } catch { return 'simple' }
}

export default function Overview({ staticInfo, live, config, setSection }) {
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
          <p>{mode === 'simple' ? 'Live readings for this PC. Select a card to inspect its component.' : 'Troubleshooting tools and hardware inventory.'}</p>
        </div>
        <div className="seg" role="tablist" aria-label="Detail level">
          <button role="tab" aria-selected={mode === 'simple'} className={mode === 'simple' ? 'seg-on' : ''} onClick={() => setMode('simple')}>Simple</button>
          <button role="tab" aria-selected={mode === 'advanced'} className={mode === 'advanced' ? 'seg-on' : ''} onClick={() => setMode('advanced')}>Advanced</button>
        </div>
      </header>
      {mode === 'simple' ? <Simple s={staticInfo} live={live} config={config} setSection={setSection} /> : <Advanced setSection={setSection} s={staticInfo} live={live} config={config} />}
    </div>
  )
}

function osName(s) {
  return `${s.os.distro || s.os.platform} ${s.os.release}`.trim()
}

function Simple({ s, live, config, setSection }) {
  const gpu = mainGpu(s.gpus)
  const parts = s.disks.partitions.filter((p) => p.sizeGb > 0)
  const total = parts.reduce((a, p) => a + p.sizeGb, 0)
  const free = parts.reduce((a, p) => a + (p.sizeGb - p.usedGb), 0)
  const ram = s.memModules?.[0]
  const { cpu: cpuPct, memPct, memLevel, diskLevel, cpuLevel } = machineHealth(s, live, config)
  const temp = live?.cpu?.tempC

  return (
    <>
      <HealthCards staticInfo={s} live={live} config={config} onOpen={setSection} />

      <h2 className="section-title">What’s inside <span className="muted">· click › for more</span></h2>
      <div className="spec">
        <More icon="cpu" cat="cpu" label="Processor" value={s.cpu.brand} level={cpuLevel} hint="Cores, clocks, load and temperature">
          <Details rows={[
            ['Cores / threads', `${s.cpu.physicalCores} / ${s.cpu.logicalCores}`],
            ['Base clock', s.cpu.speedGhz ? `${s.cpu.speedGhz} GHz` : ''],
            ['Current clock', live?.cpu?.speedGhz ? `${live.cpu.speedGhz.toFixed(2)} GHz` : ''],
            ['Load now', fmtPct(cpuPct)],
            ['Temperature', Number.isFinite(temp) ? fmtTemp(temp, config.tempUnit) : 'not reported']
          ]} />
          <MeterRow label="Load" pct={cpuPct} lvl={levelOf('cpu', cpuPct, config)} />
        </More>
        <More icon="memory" cat="mem" label="Memory" value={`${fmtGb(s.memTotalGb)}${ram?.type ? ` ${ram.type}` : ''}${ram?.clockMhz ? ` · ${ram.clockMhz} MHz` : ''}`} level={memLevel} hint="Each RAM stick and what’s in use">
          <MeterRow label="In use" pct={memPct} lvl={levelOf('mem', memPct, config)} />
          <Details rows={(s.memModules || []).map((m, i) => [`Stick ${i + 1}`, `${fmtGb(m.sizeGb)} ${m.type} ${m.clockMhz ? m.clockMhz + ' MHz' : ''} ${m.manufacturer}`.trim()])} />
        </More>
        <More icon="gpu" cat="gpu" label="Graphics" value={gpu?.model || 'No adapter reported'} hint="Every graphics adapter, video memory and driver">
          <Details rows={s.gpus.map((g, i) => [g.model || `Adapter ${i + 1}`, [g.vendor, g.memoryGb ? `${fmtGb(g.memoryGb)} VRAM` : '', g.driver && `driver ${g.driver}`].filter(Boolean).join(' · ')])} />
        </More>
        <More icon="storage" cat="disk" label="Storage" value={`${fmtGb(total)} total · ${free === 0 && parts.length ? '0 GB' : fmtGb(free)} free`} level={diskLevel} hint="How full each drive is">
          {parts.map((p, i) => <MeterRow key={i} label={`${p.mount || p.fs}`} pct={p.usePct} lvl={levelOf('disk', p.usePct, config)} />)}
          <button className="btn btn-small" style={{ marginTop: 8 }} onClick={() => setSection('disks')}>Open Disk setup</button>
        </More>
        <More icon="overclock" cat="sys" label="Motherboard" value={s.board?.model || '—'} hint="Board maker and BIOS version">
          <Details rows={[['Maker', s.board?.manufacturer], ['BIOS', [s.bios?.vendor, s.bios?.version].filter(Boolean).join(' · ')], ['BIOS date', s.bios?.date]]} />
        </More>
        <More icon="software" cat="sys" label="System" value={osName(s)} hint="Build, architecture, computer name, uptime">
          <Details rows={[['Build', s.os.kernel], ['Architecture', s.os.arch], ['Computer name', s.os.hostname], ['User', s.user], ['On for', s.uptimeSec ? fmtUptime(s.uptimeSec) : '']]} />
        </More>
      </div>
    </>
  )
}

function MeterRow({ label, pct, lvl }) {
  return (
    <div className="meter">
      <span className="small">{label}</span>
      {Number.isFinite(pct) ? <BarMeter pct={pct} level={lvl} /> : <span />}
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
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c === '' ? '—' : c ?? '—'}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </>
  )
}

function Advanced({ s, live, config, setSection }) {
  return (
    <>
      <div className="page-actions">
        {[['health', 'Run health checks'], ['network', 'Inspect network'], ['software', 'Inspect processes']].map(([id, label]) =>
          <button key={id} className="btn" onClick={() => setSection(id)}>{label}</button>
        )}
      </div>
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
