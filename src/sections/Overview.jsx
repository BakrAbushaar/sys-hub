import React from 'react'
import InfoCard, { ThresholdSlider, RefreshSelect } from '../components/InfoCard.jsx'
import { Sparkline, GaugeRing, BarMeter } from '../components/charts.jsx'
import { fmtPct, fmtGb, fmtUptime, fmtRate } from '../format.js'

export default function Overview({ staticInfo, live, config, setConfig, history }) {
  const cpuLoad = live?.cpu?.loadPct ?? 0
  const memPct = live?.mem?.totalGb ? (live.mem.usedGb / live.mem.totalGb) * 100 : 0
  const rx = (live?.net || []).reduce((s, n) => s + n.rxSec, 0)
  const tx = (live?.net || []).reduce((s, n) => s + n.txSec, 0)

  const partitions = staticInfo.disks.partitions.filter((p) => p.sizeGb > 0)
  const totalSize = partitions.reduce((s, p) => s + p.sizeGb, 0)
  const totalUsed = partitions.reduce((s, p) => s + (p.usePct / 100) * p.sizeGb, 0)
  const worst = partitions.slice().sort((a, b) => b.usePct - a.usePct)[0]

  const gpuLabel = staticInfo.gpus[0]?.model || 'Integrated / none detected'

  return (
    <>
      <InfoCard
        wide
        title="This machine"
        infoId="os_info"
        value={staticInfo.cpu.brand}
        sub={`${staticInfo.cpu.logicalCores} threads · ${fmtGb(staticInfo.memTotalGb)} RAM · ${gpuLabel}`}
        settings={<RefreshSelect refreshMs={config.refreshMs} onChange={(ms) => setConfig({ refreshMs: ms })} />}
      >
        <div className="facts">
          <Fact label="Operating system" value={`${staticInfo.os.distro || staticInfo.os.platform} ${staticInfo.os.release}`} />
          <Fact label="Kernel / arch" value={`${staticInfo.os.kernel} · ${staticInfo.os.arch}`} />
          <Fact label="User" value={staticInfo.user || '—'} />
          <Fact label="Uptime" value={fmtUptime(staticInfo.uptimeSec)} />
        </div>
      </InfoCard>

      <InfoCard
        title="CPU load"
        infoId="cpu_usage"
        warm={cpuLoad >= config.thresholds.cpu}
        settings={<ThresholdSlider label="Warn above" value={config.thresholds.cpu} onChange={(v) => setConfig({ thresholds: { cpu: v } })} />}
      >
        <div className="card-body-row">
          <GaugeRing pct={cpuLoad} size={116} label="CPU" sub={live?.cpu?.speedGhz ? `${live.cpu.speedGhz.toFixed(2)} GHz` : undefined} />
          <div className="card-body-chart">
            <Sparkline data={history.cpu} color="var(--accent)" height={64} max={100} />
            <span className="muted tiny">last {history.cpu.length} samples</span>
          </div>
        </div>
      </InfoCard>

      <InfoCard
        title="Memory"
        infoId="mem_usage"
        warm={memPct >= config.thresholds.mem}
        settings={<ThresholdSlider label="Warn above" value={config.thresholds.mem} onChange={(v) => setConfig({ thresholds: { mem: v } })} />}
      >
        <div className="card-body-row">
          <GaugeRing pct={memPct} size={116} color="var(--accent-2)" label="RAM" sub={live?.mem ? `${fmtGb(live.mem.usedGb)} / ${fmtGb(live.mem.totalGb)}` : undefined} />
          <div className="card-body-chart">
            <Sparkline data={history.memPct} color="var(--accent-2)" height={64} max={100} />
            {live?.mem && <span className="muted tiny">{fmtGb(live.mem.availableGb)} available</span>}
          </div>
        </div>
      </InfoCard>

      <InfoCard
        title="Storage"
        infoId="disk_usage"
        warm={!!worst && worst.usePct >= config.thresholds.disk}
        value={totalSize ? `${fmtGb(totalUsed)} / ${fmtGb(totalSize)}` : '—'}
        sub={worst ? ` fullest: ${worst.mount || worst.fs} at ${fmtPct(worst.usePct)}` : undefined}
        settings={<ThresholdSlider label="Warn above" value={config.thresholds.disk} onChange={(v) => setConfig({ thresholds: { disk: v } })} />}
      >
        <div className="rows">
          {partitions.slice(0, 4).map((p, i) => (
            <div className="row" key={i}>
              <span className="row-label">{p.mount || p.fs || `vol ${i}`}</span>
              <div className="row-bar"><BarMeter pct={p.usePct} warn={p.usePct >= config.thresholds.disk} /></div>
              <span className="muted small row-val">{fmtPct(p.usePct)}</span>
            </div>
          ))}
        </div>
      </InfoCard>

      <InfoCard title="Network" infoId="net_throughput">
        <div className="net-now">
          <div><span className="tiny muted">↓ DOWN</span><div className="net-val">{fmtRate(rx)}</div></div>
          <div><span className="tiny muted">↑ UP</span><div className="net-val">{fmtRate(tx)}</div></div>
        </div>
        <Sparkline data={history.rx} color="var(--accent-2)" height={40} />
        <Sparkline data={history.tx} color="var(--accent)" height={40} />
      </InfoCard>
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