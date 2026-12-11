// Mock data for browser preview mode (when SysHub runs outside Electron,
// e.g. `vite dev` in a plain browser or a static screenshot run).
// Shapes mirror the Rust backend (src-tauri/src/system.rs) so every component works unchanged.

export const MOCK_CONFIG = {
  refreshMs: 2000,
  tempUnit: 'c',
  thresholds: { cpu: 85, mem: 90, disk: 90 },
  critical: { cpu: 95, mem: 97, disk: 95 },
  ui: { theme: 'system', accent: 'blue', density: 'comfortable', storageView: 'map' },
  personal: { name: '', apps: [], power: '', applyUi: true },
  chat: { endpoint: '', model: '' }
}

const GB = 1073741824

export function mockStatic() {
  return {
    ts: Date.now(),
    os: {
      platform: 'win32',
      distro: 'Microsoft Windows 11 Pro',
      release: '11 (24H2)',
      kernel: '10.0 (Build 26100)',
      arch: 'x64',
      hostname: 'SYSHUB-DEMO',
      codeName: ''
    },
    user: 'bakr',
    uptimeSec: 3 * 86400 + 7 * 3600 + 42 * 60,
    cpu: {
      brand: 'Intel Core i7-13700K',
      manufacturer: 'GenuineIntel',
      physicalCores: 16,
      logicalCores: 24,
      speedGhz: 3.4,
      sockets: 1
    },
    memTotalGb: 32,
    memModules: [
      { sizeGb: 16, type: 'DDR5', clockMhz: 4800, manufacturer: 'Kingston', partNum: 'KF560C36-16' },
      { sizeGb: 16, type: 'DDR5', clockMhz: 4800, manufacturer: 'Kingston', partNum: 'KF560C36-16' }
    ],
    board: { manufacturer: 'ASUS', model: 'ROG STRIX Z790-E GAMING WIFI' },
    bios: { vendor: 'American Megatrends', version: '2402', date: '2024-08-12' },
    disks: {
      physical: [
        { name: 'Samsung SSD 970 EVO Plus 1TB', device: '/dev/nvme0', sizeGb: 1000.2, type: 'SSD', protocol: 'NVMe' },
        { name: 'Seagate Barracuda 2TB', device: '/dev/sda', sizeGb: 2000.6, type: 'HDD', protocol: 'SATA' }
      ],
      partitions: [
        { fs: 'C:\\', type: 'NTFS', mount: 'C:', sizeGb: 465.8, usedGb: 291.4, usePct: 63 },
        { fs: 'D:\\', type: 'NTFS', mount: 'D:', sizeGb: 1863.0, usedGb: 764.2, usePct: 41 }
      ]
    },
    gpus: [
      { model: 'NVIDIA GeForce RTX 4070', vendor: 'NVIDIA', memoryGb: 12, driver: '32.0.15.6094' }
    ],
    displays: [
      { vendor: 'Samsung', model: 'Odyssey G7', main: true, width: 2560, height: 1440, scale: 1, refreshHz: 165 }
    ],
    interfaces: [
      { iface: 'Wi-Fi', ip4: '192.168.1.42', ip6: 'fe80::1a2b', mac: 'A4:83:E7:12:9F:B0', internal: true, wireless: true },
      { iface: 'Ethernet', ip4: '192.168.1.55', ip6: '', mac: 'EC:B1:D7:04:2A:C1', internal: true, wireless: false }
    ],
    gateway: { iface: 'Wi-Fi', address: '192.168.1.1' },
    battery: null
  }
}

// Random-walk state so consecutive ticks look like a real machine.
let walk = { cpu: 23, memUsed: 15.2, rx: 240_000, tx: 60_000, rio: 350, wio: 180 }

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

function jitter(base, spread) {
  return base + (Math.random() - 0.5) * 2 * spread
}

export function mockTick() {
  walk.cpu = clamp(jitter(walk.cpu, 9), 3, 96)
  walk.memUsed = clamp(jitter(walk.memUsed, 0.4), 11, 26)
  // network: mostly quiet with occasional bursts
  const burst = Math.random() < 0.12 ? 8 : 1
  walk.rx = clamp(jitter(walk.rx * burst, 120_000), 5_000, 90_000_000)
  walk.tx = clamp(jitter(walk.tx * (burst > 1 ? 2 : 1), 30_000), 2_000, 20_000_000)
  walk.rio = clamp(jitter(walk.rio, 300), 5, 90_000)
  walk.wio = clamp(jitter(walk.wio, 150), 2, 40_000)

  const load = Math.round(walk.cpu * 10) / 10
  return {
    ts: Date.now(),
    cpu: {
      loadPct: load,
      avgLoadPct: Math.round(load * 0.92 * 10) / 10,
      cores: Array.from({ length: 24 }, (_, i) => ({
        core: i,
        loadPct: clamp(Math.round((load + (Math.random() - 0.5) * 40) * 10) / 10, 0, 100)
      })),
      speedGhz: Math.round((2.2 + (walk.cpu / 100) * 2.3) * 100) / 100,
      tempC: Math.round((36 + walk.cpu * 0.48 + Math.random() * 3) * 10) / 10,
      tempMaxC: Math.round((40 + walk.cpu * 0.52 + Math.random() * 3) * 10) / 10
    },
    mem: {
      totalGb: 32,
      usedGb: Math.round(walk.memUsed * 100) / 100,
      availableGb: Math.round((32 - walk.memUsed) * 100) / 100,
      cachedGb: 6.4,
      swapTotalGb: 4,
      swapUsedGb: 0.3
    },
    net: [
      { iface: 'Wi-Fi', rxSec: Math.round(walk.rx), txSec: Math.round(walk.tx) },
      { iface: 'Ethernet', rxSec: Math.round(walk.rx * 0.05), txSec: Math.round(walk.tx * 0.02) }
    ],
    diskIO: { readKbSec: Math.round(walk.rio), writeKbSec: Math.round(walk.wio) }
  }
}

export function mockProcesses(n = 12) {
  const rows = [
    ['chrome.exe', 4812, 18.4, 912],
    ['Code.exe', 9336, 9.7, 640],
    ['spotify.exe', 2210, 4.1, 210],
    ['Discord.exe', 5140, 3.2, 388],
    ['explorer.exe', 1024, 1.8, 142],
    ['System', 4, 1.2, 0],
    ['steamwebhelper.exe', 7782, 0.9, 265],
    ['svchost.exe', 1888, 0.6, 96],
    ['ollama.exe', 3306, 0.4, 1240],
    ['RuntimeBroker.exe', 6120, 0.3, 44],
    ['SearchHost.exe', 4408, 0.2, 88],
    ['csrss.exe', 612, 0.1, 12]
  ].filter(Boolean)
  return rows.slice(0, n).map(([name, pid, cpuPct, memMb]) => ({ name, pid, cpuPct, memMb }))
}