import React, { useCallback, useEffect, useRef, useState } from 'react'
import Sidebar from './components/Sidebar.jsx'
import ChatPanel from './components/ChatPanel.jsx'
import Overview from './sections/Overview.jsx'
import CpuSection from './sections/CpuSection.jsx'
import MemorySection from './sections/MemorySection.jsx'
import StorageSection from './sections/StorageSection.jsx'
import NetworkSection from './sections/NetworkSection.jsx'
import GpuSection from './sections/GpuSection.jsx'
import SoftwareSection from './sections/SoftwareSection.jsx'
import { mockStatic, mockTick, MOCK_CONFIG } from './data/mock.js'
import { fmtUptime } from './format.js'

const HISTORY_LEN = 90
export const isElectron = typeof window !== 'undefined' && !!window.sysHub

function App() {
  const [staticInfo, setStaticInfo] = useState(null)
  const [live, setLive] = useState(null)
  const [config, setConfigState] = useState(isElectron ? null : MOCK_CONFIG)
  const [history, setHistory] = useState({ cpu: [], memPct: [], rx: [], tx: [] })
  const [section, setSection] = useState('overview')
  const [chatOpen, setChatOpen] = useState(false)
  const [toast, setToast] = useState(null)
  const toastTimer = useRef(null)

  const showToast = useCallback((msg, isError = false) => {
    setToast({ msg, isError })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2600)
  }, [])

  // ---- data wiring -------------------------------------------------------
  useEffect(() => {
    let unsubLive = null
    let interval = null

    if (isElectron) {
      window.sysHub.getStaticInfo().then(setStaticInfo).catch(console.error)
      window.sysHub.getConfig().then(setConfigState).catch(console.error)
      unsubLive = window.sysHub.onLiveSnapshot((snap) => {
        setLive(snap)
        pushHistory(snap)
      })
    } else {
      // Browser preview mode (no Electron): drive the UI with mock data.
      setStaticInfo(mockStatic())
      const tick = () => {
        const snap = mockTick()
        setLive(snap)
        pushHistory(snap)
      }
      tick()
      interval = setInterval(tick, 2000)
    }

    return () => {
      if (unsubLive) unsubLive()
      if (interval) clearInterval(interval)
    }
  }, [])

  const pushHistory = useCallback((snap) => {
    setHistory((h) => {
      const memPct = snap?.mem?.totalGb ? (snap.mem.usedGb / snap.mem.totalGb) * 100 : 0
      const rx = (snap?.net || []).reduce((sum, n) => sum + (n.rxSec || 0), 0)
      const tx = (snap?.net || []).reduce((sum, n) => sum + (n.txSec || 0), 0)
      const cap = (arr, v) => [...arr.slice(-(HISTORY_LEN - 1)), v]
      return {
        cpu: cap(h.cpu, snap?.cpu?.loadPct ?? 0),
        memPct: cap(h.memPct, memPct),
        rx: cap(h.rx, rx),
        tx: cap(h.tx, tx)
      }
    })
  }, [])

  const setConfig = useCallback(
    async (patch) => {
      try {
        let next
        if (isElectron) {
          next = await window.sysHub.setConfig(patch)
        } else {
          // mock mode: merge locally so the UI stays interactive in preview
          next = JSON.parse(JSON.stringify(MOCK_CONFIG))
          for (const [k, v] of Object.entries(patch)) {
            if (v && typeof v === 'object' && !Array.isArray(v)) next[k] = { ...next[k], ...v }
            else next[k] = v
          }
        }
        setConfigState(next)
        showToast('Setting saved')
        return next
      } catch (err) {
        showToast(err.message, true)
        throw err
      }
    },
    [showToast]
  )

  // ---- render ------------------------------------------------------------
  if (!staticInfo || !config) {
    return (
      <div className="boot">
        <div className="boot-mark" />
        <p>Reading your machine…</p>
      </div>
    )
  }

  const sectionProps = { staticInfo, live, config, setConfig, history, showToast }

  const sections = {
    overview: <Overview {...sectionProps} />,
    cpu: <CpuSection {...sectionProps} />,
    memory: <MemorySection {...sectionProps} />,
    storage: <StorageSection {...sectionProps} />,
    network: <NetworkSection {...sectionProps} />,
    gpu: <GpuSection {...sectionProps} />,
    software: <SoftwareSection {...sectionProps} />
  }

  return (
    <div className="app">
      <Sidebar
        section={section}
        setSection={setSection}
        chatOpen={chatOpen}
        onToggleChat={() => setChatOpen((v) => !v)}
      />
      <main className="main">
        <header className="topbar">
          <div className="topbar-title">
            <span className={`live-dot ${live ? 'on' : ''}`} />
            <h1>{staticInfo.os.hostname || 'This machine'}</h1>
            <span className="chip">{staticInfo.os.distro || staticInfo.os.platform}</span>
            {staticInfo.uptimeSec > 0 && (
              <span className="muted small">up {fmtUptime(staticInfo.uptimeSec)}</span>
            )}
          </div>
          <button
            className={`btn ${chatOpen ? 'btn-accent' : ''}`}
            onClick={() => setChatOpen((v) => !v)}
            title="Toggle the AI assistant"
          >
            ✦ Assistant
          </button>
        </header>
        <div className="content" key={section}>
          {sections[section]}
        </div>
      </main>

      {chatOpen && (
        <ChatPanel
          config={config}
          setConfig={setConfig}
          staticInfo={staticInfo}
          live={live}
          onClose={() => setChatOpen(false)}
        />
      )}

      {toast && <div className={`toast ${toast.isError ? 'toast-error' : ''}`}>{toast.msg}</div>}
    </div>
  )
}

export default App