import { levelOf, LEVEL_COLOR } from '../health.js'
import React from 'react'
import InfoCard, { ThresholdSlider } from '../components/InfoCard.jsx'
import { Sparkline, GaugeRing, StackBar } from '../components/charts.jsx'
import { fmtPct, fmtGb } from '../format.js'

export default function MemorySection({ staticInfo, live, config, setConfig, history }) {
  const mem = live?.mem
  const usedPct = mem?.totalGb ? (mem.usedGb / mem.totalGb) * 100 : 0
  const hasSwap = !!mem && mem.swapTotalGb > 0

  return (
    <>
      <InfoCard
        title="Memory in use"
        infoId="mem_usage"
        level={levelOf('mem', usedPct, config)}
        settings={<ThresholdSlider label="Warn above" value={config.thresholds.mem} onChange={(v) => setConfig({ thresholds: { mem: v } })} />}
      >
        <div className="card-body-row">
          <GaugeRing pct={usedPct} level={levelOf('mem', usedPct, config)} size={140} label="RAM" sub={mem ? `${fmtGb(mem.usedGb)} of ${fmtGb(mem.totalGb)}` : undefined} />
          <div className="card-body-chart">
            <Sparkline data={history.memPct} color={LEVEL_COLOR[levelOf('mem', usedPct, config)]} height={80} max={100} />
            <span className="muted tiny">live usage history</span>
          </div>
        </div>
      </InfoCard>

      <InfoCard title="Where it goes" infoId="mem_usage">
        {mem ? (
          <>
            <StackBar
              segments={[
                { label: 'Used', value: mem.usedGb, color: 'var(--accent)' },
                { label: 'Cached', value: mem.cachedGb, color: 'var(--accent-2)' },
                { label: 'Available', value: Math.max(0, mem.totalGb - mem.usedGb - mem.cachedGb), color: 'var(--track)' }
              ]}
            />
            <div className="rows" style={{ marginTop: 12 }}>
              <LegendRow color="var(--accent)" label="Used by apps & OS" value={fmtGb(mem.usedGb)} />
              <LegendRow color="var(--accent-2)" label="File cache (reclaimable)" value={fmtGb(mem.cachedGb)} />
              <LegendRow color="var(--track)" label="Free right now" value={fmtGb(mem.availableGb)} />
            </div>
          </>
        ) : (
          <p className="muted small">No memory data yet.</p>
        )}
      </InfoCard>

      {hasSwap && (
        <InfoCard title="Swap / pagefile" infoId="mem_swap" value={`${fmtGb(mem.swapUsedGb)} / ${fmtGb(mem.swapTotalGb)}`} sub={mem.swapUsedGb > 1 ? 'heavy swap use can cause stutter' : 'light use is normal'}>
          <StackBar segments={[{ label: 'Swap used', value: mem.swapUsedGb, color: 'var(--warn)' }, { label: 'free', value: Math.max(0, mem.swapTotalGb - mem.swapUsedGb), color: 'var(--track)' }]} />
        </InfoCard>
      )}
    </>
  )
}

function LegendRow({ color, label, value }) {
  return (
    <div className="row">
      <span className="row-label"><i className="dot" style={{ background: color }} /> {label}</span>
      <span className="small row-val">{value}</span>
    </div>
  )
}