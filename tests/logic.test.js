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

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}

main()
