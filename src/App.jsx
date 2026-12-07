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
import AppsSection from './sections/AppsSection.jsx'
import FreshSetup from './sections/FreshSetup.jsx'
import Overclocking from './sections/Overclocking.jsx'
import SettingsSection from './sections/SettingsSection.jsx'
import PersonalSetup from './sections/PersonalSetup.jsx'
import DisksSection from './sections/DisksSection.jsx'
import MachinesSection from './sections/MachinesSection.jsx'
import HealthSection from './sections/HealthSection.jsx'
import IsoSection from './sections/IsoSection.jsx'
import { useApps } from './useApps.js'
import { CATEGORY } from './components/Icon.jsx'
import { mockStatic, mockTick, MOCK_CONFIG } from './data/mock.js'

const HISTORY_LEN = 90

// Live monitor pages: header text above their card grids.
const MONITOR = {
  cpu: ['CPU', 'Load, clock speed, temperature and every core, live.'],
  memory: ['Memory', 'How much RAM is in use, cached and free.'],
  storage: ['Storage', 'Drives, how full they are, and read/write activity.'],
  network: ['Network', 'Download and upload speed, adapters and addresses.'],
  gpu: ['Graphics & displays', 'Graphics card and connected monitors.'],
  software: ['System & processes', 'Windows details and the programs using the most CPU.']
}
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
  const apps = useApps()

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

  const configRef = useRef(config)
  configRef.current = config

  // Appearance from Settings: theme / accent / density live on <html>.
  useEffect(() => {
    const ui = config?.ui
    if (!ui) return
    const root = document.documentElement
    root.dataset.theme = ui.theme === 'system' ? '' : ui.theme
    if (ui.theme === 'system') delete root.dataset.theme
    root.dataset.accent = ui.accent
    root.dataset.density = ui.density
  }, [config?.ui])

  const setConfig = useCallback(
    async (patch) => {
      try {
        let next
        if (isElectron) {
          next = await window.sysHub.setConfig(patch)
        } else {
          // mock mode: merge locally so the UI stays interactive in preview
          next = JSON.parse(JSON.stringify(configRef.current || MOCK_CONFIG))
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

  const sectionProps = { staticInfo, live, config, setConfig, history, showToast, apps, setSection }

  const monitor = {
    cpu: CpuSection,
    memory: MemorySection,
    storage: StorageSection,
    network: NetworkSection,
    gpu: GpuSection,
    software: SoftwareSection
  }
  let page
  if (section === 'overview') page = <Overview {...sectionProps} />
  else if (section === 'setup') page = <FreshSetup {...sectionProps} />
  else if (section === 'apps') page = <AppsSection {...sectionProps} />
  else if (section === 'overclock') page = <Overclocking {...sectionProps} />
  else if (section === 'settings') page = <SettingsSection {...sectionProps} />
  else if (section === 'personal') page = <PersonalSetup {...sectionProps} />
  else if (section === 'disks') page = <DisksSection {...sectionProps} />
  else if (section === 'machines') page = <MachinesSection {...sectionProps} />
  else if (section === 'health') page = <HealthSection {...sectionProps} />
  else if (section === 'iso') page = <IsoSection {...sectionProps} />
  else {
    const Section = monitor[section]
    const [title, desc] = MONITOR[section]
    page = (
      <div className="page" data-cat={CATEGORY[section]}>
        <header className="page-head"><div><h1>{title}</h1><p>{desc}</p></div></header>
        <div className="grid"><Section {...sectionProps} /></div>
      </div>
    )
  }

  return (
    <div className="app">
      <Sidebar
        section={section}
        setSection={setSection}
        chatOpen={chatOpen}
        onToggleChat={() => setChatOpen((v) => !v)}
        hostname={staticInfo.os.hostname}
        live={!!live}
      />
      <main className="main">
        <div className="content" key={section}>
          {page}
        </div>
      </main>

      {chatOpen && (
        <ChatPanel
          config={config}
          setConfig={setConfig}
          staticInfo={staticInfo}
          live={live}
          apps={apps}
          onClose={() => setChatOpen(false)}
        />
      )}

      {toast && <div className={`toast ${toast.isError ? 'toast-error' : ''}`}>{toast.msg}</div>}
    </div>
  )
}

export default App