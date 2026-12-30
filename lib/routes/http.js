/** CONTRACT §3: code → HTTP status. */
const ERROR_STATUS = Object.freeze({
  'no-session': 400,
  'no-scene': 400,
  conflict: 409,
  'bad-request': 400,
  'mcp-unconfigured': 400,
  'mcp-error': 502,
  'scene-too-large': 413,
  internal: 500,
  forbidden: 403,
})

/** Body bound of one JSON request. */
export const MAX_BODY_BYTES = 1 << 20

/** A request-level refusal (as opposed to a store/MCP one). */
export class ApiError extends Error {
  /**
   * @param {'bad-request' | 'internal' | 'forbidden'} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

function messageOf(error) {
  // Errors and plain `{ message }` records (the refresh operation returns the
  // latter) both carry a usable detail.
  if (error !== null && typeof error === 'object' && typeof error.message === 'string') return error.message
  return String(error)
}

/**
 * Map any thrown value to `{ status, code, message }` (CONTRACT §3). An
 * internal failure's raw message is logged, not returned.
 */
export function errorResponse(error) {
  const rawCode = error !== null && typeof error === 'object' ? error.code : undefined
  const code = typeof rawCode === 'string' && ERROR_STATUS[rawCode] !== undefined ? rawCode : 'internal'
  return {
    status: ERROR_STATUS[code],
    code,
    message: code === 'internal' ? 'internal error' : messageOf(error),
  }
}

export function writeJson(response, status, body, headers = {}) {
  if (response.headersSent === true) {
    response.destroy?.()
    return
  }
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  })
  response.end(JSON.stringify(body))
}

export function writeNotModified(response, headers = {}) {
  if (response.headersSent === true) {
    response.destroy?.()
    return
  }
  response.writeHead(304, { 'cache-control': 'no-store', ...headers })
  response.end()
}

export function writeFailure(response, error, logger) {
  const { status, code, message } = errorResponse(error)
  if (code === 'internal' && error instanceof Error) {
    logger?.warn?.(`dsh-excalidraw: /excalidraw/api request failed: ${message}`)
  }
  writeJson(response, status, { error: code, message })
}

export function urlOf(request) {
  try {
    return new URL(request.url ?? '/', 'http://dsh.internal')
  } catch {
    return new URL('/', 'http://dsh.internal')
  }
}

export function queryValue(url, key) {
  const value = url.searchParams.get(key)
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * The conversation id of one request. The contract spells the parameter
 * `session`; the client half sends `sessionId`. Both are accepted, with
 * `sessionId` first so a client that sends both wins on its own spelling.
 */
export function querySession(url) {
  return queryValue(url, 'sessionId') ?? queryValue(url, 'session')
}

/** First non-empty string argument (body field, then query parameter). */
export function firstText(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}

/** The parsed `if-none-match` tokens, weak markers stripped. */
export function ifNoneMatch(request) {
  const raw = request.headers?.['if-none-match']
  const value = Array.isArray(raw) ? raw.join(',') : typeof raw === 'string' ? raw : ''
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => entry.replace(/^W\//, ''))
}

/**
 * `/rev` accepts its own validator shapes and, for compatibility, a scene ETag
 * (`"<revision>-<slug>"`), because the client stores one ETag and the contract
 * lets it poll `/rev` with it.
 *
 * The focus pointer is part of the validator now (P2-7): once a pointer is
 * recorded, the bare `"<revision>"` and an older `"<revision>-<at>"` are stale
 * (the client has not seen the pointer yet), while a scene slug suffix still
 * matches.
 */
export function matchesRevision(tokens, revision, focusAt) {
  const current = Number.isFinite(focusAt) ? String(Math.trunc(focusAt)) : undefined
  return tokens.some((token) => {
    // Only the namespaced validator this route issued matches: without a focus
    // pointer `"rev-<revision>"`, with one `"rev-<revision>-<focus.at>"`. A scene
    // ETag (`"<revision>-<slug>"`) never does, numeric slug or not.
    if (current === undefined) return token === `"rev-${revision}"`
    return token === `"rev-${revision}-${current}"`
  })
}

export async function readJsonBody(request, limit = MAX_BODY_BYTES) {
  const chunks = []
  let total = 0
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk)
    total += buffer.length
    if (total > limit) throw new ApiError('bad-request', 'request body is too large')
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return {}
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new ApiError('bad-request', 'request body is not valid JSON')
  }
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
}
export function requireMethod(request, response, method) {
  if (String(request.method ?? 'GET').toUpperCase() === method) return true
  writeJson(response, 405, { error: 'bad-request', message: `method not allowed: use ${method}` })
  return false
}
