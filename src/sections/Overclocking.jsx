import React, { useState } from 'react'
import { BarMeter } from '../components/charts.jsx'
import { ocReadiness, TEMP_LIMITS } from '../oc.mjs'
import { canInstall, isInstalled } from '../useApps.js'
import { fmtTemp } from '../format.js'
import { tempLevel } from '../health.js'

const hub = typeof window !== 'undefined' ? window.sysHub : null

const GLOSSARY = [
  ['Clock speed (GHz)', 'How many cycles per second a chip runs. Overclocking raises it past the factory setting.'],
  ['Multiplier', 'CPU clock = base clock × multiplier. Raising the multiplier is the normal way to overclock an unlocked CPU.'],
  ['Voltage (Vcore)', 'More voltage keeps higher clocks stable but adds heat. It’s the riskiest knob. Change it in small steps.'],
  ['Temperature', `Keep the CPU under ~${TEMP_LIMITS.cpu} °C and the GPU under ~${TEMP_LIMITS.gpu} °C under full load. Chips slow themselves down when hotter.`],
  ['Stability', 'An overclock only counts if it survives a long stress test. Crashes, freezes or errors mean step back.'],
  ['XMP / EXPO', 'A saved profile on your RAM sticks with their rated speed. Off by default; one BIOS switch turns it on.'],
  ['PBO + Curve Optimizer', 'AMD’s automatic overclock. PBO raises power limits; Curve Optimizer lowers voltage per core so it boosts higher.'],
  ['Undervolting', 'Same speed at less voltage: cooler, quieter, often faster because the chip throttles less. Safe to try.']
]

function Mark({ value }) {
  if (value === true) return <span className="chip chip-ok">Yes</span>
  if (value === false) return <span className="chip chip-bad">No</span>
  return <span className="chip">Check</span>
}

export default function Overclocking({ staticInfo, live, apps, config }) {
  const r = ocReadiness(staticInfo)
  const [biosMsg, setBiosMsg] = useState(null)
  const toolkit = apps.catalog.filter((a) => a.for.includes('oc'))
  const missing = toolkit.filter((a) => !isInstalled(apps, a.id)).map((a) => a.id)
  const toF = (c) => fmtTemp(c, config.tempUnit)
  const temp = live?.cpu?.tempC
  const amd = r.cpu.vendor === 'amd'

  const rebootToBios = async () => {
    if (!window.confirm('Restart into the BIOS now? Save your work first. Windows will ask for admin permission, then restart in 10 seconds.')) return
    try {
      if (hub) await hub.rebootToBios()
      setBiosMsg({ ok: true, text: hub ? 'Restarting into the BIOS in 10 seconds…' : 'Demo: would restart into the BIOS.' })
    } catch (e) {
      setBiosMsg({ ok: false, text: e.message })
    }
  }

  const installToolkit = (
    canInstall && (
      <button className="btn" disabled={!missing.length || apps.busy} onClick={() => apps.install(missing)}>
        {apps.busy ? 'Installing…' : missing.length ? `Install toolkit (${toolkit.filter((a) => missing.includes(a.id)).map((a) => a.name).join(', ')})` : 'Toolkit installed ✓'}
      </button>
    )
  )
  const biosButton = hub?.platform !== 'darwin' && <button className="btn" onClick={rebootToBios}>Restart into BIOS</button>

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Overclocking</h1>
          <p>Get more speed out of the parts you already own. What your PC can do, what the words mean, and a safe step-by-step plan.</p>
        </div>
      </header>

      <h2 className="section-title">Can this PC overclock?</h2>
      <div className="spec">
        <div className="ready">
          <span className="ready-what">Processor</span>
          <span className="ready-detail">{r.cpu.brand}<span>{r.cpu.note}</span></span>
          <Mark value={r.laptop ? false : r.cpu.unlocked} />
        </div>
        <div className="ready">
          <span className="ready-what">Motherboard</span>
          <span className="ready-detail">{r.board.model || 'Unknown'}<span>{r.board.note}</span></span>
          <Mark value={r.board.cpuOc} />
        </div>
        <div className="ready">
          <span className="ready-what">Memory</span>
          <span className="ready-detail">{r.ram.type ? `${r.ram.type} · ${r.ram.clockMhz} MHz` : 'Unknown'}<span>{r.ram.note}</span></span>
          {r.ram.clockMhz ? <span className={`chip ${r.ram.atDefault ? 'chip-warn' : 'chip-ok'}`}>{r.ram.atDefault ? 'Check profile' : 'Profile on'}</span> : <Mark value={null} />}
        </div>
        <div className="ready">
          <span className="ready-what">Graphics</span>
          <span className="ready-detail">{r.gpu.model || 'None'}<span>{r.gpu.note}</span></span>
          <Mark value={r.gpu.model ? true : null} />
        </div>
      </div>

      <h2 className="section-title">Right now</h2>
      <div className="spec">
        <div className="spec-row">
          <span className="spec-label">CPU temperature</span>
          <span className="spec-value">
            {Number.isFinite(temp) ? (
              <span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <span style={{ width: 64 }}>{toF(temp)}</span>
                <BarMeter pct={(temp / TEMP_LIMITS.cpu) * 100} level={tempLevel(temp)} />
              </span>
            ) : 'Not reported by Windows. Use HWiNFO for temperatures.'}
          </span>
          <span className="spec-hint">limit ~{toF(TEMP_LIMITS.cpu)}</span>
        </div>
        <div className="spec-row">
          <span className="spec-label">CPU clock</span>
          <span className="spec-value">{live?.cpu?.speedGhz ? `${live.cpu.speedGhz.toFixed(2)} GHz` : '—'}</span>
          <span className="spec-hint">base {staticInfo.cpu.speedGhz} GHz</span>
        </div>
        <div className="spec-row">
          <span className="spec-label">CPU load</span>
          <span className="spec-value">{live?.cpu ? `${Math.round(live.cpu.loadPct)}%` : '—'}</span>
          <span className="spec-hint" />
        </div>
      </div>

      <h2 className="section-title">Step by step</h2>
      <ol className="guide">
        <li>
          <h3>Measure your starting point</h3>
          <p>Install the toolkit, open HWiNFO (sensors only) and run a 10-minute OCCT CPU test. Write down the max temperature and the score. Every change is compared against this.</p>
          {installToolkit}
        </li>
        <li>
          <h3>Turn on {amd ? 'EXPO / DOCP' : 'XMP'} for your RAM</h3>
          <p>{r.ram.note} In the BIOS, look under “Ai Tweaker”, “Extreme Tweaker” or “OC”, set the memory profile to {amd ? 'EXPO/DOCP' : 'XMP'} Profile 1, then save and exit (usually F10).</p>
          {biosButton}
        </li>
        <li>
          <h3>{amd ? 'Enable PBO and Curve Optimizer' : 'Raise the CPU multiplier'}</h3>
          {r.cpu.unlocked === false || r.board.cpuOc === false ? (
            <p>Skip this step: {r.cpu.unlocked === false ? r.cpu.note : r.board.note}</p>
          ) : amd ? (
            <ul>
              <li>BIOS → Precision Boost Overdrive → Advanced → PBO Limits: Motherboard.</li>
              <li>Curve Optimizer → All Cores → Negative, magnitude 10. Stress test.</li>
              <li>Stable? Try 15, then 20. Crash? Go back 5. Windows tool alternative: AMD Ryzen Master.</li>
            </ul>
          ) : (
            <ul>
              <li>BIOS → CPU Core Ratio → Sync All Cores. Raise the P-core ratio by 1 (≈ +100 MHz).</li>
              <li>Leave voltage on Auto at first. Stress test 10 minutes and watch the temperature.</li>
              <li>Repeat until it crashes or passes {TEMP_LIMITS.cpu} °C, then step back one. Windows tool alternative: Intel XTU.</li>
            </ul>
          )}
        </li>
        <li>
          <h3>Overclock the graphics card</h3>
          <p>In MSI Afterburner: raise the Power Limit to max, then Core Clock +50 MHz at a time and Memory Clock +200 MHz at a time. Test each change with a game or benchmark for 10 minutes. Artifacts, flickering or a driver crash mean step back.</p>
        </li>
        <li>
          <h3>Prove it’s stable</h3>
          <p>Run OCCT for an hour, play your heaviest game, and keep HWiNFO open. Zero errors and temperatures under the limits mean you’re done. Compare the score with step 1.</p>
        </li>
        <li>
          <h3>If it won’t boot</h3>
          <p>Most boards revert automatically after 3 failed boots. Otherwise enter the BIOS and choose “Load Optimized Defaults”, or clear CMOS (button on the back of many boards, or remove the coin battery for a minute).</p>
        </li>
      </ol>
      {biosMsg && <p className={`note ${biosMsg.ok ? '' : 'note-warn'}`}>{biosMsg.text}</p>}

      <h2 className="section-title">Words you’ll see</h2>
      <dl className="glossary">
        {GLOSSARY.map(([t, d]) => (
          <div key={t}><dt>{t}</dt><dd>{d}</dd></div>
        ))}
      </dl>

      <p className="muted small" style={{ marginTop: 24 }}>
        Overclocking runs parts beyond spec and can void warranties. Change one thing at a time and always stress test. SysHub never changes BIOS settings itself.
      </p>
    </div>
  )
}
