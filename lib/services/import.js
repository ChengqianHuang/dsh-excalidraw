import { messageOf, isAbort, errorCodeOf, textOf, failure } from './common.js'
import { DEFAULT_SLUG, normalizeSlug, slugify } from '../store.js'
import { sceneFileRef } from '../session.js'

import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, resolve, sep, basename } from 'node:path'
/**
 * Resolve an imported scene path inside the session workspace.
 *
 * The tool reads a user file, so it stays inside the workspace the session owns
 * (absolute paths are accepted only when they resolve there) and only for the
 * Excalidraw document extensions. Returns the absolute path.
 */
function resolveScenePath(cwd, value) {
  const raw = String(value ?? '').trim()
  if (raw === '') return { error: 'bad-request', message: 'the path is empty' }
  const target = isAbsolute(raw) ? resolve(raw) : resolve(cwd, raw)
  const root = resolve(cwd)
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    return { error: 'bad-request', message: "the scene file must live inside this session's workspace" }
  }
  if (!/\.(excalidraw|json)$/i.test(target)) {
    return { error: 'bad-request', message: 'the scene file must end in .excalidraw or .json' }
  }
  return { path: target }
}

/** Parse one imported document (object or JSON text); `elements` is required. */
function parseSceneDocument(raw) {
  if (raw === null || raw === undefined) return { error: 'bad-request', message: 'the scene document is empty' }
  let document = raw
  if (typeof raw === 'string') {
    try {
      document = JSON.parse(raw)
    } catch {
      return { error: 'bad-request', message: 'the scene document is not valid JSON' }
    }
  }
  if (document === null || typeof document !== 'object' || Array.isArray(document)) {
    return { error: 'bad-request', message: 'the scene document must be a JSON object' }
  }
  if (!Array.isArray(document.elements)) {
    return { error: 'bad-request', message: 'the scene document must carry an elements array' }
  }
  return { document }
}

/**
 * Import a scene that already exists locally, with no Excalidraw+ account and
 * no MCP token: either a `.excalidraw` / `.json` file inside the workspace, or
 * an Excalidraw document the agent built itself. The stored scene behaves
 * exactly like a refreshed one (index entry, revision, focus pointer).
 *
 * @param {{ sessionId?: unknown, path?: unknown, scene?: unknown, slug?: unknown, name?: unknown }} input
 * @returns {Promise<object>} the canonical tool result.
 */
export async function importScene({ config, resolveSession, storeFor, logger }, input = {}) {
  const signal = input.signal
  try {
    signal?.throwIfAborted?.()
    const target = await resolveSession(input.sessionId)
    const store = storeFor(target.cwd)
    const requestedPath = textOf(input.path)
    const hasScene = input.scene !== undefined && input.scene !== null
    if ((requestedPath === null) === !hasScene) {
      return failure(
        'bad-request',
        'pass exactly one of `path` (a local .excalidraw/.json file inside the workspace) or `scene` (an Excalidraw JSON document)',
      )
    }

    const localName =
      requestedPath === null
        ? null
        : basename(requestedPath)
            .replace(/\.(excalidraw|json)$/i, '')
            .replace(/\.excalidraw$/i, '') || null
    const name = textOf(input.name) ?? localName ?? 'Architecture'
    const slug = textOf(input.slug) !== null ? normalizeSlug(textOf(input.slug), DEFAULT_SLUG) : slugify(name)
    const baseVersion = await store.sceneVersion(slug)
    let document
    if (requestedPath !== null) {
      const resolvedPath = resolveScenePath(target.cwd, requestedPath)
      if (resolvedPath.error !== undefined) return failure(resolvedPath.error, resolvedPath.message)
      const info = await stat(resolvedPath.path).catch(() => null)
      if (info === null || !info.isFile()) {
        return failure('bad-request', `no scene file at "${requestedPath}"`)
      }
      if (info.size > config.maxSceneBytes) {
        return failure(
          'scene-too-large',
          `the scene file is ${info.size} bytes, above the ${config.maxSceneBytes}-byte limit`,
        )
      }
      const text = await readFile(resolvedPath.path, 'utf8').catch(() => null)
      if (text === null) return failure('bad-request', `the scene file "${requestedPath}" could not be read`)
      const parsed = parseSceneDocument(text)
      if (parsed.error !== undefined) return failure(parsed.error, parsed.message)
      document = parsed.document
    } else {
      const parsed = parseSceneDocument(input.scene)
      if (parsed.error !== undefined) return failure(parsed.error, parsed.message)
      document = parsed.document
    }

    signal?.throwIfAborted?.()
    const written = await store.writeScene(
      {
        slug,
        name,
        sceneId: typeof document.sceneId === 'string' && document.sceneId !== '' ? document.sceneId : null,
        document,
        source: 'local-import',
        tool: 'excalidraw_import',
      },
      { signal, baseVersion },
    )
    let opened = false
    if (config.autoOpen) {
      try {
        signal?.throwIfAborted?.()
        await store.markFocus({ sessionId: target.sessionId, at: written.revision }, { signal })
        opened = true
      } catch (error) {
        if (isAbort(error)) throw error
        logger?.warn?.(`dsh-excalidraw: could not record the auto-open focus pointer: ${messageOf(error)}`)
      }
    }
    const value = {
      ok: true,
      slug: written.slug,
      file: sceneFileRef(target.cwd, config.scenesDir, written.file),
      elements: written.elements,
      revision: written.revision,
      opened,
    }
    return value
  } catch (error) {
    if (isAbort(error)) throw error
    const code = errorCodeOf(error)
    const message = messageOf(error)
    if (code === 'internal') logger?.warn?.(`dsh-excalidraw: excalidraw_import failed: ${message}`)
    return failure(code, message)
  }
}
