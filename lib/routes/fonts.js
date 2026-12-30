import { writeJson } from './http.js'

/** The prefix the shipped font files are served under (CONTRACT §6). */
export const FONT_ROUTE_PREFIX = '/excalidraw/fonts/'
/** The same prefix in the form `webServer.register({ kind: 'prefix' })` wants. */
export const FONT_ROUTE_PATH = '/excalidraw/fonts'
/** User-supplied fonts (config.extraFontsDir), served under their own prefix. */
export const FONT_EXTRA_PREFIX = '/excalidraw/fonts-extra/'
export const FONT_EXTRA_PATH = '/excalidraw/fonts-extra'

/**
 * Serve one shipped web font (CONTRACT §6). Only exact manifest names are
 * accepted, so the path can never reach another file in the package.
 *
 * @param {{ findFont: Function, readFont: Function, connection?: object, logger?: object }} deps
 */
export function createFontHandler({ findFont, readFont, connection, logger }) {
  const trusted = (request) => {
    try {
      return connection?.requestRejection?.(request) === undefined
    } catch {
      return false
    }
  }
  return async function fontHandler(request, response) {
    if (!trusted(request)) {
      writeJson(response, 403, { error: 'forbidden', message: 'untrusted caller' }, { 'cache-control': 'no-store' })
      return
    }
    const url = new URL(request.url ?? '/', 'http://localhost')
    let name
    try {
      name = decodeURIComponent(url.pathname.slice(FONT_ROUTE_PREFIX.length))
    } catch {
      // A malformed escape (`%zz`) is not a font name: answer 404, never throw.
      writeJson(response, 404, { error: 'no-font', message: 'no such font' })
      return
    }
    if (!/^[A-Za-z0-9._-]+$/.test(name)) {
      // Also stops NUL bytes, slashes and control characters before any fs call.
      writeJson(response, 404, { error: 'no-font', message: 'no such font' })
      return
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      writeJson(response, 405, { error: 'bad-request', message: 'method not allowed: use GET' })
      return
    }
    const font = await Promise.resolve(findFont(name)).catch(() => undefined)
    if (font === undefined) {
      writeJson(response, 404, { error: 'no-font', message: 'no such font' })
      return
    }
    let bytes
    try {
      bytes = await readFont(name)
    } catch (error) {
      logger?.warn?.(`dsh-excalidraw: could not serve font "${name}": ${error?.message ?? error}`)
      writeJson(response, 500, { error: 'internal', message: 'internal error' })
      return
    }
    response.writeHead(200, {
      'content-type': 'font/woff2',
      'content-length': String(bytes.length),
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    })
    if (request.method === 'HEAD') response.end()
    else response.end(bytes)
  }
}
/**
 * Serve one user-supplied font. The manifest is re-read per request (the user may
 * add a font without restarting), and only manifest names are accepted.
 */
export function createExtraFontHandler({ dir, listExtraFonts, readExtraFont, connection, logger }) {
  const trusted = (request) => {
    try {
      return connection?.requestRejection?.(request) === undefined
    } catch {
      return false
    }
  }
  return async function extraFontHandler(request, response) {
    if (!trusted(request)) {
      writeJson(response, 403, { error: 'forbidden', message: 'untrusted caller' }, { 'cache-control': 'no-store' })
      return
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      writeJson(response, 405, { error: 'bad-request', message: 'method not allowed: use GET' })
      return
    }
    const url = new URL(request.url ?? '/', 'http://localhost')
    let name
    try {
      name = decodeURIComponent(url.pathname.slice(FONT_EXTRA_PREFIX.length))
    } catch {
      writeJson(response, 404, { error: 'no-font', message: 'no such font' })
      return
    }
    try {
      // The manifest is the whitelist: names with spaces or non-ASCII characters
      // are legitimate, a traversal is not (round 16).
      const listed = await listExtraFonts(dir)
      if (!(listed.fonts ?? []).some((font) => font.file === name)) {
        writeJson(response, 404, { error: 'no-font', message: 'no such font' })
        return
      }
      const bytes = await readExtraFont(dir, name)
      response.writeHead(200, {
        'content-type': 'font/woff2',
        'content-length': String(bytes.length),
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      })
      if (request.method === 'HEAD') response.end()
      else response.end(bytes)
    } catch (error) {
      logger?.warn?.(`dsh-excalidraw: could not serve extra font "${name}": ${error?.message ?? error}`)
      writeJson(response, 404, { error: 'no-font', message: 'no such font' })
    }
  }
}
