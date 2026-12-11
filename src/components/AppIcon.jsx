// Brand icons for apps and operating systems, bundled in src/assets/icons (no network at runtime).
import React from 'react'

const FILES = import.meta.glob('../assets/icons/*.png', { eager: true, query: '?url', import: 'default' })

// winget id / OS key -> file name, e.g. "Google.Chrome" -> "google-chrome"
export const iconSlug = (id) => id.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()

export default function AppIcon({ id, name, size = 28 }) {
  const src = FILES[`../assets/icons/${iconSlug(id)}.png`]
  if (!src) return <span className="app-ico app-ico-letter" style={{ width: size, height: size }} aria-hidden="true">{(name || id)[0]}</span>
  return <img className="app-ico" src={src} width={size} height={size} alt="" loading="lazy" />
}
