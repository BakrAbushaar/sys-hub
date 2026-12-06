import React, { useCallback, useEffect, useState } from 'react'
import InfoCard from '../components/InfoCard.jsx'
import { Fact } from './Overview.jsx'
import { fmtUptime } from '../format.js'
import { mockProcesses } from '../data/mock.js'

const isElectron = typeof window !== 'undefined' && !!window.sysHub

export default function SoftwareSection({ staticInfo }) {
  const [processes, setProcesses] = useState(null)
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      if (isElectron) setProcesses(await window.sysHub.getTopProcesses(12))
      else await new Promise((r) => setTimeout(r, 250)), setProcesses(mockProcesses(12))
    } catch (_e) {
      setProcesses([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  const os = staticInfo.os

  return (
    <>
      <InfoCard wide title="Operating system" infoId="os_info">
        <div className="facts">
          <Fact label="Distribution / edition" value={`${os.distro || os.platform} ${os.release}`} />
          <Fact label="Kernel" value={os.kernel} />
          <Fact label="Architecture" value={os.arch} />
          <Fact label="Hostname" value={os.hostname} />
        </div>
      </InfoCard>

      <InfoCard title="Uptime" infoId="uptime" value={fmtUptime(staticInfo.uptimeSec)} sub={`since last boot · user ${staticInfo.user || '?'}`}>
        <p className="muted small">A weekly reboot clears pending updates and slowly-leaking memory.</p>
      </InfoCard>

      <InfoCard
        wide
        title="Top processes by CPU"
        infoId="processes"
        actions={[{ label: loading ? 'Refreshing…' : '↻ Refresh', onClick: refresh }]}
      >
        {processes === null ? (
          <p className="muted small">Loading…</p>
        ) : processes.length === 0 ? (
          <p className="muted small">No process data available.</p>
        ) : (
          <div className="rows proc-rows">
            {processes.map((p) => (
              <div className="row" key={p.pid}>
                <span className="row-label mono">{p.name}</span>
                <span className="muted small">pid {p.pid}</span>
                <span className={`small ${p.cpuPct >= 50 ? 'err' : p.cpuPct >= 15 ? 'warn-text' : ''}`}>{p.cpuPct.toFixed(1)}% cpu</span>
                <span className="muted small">{p.memMb} MB</span>
              </div>
            ))}
          </div>
        )}
      </InfoCard>
    </>
  )
}