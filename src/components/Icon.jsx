// Small line icons (24px grid, 1.75 stroke). Hand-drawn paths, no icon library.
import React from 'react'

const P = {
  health: 'M3 12h4l2-5 4 10 2-5h6',
  iso: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM12 6a6 6 0 0 0-6 6',
  overview: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z',
  machines: 'M3 5h18v10H3zM8 19h8M12 15v4',
  setup: 'M5 19 19 5M15 5h4v4M7 3v4M5 5h4M17 15v4M15 17h4',
  personal: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5',
  apps: 'M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10',
  disks: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3v12c0 1.7-3.6 3-8 3s-8-1.3-8-3zM4 6c0 1.7 3.6 3 8 3s8-1.3 8-3M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  overclock: 'M12 21a9 9 0 1 1 9-9M12 12l5-5M3 12h2M12 3v2M19 12h2',
  cpu: 'M7 7h10v10H7zM10 10h4v4h-4zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4',
  memory: 'M3 7h18v8H3zM6 15v3M10 15v3M14 15v3M18 15v3M7 10h2M11 10h2M15 10h2',
  storage: 'M3 13h18v6H3zM5 13l2-8h10l2 8M7 16h.01M11 16h6',
  network: 'M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0M12 19.5h.01',
  gpu: 'M3 5h18v11H3zM8 20h8M12 16v4M7 9h3v3H7z',
  software: 'M4 5h16v14H4zM7 9l3 3-3 3M12 15h5',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z',
  sparkle: 'M12 3c.6 4.6 2.9 7 8 8-5.1 1-7.4 3.4-8 8-.6-4.6-2.9-7-8-8 5.1-1 7.4-3.4 8-8z'
}

export default function Icon({ name, size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] || P.overview} />
    </svg>
  )
}

// Which hue each part of the PC wears (see styles.css --c-*). Tools use the accent.
export const CATEGORY = { cpu: 'cpu', memory: 'mem', storage: 'disk', disks: 'disk', network: 'net', gpu: 'gpu', software: 'sys' }
