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

async function main() {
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