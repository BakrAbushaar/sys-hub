// Logic tests — plain node, no framework. Run: npm run test:logic
// Covers config validation/persistence, the SSE parser, and (on a real machine)
// a smoke test of the system-info collectors.
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const configStore = require('../electron/config')
const chat = require('../electron/chat')

let passed = 0
let failed = 0

function test(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    failed++
    console.error(`FAIL  ${name}\n      ${err.message}`)
  }
}

async function testAsync(name, fn) {
  try {
    await fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    failed++
    console.error(`FAIL  ${name}\n      ${err.message}`)
  }
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'syshub-test-'))

console.log('config:')
test('defaults are returned on first load', () => {
  const cfg = configStore.load(tmpDir)
  assert.strictEqual(cfg.refreshMs, 2000)
  assert.strictEqual(cfg.tempUnit, 'c')
  assert.deepStrictEqual(cfg.thresholds, { cpu: 85, mem: 90, disk: 90 })
})

test('save + load round-trips a patch', () => {
  configStore.save(tmpDir, { refreshMs: 5000, tempUnit: 'f' })
  const cfg = configStore.load(tmpDir)
  assert.strictEqual(cfg.refreshMs, 5000)
  assert.strictEqual(cfg.tempUnit, 'f')
})

test('patches merge deeply without clobbering siblings', () => {
  configStore.save(tmpDir, { thresholds: { cpu: 70 } })
  const cfg = configStore.load(tmpDir)
  assert.strictEqual(cfg.thresholds.cpu, 70)
  assert.strictEqual(cfg.thresholds.mem, 90) // untouched
})

test('invalid values are rejected', () => {
  assert.throws(() => configStore.save(tmpDir, { refreshMs: 10 }), /refreshMs/)
  assert.throws(() => configStore.save(tmpDir, { tempUnit: 'k' }), /tempUnit/)
  assert.throws(() => configStore.save(tmpDir, { thresholds: { cpu: 500 } }), /thresholds.cpu/)
  assert.throws(() => configStore.save(tmpDir, { chat: { endpoint: 'ftp://x' } }), /chat.endpoint/)
  assert.throws(() => configStore.save(tmpDir, { bogusKey: 1 }), /Unknown config keys/)
})

test('corrupt config file falls back to defaults', () => {
  fs.writeFileSync(configStore.configPath(tmpDir), '{not json')
  const cfg = configStore.load(tmpDir)
  assert.strictEqual(cfg.refreshMs, 2000)
})

console.log('chat:')
test('SSE parser extracts deltas and ignores junk', () => {
  assert.strictEqual(chat.parseSseLine('data: {"choices":[{"delta":{"content":"hi"}}]}'), 'hi')
  assert.strictEqual(chat.parseSseLine('data: [DONE]'), null)
  assert.strictEqual(chat.parseSseLine(': keepalive'), null)
  assert.strictEqual(chat.parseSseLine('garbage'), null)
  assert.strictEqual(chat.parseSseLine('data: {broken json'), null)
})

test('system prompt includes snapshot and action rules', () => {
  const prompt = chat.buildSystemPrompt({
    staticInfo: { os: { platform: 'darwin' }, cpu: { brand: 'Test CPU' } },
    live: { cpu: { loadPct: 42 } },
    config: { refreshMs: 2000, tempUnit: 'c', thresholds: { cpu: 85, mem: 90, disk: 90 } }
  })
  assert.ok(prompt.includes('syshub-action'))
  assert.ok(prompt.includes('Test CPU'))
  assert.ok(prompt.includes('refreshMs'))
})

test('summarize trims large snapshots', () => {
  const summary = chat.summarize(
    { os: { platform: 'linux' }, disks: { physical: Array.from({ length: 50 }, (_, i) => ({ name: `d${i}`, sizeGb: 1, protocol: '' })) } },
    { cpu: { loadPct: 1 } }
  )
  assert.ok(summary.disks.physical.length <= 50)
  assert.strictEqual(summary.os.platform, 'linux')
})

console.log('apps:')
const apps = require('../electron/apps')
test('catalog ids are unique and every app has a download page', () => {
  const ids = apps.CATALOG.map((a) => a.id)
  assert.strictEqual(new Set(ids).size, ids.length)
  for (const a of apps.CATALOG) assert.ok(/^https:\/\//.test(a.url), `${a.id} url`)
})
test('install rejects ids outside the catalog (no command injection)', () => {
  assert.throws(() => apps.validateIds(['Valve.Steam', 'x & calc.exe']), /Not in the catalog/)
  assert.throws(() => apps.validateIds([]), /at least one/)
  assert.deepStrictEqual(apps.validateIds(['Valve.Steam', 'Valve.Steam']), ['Valve.Steam'])
})
test('winget export parsing keeps only catalog apps', () => {
  const json = '﻿' + JSON.stringify({ Sources: [{ Packages: [{ PackageIdentifier: 'Valve.Steam' }, { PackageIdentifier: 'Some.Other' }] }] })
  assert.deepStrictEqual(apps.parseExport(json), ['Valve.Steam'])
})
test('winget results: success, already installed, failure message', () => {
  assert.strictEqual(apps.resultFor('a', 0, '').ok, true)
  assert.strictEqual(apps.resultFor('a', 1, 'Found an existing package already installed.').message, 'Already installed')
  const r = apps.resultFor('a', 1, 'Downloading\n  ████▒▒\nInstaller failed with exit code: 1603\n')
  assert.strictEqual(r.ok, false)
  assert.match(r.message, /1603/)
})

console.log('power:')
const power = require('../electron/power')
test('active scheme parsing', () => {
  assert.deepStrictEqual(
    power.parseActive('Power Scheme GUID: 8C5E7FDA-e8bf-4a96-9a85-a6e23a8c635c  (High performance)'),
    { guid: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c', name: 'High performance' }
  )
  assert.strictEqual(power.parseActive('garbage'), null)
})
test('gaming = high performance plan, work = balanced plan with battery steps', () => {
  assert.strictEqual(power.PROFILES.gaming.scheme, power.SCHEMES.high)
  assert.strictEqual(power.PROFILES.work.scheme, power.SCHEMES.balanced)
  assert.ok(power.PROFILES.work.steps.some((s) => s.battery))
  assert.ok(!power.PROFILES.gaming.steps.some((s) => s.battery))
  for (const p of Object.values(power.PROFILES)) {
    for (const s of p.steps) assert.ok(s.activate || (s.sub && s.setting && /^(ac|dc)$/.test(s.power) && Number.isInteger(s.value)), s.label)
  }
})
test('setting index parsing and set arguments', () => {
  const out = 'Current AC Power Setting Index: 0x00003840\n    Current DC Power Setting Index: 0x00000000'
  assert.strictEqual(power.parseIndex(out, 'AC'), 14400)
  assert.strictEqual(power.parseIndex(out, 'dc'), 0)
  assert.strictEqual(power.parseIndex('nothing', 'ac'), null)
  assert.deepStrictEqual(power.setArgs('S', { sub: 'SUB_SLEEP', setting: 'STANDBYIDLE', power: 'ac' }, 0), ['/setacvalueindex', 'S', 'SUB_SLEEP', 'STANDBYIDLE', '0'])
})

async function main() {
  await testAsync('overclocking readiness reads CPU, board and RAM', async () => {
    const { ocReadiness } = await import('../src/oc.mjs')
    const intelK = ocReadiness({ cpu: { brand: 'Intel Core i7-13700K', manufacturer: 'GenuineIntel' }, board: { model: 'ROG STRIX Z790-E' }, memModules: [{ type: 'DDR5', clockMhz: 4800 }], gpus: [], battery: null })
    assert.strictEqual(intelK.cpu.unlocked, true)
    assert.strictEqual(intelK.board.chipset, 'Z790')
    assert.strictEqual(intelK.board.cpuOc, true)
    assert.strictEqual(intelK.ram.atDefault, true)
    const intelNonK = ocReadiness({ cpu: { brand: 'Intel Core i5-12400', manufacturer: 'GenuineIntel' }, board: { model: 'PRIME B660M-A' }, memModules: [], gpus: [] })
    assert.strictEqual(intelNonK.cpu.unlocked, false)
    assert.strictEqual(intelNonK.board.cpuOc, false)
    const ryzen = ocReadiness({ cpu: { brand: 'Ryzen 7 5800X 8-Core Processor', manufacturer: 'AMD' }, board: { model: 'ROG STRIX B550-F GAMING WIFI II' }, memModules: [{ type: 'DDR4', clockMhz: 3600 }], gpus: [{ model: 'NVIDIA GeForce RTX 4070', vendor: 'NVIDIA' }] })
    assert.strictEqual(ryzen.cpu.unlocked, true)
    assert.strictEqual(ryzen.board.cpuOc, true)
    assert.strictEqual(ryzen.ram.atDefault, false)
    assert.strictEqual(ryzen.gpu.model, 'NVIDIA GeForce RTX 4070')
    const x3d = ocReadiness({ cpu: { brand: 'AMD Ryzen 7 5800X3D', manufacturer: 'AMD' }, board: {}, memModules: [], gpus: [] })
    assert.strictEqual(x3d.cpu.unlocked, false)
    const b840 = ocReadiness({ cpu: { brand: 'AMD Ryzen 5 9600X', manufacturer: 'AMD' }, board: { model: 'MAG B840M MORTAR' }, memModules: [{ type: 'DDR5', clockMhz: 5600 }], gpus: [] })
    assert.strictEqual(b840.board.cpuOc, false)
    assert.match(b840.board.note, /RAM EXPO/)
    assert.strictEqual(b840.ram.atDefault, true) // DDR5-5600 is a standard speed: profile may be off
    assert.strictEqual(ocReadiness({ cpu: { brand: 'Intel Core Ultra 9 285K', manufacturer: 'GenuineIntel' }, board: { model: 'Z890' }, memModules: [], gpus: [] }).cpu.unlocked, true)
  })

  await testAsync('power apply then revert restores every original value (fake powercfg)', async () => {
    // Fake powercfg: an in-memory store of setting values + active scheme.
    const store = { active: '', vals: {
      'SUB_SLEEP|STANDBYIDLE|ac': 14400, 'SUB_DISK|DISKIDLE|ac': 1200, // High performance (one shared store is enough here)
      'SUB_PROCESSOR|PROCTHROTTLEMAX|dc': 100, 'SUB_ENERGYSAVER|ESBATTTHRESHOLD|dc': 20, 'SUB_VIDEO|VIDEOIDLE|dc': 600, 'SUB_SLEEP|STANDBYIDLE|dc': 1800
    } }
    const calls = []
    const cp = require('node:child_process')
    const realExecFile = cp.execFile
    const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
    cp.execFile = (cmd, args, _opts, cb) => {
      calls.push(args.join(' '))
      const [verb, scheme, sub, setting, value] = args
      if (verb === '/getactivescheme') return cb(null, `Power Scheme GUID: ${store.active}  (Plan)`, '')
      if (verb === '/setactive') { store.active = scheme; return cb(null, '', '') }
      if (verb === '/query') {
        const ac = store.vals[`${sub}|${setting}|ac`]
        const dc = store.vals[`${sub}|${setting}|dc`]
        if (ac === undefined && dc === undefined) return cb(null, '', '')
        return cb(null, `Current AC Power Setting Index: 0x${(ac || 0).toString(16)}
Current DC Power Setting Index: 0x${(dc || 0).toString(16)}`, '')
      }
      const m = /^\/set(ac|dc)valueindex$/.exec(verb)
      if (m) { store.vals[`${sub}|${setting}|${m[1]}`] = Number(value); return cb(null, '', '') }
      cb(new Error('unexpected ' + verb))
    }
    Object.defineProperty(process, 'platform', { value: 'win32' })
    delete require.cache[require.resolve('../electron/power')]
    const p = require('../electron/power')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syshub-power-'))
    try {
      store.active = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' // the user's original plan
      const r = await p.apply(dir, 'gaming', { hasBattery: false })
      assert.ok(r.results.every((x) => x.ok), JSON.stringify(r.results))
      assert.strictEqual(store.vals['SUB_SLEEP|STANDBYIDLE|ac'], 0)
      assert.strictEqual(store.active, p.SCHEMES.high)
      await p.apply(dir, 'gaming', { hasBattery: false }) // applying twice must keep the ORIGINAL values
      const w = await p.apply(dir, 'work', { hasBattery: true }) // then work: battery (dc) settings
      assert.ok(w.results.every((x) => x.ok), JSON.stringify(w.results))
      assert.strictEqual(store.vals['SUB_PROCESSOR|PROCTHROTTLEMAX|dc'], 80)
      assert.strictEqual(store.vals['SUB_SLEEP|STANDBYIDLE|dc'], 900)
      await p.revert(dir)
      assert.strictEqual(store.vals['SUB_SLEEP|STANDBYIDLE|ac'], 14400)
      assert.strictEqual(store.vals['SUB_DISK|DISKIDLE|ac'], 1200)
      assert.strictEqual(store.vals['SUB_PROCESSOR|PROCTHROTTLEMAX|dc'], 100)
      assert.strictEqual(store.vals['SUB_ENERGYSAVER|ESBATTTHRESHOLD|dc'], 20)
      assert.strictEqual(store.vals['SUB_VIDEO|VIDEOIDLE|dc'], 600)
      assert.strictEqual(store.vals['SUB_SLEEP|STANDBYIDLE|dc'], 1800)
      assert.strictEqual(store.active, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
      assert.ok(!fs.existsSync(path.join(dir, 'power-backup.json')))

      // A v0.1.1-format backup (no values) must not break apply.
      fs.writeFileSync(path.join(dir, 'power-backup.json'), JSON.stringify({ guid: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'Old' }))
      const old = await p.apply(dir, 'gaming', { hasBattery: false })
      assert.ok(old.results.every((x) => x.ok), JSON.stringify(old.results))
      await p.revert(dir)
    } finally {
      cp.execFile = realExecFile
      Object.defineProperty(process, 'platform', realPlatform)
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })


  await testAsync('sysinfo live metrics return sane shapes (real hardware)', async () => {
    const sysinfo = require('../electron/sysinfo')
    const live = await sysinfo.getLiveMetrics()
    assert.ok(typeof live.cpu.loadPct === 'number' && live.cpu.loadPct >= 0 && live.cpu.loadPct <= 100, 'cpu load in 0..100')
    assert.ok(live.mem.totalGb > 0, 'mem total > 0')
    assert.ok(Array.isArray(live.net), 'net is array')
  })

  await testAsync('sysinfo static info returns OS + CPU (real hardware)', async () => {
    const sysinfo = require('../electron/sysinfo')
    const info = await sysinfo.getStaticInfo()
    assert.ok(info.os.platform, 'os platform present')
    assert.ok(info.cpu.brand && info.cpu.brand !== 'Unknown CPU', 'cpu brand present')
    assert.ok(Array.isArray(info.disks.partitions), 'partitions array')
  })

  fs.rmSync(tmpDir, { recursive: true, force: true })
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}

main()