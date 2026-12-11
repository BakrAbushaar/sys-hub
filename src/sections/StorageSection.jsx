import { levelOf, LEVEL_COLOR } from '../health.js'
import Treemap from '../components/Treemap.jsx'
import SpaceExplorer from '../components/SpaceExplorer.jsx'
import React from 'react'
import InfoCard, { ThresholdSlider } from '../components/InfoCard.jsx'
import { BarMeter } from '../components/charts.jsx'
import { fmtPct, fmtGb, fmtBytes } from '../format.js'

export default function StorageSection({ staticInfo, live, config, setConfig }) {
  const disks = staticInfo.disks.physical
  const partitions = staticInfo.disks.partitions.filter((p) => p.sizeGb > 0)
  const io = live?.diskIO

  return (
    <>
      {config.ui?.storageView !== 'classic' && <>
      <InfoCard className="card-full" title="What's using space" infoId="disk_usage">
        <SpaceExplorer />
      </InfoCard>

      <InfoCard className="card-full" title="Space map" infoId="disk_usage" sub="Each drive sized by capacity, coloured by how full it is">
        <Treemap
          height={200}
          label="Drives by size"
          items={partitions.map((p) => ({ key: p.mount || p.fs, name: `${p.mount || p.fs}  ${Math.round(p.usePct)}% full`, value: p.sizeGb * 1073741824, detail: `${fmtGb(p.usedGb ?? (p.usePct / 100) * p.sizeGb)} used of ${fmtGb(p.sizeGb)}` }))}
          colorOf={(t) => LEVEL_COLOR[levelOf('disk', partitions.find((p) => (p.mount || p.fs) === t.key)?.usePct ?? 0, config)]}
        />
      </InfoCard>
      </>}

      <InfoCard wide title="Physical disks" infoId="disk_physical">
        {disks.length ? (
          <div className="rows">
            {disks.map((d, i) => (
              <div className="row" key={i}>
                <span className="row-label">{d.name || d.device || `Disk ${i + 1}`}</span>
                <span className="muted small">{[fmtGb(d.sizeGb), d.type, d.protocol].filter(Boolean).join(' · ')}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted small">No disk inventory reported by this OS.</p>
        )}
      </InfoCard>

      <InfoCard
        wide
        title="Volumes & partitions"
        infoId="disk_usage"
        settings={<ThresholdSlider label="Warn above" value={config.thresholds.disk} onChange={(v) => setConfig({ thresholds: { disk: v } })} />}
      >
        <div className="rows">
          {partitions.map((p, i) => (
            <div className="row row-stack" key={i}>
              <div className="row-top">
                <span className="row-label">{p.mount || p.fs || `volume ${i + 1}`}</span>
                <span className="muted small">
                  {fmtGb((p.usePct / 100) * p.sizeGb)} of {fmtGb(p.sizeGb)} · {fmtPct(p.usePct)} {p.type ? `· ${p.type}` : ''}
                </span>
              </div>
              <BarMeter pct={p.usePct} level={levelOf('disk', p.usePct, config)} />
            </div>
          ))}
        </div>
      </InfoCard>

      <InfoCard title="Disk activity" infoId="disk_io">
        <div className="net-now">
          <div><span className="tiny muted">READ</span><div className="net-val">{io ? fmtBytes(io.readKbSec * 1024) + '/s' : '—'}</div></div>
          <div><span className="tiny muted">WRITE</span><div className="net-val">{io ? fmtBytes(io.writeKbSec * 1024) + '/s' : '—'}</div></div>
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>Instantaneous throughput across all drives.</p>
      </InfoCard>
    </>
  )
}