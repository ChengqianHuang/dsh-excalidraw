import { messageOf, isAbort, errorCodeOf, textOf, failure, newestScene } from './common.js'
import { DEFAULT_SLUG, normalizeSlug } from '../store.js'
import { sceneFileRef } from '../session.js'

/** Elements one summary lists before it truncates. */
const SUMMARY_LIMIT = 80

function roundTo(value) {
  return Number.isFinite(value) ? Math.round(value) : undefined
}

/**
 * Compact, model-friendly view of one scene document: per-type counts plus a
 * bounded element list. Deleted elements are skipped; unknown shapes keep their
 * type name so a new Excalidraw element kind still shows up.
 */
function summarizeElements(elements, limit = SUMMARY_LIMIT) {
  const kinds = {}
  const items = []
  let truncated = false
  for (const element of elements) {
    if (element === null || typeof element !== 'object' || element.isDeleted === true) continue
    const type = typeof element.type === 'string' && element.type !== '' ? element.type : 'unknown'
    kinds[type] = (kinds[type] ?? 0) + 1
    if (items.length >= limit) {
      truncated = true
      continue
    }
    const item = { type }
    if (typeof element.text === 'string' && element.text.trim() !== '') item.text = element.text
    for (const key of ['x', 'y', 'width', 'height']) {
      const value = roundTo(element[key])
      if (value !== undefined) item[key] = value
    }
    items.push(item)
  }
  return { kinds, items, truncated }
}

/**
 * The scene the editor tab is showing for this conversation, with a compact
 * element summary. The tab reports its selection through `/excalidraw/api/active`;
 * without a report (no editor mounted yet) the newest stored scene is used and
 * `active` is false, so the model can say so instead of pretending.
 *
 * @param {{ sessionId?: unknown, slug?: unknown, signal?: AbortSignal }} input
 * @returns {Promise<object>} the canonical tool result.
 */
export async function currentScene({ config, resolveSession, storeFor, logger, activeScenes }, input = {}) {
  const signal = input.signal
  try {
    signal?.throwIfAborted?.()
    const target = await resolveSession(input.sessionId)
    const store = storeFor(target.cwd)
    const reported = activeScenes?.get(target.sessionId)
    const listed = await store.listScenes()
    const requestedSlug = textOf(input.slug)
    const wanted =
      requestedSlug !== null
        ? normalizeSlug(requestedSlug, DEFAULT_SLUG)
        : typeof reported?.slug === 'string'
          ? reported.slug
          : undefined
    let entry = wanted === undefined ? undefined : listed.scenes.find((candidate) => candidate.slug === wanted)
    let active = entry !== undefined && reported !== undefined && reported.slug === entry.slug
    if (entry === undefined) {
      entry = newestScene(listed.scenes)
      active = false
    }
    if (entry === undefined) {
      return failure(
        'no-scene',
        'no scene is stored for this workspace yet; draw in the editor tab or import a scene first',
      )
    }
    signal?.throwIfAborted?.()
    const stored = await store.readScene(entry.slug)
    let document
    try {
      document = JSON.parse(stored.text)
    } catch {
      document = null
    }
    const elements = Array.isArray(document?.elements) ? document.elements : []
    const summary = summarizeElements(elements)
    const live = Object.values(summary.kinds).reduce((total, count) => total + count, 0)
    return {
      ok: true,
      slug: entry.slug,
      name: entry.name,
      file: sceneFileRef(target.cwd, config.scenesDir, entry.file),
      active,
      revision: listed.revision,
      elements: live,
      kinds: summary.kinds,
      summary: summary.items,
      truncated: summary.truncated,
    }
  } catch (error) {
    if (isAbort(error)) throw error
    const message = messageOf(error)
    if (errorCodeOf(error) === 'internal') logger?.warn?.(`dsh-excalidraw: excalidraw_current failed: ${message}`)
    return failure(errorCodeOf(error), message)
  }
}
