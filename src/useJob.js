// The one admin job (surface scan or USB write) and its live progress, polled from the backend.
// Browser preview: simulated, so the pages can be tried without Windows.
import { useCallback, useEffect, useState } from 'react'

const hub = typeof window !== 'undefined' ? window.sysHub : null
let demo = null

function demoStep() {
  if (!demo || demo.state !== 'running') return demo
  if (demo.kind === 'scan') {
    const map = demo.map.split('')
    const i = map.indexOf('.')
    for (let k = i; k < Math.min(i + 40, map.length); k++) {
      const r = Math.random()
      map[k] = k === 613 ? 'x' : r < 0.9 ? '0' : r < 0.97 ? '1' : r < 0.995 ? '2' : '3'
    }
    demo.map = map.join('')
    demo.done = Math.round((map.filter((c) => c !== '.').length / map.length) * demo.total)
    demo.errors = demo.map.includes('x') ? 1 : 0
    demo.bad = demo.errors ? [{ block: 613, offset: 613 * demo.blockBytes }] : []
    demo.mbps = 480
  } else {
    demo.phase = demo.done < demo.total * 0.05 ? 'Erasing the USB drive' : 'Writing'
    demo.done = Math.min(demo.total, demo.done + demo.total / 25)
  }
  if (!demo.map?.includes('.') && demo.done >= demo.total) demo.state = 'done'
  return { ...demo }
}

export function useJob() {
  const [job, setJob] = useState(null)

  const poll = useCallback(() => {
    if (hub) hub.jobStatus().then(setJob).catch(() => {})
    else setJob(demoStep())
  }, [])

  useEffect(() => {
    poll()
    const t = setInterval(poll, 700)
    return () => clearInterval(t)
  }, [poll])

  const running = job && (job.state === 'running' || job.state === 'starting')

  const scan = useCallback(async (number, sizeBytes, mode) => {
    if (hub) await hub.startSurfaceScan(number, sizeBytes, mode)
    else demo = { kind: 'scan', state: 'running', disk: number, mode, total: 1000 * 1048576, done: 0, blockBytes: sizeBytes / 1000, map: '.'.repeat(1000) }
    poll()
  }, [poll])

  const writeUsb = useCallback(async (number, iso, sizeBytes) => {
    if (hub) await hub.startUsbWrite(number, iso)
    else demo = { kind: 'usb', state: 'running', disk: number, mode: 'image', total: sizeBytes || 3e9, done: 0 }
    poll()
  }, [poll])

  const cancel = useCallback(() => {
    if (hub) hub.cancelJob()
    else if (demo) demo.state = 'cancelled'
  }, [])

  const clear = useCallback(() => {
    if (hub) hub.clearJob().then(poll)
    else { demo = null; setJob(null) }
  }, [poll])

  return { job, running, scan, writeUsb, cancel, clear }
}
