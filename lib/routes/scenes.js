import {
  MAX_BODY_BYTES,
  ApiError,
  writeJson,
  writeNotModified,
  urlOf,
  queryValue,
  querySession,
  firstText,
  ifNoneMatch,
  matchesRevision,
  readJsonBody,
  requireMethod,
} from './http.js'
import { DEFAULT_SLUG, normalizeSlug, revisionEtag } from '../store.js'

export function sceneRoutes({ config, resolveSession, storeFor, activeScenes }, guarded) {
  const scenes = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'GET')) return
    const target = await resolveSession(querySession(urlOf(request)))
    const listed = await storeFor(target.cwd).listScenes()
    writeJson(response, 200, {
      revision: listed.revision,
      items: listed.scenes.map((entry) => ({
        slug: entry.slug,
        name: entry.name,
        sceneId: entry.sceneId,
        elements: entry.elements,
        updatedAt: entry.updatedAt,
      })),
    })
  })

  const scene = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'GET')) return
    const url = urlOf(request)
    const target = await resolveSession(querySession(url))
    const slug = normalizeSlug(queryValue(url, 'slug'), DEFAULT_SLUG)
    const stored = await storeFor(target.cwd).readScene(slug)
    const validators = ifNoneMatch(request)
    if (validators.includes('*') || validators.includes(stored.etag)) {
      writeNotModified(response, { etag: stored.etag })
      return
    }
    if (response.headersSent === true) {
      response.destroy?.()
      return
    }
    response.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      etag: stored.etag,
      'x-scene-version': stored.version,
    })
    response.end(stored.bytes)
  })

  /**
   * Save a scene edited in the browser. The body carries the whole Excalidraw
   * document (`elements` + `appState` + `files`), so the one file the host
   * stores is also the one the editor opens and the agent tools read.
   */
  const save = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const url = urlOf(request)
    // A scene may carry embedded images; the bound follows `maxSceneBytes`
    // instead of the small JSON-body default.
    const limit = Math.max(MAX_BODY_BYTES, Math.trunc(Number(config.maxSceneBytes) || 0) + (1 << 20))
    const body = await readJsonBody(request, limit)
    const target = await resolveSession(firstText(body.sessionId, body.session, querySession(url)))
    const slug = firstText(body.slug, queryValue(url, 'slug'))
    const scene = body.scene
    if (scene === null || typeof scene !== 'object' || Array.isArray(scene)) {
      throw new ApiError('bad-request', 'the save body must carry a "scene" object')
    }
    const written = await storeFor(target.cwd).writeScene(
      {
        slug,
        name: firstText(body.name),
        document: scene,
        source: firstText(body.source) ?? 'editor',
        tool: 'editor',
      },
      { baseVersion: body.baseVersion },
    )
    writeJson(response, 200, { ok: true, ...written })
  })

  /**
   * Delete one stored scene: the document, its meta sidecar, any exported SVG
   * and its index entry. Used by the editor's scene toolbar.
   */
  const remove = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const url = urlOf(request)
    const body = await readJsonBody(request)
    const target = await resolveSession(firstText(body.sessionId, body.session, querySession(url)))
    const slug = firstText(body.slug, queryValue(url, 'slug'))
    if (slug === undefined) throw new ApiError('bad-request', 'a "slug" is required')
    const removed = await storeFor(target.cwd).deleteScene(slug, { baseVersion: body.baseVersion })
    writeJson(response, 200, { ok: true, ...removed })
  })

  /**
   * Which scene one conversation's editor tab is showing. `POST` reports the
   * selection (the browser half calls it whenever the tab mounts or switches),
   * `GET` answers it for diagnostics.
   */
  const active = guarded(async (request, response) => {
    const url = urlOf(request)
    if (String(request.method ?? 'GET').toUpperCase() === 'POST') {
      const body = await readJsonBody(request)
      const target = await resolveSession(firstText(body.sessionId, body.session, querySession(url)))
      const slug = firstText(body.slug, queryValue(url, 'slug'))
      if (slug === undefined) throw new ApiError('bad-request', 'a "slug" is required')
      const record = activeScenes?.report(target.sessionId, { slug, name: firstText(body.name) })
      writeJson(response, 200, { ok: true, active: record ?? null })
      return
    }
    if (!requireMethod(request, response, 'GET')) return
    const target = await resolveSession(querySession(url))
    writeJson(response, 200, { ok: true, active: activeScenes?.get(target.sessionId) ?? null })
  })

  const rev = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'GET')) return
    const target = await resolveSession(querySession(urlOf(request)))
    const snapshot = await storeFor(target.cwd).snapshot()
    const focusAt = snapshot.focus?.at
    const etag = revisionEtag(snapshot.revision, focusAt)
    const validators = ifNoneMatch(request)
    if (validators.includes('*') || matchesRevision(validators, snapshot.revision, focusAt)) {
      writeNotModified(response, { etag })
      return
    }
    // The configured client poll interval rides the poll response, so the
    // CONTRACT §1 setting has a real consumer instead of being decorative.
    const pollMs = Math.min(10000, Math.max(500, Math.trunc(Number(config.pollIntervalMs) || 1500)))
    const body =
      snapshot.focus === undefined
        ? { revision: snapshot.revision, pollMs }
        : { revision: snapshot.revision, focus: snapshot.focus, pollMs }
    writeJson(response, 200, body, { etag })
  })

  const history = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'GET')) return
    const url = urlOf(request)
    const target = await resolveSession(querySession(url))
    const { history } = storeFor(target.cwd)
    const id = queryValue(url, 'id')
    if (!id) return writeJson(response, 200, { items: await history.list() })
    const { document } = await history.read(queryValue(url, 'slug'), id)
    writeJson(response, 200, { scene: document })
  })

  const restore = guarded(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const body = await readJsonBody(request)
    const target = await resolveSession(firstText(body.sessionId, body.session, querySession(urlOf(request))))
    const result = await storeFor(target.cwd).restoreScene(body.slug, body.id, body.baseVersion)
    writeJson(response, 200, { ok: true, ...result })
  })

  return { scenes, scene, save, remove, active, rev, history, restore }
}
