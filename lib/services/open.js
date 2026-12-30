import { messageOf, isAbort, errorCodeOf, textOf, failure, newestScene } from './common.js'
import { DEFAULT_SLUG, normalizeSlug } from '../store.js'
import { sceneFileRef } from '../session.js'

/**
 * Ask the Design sidebar tab to open/focus one stored scene. The host half
 * only records the durable focus pointer (CONTRACT §2); the client half
 * performs the actual `openTab`.
 *
 * @param {{ sessionId?: unknown, slug?: unknown }} input
 * @returns {Promise<object>} the canonical tool result.
 */
export async function open({ config, resolveSession, storeFor, logger }, input = {}) {
  const signal = input.signal
  try {
    signal?.throwIfAborted?.()
    const target = await resolveSession(input.sessionId)
    const store = storeFor(target.cwd)
    const listed = await store.listScenes()
    if (listed.scenes.length === 0) {
      return failure('no-scene', 'no scene is stored for this workspace yet; pull one with excalidraw_refresh first')
    }
    const requestedSlug = textOf(input.slug)
    const entry =
      requestedSlug === null
        ? newestScene(listed.scenes)
        : listed.scenes.find((candidate) => candidate.slug === normalizeSlug(requestedSlug, DEFAULT_SLUG))
    if (entry === undefined) return failure('no-scene', `no scene "${requestedSlug}" is stored for this workspace`)
    // A fresh revision makes every open observable to a client that
    // deduplicates focus pointers by `at`.
    const revision = await store.bump(undefined, { signal })
    signal?.throwIfAborted?.()
    await store.markFocus({ sessionId: target.sessionId, at: revision }, { signal })
    return {
      ok: true,
      slug: entry.slug,
      file: sceneFileRef(target.cwd, config.scenesDir, entry.file),
      revision,
      opened: true,
    }
  } catch (error) {
    if (isAbort(error)) throw error
    const message = messageOf(error)
    if (errorCodeOf(error) === 'internal') logger?.warn?.(`dsh-excalidraw: excalidraw_open failed: ${message}`)
    return failure(errorCodeOf(error), message)
  }
}
