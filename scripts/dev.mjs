// Dev launcher: starts the Vite dev server, waits for it, then opens Electron
// pointed at it. Ctrl+C tears both down.
import { spawn } from 'node:child_process'

const isWin = process.platform === 'win32'
const shell = isWin

let viteProc = null
let electronProc = null

function cleanup(code = 0) {
  try { if (electronProc) electronProc.kill() } catch {}
  try { if (viteProc) viteProc.kill() } catch {}
  process.exit(code)
}

process.on('SIGINT', () => cleanup(0))
process.on('SIGTERM', () => cleanup(0))

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return true
    } catch {}
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Vite dev server did not come up within ${timeoutMs}ms`)
}

viteProc = spawn('npx', ['vite'], { stdio: 'inherit', shell })

try {
  await waitForServer('http://localhost:5173')
} catch (err) {
  console.error(err.message)
  cleanup(1)
}

const electronBin = isWin
  ? 'node_modules\\.bin\\electron.cmd'
  : 'node_modules/.bin/electron'

electronProc = spawn(electronBin, ['.'], {
  stdio: 'inherit',
  shell,
  env: { ...process.env, ELECTRON_START_URL: 'http://localhost:5173' }
})

electronProc.on('exit', (code) => cleanup(code || 0))
viteProc.on('exit', (code) => {
  if (code !== 0 && code !== null) cleanup(code)
})