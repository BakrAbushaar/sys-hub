const { contextBridge, ipcRenderer } = require('electron')

// Wrap ipcRenderer.on so components get a clean unsubscribe function.
function subscribe(channel, cb) {
  const listener = (_event, payload) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

contextBridge.exposeInMainWorld('sysHub', {
  isElectron: true,
  platform: process.platform,

  // system info
  getStaticInfo: () => ipcRenderer.invoke('snapshot:static'),
  onLiveSnapshot: (cb) => subscribe('snapshot:live', cb),
  getTopProcesses: (n) => ipcRenderer.invoke('processes:list', n),

  // user-editable config (thresholds, units, refresh rate, chat endpoint...)
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),

  // AI assistant (talks to a local OpenAI-compatible endpoint from the main process)
  testEndpoint: (endpoint) => ipcRenderer.invoke('chat:test', { endpoint }),
  startChat: (id, messages) => ipcRenderer.invoke('chat:start', { id, messages }),
  stopChat: (id) => ipcRenderer.invoke('chat:stop', { id }),
  onChatChunk: (cb) => subscribe('chat:chunk', cb),
  onChatDone: (cb) => subscribe('chat:done', cb),
  onChatError: (cb) => subscribe('chat:error', cb)
})