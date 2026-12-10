import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const json = path => JSON.parse(readFileSync(path, 'utf8'))
const version = json('package.json').version
assert.match(version, /^\d+\.\d+\.\d+$/, 'Expected a stable application version')
assert.equal(json('src-tauri/tauri.conf.json').version, version, 'Tauri version differs from package.json')
assert.equal(json('package-lock.json').packages[''].version, version, 'npm lockfile version differs')
const metadata = JSON.parse(execFileSync('cargo', ['metadata', '--no-deps', '--locked', '--format-version', '1'], {
  cwd: 'src-tauri', encoding: 'utf8'
}))
assert.equal(metadata.packages.find(pkg => pkg.name === 'syshub')?.version, version, 'Rust version differs')
if (process.argv[2]) assert.equal(process.argv[2], `v${version}`, 'Tag differs from application version')
console.log(`Dashboard v${version}`)
