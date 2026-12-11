// Personal Setup as one line of text ("SYSHUB1:..."), for chat, email or a phone note.
// Pure; shared by the Personal Setup page and tests. The main process validates on import.
export const SETUP_KEYS = ['personal', 'ui', 'thresholds', 'critical', 'refreshMs', 'tempUnit']
const CODE_PREFIX = 'SYSHUB1:'

// Short text code: works through chat, email or a note on your phone.
export function encodeSetup(setup) {
  const bytes = new TextEncoder().encode(JSON.stringify(setup))
  let bin = ''
  bytes.forEach((b) => { bin += String.fromCharCode(b) })
  return CODE_PREFIX + btoa(bin)
}
export function decodeSetup(code) {
  const body = code.trim().replace(/\s+/g, '')
  if (!body.startsWith(CODE_PREFIX)) throw new Error('That isn’t a SysHub setup code (it should start with SYSHUB1:).')
  const bin = atob(body.slice(CODE_PREFIX.length))
  const obj = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))))
  const out = {}
  for (const k of SETUP_KEYS) if (k in obj) out[k] = obj[k]
  if (!out.personal) throw new Error('That code has no personal setup in it.')
  return out
}

