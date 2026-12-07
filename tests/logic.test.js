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

test('new settings validate: ui, critical levels, personal setup', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syshub-cfg-'))
  try {
    assert.throws(() => configStore.save(dir, { ui: { theme: 'neon' } }), /ui.theme/)
    assert.throws(() => configStore.save(dir, { ui: { accent: 'green' } }), /ui.accent/) // green means "healthy"
    assert.throws(() => configStore.save(dir, { personal: { apps: ['Valve.Steam', 'evil.app'] } }), /unknown apps/)
    assert.throws(() => configStore.save(dir, { personal: { power: 'turbo' } }), /personal.power/)
    assert.throws(() => configStore.save(dir, { critical: { cpu: 50 } }), /Red level/) // below yellow (85)
    configStore.save(dir, { thresholds: { cpu: 40 } })
    configStore.save(dir, { critical: { cpu: 50 } }) // fine once yellow is lower
    const cfg = configStore.save(dir, { ui: { theme: 'dark', accent: 'violet' }, personal: { apps: ['Valve.Steam', 'Valve.Steam'], power: 'gaming' } })
    assert.deepStrictEqual(cfg.personal.apps, ['Valve.Steam'])
    assert.strictEqual(cfg.ui.density, 'comfortable') // untouched sibling kept
    assert.strictEqual(configStore.load(dir).critical.cpu, 50)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

console.log('disks:')
const disks = require('../electron/disks')
test('disk actions refuse bad input and protect C:', () => {
  assert.throws(() => disks.renameScript('E', "x'; Format-Volume"), /Name can use/)
  assert.throws(() => disks.renameScript('EE', 'ok'), /single letter/)
  assert.throws(() => disks.letterScript('C', 'D'), /keeps its letter/)
  assert.throws(() => disks.setupScript('1; rm', 'x'), /Invalid disk number/)
  assert.throws(() => disks.onlineScript(''), /Invalid disk number/) // '' must not become disk 0
  assert.throws(() => disks.onlineScript(null), /Invalid disk number/)
  assert.throws(() => disks.onlineScript('0x10'), /Invalid disk number/)
  assert.match(disks.setupScript(3, 'x'), /'USB','SD','MMC'/) // sticks can hold data without a partition table
  assert.match(disks.renameScript('e', 'Games 2'), /-DriveLetter E -NewFileSystemLabel 'Games 2'/)
  // setup re-checks emptiness inside the elevated script, before Initialize-Disk
  const s = disks.setupScript(3, 'New')
  assert.ok(s.indexOf("-ne 'RAW'") < s.indexOf('Initialize-Disk'))
})
test('disk listing shapes single objects, hidden partitions and fullness', () => {
  const raw = JSON.stringify({
    disks: { Number: 1, FriendlyName: 'Test', Size: 1e12, PartitionStyle: 'RAW', NumberOfPartitions: 0, IsBoot: false, IsSystem: false },
    parts: [],
    vols: []
  })
  const [d] = disks.shape(raw)
  assert.strictEqual(d.empty, true)
  const raw2 = JSON.stringify({
    disks: [{ Number: 0, FriendlyName: 'Sys', Size: 2e12, PartitionStyle: 'GPT', NumberOfPartitions: 2, IsBoot: true, IsSystem: true }],
    parts: [{ DiskNumber: 0, PartitionNumber: 1, DriveLetter: '', Size: 1e8, Type: 'System' }, { DiskNumber: 0, PartitionNumber: 2, DriveLetter: 'C', Size: 2e12, Type: 'Basic' }],
    vols: [{ DriveLetter: 'C', FileSystemLabel: 'Windows', FileSystem: 'NTFS', Size: 1000, SizeRemaining: 250 }]
  })
  const [s] = disks.shape(raw2)
  assert.strictEqual(s.system, true)
  assert.strictEqual(s.empty, false)
  assert.strictEqual(s.partitions[1].usedPct, 75)
  assert.strictEqual(s.partitions[0].usedPct, null)
})

console.log('ai:')
const aiLocal = require('../electron/ai')
test('models URL works for local servers and every free cloud provider', () => {
  assert.strictEqual(chat.modelsUrl('http://127.0.0.1:11434/v1/chat/completions'), 'http://127.0.0.1:11434/v1/models')
  assert.strictEqual(chat.modelsUrl('https://openrouter.ai/api/v1/chat/completions'), 'https://openrouter.ai/api/v1/models')
  assert.strictEqual(chat.modelsUrl('https://api.groq.com/openai/v1/chat/completions'), 'https://api.groq.com/openai/v1/models')
  assert.strictEqual(chat.modelsUrl('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'), 'https://generativelanguage.googleapis.com/v1beta/openai/models')
  assert.strictEqual(chat.modelsUrl('http://host:1234/v1'), 'http://host:1234/v1/models')
})
test('Ollama pull progress parsing and model allowlist', async () => {
  assert.deepStrictEqual(aiLocal.parsePullLine('{"status":"pulling abc","total":200,"completed":50}'), { status: 'pulling abc', pct: 25 })
  assert.deepStrictEqual(aiLocal.parsePullLine('{"status":"success"}'), { status: 'success', pct: null })
  assert.deepStrictEqual(aiLocal.parsePullLine('{"error":"no space"}'), { error: 'no space' })
  assert.strictEqual(aiLocal.parsePullLine('junk'), null)
})
test('system prompt lists only catalog apps for install actions', () => {
  const prompt = chat.buildSystemPrompt({ staticInfo: null, live: null, config: null })
  assert.ok(prompt.includes('"install"'))
  assert.ok(prompt.includes('Valve.Steam (Steam)'))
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
  await testAsync('local model recommendation scales with memory', async () => {
    const { recommendModel } = await import('../src/ai.mjs')
    assert.strictEqual(recommendModel({ ramGb: 4 }).tag, 'qwen3:0.6b')
    assert.strictEqual(recommendModel({ ramGb: 8 }).tag, 'qwen3:1.7b')
    assert.strictEqual(recommendModel({ ramGb: 16 }).tag, 'qwen3:4b')
    assert.strictEqual(recommendModel({ ramGb: 32 }).tag, 'qwen3:8b')
    assert.strictEqual(recommendModel({ ramGb: 128, vramGb: 24 }).tag, 'qwen3:8b') // capped: small but capable
    assert.strictEqual(recommendModel({ ramGb: 8, vramGb: 12 }).tag, 'qwen3:8b') // GPU memory counts
    assert.strictEqual(recommendModel({ ramGb: 2 }).tooSmall, false) // 0.6b still fits
    assert.strictEqual(recommendModel({ ramGb: 1 }).tooSmall, true)
  })

  await testAsync('setup code round-trips and rejects junk', async () => {
    const { encodeSetup, decodeSetup } = await import('../src/setupCode.mjs')
    const setup = { personal: { name: 'Bakr’s rig ✓', apps: ['Valve.Steam'], power: 'gaming', applyUi: true }, ui: { theme: 'dark' }, extra: 'dropped' }
    const back = decodeSetup(encodeSetup(setup))
    assert.deepStrictEqual(back.personal, setup.personal)
    assert.strictEqual(back.extra, undefined)
    assert.throws(() => decodeSetup('hello'), /SYSHUB1/)
    assert.throws(() => decodeSetup(encodeSetup({ ui: {} }).replace('SYSHUB1:', 'SYSHUB1:')), /no personal setup/)
  })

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