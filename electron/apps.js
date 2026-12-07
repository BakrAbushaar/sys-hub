// App catalog + one-click installs (Ninite-style) through winget on Windows.
// No electron imports — unit-testable. Elsewhere the UI falls back to each app's download page.
const { execFile, spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

// Shared with the renderer (Apps + Fresh Setup pages). for: 'gaming' | 'work' | 'oc' bundles.
const CATALOG = require('./catalog.json')

const IDS = new Set(CATALOG.map((a) => a.id))
const WINGET_FLAGS = ['--accept-source-agreements', '--disable-interactivity']

function available() {
  return process.platform === 'win32'
}

// Trust boundary: the renderer may only ask for catalog apps.
function validateIds(ids) {
  if (!Array.isArray(ids) || !ids.length) throw new Error('Pick at least one app')
  const bad = ids.filter((id) => !IDS.has(id))
  if (bad.length) throw new Error(`Not in the catalog: ${bad.join(', ')}`)
  return [...new Set(ids)]
}

// Which catalog apps winget sees as installed. `winget export` gives full IDs
// (`winget list` truncates them), so parse its JSON.
function installedIds() {
  if (!available()) return Promise.resolve([])
  const out = path.join(os.tmpdir(), `syshub-winget-${process.pid}-${Date.now()}.json`)
  return new Promise((resolve) => {
    execFile('winget', ['export', '-o', out, ...WINGET_FLAGS], { windowsHide: true, timeout: 120000 }, () => {
      try {
        resolve(parseExport(fs.readFileSync(out, 'utf8')))
      } catch (_e) {
        resolve([])
      } finally {
        fs.rm(out, { force: true }, () => {})
      }
    })
  })
}

function parseExport(json) {
  const data = JSON.parse(json.replace(/^﻿/, ''))
  const found = new Set()
  for (const src of data.Sources || []) {
    for (const p of src.Packages || []) {
      if (IDS.has(p.PackageIdentifier)) found.add(p.PackageIdentifier)
    }
  }
  return [...found]
}

const INSTALL_TIMEOUT_MS = 30 * 60 * 1000 // a hung installer must not block the queue forever

// Install one app; resolves {id, ok, message}. Never rejects.
function installOne(id, timeoutMs = INSTALL_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const args = ['install', '--id', id, '-e', '--silent', '--accept-package-agreements', ...WINGET_FLAGS]
    let tail = ''
    let p
    try {
      p = spawn('winget', args, { windowsHide: true })
    } catch (err) {
      return resolve({ id, ok: false, message: err.message })
    }
    const keep = (d) => { tail = (tail + d.toString()).slice(-2000) }
    p.stdout.on('data', keep)
    p.stderr.on('data', keep)
    const timer = setTimeout(() => {
      // Kill the whole tree: winget's installer child would otherwise keep running.
      if (process.platform === 'win32') execFile('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }, () => {})
      else p.kill()
      resolve({ id, ok: false, message: `Timed out after ${Math.round(timeoutMs / 60000)} min` })
    }, timeoutMs)
    p.on('error', (err) => { clearTimeout(timer); resolve({ id, ok: false, message: `winget not found: ${err.message}` }) })
    p.on('close', (code) => { clearTimeout(timer); resolve(resultFor(id, code, tail)) })
  })
}

function resultFor(id, code, output) {
  if (code === 0) return { id, ok: true, message: 'Installed' }
  if (/already installed|no available upgrade|no newer package/i.test(output)) {
    return { id, ok: true, message: 'Already installed' }
  }
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^[-\\|/█▒ ]+$/.test(l))
  return { id, ok: false, message: lines.pop() || `winget exited with code ${code}` }
}

// Installs one after another (winget can't run installers in parallel).
let running = false

async function install(ids, onProgress) {
  const list = validateIds(ids)
  if (!available()) throw new Error('One-click installs need Windows (winget). Use the download links instead.')
  if (running) throw new Error('An install is already running. Wait for it to finish.')
  running = true
  try {
    const results = []
    for (const id of list) {
      onProgress?.({ id, state: 'installing' })
      const r = await installOne(id)
      onProgress?.({ id, state: r.ok ? 'done' : 'failed', message: r.message })
      results.push(r)
    }
    return results
  } finally {
    running = false
  }
}

module.exports = { CATALOG, available, validateIds, installedIds, parseExport, resultFor, install }
