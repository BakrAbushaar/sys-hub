// SysHub — Electron main process.
// Owns the window, collects system info on a timer, persists user config,
// and proxies AI chat requests to a local OpenAI-compatible endpoint.
const { app, BrowserWindow, ipcMain, shell } = require('electron')
const path = require('path')

const sysinfo = require('./sysinfo')
const configStore = require('./config')
const chat = require('./chat')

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
    backgroundColor: '#0b0d12',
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

  ipcMain.handle('chat:test', async (_event, { endpoint }) => chat.testEndpoint(endpoint))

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