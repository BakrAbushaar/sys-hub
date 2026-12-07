import React, { useCallback, useEffect, useRef, useState } from 'react'
import SystemMap from '../components/SystemMap.jsx'
import { BarMeter } from '../components/charts.jsx'
import More, { Details } from '../components/More.jsx'
import { levelOf, tempLevel, LEVEL_TEXT } from '../health.js'
import { fmtGb, fmtPct, fmtTemp, fmtUptime } from '../format.js'

const hub = typeof window !== 'undefined' ? window.sysHub : null
const POLL_MS = 10000 // SSH opens a connection per check, so keep it gentle

// Browser preview: two demo machines.
const demo = (name, os, cpu, mem, disk) => ({
  ok: true,
  staticInfo: { os: { platform: os === 'linux' ? 'linux' : 'darwin', distro: os === 'linux' ? 'Ubuntu 24.04 LTS' : 'macOS 27.2', hostname: name, kernel: '', arch: '' }, uptimeSec: 86400 * 3, cpu: { brand: os === 'linux' ? 'AMD Ryzen 5 5500' : 'Apple M5 Max', physicalCores: 6, logicalCores: 12 }, memTotalGb: 16, board: { model: os === 'linux' ? 'QEMU Standard PC' : 'Mac Studio' }, disks: { physical: [], partitions: [{ mount: '/', sizeGb: 500, usedGb: 500 * disk / 100, usePct: disk }] }, gpus: [], displays: [], interfaces: [] },
  live: { cpu: { loadPct: cpu, tempC: 52 }, mem: { totalGb: 16, usedGb: 16 * mem / 100 }, net: [] }
})
const DEMO_LIST = [{ id: 'd1', kind: 'ssh', target: 'minecraft-vm', name: 'minecraft-vm' }, { id: 'd2', kind: 'agent', url: 'http://192.168.1.240:47800', name: 'Mac Studio' }]
const DEMO_DATA = { d1: demo('minecraft', 'linux', 34, 88, 97), d2: demo('Mac-Studio', 'mac', 6, 41, 40) }

function summary(staticInfo, live, config) {
  const cpu = live?.cpu?.loadPct ?? 0
  const memPct = live?.mem?.totalGb ? (live.mem.usedGb / live.mem.totalGb) * 100 : 0
  const parts = (staticInfo?.disks?.partitions || []).filter((p) => p.sizeGb > 0)
  const fullest = parts.slice().sort((a, b) => b.usePct - a.usePct)[0]
  const levels = [levelOf('cpu', cpu, config), levelOf('mem', memPct, config), fullest ? levelOf('disk', fullest.usePct, config) : 'ok', tempLevel(live?.cpu?.tempC)]
  const worst = levels.includes('bad') ? 'bad' : levels.includes('warn') ? 'warn' : 'ok'
  return { cpu, memPct, fullest, worst }
}

export default function MachinesSection({ staticInfo, live, config }) {
  const [list, setList] = useState(null)
  const [data, setData] = useState({}) // id -> {ok, staticInfo, live, error, at}
  const [open, setOpen] = useState(null) // machine id or 'local'
  const [adding, setAdding] = useState(false)
  const listRef = useRef([])

  const probeAll = useCallback(async (machines) => {
    if (!hub) return setData(DEMO_DATA)
    await Promise.all(machines.map(async (m) => {
      setData((d) => ({ ...d, [m.id]: { ...d[m.id], loading: true } }))
      try {
        const r = await hub.probeMachine(m.id)
        setData((d) => ({ ...d, [m.id]: r }))
      } catch (e) {
        setData((d) => ({ ...d, [m.id]: { ...d[m.id], ok: false, loading: false, error: e.message } }))
      }
    }))
  }, [])

  const reload = useCallback(async () => {
    const machines = hub ? await hub.listMachines() : DEMO_LIST
    listRef.current = machines
    setList(machines)
    probeAll(machines)
  }, [probeAll])

  useEffect(() => {
    reload()
    const t = setInterval(() => probeAll(listRef.current), POLL_MS)
    return () => clearInterval(t)
  }, [reload, probeAll])

  const remove = async (id) => {
    if (!window.confirm('Remove this machine from SysHub? Nothing changes on the machine itself.')) return
    if (hub) await hub.removeMachine(id)
    setOpen(null)
    reload()
  }

  if (open) {
    const m = open === 'local' ? { id: 'local', name: staticInfo.os.hostname || 'This PC' } : list.find((x) => x.id === open)
    const d = open === 'local' ? { ok: true, staticInfo, live } : data[open]
    return <MachineDetail m={m} d={d} config={config} onBack={() => setOpen(null)} onRemove={open === 'local' ? null : () => remove(open)} />
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Machines</h1>
          <p>Keep an eye on your other PCs, servers and VMs. Green is healthy, yellow is getting high, red is critical. Checked every {POLL_MS / 1000} seconds while this page is open.</p>
        </div>
        <div className="page-actions">
          <button className="btn btn-accent" onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Add machine'}</button>
        </div>
      </header>

      {adding && <AddMachine onAdded={() => { setAdding(false); reload() }} />}

      <div className="machine-grid">
        <MachineCard name={staticInfo.os.hostname || 'This PC'} sub="This PC" d={{ ok: true, staticInfo, live }} config={config} onOpen={() => setOpen('local')} />
        {list?.map((m) => (
          <MachineCard key={m.id} name={m.name} sub={m.kind === 'ssh' ? `SSH · ${m.target}` : `Agent · ${m.url.replace(/^https?:\/\//, '')}`} d={data[m.id]} config={config} onOpen={() => setOpen(m.id)} />
        ))}
      </div>
      {list && !list.length && !adding && (
        <p className="muted small" style={{ marginTop: 16 }}>No other machines yet. Press <b>Add machine</b>: pick one of your SSH hosts, or pair with SysHub running in agent mode.</p>
      )}
    </div>
  )
}

function MachineCard({ name, sub, d, config, onOpen }) {
  const s = d?.ok ? summary(d.staticInfo, d.live, config) : null
  const offline = d && !d.ok && !d.loading
  return (
    <button className={`machine card ${s ? `machine-${s.worst}` : ''}`} onClick={onOpen} aria-label={`${name}: ${offline ? 'offline' : s ? LEVEL_TEXT[s.worst] : 'checking'}. Open details`}>
      <div className="machine-head">
        <span className={`dot dot-${offline ? 'off' : s ? s.worst : 'off'}`} />
        <b>{name}</b>
        <span className="muted small machine-sub">{sub}</span>
      </div>
      {s ? (
        <>
          <div className="muted small machine-os">{d.staticInfo.os.distro} · {d.staticInfo.cpu.brand}</div>
          <MiniBar label="CPU" pct={s.cpu} lvl={levelOf('cpu', s.cpu, config)} />
          <MiniBar label="Memory" pct={s.memPct} lvl={levelOf('mem', s.memPct, config)} />
          {s.fullest && <MiniBar label={`Disk ${s.fullest.mount}`} pct={s.fullest.usePct} lvl={levelOf('disk', s.fullest.usePct, config)} />}
          <div className="muted tiny machine-foot">
            {Number.isFinite(d.live?.cpu?.tempC) ? `${fmtTemp(d.live.cpu.tempC, config.tempUnit)} · ` : ''}
            {d.staticInfo.uptimeSec ? `up ${fmtUptime(d.staticInfo.uptimeSec)}` : ''}
          </div>
        </>
      ) : offline ? (
        <p className="err small" style={{ margin: '8px 0 0' }}>{d.error || 'Offline'}</p>
      ) : (
        <p className="muted small" style={{ margin: '8px 0 0' }}>Checking…</p>
      )}
    </button>
  )
}

function MiniBar({ label, pct, lvl }) {
  return (
    <div className="meter machine-meter">
      <span className="small">{label}</span>
      <BarMeter pct={pct} level={lvl} />
      <span className="meter-val">{fmtPct(pct)}</span>
    </div>
  )
}

function MachineDetail({ m, d, config, onBack, onRemove }) {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <button className="btn btn-ghost btn-small" onClick={onBack} style={{ marginBottom: 8, paddingLeft: 0 }}>‹ All machines</button>
          <h1>{m.name}</h1>
          <p>{m.kind === 'ssh' ? `Read over SSH (${m.target}). Nothing is installed on it.` : m.kind === 'agent' ? `SysHub agent at ${m.url}` : 'This PC'}</p>
        </div>
        {onRemove && <div className="page-actions"><button className="btn btn-danger" onClick={onRemove}>Remove</button></div>}
      </header>
      {!d?.ok ? (
        <p className="note note-warn">{d?.error || 'Checking…'}</p>
      ) : (
        <>
          <SystemMap staticInfo={d.staticInfo} live={d.live} config={config} onOpen={() => {}} />
          <h2 className="section-title">Details</h2>
          <div className="spec">
            <More label="System" value={d.staticInfo.os.distro} hint="Kernel, architecture, uptime">
              <Details rows={[['Host name', d.staticInfo.os.hostname], ['Kernel', d.staticInfo.os.kernel], ['Architecture', d.staticInfo.os.arch], ['On for', d.staticInfo.uptimeSec ? fmtUptime(d.staticInfo.uptimeSec) : '']]} />
            </More>
            <More label="Processor" value={d.staticInfo.cpu.brand} level={levelOf('cpu', d.live.cpu.loadPct, config)} hint="Cores, load, temperature">
              <Details rows={[['Cores / threads', `${d.staticInfo.cpu.physicalCores} / ${d.staticInfo.cpu.logicalCores}`], ['Load now', fmtPct(d.live.cpu.loadPct)], ['Temperature', Number.isFinite(d.live.cpu.tempC) ? fmtTemp(d.live.cpu.tempC, config.tempUnit) : 'not reported']]} />
            </More>
            <More label="Memory" value={`${fmtGb(d.live.mem.usedGb)} of ${fmtGb(d.live.mem.totalGb)}`} level={levelOf('mem', (d.live.mem.usedGb / d.live.mem.totalGb) * 100, config)} hint="How much is in use">
              <MiniBar label="In use" pct={(d.live.mem.usedGb / d.live.mem.totalGb) * 100} lvl={levelOf('mem', (d.live.mem.usedGb / d.live.mem.totalGb) * 100, config)} />
            </More>
            <More label="Storage" value={`${d.staticInfo.disks.partitions.length} drive${d.staticInfo.disks.partitions.length === 1 ? '' : 's'}`} hint="How full each drive is" defaultOpen>
              {d.staticInfo.disks.partitions.map((p, i) => <MiniBar key={i} label={`${p.mount} · ${fmtGb(p.sizeGb)}`} pct={p.usePct} lvl={levelOf('disk', p.usePct, config)} />)}
            </More>
          </div>
        </>
      )}
    </div>
  )
}

function AddMachine({ onAdded }) {
  const [kind, setKind] = useState('ssh')
  const [hosts, setHosts] = useState([])
  const [target, setTarget] = useState('')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { hub ? hub.sshHosts().then(setHosts).catch(() => {}) : setHosts(['mac', 'pve', 'minecraft-vm']) }, [])

  const add = async () => {
    setErr(null)
    setBusy(true)
    try {
      const machine = kind === 'ssh' ? { kind, target, name } : { kind, url, token, name }
      if (hub) {
        const saved = await hub.addMachine(machine)
        await hub.probeMachine(saved.id).catch((e) => { throw new Error(`Saved, but the first check failed: ${e.message}`) })
      }
      onAdded()
    } catch (e) {
      setErr(e.message)
      if (e.message.startsWith('Saved')) onAdded()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="spec add-machine">
      <div className="set-row">
        <span>How to connect</span>
        <div className="seg" role="radiogroup" aria-label="Connection type">
          <button role="radio" aria-checked={kind === 'ssh'} className={kind === 'ssh' ? 'seg-on' : ''} onClick={() => setKind('ssh')}>SSH (nothing to install)</button>
          <button role="radio" aria-checked={kind === 'agent'} className={kind === 'agent' ? 'seg-on' : ''} onClick={() => setKind('agent')}>SysHub agent</button>
        </div>
      </div>
      {kind === 'ssh' ? (
        <div className="set-row">
          <span>SSH host<small>An alias from your SSH config, or user@host. Uses your SSH keys; works with Linux, macOS and Windows (OpenSSH Server).</small></span>
          <div>
            <input type="text" list="ssh-hosts" placeholder="e.g. pve or root@192.168.1.10" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="SSH host" />
            <datalist id="ssh-hosts">{hosts.map((h) => <option key={h} value={h} />)}</datalist>
            {hosts.length > 0 && <div className="host-chips">{hosts.slice(0, 12).map((h) => <button key={h} className="chip" onClick={() => setTarget(h)}>{h}</button>)}</div>}
          </div>
        </div>
      ) : (
        <>
          <div className="set-row">
            <span>On the other computer<small>Install SysHub there, then start the agent once. It shares read-only stats on your local network (plain HTTP), so use it on networks you trust.</small></span>
            <code className="mono small">syshub --agent</code>
          </div>
          <div className="set-row">
            <span>Address</span>
            <input type="text" placeholder="192.168.1.50:47800" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Agent address" />
          </div>
          <div className="set-row">
            <span>Pairing code<small>The 32-character code the agent printed.</small></span>
            <input type="text" spellCheck={false} placeholder="e.g. 3f9a…" value={token} onChange={(e) => setToken(e.target.value)} aria-label="Pairing code" className="mono" />
          </div>
        </>
      )}
      <div className="set-row">
        <span>Name (optional)</span>
        <input type="text" maxLength={60} placeholder="e.g. Minecraft server" value={name} onChange={(e) => setName(e.target.value)} aria-label="Machine name" />
      </div>
      <div className="set-row">
        <span />
        <div className="page-actions" style={{ justifyContent: 'flex-start' }}>
          <button className="btn btn-accent" disabled={busy || (kind === 'ssh' ? !target.trim() : !url.trim() || !token.trim())} onClick={add}>{busy ? 'Connecting…' : 'Add machine'}</button>
          {err && <span className="err small">{err}</span>}
        </div>
      </div>
    </div>
  )
}
