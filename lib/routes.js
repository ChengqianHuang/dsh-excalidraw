export * from './routes/fonts.js'
export { ApiError, errorResponse } from './routes/http.js'
import {
  errorResponse,
  writeJson,
  writeFailure,
  urlOf,
  querySession,
  firstText,
  readJsonBody,
  requireMethod,
} from './routes/http.js'
import { sceneRoutes } from './routes/scenes.js'
import { settingsRoutes } from './routes/settings.js'

/** The registered paths (the client half keys off these). */
export const ROUTE_PATHS = Object.freeze({
  health: '/excalidraw/api/health',
  scenes: '/excalidraw/api/scenes',
  scene: '/excalidraw/api/scene',
  history: '/excalidraw/api/history',
  restore: '/excalidraw/api/restore',
  save: '/excalidraw/api/save',
  delete: '/excalidraw/api/delete',
  active: '/excalidraw/api/active',
  diagnostic: '/excalidraw/api/diagnostic',
  rev: '/excalidraw/api/rev',
  refresh: '/excalidraw/api/refresh',
  focus: '/excalidraw/api/focus',
  fonts: '/excalidraw/api/fonts',
  prompt: '/excalidraw/api/prompt',
})

export function createRoutes(deps) {
  const { connection, refresh, logger } = deps
  const fenced = (request) => {
    try {
      return connection?.requestRejection?.(request) === undefined
    } catch {
      return false
    }
  }

  const guarded = (handler) => async (request, response) => {
    try {
      if (!fenced(request)) {
        writeJson(response, 403, { error: 'forbidden', message: 'this request did not pass the host browser gate' })
        return
      }
      await handler(request, response)
    } catch (error) {
      writeFailure(response, error, logger)
    }
  }

  const isAbort = (error) =>
    error !== null && typeof error === 'object' && (error.name === 'AbortError' || error.code === 'ABORT_ERR')

  const refreshRoute = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const url = urlOf(request)
    const body = await readJsonBody(request)
    // A client that goes away must not leave a write behind: the tool result
    // contract (`400 aborted`) is reachable from this route too.
    const controller = new AbortController()
    const abort = () => {
      if (response.writableEnded !== true && controller.signal.aborted !== true) controller.abort()
    }
    // Over real HTTP `request` 'close' fires once the body has been read, so the
    // connection-level signal is the response's own close (review round 14).
    response.on?.('close', abort)
    request.on?.('aborted', abort)
    request.on?.('close', abort)
    let result
    try {
      result = await refresh({
        sessionId: firstText(body.sessionId, body.session, querySession(url)),
        sceneId: body.sceneId,
        slug: body.slug,
        name: body.name,
        signal: controller.signal,
      })
    } catch (error) {
      if (!isAbort(error)) throw error
      writeJson(response, 400, { ok: false, error: 'aborted', message: 'the refresh was cancelled' })
      return
    } finally {
      request.off?.('close', abort)
      request.off?.('aborted', abort)
      response.off?.('close', abort)
    }
    if (result.ok === true) {
      writeJson(response, 200, result)
      return
    }
    const { status, code, message } = errorResponse({ code: result.error, message: result.message })
    // The refresh body is the tool result on success, so its failure keeps the
    // same discriminant (`ok: false`) on top of CONTRACT §3's error envelope.
    // An `internal` failure answers the generic message; the raw detail (which
    // can carry an absolute path) only reaches the log (P2-1).
    if (code === 'internal') logger?.warn?.(`dsh-excalidraw: /excalidraw/api/refresh failed: ${result.message}`)
    writeJson(response, status, { ok: false, error: code, message })
  })

  return { ...sceneRoutes(deps, guarded), ...settingsRoutes(deps, guarded), refresh: refreshRoute }
}
