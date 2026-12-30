/** Every error code the tools may report (CONTRACT §3's closed set). */
const ERROR_CODES = new Set([
  'no-session',
  'no-scene',
  'conflict',
  'bad-request',
  'mcp-unconfigured',
  'mcp-error',
  'scene-too-large',
  'internal',
])

export function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

export function isAbort(error) {
  return error !== null && typeof error === 'object' && (error.name === 'AbortError' || error.code === 'ABORT_ERR')
}

export function errorCodeOf(error) {
  const code = error !== null && typeof error === 'object' ? error.code : undefined
  return typeof code === 'string' && ERROR_CODES.has(code) ? code : 'internal'
}

export function textOf(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

export function redact(message, token) {
  const text = String(message)
  return token === '' ? text : text.split(token).join('<redacted>')
}

/** One normalized failure value (shared by all tools). */
export function failure(code, message) {
  return { ok: false, error: code, message }
}

/** The newest stored scene by `updatedAt` (an index rebuild can reorder entries). */
export function newestScene(scenes) {
  let newest = scenes[0]
  for (const entry of scenes) {
    if (Number(entry?.updatedAt ?? 0) > Number(newest?.updatedAt ?? 0)) newest = entry
  }
  return newest
}
