// SysHub — Electron main process.
// Owns the window, collects system info on a timer, persists user config,
// and proxies AI chat requests to a local OpenAI-compatible endpoint.
const { app, BrowserWindow, ipcMain, shell, nativeTheme, dialog, safeStorage } = require('electron')
const fs = require('fs')
const path = require('path')

const sysinfo = require('./sysinfo')
const configStore = require('./config')
const chat = require('./chat')
const apps = require('./apps')
const power = require('./power')
const disks = require('./disks')
const ai = require('./ai')
const { execFile } = require('child_process')

let win = null
let metricsTimer = null
let currentConfig = null
let lastStatic = null
let lastLive = null
const chatStreams = new Map() // requestId -> AbortController

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d1117' : '#ffffff',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 18, y: 20 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  const startUrl = process.env.ELECTRON_START_URL
  if (startUrl) win.loadURL(startUrl)
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))

  win.once('ready-to-show', () => win.show())

  // External links open in the default browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  // The window only ever shows SysHub itself.
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL() && !(startUrl && url.startsWith(startUrl))) event.preventDefault()
  })

  win.on('closed', () => {
    win = null
  })
}

async function pushLive() {
  if (!win || win.isDestroyed()) return
  try {
    lastLive = await sysinfo.getLiveMetrics()
    win.webContents.send('snapshot:live', lastLive)
  } catch (err) {
    console.error('[syshub] live metrics error:', err.message)
  }
}

function restartMetricsTimer() {
  if (metricsTimer) clearInterval(metricsTimer)
  const ms = Math.max(500, (currentConfig && currentConfig.refreshMs) || 2000)
  metricsTimer = setInterval(pushLive, ms)
  pushLive()
}

async function getStaticInfoCached(maxAgeMs = 30000) {
  if (lastStatic && Date.now() - lastStatic.ts < maxAgeMs) return lastStatic
  lastStatic = await sysinfo.getStaticInfo()
  return lastStatic
}

// Cloud API key: encrypted with the OS keychain (DPAPI / Keychain), never stored in plain text.
const keyFile = () => path.join(app.getPath('userData'), 'chat-key.bin')
// The key is tied to the https site it was made for and is only ever sent there.
const originOf = (url) => { try { const u = new URL(url); return u.protocol === 'https:' ? u.origin : '' } catch { return '' } }
function readApiKey(endpoint) {
  try {
    if (!safeStorage.isEncryptionAvailable()) return ''
    const saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(keyFile())))
    return saved.origin && saved.origin === originOf(endpoint) ? saved.key : ''
  } catch (_e) {
    return ''
  }
}
function saveApiKey(key, endpoint) {
  const v = String(key || '').trim()
  if (!v) return fs.rmSync(keyFile(), { force: true })
  if (v.length > 500 || /\s/.test(v)) throw new Error('That doesn’t look like an API key.')
  const origin = originOf(endpoint)
  if (!origin) throw new Error('Keys are only saved for https servers.')
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This system has no secure storage, so SysHub won’t save the key.')
  fs.writeFileSync(keyFile(), safeStorage.encryptString(JSON.stringify({ origin, key: v })))
}

// The parts of the config a Personal Setup carries between PCs.
const SETUP_KEYS = ['personal', 'ui', 'thresholds', 'critical', 'refreshMs', 'tempUnit']
function pickSetup(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('Not a SysHub setup.')
  const out = {}
  for (const k of SETUP_KEYS) if (k in obj) out[k] = obj[k]
  if (!out.personal) throw new Error('Not a SysHub setup (no personal section).')
  return out
}

function registerIpc() {
  ipcMain.handle('snapshot:static', async () => getStaticInfoCached())

  ipcMain.handle('config:get', () => currentConfig)

  ipcMain.handle('config:set', (_event, patch) => {
    const next = configStore.save(app.getPath('userData'), patch)
    currentConfig = next
    restartMetricsTimer() // refresh interval may have changed
    return next
  })

  ipcMain.handle('processes:list', async (_event, n) => {
    try {
      return await sysinfo.getTopProcesses(Number(n) || 12)
    } catch (err) {
      console.error('[syshub] processes error:', err.message)
      return []
    }
  })

  // ---- app installer (Ninite-style) ----
  ipcMain.handle('apps:installed', () => apps.installedIds())
  ipcMain.handle('apps:install', (_event, ids) =>
    apps.install(ids, (p) => {
      if (win && !win.isDestroyed()) win.webContents.send('apps:progress', p)
    })
  )

  // ---- Personal Setup: save to / load from a file the user picks ----
  ipcMain.handle('personal:export', async (_event, setup) => {
    configStore.sanitizePatch(pickSetup(setup)) // only valid setups leave the app
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Save my SysHub setup',
      defaultPath: 'my-syshub-setup.json',
      filters: [{ name: 'SysHub setup', extensions: ['json'] }]
    })
    if (canceled || !filePath) return { ok: false, canceled: true }
    fs.writeFileSync(filePath, JSON.stringify({ syshubSetup: 1, ...pickSetup(setup) }, null, 2))
    return { ok: true, filePath }
  })
  ipcMain.handle('personal:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Open a SysHub setup',
      properties: ['openFile'],
      filters: [{ name: 'SysHub setup', extensions: ['json'] }]
    })
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true }
    const raw = fs.readFileSync(filePaths[0], 'utf8')
    if (raw.length > 200000) throw new Error('That file is too big to be a SysHub setup.')
    // Return the cleaned version, not the raw file (throws with a clear message on anything invalid).
    const setup = configStore.sanitizePatch(pickSetup(JSON.parse(raw)))
    return { ok: true, setup }
  })

  // ---- Disk setup ----
  ipcMain.handle('disks:list', () => disks.list())
  ipcMain.handle('disks:rename', (_e, { letter, label }) => disks.rename(letter, label))
  ipcMain.handle('disks:letter', (_e, { from, to }) => disks.changeLetter(from, to))
  ipcMain.handle('disks:online', (_e, { number }) => disks.bringOnline(number))
  ipcMain.handle('disks:setup', async (_e, { number, label }) => {
    // Checked here AND inside the admin script: only a truly empty, non-system disk is touched.
    const d = (await disks.list()).disks.find((x) => x.number === Number(number))
    if (!d) throw new Error('That disk is no longer connected.')
    if (!d.empty || d.system) throw new Error('Only a brand-new, empty disk can be set up here.')
    if (/^(USB|SD|MMC)$/i.test(d.bus)) throw new Error('USB and SD drives are not set up here. Use Disk Management.')
    return disks.setupNewDisk(number, label)
  })
  ipcMain.handle('disks:manage', () => shell.openPath(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'diskmgmt.msc')))

  // ---- power profiles (Fresh Setup) ----
  ipcMain.handle('power:status', () => power.status(app.getPath('userData')))
  ipcMain.handle('power:apply', async (_event, profileId) => {
    const info = await getStaticInfoCached().catch(() => lastStatic)
    return power.apply(app.getPath('userData'), profileId, { hasBattery: !!info?.battery?.hasBattery })
  })
  ipcMain.handle('power:revert', () => power.revert(app.getPath('userData')))

  // Restart straight into BIOS/UEFI setup (Windows, asks for admin via UAC).
  ipcMain.handle('system:rebootToBios', () => {
    if (process.platform !== 'win32') throw new Error('Restart to BIOS is Windows-only for now.')
    return new Promise((resolve, reject) => {
      execFile(
        'powershell',
        ['-NoProfile', '-Command', "Start-Process shutdown -Verb RunAs -ArgumentList '/r','/fw','/t','10'"],
        { windowsHide: true },
        (err) => (err ? reject(new Error('Cancelled or not allowed (needs admin and a UEFI PC).')) : resolve({ ok: true }))
      )
    })
  })

  // apiKey: undefined = use the saved key, '' = none.
  ipcMain.handle('chat:test', async (_event, { endpoint, apiKey }) => chat.testEndpoint(endpoint, apiKey === undefined ? readApiKey(endpoint) : apiKey))
  ipcMain.handle('chat:setKey', (_event, { key, endpoint }) => { saveApiKey(key, endpoint); return { hasKey: !!readApiKey(endpoint) } })
  ipcMain.handle('chat:hasKey', (_event, endpoint) => ({ hasKey: !!readApiKey(endpoint) }))

  // ---- local AI (Ollama) ----
  ipcMain.handle('ai:status', () => ai.status())
  ipcMain.handle('ai:pull', (_event, tag) =>
    ai.pull(tag, (p) => { if (win && !win.isDestroyed()) win.webContents.send('ai:pullProgress', { tag, ...p }) })
  )
  ipcMain.handle('ai:openOllama', async () => {
    const exe = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama app.exe')
    if (process.platform === 'win32' && fs.existsSync(exe)) return { ok: !(await shell.openPath(exe)) }
    return { ok: false }
  })

  ipcMain.handle('chat:start', async (event, { id, messages }) => {
    if (!currentConfig.chat.endpoint) {
      throw new Error('No AI endpoint configured. Open the assistant settings and add one.')
    }
    const controller = new AbortController()
    chatStreams.set(id, controller)

    const staticInfo = await getStaticInfoCached(60000).catch(() => lastStatic)
    const systemPrompt = chat.buildSystemPrompt({
      staticInfo,
      live: lastLive,
      config: currentConfig
    })

    // Fire and forget; results stream back over events.
    chat
      .streamChat({
        endpoint: currentConfig.chat.endpoint,
        apiKey: readApiKey(currentConfig.chat.endpoint), // only to the https site the key was saved for
        model: currentConfig.chat.model,
        messages: [{ role: 'system', content: systemPrompt }, ...(messages || [])],
        signal: controller.signal,
        onDelta: (text) => {
          if (win && !win.isDestroyed()) win.webContents.send('chat:chunk', { id, text })
        }
      })
      .then(() => {
        if (win && !win.isDestroyed()) win.webContents.send('chat:done', { id })
      })
      .catch((err) => {
        if (err.name === 'AbortError') return // user pressed stop — not an error
        if (win && !win.isDestroyed()) {
          win.webContents.send('chat:error', { id, message: err.message || String(err) })
        }
      })
      .finally(() => chatStreams.delete(id))

    return { ok: true }
  })

  ipcMain.handle('chat:stop', (_event, { id }) => {
    const controller = chatStreams.get(id)
    if (controller) controller.abort()
    return { ok: true }
  })
}

app.whenReady().then(() => {
  currentConfig = configStore.load(app.getPath('userData'))
  registerIpc()
  createWindow()
  restartMetricsTimer()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (metricsTimer) clearInterval(metricsTimer)
  if (process.platform !== 'darwin') app.quit()
})