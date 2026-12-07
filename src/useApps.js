// Shared install state for the Apps page and Fresh Setup (one queue, one source of truth).
import { useCallback, useEffect, useState } from 'react'
import CATALOG from '../electron/catalog.json'

const hub = typeof window !== 'undefined' ? window.sysHub : null
export { CATALOG }
export const canInstall = !hub || hub.platform === 'win32' // browser preview simulates installs

export function useApps() {
  const [installed, setInstalled] = useState(null) // null = still checking
  const [status, setStatus] = useState({}) // id -> {state: 'queued'|'installing'|'done'|'failed', message}
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(() => {
    if (!hub) return setInstalled(['Valve.Steam', 'Git.Git']) // preview demo
    hub.getInstalledApps().then(setInstalled).catch(() => setInstalled([]))
  }, [])

  useEffect(() => {
    refresh()
    if (!hub) return
    return hub.onInstallProgress((p) => setStatus((s) => ({ ...s, [p.id]: p })))
  }, [refresh])

  const install = useCallback(async (ids) => {
    if (!ids.length || busy) return
    setBusy(true)
    setStatus((s) => ({ ...s, ...Object.fromEntries(ids.map((id) => [id, { id, state: 'queued' }])) }))
    try {
      if (hub) {
        await hub.installApps(ids)
      } else {
        for (const id of ids) {
          setStatus((s) => ({ ...s, [id]: { id, state: 'installing' } }))
          await new Promise((r) => setTimeout(r, 700))
          setStatus((s) => ({ ...s, [id]: { id, state: 'done', message: 'Installed (demo)' } }))
        }
      }
    } catch (err) {
      setStatus((s) => {
        const next = { ...s }
        for (const id of ids) if (next[id]?.state === 'queued') next[id] = { id, state: 'failed', message: err.message }
        return next
      })
    } finally {
      setBusy(false)
      refresh()
    }
  }, [busy, refresh])

  return { catalog: CATALOG, installed, status, busy, install, refresh }
}

export function isInstalled(apps, id) {
  return !!apps.installed?.includes(id) || apps.status[id]?.state === 'done'
}
