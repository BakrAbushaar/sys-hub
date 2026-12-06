import React from 'react'

const NAV = [
  { id: 'overview', label: 'Overview', icon: 'M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z' },
  { id: 'cpu', label: 'CPU', icon: 'M9 2v2m6-2v2M9 20v2m6-2v2M2 9h2m-2 6h2M20 9h2m-2 6h2M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm3 4h4v6h-4z' },
  { id: 'memory', label: 'Memory', icon: 'M4 6h16v9H4zM4 15v3m4-3v3m4-3v3m4-3v3m4-3v3M7 9h2m2 0h2m2 0h2' },
  { id: 'storage', label: 'Storage', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 6.5A2.5 2.5 0 1 0 12 17a2.5 2.5 0 0 0 0-7.5z' },
  { id: 'network', label: 'Network', icon: 'M12 19.5h.01M8.5 16a5 5 0 0 1 7 0M5 12.5a10 10 0 0 1 14 0M2 9a15 15 0 0 1 20 0' },
  { id: 'gpu', label: 'GPU & Displays', icon: 'M3 5h18v11H3zM8 20h8m-4-4v4' },
  { id: 'software', label: 'OS & Processes', icon: 'M12 2l9 5v10l-9 5-9-5V7l9-5zm0 5.5A4.5 4.5 0 1 0 12 16a4.5 4.5 0 0 0 0-8.5z' }
]

function Icon({ d }) {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )
}

export default function Sidebar({ section, setSection, chatOpen, onToggleChat }) {
  const isElectron = typeof window !== 'undefined' && !!window.sysHub

  return (
    <aside className="sidebar">
      <div className="logo drag-region">
        <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden>
          <defs>
            <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="var(--accent)" />
              <stop offset="100%" stopColor="var(--accent-2)" />
            </linearGradient>
          </defs>
          <path d="M16 2l12 7v14l-12 7L4 23V9z" fill="none" stroke="url(#lg)" strokeWidth="2" strokeLinejoin="round" />
          <path d="M9 17.5h4l2-5 3 9 2-4h3" fill="none" stroke="url(#lg)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div className="logo-text">
          <span className="logo-name">SYS·HUB</span>
          <span className="logo-sub">your machine, explained</span>
        </div>
      </div>

      <nav className="nav">
        {NAV.map((item) => (
          <button
            key={item.id}
            className={`nav-item ${section === item.id ? 'nav-active' : ''}`}
            onClick={() => setSection(item.id)}
          >
            <Icon d={item.icon} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="sidebar-foot">
        <button className={`btn btn-chat ${chatOpen ? 'btn-accent' : ''}`} onClick={onToggleChat}>
          <span className="spark-icon">✦</span> AI Assistant
          {chatOpen && <span className="live-dot on" />}
        </button>
        {!isElectron && <div className="preview-badge">browser preview — demo data</div>}
      </div>
    </aside>
  )
}