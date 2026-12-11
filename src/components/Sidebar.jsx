import React from 'react'
import Icon, { CATEGORY } from './Icon.jsx'

// Grouped by purpose so it's obvious where to go.
export const NAV = [
  { group: 'Your PC', items: [
    { id: 'overview', label: 'Overview' },
    { id: 'machines', label: 'Machines' },
    { id: 'setup', label: 'Fresh Setup' },
    { id: 'personal', label: 'Personal Setup' }
  ] },
  { group: 'Tools', items: [
    { id: 'health', label: 'Health check' },
    { id: 'apps', label: 'Apps' },
    { id: 'iso', label: 'Install an OS' },
    { id: 'disks', label: 'Disk setup' },
    { id: 'overclock', label: 'Overclocking' }
  ] },
  { group: 'Live monitor', items: [
    { id: 'cpu', label: 'CPU' },
    { id: 'memory', label: 'Memory' },
    { id: 'storage', label: 'Storage' },
    { id: 'network', label: 'Network' },
    { id: 'gpu', label: 'Graphics & displays' },
    { id: 'software', label: 'System & processes' }
  ] }
]

export default function Sidebar({ section, setSection, chatOpen, onToggleChat, hostname, live }) {
  const isElectron = typeof window !== 'undefined' && !!window.sysHub

  return (
    <aside className="sidebar">
      <div className="logo drag-region">
        <span className="logo-name"><span className="logo-mark"><Icon name="sparkle" size={14} /></span>Dashboard</span>
        <span className="logo-sub">
          <span className={`live-dot ${live ? 'on' : ''}`} /> {hostname || 'This PC'}
        </span>
      </div>

      <nav className="nav">
        {NAV.map((g) => (
          <React.Fragment key={g.group}>
            <div className="nav-group">{g.group}</div>
            {g.items.map((item) => (
              <button
                key={item.id}
                className={`nav-item ${section === item.id ? 'nav-active' : ''}`}
                aria-current={section === item.id ? 'page' : undefined}
                onClick={() => setSection(item.id)}
              >
                <span className="nav-icon" data-cat={CATEGORY[item.id] || 'tool'}><Icon name={item.id} /></span>
                {item.label}
              </button>
            ))}
          </React.Fragment>
        ))}
      </nav>

      <div className="sidebar-foot">
        <button className={`nav-item ${section === 'settings' ? 'nav-active' : ''}`} aria-current={section === 'settings' ? 'page' : undefined} onClick={() => setSection('settings')}><span className="nav-icon" data-cat="tool"><Icon name="settings" /></span>Settings</button>
        <button className={`btn btn-chat ${chatOpen ? 'btn-chat-on' : ''}`} onClick={onToggleChat}>
          <span className="chat-spark"><Icon name="sparkle" size={15} /></span> AI assistant
        </button>
        {!isElectron && <div className="preview-badge">Browser preview · demo data</div>}
      </div>
    </aside>
  )
}
