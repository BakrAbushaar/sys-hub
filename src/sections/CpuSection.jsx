import { levelOf, tempLevel, LEVEL_COLOR } from '../health.js'
import React from 'react'
import InfoCard, { ThresholdSlider, UnitToggle, RefreshSelect } from '../components/InfoCard.jsx'
import { Sparkline, GaugeRing, CoreGrid } from '../components/charts.jsx'
import { fmtPct, fmtGhz, fmtTemp } from '../format.js'

export default function CpuSection({ staticInfo, live, config, setConfig, history }) {
  const cpu = staticInfo.cpu
  const load = live?.cpu?.loadPct ?? 0
  const tempC = live?.cpu?.tempC

  return (
    <>
      <InfoCard
        title="CPU load"
        infoId="cpu_usage"
        level={levelOf('cpu', load, config)}
        settings={
          <>
            <ThresholdSlider label="Warn above" value={config.thresholds.cpu} onChange={(v) => setConfig({ thresholds: { cpu: v } })} />
            <RefreshSelect refreshMs={config.refreshMs} onChange={(ms) => setConfig({ refreshMs: ms })} />
          </>
        }
      >
        <div className="card-body-row">
          <GaugeRing pct={load} level={levelOf('cpu', load, config)} size={140} label="used" sub={`avg ${fmtPct(live?.cpu?.avgLoadPct ?? 0)}`} />
          <div className="card-body-chart">
            <Sparkline data={history.cpu} color={LEVEL_COLOR[levelOf('cpu', load, config)]} height={80} max={100} />
            <span className="muted tiny">live load history</span>
          </div>
        </div>
      </InfoCard>

      <InfoCard title="Clock speed" infoId="cpu_speed" value={fmtGhz(live?.cpu?.speedGhz)} sub={`base ${fmtGhz(cpu.speedGhz)}`}>
        <p className="muted small">Current average across all cores. Boost clocks push individual cores higher under load.</p>
      </InfoCard>

      <InfoCard title="Temperature" infoId="cpu_temp" level={tempLevel(tempC)} value={fmtTemp(tempC, config.tempUnit)} sub={live?.cpu?.tempMaxC ? `hottest sensor ${fmtTemp(live.cpu.tempMaxC, config.tempUnit)}` : 'no sensor reported'} settings={<UnitToggle unit={config.tempUnit} onChange={(u) => setConfig({ tempUnit: u })} />}>
        <p className="muted small">Throttling usually starts around 95°C. Sustained highs mean the cooler is the bottleneck.</p>
      </InfoCard>

      <InfoCard wide title={`Cores & threads — ${cpu.physicalCores}C / ${cpu.logicalCores}T`} infoId="cpu_cores">
        <CoreGrid cores={live?.cpu?.cores || []} threshold={config.thresholds.cpu} critical={config.critical.cpu} />
        <p className="muted tiny" style={{ marginTop: 10 }}>Per-core load right now. Hover a cell for exact numbers.</p>
      </InfoCard>
    </>
  )
}