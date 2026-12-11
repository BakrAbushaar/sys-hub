// UI-side logic tests: plain node, no framework. Run: npm run test:logic
// (The Rust backend has its own tests: npm run test:rust.)
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')

let passed = 0
let failed = 0
async function test(name, fn) {
  try {
    await fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    failed++
    console.error(`FAIL  ${name}\n      ${err.message}`)
  }
}
const load = (p) => import(path.join('..', p).replace(/\\/g, '/'))

async function main() {
  await test('machine health distinguishes idle, missing and critical telemetry across views', async () => {
    const { machineHealth } = await load('src/health.js')
    const config = { thresholds: { cpu: 80, mem: 75, disk: 80 }, critical: { cpu: 95, mem: 95, disk: 95 } }
    const missing = machineHealth({}, null, config)
    assert.strictEqual(missing.memPct, null)
    assert.strictEqual(missing.worst, undefined)
    const idle = machineHealth({}, { cpu: { loadPct: 0 }, mem: { usedGb: null, totalGb: 16 } }, config)
    assert.strictEqual(idle.cpuLevel, 'ok')
    assert.strictEqual(idle.memLevel, undefined)
    const hot = machineHealth({}, { cpu: { tempC: 91 } }, config)
    assert.strictEqual(hot.cpuLevel, 'bad')
    const parts = [{ sizeGb: 0, usePct: 100 }, { sizeGb: 100, usePct: null }, { sizeGb: 10, usePct: 86 }]
    const sample = machineHealth({ disks: { partitions: parts } }, { mem: { usedGb: 15.5, totalGb: 16 } }, config)
    assert.strictEqual(sample.fullest, parts[2])
    assert.strictEqual(sample.diskLevel, 'warn')
    assert.strictEqual(sample.worst, 'bad')
  })
  console.log('catalog:')
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'catalog.json'), 'utf8'))
  await test('app ids are unique, every app has an https page and a category', () => {
    const ids = catalog.map((a) => a.id)
    assert.strictEqual(new Set(ids).size, ids.length)
    for (const a of catalog) {
      assert.match(a.url, /^https:\/\//, a.id)
      assert.ok(a.cat && a.name && Array.isArray(a.for), a.id)
    }
  })
  await test('power profiles name a scheme and only known step shapes', () => {
    const profiles = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'power-profiles.json'), 'utf8'))
    for (const p of Object.values(profiles)) {
      assert.match(p.scheme, /^[0-9a-f-]{36}$/)
      for (const s of p.steps) assert.ok(s.activate || (s.sub && s.setting && /^(ac|dc)$/.test(s.power) && Number.isInteger(s.value)), s.label)
    }
  })

  console.log('overclocking:')
  await test('readiness reads CPU, board and RAM', async () => {
    const { ocReadiness } = await load('src/oc.mjs')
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
    assert.strictEqual(ocReadiness({ cpu: { brand: 'AMD Ryzen 7 5800X3D', manufacturer: 'AMD' }, board: {}, memModules: [], gpus: [] }).cpu.unlocked, false)
    const b840 = ocReadiness({ cpu: { brand: 'AMD Ryzen 5 9600X', manufacturer: 'AMD' }, board: { model: 'MAG B840M MORTAR' }, memModules: [{ type: 'DDR5', clockMhz: 5600 }], gpus: [] })
    assert.strictEqual(b840.board.cpuOc, false)
    assert.strictEqual(b840.ram.atDefault, true)
    assert.strictEqual(ocReadiness({ cpu: { brand: 'Intel Core Ultra 9 285K', manufacturer: 'GenuineIntel' }, board: { model: 'Z890' }, memModules: [], gpus: [] }).cpu.unlocked, true)
  })
  await test('main GPU skips virtual adapters', async () => {
    const { mainGpu } = await load('src/oc.mjs')
    assert.strictEqual(mainGpu([{ model: 'Parsec Virtual Display Adapter', vendor: 'Parsec' }, { model: 'NVIDIA GeForce RTX 4070', vendor: 'NVIDIA' }]).model, 'NVIDIA GeForce RTX 4070')
  })

  console.log('ai:')
  await test('local model recommendation scales with memory', async () => {
    const { recommendModel } = await load('src/ai.mjs')
    assert.strictEqual(recommendModel({ ramGb: 4 }).tag, 'qwen3:0.6b')
    assert.strictEqual(recommendModel({ ramGb: 8 }).tag, 'qwen3:1.7b')
    assert.strictEqual(recommendModel({ ramGb: 16 }).tag, 'qwen3:4b')
    assert.strictEqual(recommendModel({ ramGb: 32 }).tag, 'qwen3:8b')
    assert.strictEqual(recommendModel({ ramGb: 128, vramGb: 24 }).tag, 'qwen3:8b') // capped: small but capable
    assert.strictEqual(recommendModel({ ramGb: 8, vramGb: 12 }).tag, 'qwen3:8b') // GPU memory counts
    assert.strictEqual(recommendModel({ ramGb: 2 }).tooSmall, false)
    assert.strictEqual(recommendModel({ ramGb: 1 }).tooSmall, true)
  })

  console.log('treemap:')
  await test('squarify fills the box, keeps areas proportional, never overlaps', async () => {
    const { squarify, fmtBytes } = await load('src/treemap.mjs')
    const items = [60, 25, 9, 3, 2, 1, 0].map((v, i) => ({ key: i, value: v }))
    const rect = { x: 0, y: 0, w: 800, h: 360 }
    const tiles = squarify(items, rect)
    assert.strictEqual(tiles.length, 6) // zero-size item dropped
    const total = 100
    for (const t of tiles) {
      assert.ok(t.x >= -1e-6 && t.y >= -1e-6 && t.x + t.w <= 800 + 1e-6 && t.y + t.h <= 360 + 1e-6, 'inside the box')
      assert.ok(Math.abs((t.w * t.h) / (800 * 360) - t.value / total) < 1e-6, 'area matches share')
    }
    for (const a of tiles) for (const b of tiles) {
      if (a === b) continue
      const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-6
      assert.ok(!overlap, `tiles ${a.key} and ${b.key} overlap`)
    }
    const aspect = Math.max(...tiles.map((t) => Math.max(t.w / t.h, t.h / t.w)))
    assert.ok(aspect < 6, `tiles stay roughly square (worst ${aspect.toFixed(1)})`)
    assert.deepStrictEqual(squarify([], rect), [])
    assert.strictEqual(fmtBytes(1536), '1.5 KB')
    assert.strictEqual(fmtBytes(250 * 1024 ** 3), '250 GB')
  })

  console.log('personal setup:')
  await test('setup code round-trips and rejects junk', async () => {
    const { encodeSetup, decodeSetup } = await load('src/setupCode.mjs')
    const setup = { personal: { name: 'Bakr’s rig ✓', apps: ['Valve.Steam'], power: 'gaming', applyUi: true }, ui: { theme: 'dark' }, extra: 'dropped' }
    const back = decodeSetup(encodeSetup(setup))
    assert.deepStrictEqual(back.personal, setup.personal)
    assert.strictEqual(back.extra, undefined)
    assert.throws(() => decodeSetup('hello'), /SYSHUB1/)
    assert.throws(() => decodeSetup(encodeSetup({ ui: {} })), /no personal setup/)
  })

  console.log('health check:')
  await test('checkup grades real-world problems, worst first, and tolerates PowerShell shapes', async () => {
    const { gradeCheckup, arr } = await load('src/checkup.mjs')
    assert.deepStrictEqual(arr({}), [])
    assert.deepStrictEqual(arr({ a: 1 }), [{ a: 1 }])
    const healthy = gradeCheckup({ disks: { name: 'SSD', health: 'Healthy' }, crashes: {}, whea: {}, diskErrors: [], devices: [{ name: 'Off on purpose', code: 22 }], defender: { realtime: true, signatureAgeDays: 1 }, rebootPending: false, uptimeHours: 5, internet: true, dns: true })
    assert.ok(healthy.every((r) => r.level === 'ok'), JSON.stringify(healthy.filter((r) => r.level !== 'ok')))
    const sick = gradeCheckup({ disks: [{ name: 'HDD', health: 'Warning', status: 'Degraded' }], diskErrors: [{ id: 7, text: 'bad block' }], crashes: [{ id: 1001, text: 'bugcheck' }], whea: [], devices: [{ name: 'BT', code: 43 }], defender: { realtime: false }, rebootPending: true, internet: false, dns: true })
    const by = Object.fromEntries(sick.map((r) => [r.id, r]))
    assert.strictEqual(by.disks.level, 'bad')
    assert.strictEqual(by.diskErrors.fix, 'scan')
    assert.strictEqual(by.crashes.level, 'bad')
    assert.strictEqual(by.devices.level, 'warn')
    assert.strictEqual(by.defender.level, 'bad')
    assert.strictEqual(by.network.level, 'warn')
    assert.strictEqual(gradeCheckup({ disks: [] }).find(r => r.id === 'disks').level, 'warn')
    assert.strictEqual(gradeCheckup({ disks: { health: 'Unknown' } }).find(r => r.id === 'disks').level, 'warn')
    assert.strictEqual(sick[0].level, 'bad')
    assert.strictEqual(sick.at(-1).level, 'ok')
  })
  await test('surface-scan map counts and verdicts', async () => {
    const { mapStats, scanVerdict } = await load('src/checkup.mjs')
    assert.deepStrictEqual(mapStats('0012x3..'), { fast: 2, ok: 1, slow: 1, weak: 1, bad: 1, left: 2 })
    assert.strictEqual(scanVerdict({ map: '000x', errors: 1 }).level, 'bad')
    assert.strictEqual(scanVerdict({ map: '0' + '3'.repeat(5) }).level, 'warn')
    assert.strictEqual(scanVerdict({ map: '0001' }).level, 'ok')
    assert.match(scanVerdict({ map: '0001', mode: 'quick' }).text, /sampled/)
    assert.strictEqual(scanVerdict({ map: '00..' }).level, 'warn')
  })
  await test('OS image catalog: unique ids, https only, every version downloadable or has a page, icon exists', () => {
    const oses = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'isos.json'), 'utf8'))
    const ids = oses.flatMap((o) => o.versions.map((v) => v.id))
    assert.strictEqual(new Set(ids).size, ids.length)
    for (const o of oses) {
      assert.ok(fs.existsSync(path.join(__dirname, '..', 'src', 'assets', 'icons', `${o.icon}.png`)), o.icon)
      for (const v of o.versions) {
        assert.ok(v.url || v.page, v.id)
        for (const u of [v.url, v.sums, v.page].filter(Boolean)) assert.match(u, /^https:\/\//, v.id)
        if (v.url) assert.ok(v.sums || /^[0-9a-f]{64}$/.test(v.sha256), `${v.id} has no checksum`)
      }
    }
  })
  await test('every catalog app has a bundled icon', () => {
    const slug = (id) => id.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()
    const missing = catalog.filter((a) => !fs.existsSync(path.join(__dirname, '..', 'src', 'assets', 'icons', `${slug(a.id)}.png`)))
    assert.deepStrictEqual(missing.map((a) => a.id), [])
  })

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}

main()
