// window.sysHub for the Tauri app: the same API the pages already use, backed by Rust commands.
// Loaded before React. In a plain browser (preview) it does nothing, so the demo data still works.
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener'

const inTauri = typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__

// Rust returns errors as strings; pages expect Error objects with .message.
async function call(cmd, args) {
  try {
    return await invoke(cmd, args)
  } catch (e) {
    throw new Error(typeof e === 'string' ? e : e?.message || String(e))
  }
}

// listen() resolves asynchronously; return a plain unsubscribe function like Electron's did.
function subscribe(event, cb) {
  let stop = null
  let cancelled = false
  listen(event, (e) => cb(e.payload)).then((un) => (cancelled ? un() : (stop = un)))
  return () => { cancelled = true; stop?.() }
}

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
const platform = /Windows/i.test(ua) ? 'win32' : /Mac OS X|Macintosh/i.test(ua) ? 'darwin' : 'linux'

if (inTauri) {
  window.sysHub = {
    isElectron: true, // "real app" flag the pages check
    platform,

    getStaticInfo: () => call('snapshot_static'),
    onLiveSnapshot: (cb) => subscribe('snapshot:live', cb),
    getTopProcesses: (n) => call('processes_list', { n }),

    getConfig: () => call('config_get'),
    setConfig: (patch) => call('config_set', { patch }),

    getInstalledApps: () => call('apps_installed'),
    installApps: (ids) => call('apps_install', { ids }),
    onInstallProgress: (cb) => subscribe('apps:progress', cb),

    listDisks: () => call('disks_list'),
    renameVolume: (letter, label) => call('disks_rename', { letter, label }),
    changeDriveLetter: (from, to) => call('disks_letter', { from, to }),
    bringDiskOnline: (number) => call('disks_online', { number: String(number) }),
    setupNewDisk: (number, label) => call('disks_setup', { number: String(number), label }),
    openDiskManagement: () => call('disks_manage'),

    exportSetup: (setup) => call('personal_export', { setup }),
    importSetup: () => call('personal_import'),

    getPowerStatus: () => call('power_status'),
    applyPowerProfile: (id) => call('power_apply', { profile: id }),
    revertPowerProfile: () => call('power_revert'),
    rebootToBios: () => call('reboot_to_bios'),

    testEndpoint: (endpoint, apiKey) => call('chat_test', { endpoint, apiKey }),
    setApiKey: (key, endpoint) => call('chat_set_key', { key, endpoint }),
    hasApiKey: (endpoint) => call('chat_has_key', { endpoint }),
    startChat: (id, messages) => call('chat_start', { id, messages }),
    stopChat: (id) => call('chat_stop', { id }),
    onChatChunk: (cb) => subscribe('chat:chunk', cb),
    onChatDone: (cb) => subscribe('chat:done', cb),
    onChatError: (cb) => subscribe('chat:error', cb),

    getOllamaStatus: () => call('ai_status'),
    pullModel: (tag) => call('ai_pull', { tag }),
    onPullProgress: (cb) => subscribe('ai:pullProgress', cb),
    openOllama: () => call('ai_open_ollama'),

    // What's using space
    scanPoints: () => call('disk_scan_points'),
    scanFolder: (path) => call('disk_scan', { path }),
    cancelScan: () => call('disk_scan_cancel'),
    onScanProgress: (cb) => subscribe('scan:progress', cb),

    // Health checks
    healthCheckup: () => call('health_checkup'),
    healthSmart: () => call('health_smart'),
    runTool: (id) => call('health_tool', { id }),

    // Admin jobs (one at a time): surface scan, bootable USB
    startSurfaceScan: (number, size, mode) => call('job_scan_start', { number: String(number), size, mode }),
    startUsbWrite: (number, iso) => call('job_usb_start', { number: String(number), iso }),
    jobStatus: () => call('job_status'),
    cancelJob: () => call('job_cancel'),
    clearJob: () => call('job_clear'),

    // OS images
    localIsos: () => call('iso_local'),
    downloadIso: (id) => call('iso_download', { id }),
    cancelIsoDownload: () => call('iso_cancel'),
    pickIso: () => call('iso_pick'),
    onIsoProgress: (cb) => subscribe('iso:progress', cb),
    revealFile: (path) => revealItemInDir(path),

    // Other PCs and VMs
    listMachines: () => call('machines_list'),
    sshHosts: () => call('machines_ssh_hosts'),
    addMachine: (machine) => call('machines_add', { machine }),
    removeMachine: (id) => call('machines_remove', { id }),
    probeMachine: (id) => call('machines_probe', { id })
  }

  // Links with target=_blank open in the default browser, never inside the app.
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]')
    if (a && /^https?:\/\//i.test(a.href)) {
      e.preventDefault()
      openUrl(a.href)
    }
  })
}
