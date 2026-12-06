import React from 'react'
import InfoCard from '../components/InfoCard.jsx'
import { Sparkline } from '../components/charts.jsx'
import { fmtRate } from '../format.js'

export default function NetworkSection({ staticInfo, live, history }) {
  const ifaces = staticInfo.interfaces.filter((i) => i.ip4 || i.mac)
  const rx = (live?.net || []).reduce((s, n) => s + n.rxSec, 0)
  const tx = (live?.net || []).reduce((s, n) => s + n.txSec, 0)

  return (
    <>
      <InfoCard wide title="Throughput" infoId="net_throughput">
        <div className="net-now">
          <div><span className="tiny muted">↓ DOWNLOAD</span><div className="net-val">{fmtRate(rx)}</div></div>
          <div><span className="tiny muted">↑ UPLOAD</span><div className="net-val">{fmtRate(tx)}</div></div>
        </div>
        <div style={{ marginTop: 10 }}>
          <Sparkline data={history.rx} color="var(--accent-2)" height={56} />
          <Sparkline data={history.tx} color="var(--accent)" height={56} />
        </div>
      </InfoCard>

      <InfoCard wide title="Interfaces" infoId="net_interfaces">
        <div className="rows">
          {ifaces.map((i, idx) => (
            <div className="row" key={idx}>
              <span className="row-label">
                {i.iface}
                {i.wireless && <span className="chip chip-sm">wi-fi</span>}
                {!i.internal && <span className="chip chip-sm">virtual</span>}
              </span>
              <span className="muted small mono">{[i.ip4, i.mac].filter(Boolean).join('  ·  ') || 'no address'}</span>
            </div>
          ))}
        </div>
      </InfoCard>

      {staticInfo.gateway && (
        <InfoCard title="Default gateway" infoId="net_gateway" value={staticInfo.gateway.address || '—'} sub={`via ${staticInfo.gateway.iface || 'unknown interface'}`}>
          <p className="muted small">The router this machine talks through to reach the internet and other networks.</p>
        </InfoCard>
      )}
    </>
  )
}