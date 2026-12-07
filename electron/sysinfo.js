// System information collection via `systeminformation`.
// Every probe is individually wrapped so one unsupported sensor on one OS
// never takes down the whole snapshot. No electron imports — unit-testable.
const si = require('systeminformation')

async function settled(promise) {
  try {
    return { ok: true, value: await promise }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

function pick(result, fallback = null) {
  return result && result.ok ? result.value : fallback
}

// Slow-changing facts: OS, hardware inventory. Refreshed on demand / cached in main.
async function getStaticInfo() {
  const [os, cpu, mem, uptime, fsSize, diskLayout, graphics, interfaces, gateway, battery, users, memLayout, baseboard, bios] =
    await Promise.all([
      settled(si.osInfo()),
      settled(si.cpu()),
      settled(si.mem()),
      settled(si.time()),
      settled(si.fsSize()),
      settled(si.diskLayout()),
      settled(si.graphics()),
      settled(si.networkInterfaces()),
      settled(si.networkGatewayDefault()),
      settled(si.battery()),
      settled(si.users()),
      settled(si.memLayout()),
      settled(si.baseboard()),
      settled(si.bios())
    ])

  const osInfo = pick(os, {})
  const cpuInfo = pick(cpu, {})
  const memInfo = pick(mem, {})
  const gfx = pick(graphics, {})
  const gwRaw = pick(gateway)
  const gatewayInfo = Array.isArray(gwRaw) ? gwRaw[0] || null : gwRaw

  return {
    ts: Date.now(),
    os: {
      platform: osInfo.platform || 'unknown',
      distro: osInfo.distro || '',
      release: osInfo.release || '',
      kernel: osInfo.kernel || '',
      arch: osInfo.arch || '',
      hostname: osInfo.hostname || '',
      codeName: osInfo.codeName || ''
    },
    user: pick(users, [])?.[0]?.user || '',
    uptimeSec: Number(pick(uptime)) || 0,
    cpu: {
      brand: cpuInfo.brand || cpuInfo.manufacturer || 'Unknown CPU',
      manufacturer: cpuInfo.manufacturer || '',
      physicalCores: cpuInfo.physicalCores || cpuInfo.cores || 0,
      logicalCores: cpuInfo.cores || 0,
      speedGhz: cpuInfo.speed || 0,
      sockets: cpuInfo.sockets || 1
    },
    memTotalGb: memInfo.total ? memInfo.total / 1073741824 : 0,
    memModules: (pick(memLayout, []) || []).filter((m) => m.size).map((m) => ({
      sizeGb: m.size / 1073741824,
      type: m.type || '',
      clockMhz: m.clockSpeed || 0,
      manufacturer: m.manufacturer || '',
      partNum: (m.partNum || '').trim()
    })),
    board: { manufacturer: pick(baseboard, {})?.manufacturer || '', model: pick(baseboard, {})?.model || '' },
    bios: { vendor: pick(bios, {})?.vendor || '', version: pick(bios, {})?.version || '', date: pick(bios, {})?.releaseDate || '' },
    disks: {
      physical: (pick(diskLayout, []) || []).map((d) => ({
        name: d.name || '',
        device: d.device || '',
        sizeGb: d.size ? d.size / 1073741824 : 0,
        type: d.type || '',
        protocol: d.protocol || ''
      })),
      partitions: (pick(fsSize, []) || []).map((p) => ({
        fs: p.fs || '',
        type: p.type || '',
        mount: p.mount || '',
        sizeGb: p.size ? p.size / 1073741824 : 0,
        usedGb: p.used ? p.used / 1073741824 : 0,
        usePct: p.use || 0
      }))
    },
    gpus: (gfx.controllers || []).map((g) => ({
      model: g.model || '',
      vendor: g.vendor || '',
      memoryGb: g.memory ? g.memory / 1024 : 0,
      driver: g.driver || ''
    })),
    displays: (gfx.displays || []).map((d) => ({
      vendor: d.vendor || '',
      model: d.model || '',
      main: !!d.main,
      width: d.actualWidth || d.width || 0,
      height: d.actualHeight || d.height || 0,
      scale: d.currentScale || d.scaleFactor || 1,
      refreshHz: d.refreshRate ? Math.round(d.refreshRate) : 0
    })),
    interfaces: (pick(interfaces, []) || []).map((i) => ({
      iface: i.iface || '',
      ip4: i.ip4 || '',
      ip6: i.ip6 || '',
      mac: i.mac || '',
      internal: !!i.internal,
      wireless: !!i.wirelessInterface || false
    })),
    gateway: gatewayInfo
      ? { iface: gatewayInfo.iface || '', address: gatewayInfo.address || gatewayInfo.default || '' }
      : null,
    battery: pick(battery) && pick(battery).hasBattery !== undefined ? pick(battery) : null
  }
}

// Fast-changing numbers: pushed to the renderer on a timer.
async function getLiveMetrics() {
  const [load, speed, temp, mem, netStats, disksIO] = await Promise.all([
    settled(si.currentLoad()),
    settled(si.cpuCurrentSpeed()),
    settled(si.cpuTemperature()),
    settled(si.mem()),
    settled(si.networkStats()),
    settled(si.disksIO())
  ])

  const loadInfo = pick(load, {})
  const speedInfo = pick(speed, {})
  const tempInfo = pick(temp, {})
  const memInfo = pick(mem, {})
  const ioInfo = pick(disksIO, {}) || {} // disksIO() resolves null on Windows

  return {
    ts: Date.now(),
    cpu: {
      loadPct: round1(loadInfo.current),
      avgLoadPct: round1(loadInfo.avg),
      cores: (loadInfo.cores || []).map((c) => ({ core: c.core, loadPct: round1(c.load) })),
      speedGhz: speedInfo.avg ? round2(speedInfo.avg) : 0,
      tempC: Number.isFinite(tempInfo.main) ? round1(tempInfo.main) : null,
      tempMaxC: Number.isFinite(tempInfo.max) ? round1(tempInfo.max) : null
    },
    mem: {
      totalGb: gb(memInfo.total),
      usedGb: gb(memInfo.active !== undefined ? memInfo.active : memInfo.used),
      availableGb: gb(memInfo.available !== undefined ? memInfo.available : memInfo.free),
      cachedGb: gb(memInfo.cached || 0),
      swapTotalGb: gb(memInfo.swaptotal || 0),
      swapUsedGb: gb(memInfo.swapused || 0)
    },
    net: (pick(netStats, []) || []).map((n) => ({
      iface: n.iface || '',
      rxSec: Math.max(0, Math.round(n.rx_sec || 0)), // bytes/s
      txSec: Math.max(0, Math.round(n.tx_sec || 0))
    })),
    diskIO: {
      readKbSec: round1(ioInfo.rIO),
      writeKbSec: round1(ioInfo.wIO)
    }
  }
}

// Top processes by CPU — heavier call, fetched on demand.
async function getTopProcesses(n = 12) {
  const data = await si.processes()
  const list = (data.list || [])
    .slice()
    .sort((a, b) => (b.cpu || 0) - (a.cpu || 0))
    .slice(0, n)
    .map((p) => ({
      pid: p.pid,
      name: p.name || p.cmd?.split?.(' ')[0] || 'unknown',
      cpuPct: round1(p.cpu),
      memMb: Math.round((p.mem || 0) / 1024)
    }))
  return list
}

function gb(bytes) {
  return bytes ? round2(bytes / 1073741824) : 0
}
function round1(n) {
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0
}
function round2(n) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0
}

module.exports = { getStaticInfo, getLiveMetrics, getTopProcesses }