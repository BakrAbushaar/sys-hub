import React from 'react'
import InfoCard from '../components/InfoCard.jsx'
import { fmtGb } from '../format.js'

export default function GpuSection({ staticInfo }) {
  const gpus = staticInfo.gpus
  const displays = staticInfo.displays

  return (
    <>
      {gpus.length === 0 && (
        <InfoCard wide title="Graphics" infoId="gpu">
          <p className="muted small">No GPU controller was reported. Either this machine uses basic integrated graphics the OS doesn’t detail, or none is present.</p>
        </InfoCard>
      )}

      {gpus.map((g, i) => (
        <InfoCard key={i} title={`GPU ${gpus.length > 1 ? i + 1 : ''}`.trim()} infoId="gpu" value={g.model || 'Unknown GPU'} sub={[g.vendor, g.memoryGb ? `${fmtGb(g.memoryGb)} VRAM` : null].filter(Boolean).join(' · ')}>
          {g.driver && <p className="muted small">Driver: <span className="mono">{g.driver}</span></p>}
        </InfoCard>
      ))}

      <InfoCard wide title="Displays" infoId="display">
        {displays.length ? (
          <div className="rows">
            {displays.map((d, i) => (
              <div className="row" key={i}>
                <span className="row-label">
                  {d.model || d.vendor || `Display ${i + 1}`}
                  {d.main && <span className="chip chip-sm">primary</span>}
                </span>
                <span className="muted small">
                  {[d.width && d.height ? `${d.width}×${d.height}` : null, d.refreshHz ? `${d.refreshHz} Hz` : null, d.scale && d.scale !== 1 ? `${d.scale}x scale` : null]
                    .filter(Boolean)
                    .join(' · ') || 'details unavailable'}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted small">No display information reported.</p>
        )}
      </InfoCard>
    </>
  )
}