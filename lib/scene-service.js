/**
 * Scene operations shared by DSH tools and HTTP handlers. Keep host tool
 * registration out of here so callers can use the service independently.
 * Cancellation propagates as AbortError. Other failures return a JSON result.
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, resolve, sep } from 'node:path'
import { fontStackOf, renderScene } from '../src/renderer.mjs'
import { exportFonts, fontNotice, injectIntoRoot, listExtraFonts, readExtraFont, withStyle } from './fonts.js'
import { createMcpClient, extractToolPayload } from './mcp.js'
import { DEFAULT_SLUG, normalizeSlug, slugify } from './store.js'
import { sceneFileRef } from './session.js'

/**
 * Deterministic overhead an embedded font sheet may add to an exported SVG.
 * Two copies of the largest family (Virgil, 56 KB) plus base64 inflation fit
 * comfortably; it is a bound, not a target.
 */
const FONT_EMBED_ALLOWANCE = 256 * 1024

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

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function isAbort(error) {
  return error !== null && typeof error === 'object' && (error.name === 'AbortError' || error.code === 'ABORT_ERR')
}

function errorCodeOf(error) {
  const code = error !== null && typeof error === 'object' ? error.code : undefined
  return typeof code === 'string' && ERROR_CODES.has(code) ? code : 'internal'
}

function textOf(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function redact(message, token) {
  const text = String(message)
  return token === '' ? text : text.split(token).join('<redacted>')
}

/** One normalized failure value (shared by all tools). */
function failure(code, message) {
  return { ok: false, error: code, message }
}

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
 * The self-contained export: the fonts the scene draws with, plus a notice that
 * names exactly the families that were embedded.
 */
function withExcalidrawFonts(svg, { css, families }) {
  const styled = withStyle(svg, css)
  const notice = fontNotice(families)
  if (notice === '') return styled
  return injectIntoRoot(styled, `<metadata>${notice.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</metadata>`)
}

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
    return { error: 'bad-request', message: 'the scene file must live inside this session\'s workspace' }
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

/** The newest stored scene by `updatedAt` (an index rebuild can reorder entries). */
function newestScene(scenes) {
  let newest = scenes[0]
  for (const entry of scenes) {
    if (Number(entry?.updatedAt ?? 0) > Number(newest?.updatedAt ?? 0)) newest = entry
  }
  return newest
}

/**
 * Create the scene operations for one plugin instance.
 *
 * @param {object} deps
 * @param {ReturnType<import('./config.js').resolveConfig>} deps.config
 * @param {(sessionId?: string) => Promise<{sessionId: string, cwd: string}>} deps.resolveSession
 * @param {() => Promise<{token: string, source: string}>} deps.resolveToken
 * @param {(cwd: string) => object} deps.storeFor
 * @param {typeof createMcpClient} [deps.mcpFactory]
 * @param {{warn?: Function}} [deps.logger]
 * @param {{get: Function}} [deps.activeScenes]
 */
export function createSceneService(deps) {
  const { config, resolveSession, resolveToken, storeFor, activeScenes, mcpFactory = createMcpClient, logger } = deps

  /**
   * Pull one scene from the configured MCP server into the caller's store.
   *
   * @param {{ sessionId?: unknown, sceneId?: unknown, slug?: unknown, name?: unknown }} input
   * @returns {Promise<object>} the canonical tool result.
   */
  async function refresh(input = {}) {
    const signal = input.signal
    let token = ''
    try {
      signal?.throwIfAborted?.()
      const target = await resolveSession(input.sessionId)
      const store = storeFor(target.cwd)
      const resolvedToken = await resolveToken()
      token = resolvedToken.token
      if (token === '') {
        return failure(
          'mcp-unconfigured',
          'no Excalidraw+ MCP token is configured: set the dsh-excalidraw row\'s mcpToken, export EXCALIDRAW_MCP_TOKEN, or add an Authorization: Bearer header to the profile\'s mcp-excalidraw row',
        )
      }

      const listed = await store.listScenes().catch(() => ({ revision: 0, scenes: [] }))
      const requestedSceneId = textOf(input.sceneId)
      const requestedSlug = textOf(input.slug)
      const bySlug = requestedSlug === null
        ? undefined
        : listed.scenes.find((candidate) => candidate.slug === normalizeSlug(requestedSlug, DEFAULT_SLUG))
      // The scene id must belong to the scene that will be written: reusing the
      // last entry's id while writing another slug overwrote that file with a
      // different scene (review round 5, P0).
      const existing = requestedSceneId !== null
        ? listed.scenes.find((candidate) => candidate.sceneId === requestedSceneId)
        : (bySlug ?? newestScene(listed.scenes))
      const owner = listed.scenes.find((candidate) => candidate.sceneId === requestedSceneId)
      if (requestedSceneId !== null && owner !== undefined && bySlug !== undefined && owner.slug !== bySlug.slug) {
        // The id belongs to another stored scene: refuse rather than write that
        // scene into this slug (the round-5 data-loss shape). Re-pointing the
        // SAME slug to a new scene id is allowed — that is an agent's intent.
        return failure(
          'bad-request',
          `scene id "${requestedSceneId}" belongs to "${owner.slug}", not to "${bySlug.slug}"`,
        )
      }
      const sceneId = requestedSceneId ?? existing?.sceneId ?? null

      if (sceneId === null) {
        return failure(
          'no-scene',
          'no Excalidraw scene id is known for this workspace yet: pass sceneId (the id in the scene URL) once, or have the agent call excalidraw_refresh with a sceneId before using the sidebar Refresh button',
        )
      }

      const name = textOf(input.name) ?? existing?.name ?? 'Architecture'
      const slug = requestedSlug !== null
        ? normalizeSlug(requestedSlug, DEFAULT_SLUG)
        : (existing?.slug ?? slugify(name))
      const entry = listed.scenes.find((candidate) => candidate.slug === slug)
      const baseVersion = entry === undefined ? 'missing' : entry.fingerprint?.sha1 ?? await store.sceneVersion(slug)
      let payload
      let client
      try {
        client = await mcpFactory({ url: config.mcpUrl, token, signal })
        const result = await client.callTool('get_scene_content', { sceneId })
        payload = extractToolPayload(result)
      } finally {
        try {
          await client?.close?.()
        } catch {
          // Closing is best-effort; the request already settled.
        }
      }
      if (payload === undefined || payload === null) {
        return failure('mcp-error', 'the MCP server returned no scene document (get_scene_content)')
      }
      if (!Array.isArray(payload.elements)) {
        return failure('mcp-error', 'the MCP server returned a scene without an elements array')
      }

      // A cancellation between the fetch and the write must not touch disk.
      signal?.throwIfAborted?.()
      const written = await store.writeScene({
        slug,
        name,
        sceneId,
        document: payload,
        source: 'excalidraw-mcp',
        tool: 'get_scene_content',
      }, { signal, baseVersion })
      let opened = false
      if (config.autoOpen) {
        // The focus pointer is the auto-open handshake (CONTRACT §2). Failing
        // to record it must not discard a pull that already succeeded.
        try {
          signal?.throwIfAborted?.()
          await store.markFocus({ sessionId: target.sessionId, at: written.revision }, { signal })
          opened = true
        } catch (error) {
          if (isAbort(error)) throw error
          logger?.warn?.(`dsh-excalidraw: could not record the auto-open focus pointer: ${redact(messageOf(error), token)}`)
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
      // The declared output schema types `sceneId` as a string: omit it rather
      // than send `null` when the server did not name the scene.
      if (written.sceneId !== null && written.sceneId !== undefined) value.sceneId = written.sceneId
      return value
    } catch (error) {
      // A cancelled call is not a tool failure: report it as the abort it is.
      if (isAbort(error)) throw error
      const code = errorCodeOf(error)
      const message = redact(messageOf(error), token)
      if (code === 'internal') logger?.warn?.(`dsh-excalidraw: excalidraw_refresh failed: ${message}`)
      return failure(code, message)
    }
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
  async function importScene(input = {}) {
    const signal = input.signal
    try {
      signal?.throwIfAborted?.()
      const target = await resolveSession(input.sessionId)
      const store = storeFor(target.cwd)
      const requestedPath = textOf(input.path)
      const hasScene = input.scene !== undefined && input.scene !== null
      if ((requestedPath === null) === (!hasScene)) {
        return failure('bad-request', 'pass exactly one of `path` (a local .excalidraw/.json file inside the workspace) or `scene` (an Excalidraw JSON document)')
      }

      const localName = requestedPath === null ? null
        : basename(requestedPath).replace(/\.(excalidraw|json)$/i, '').replace(/\.excalidraw$/i, '') || null
      const name = textOf(input.name) ?? localName ?? 'Architecture'
      const slug = textOf(input.slug) !== null
        ? normalizeSlug(textOf(input.slug), DEFAULT_SLUG)
        : slugify(name)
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
          return failure('scene-too-large', `the scene file is ${info.size} bytes, above the ${config.maxSceneBytes}-byte limit`)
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
      const written = await store.writeScene({
        slug,
        name,
        sceneId: typeof document.sceneId === 'string' && document.sceneId !== '' ? document.sceneId : null,
        document,
        source: 'local-import',
        tool: 'excalidraw_import',
      }, { signal, baseVersion })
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

  /**
   * Ask the Design sidebar tab to open/focus one stored scene. The host half
   * only records the durable focus pointer (CONTRACT §2); the client half
   * performs the actual `openTab`.
   *
   * @param {{ sessionId?: unknown, slug?: unknown }} input
   * @returns {Promise<object>} the canonical tool result.
   */
  async function open(input = {}) {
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
      const entry = requestedSlug === null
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

  /**
   * Render one stored scene to SVG and write it next to the scene documents.
   * PNG stays a browser action (the tab's PNG button rasterises the SVG with the
   * browser's own codecs); the host ships no rasteriser.
   *
   * @param {{ sessionId?: unknown, slug?: unknown, format?: unknown, signal?: AbortSignal }} input
   * @returns {Promise<object>} the canonical tool result.
   */
  async function exportScene(input = {}) {
    const signal = input.signal
    try {
      signal?.throwIfAborted?.()
      const format = textOf(input.format) ?? 'svg'
      if (format !== 'svg') {
        return failure('bad-request', `unsupported export format "${format}": only svg is exported on the host, PNG comes from the Design tab`)
      }
      const target = await resolveSession(input.sessionId)
      const store = storeFor(target.cwd)
      const listed = await store.listScenes()
      if (listed.scenes.length === 0) {
        return failure('no-scene', 'no scene is stored for this workspace yet; pull one with excalidraw_refresh first')
      }
      const requestedSlug = textOf(input.slug)
      const entry = requestedSlug === null
        ? newestScene(listed.scenes)
        : listed.scenes.find((candidate) => candidate.slug === normalizeSlug(requestedSlug, DEFAULT_SLUG))
      if (entry === undefined) return failure('no-scene', `no scene "${requestedSlug}" is stored for this workspace`)

      const stored = await store.readScene(entry.slug)
      let document
      try {
        document = JSON.parse(stored.text)
      } catch {
        return failure('bad-request', `the stored scene "${entry.slug}" is not valid JSON`)
      }
      const elements = Array.isArray(document) ? document : document?.elements
      if (!Array.isArray(elements)) {
        return failure('bad-request', `the stored scene "${entry.slug}" has no elements array`)
      }
      signal?.throwIfAborted?.()
      const rendered = renderScene(elements, { padding: 24, background: false, files: document.files })
      if (typeof rendered.svg !== 'string' || rendered.svg === '') {
        return failure('internal', 'the renderer produced no SVG for this scene')
      }
      // The written file is a document of its own: embed the fonts the scene
      // uses, or a committed SVG opens with fallback glyphs (round 10).
      // User-supplied fonts join the export when the scene's stacks name them.
      let extraFonts = []
      if (config.extraFontsDir !== '') {
        try {
          const names = new Set()
          for (const element of elements) {
            if (element?.isDeleted === true) continue
            if (element?.type !== 'text' && element?.type !== 'frame') continue
            for (const name of fontStackOf(element.fontFamily ?? 5).split(',')) {
              const clean = name.trim().replace(/^['"]|['"]$/g, '')
              if (clean !== '') names.add(clean)
            }
          }
          const listed = await listExtraFonts(config.extraFontsDir)
          for (const font of listed.fonts) {
            // Reading every file in a user font directory per export was wasteful
            // and touched unrelated files (round 18).
            if (!names.has(font.family)) continue
            extraFonts.push({ ...font, bytes: await readExtraFont(config.extraFontsDir, font.file) })
          }
        } catch {
          extraFonts = []
        }
      }
      const exported = withExcalidrawFonts(rendered.svg, await exportFonts(elements, { extraFonts }))
      const written = await store.writeExport(entry.slug, exported, { allowance: FONT_EMBED_ALLOWANCE })
      return {
        ok: true,
        slug: entry.slug,
        file: sceneFileRef(target.cwd, config.scenesDir, written.file),
        format: 'svg',
        bytes: written.bytes,
        elements: rendered.rendered,
      }
    } catch (error) {
      if (isAbort(error)) throw error
      const message = messageOf(error)
      if (errorCodeOf(error) === 'internal') logger?.warn?.(`dsh-excalidraw: excalidraw_export failed: ${message}`)
      return failure(errorCodeOf(error), message)
    }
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
  async function currentScene(input = {}) {
    const signal = input.signal
    try {
      signal?.throwIfAborted?.()
      const target = await resolveSession(input.sessionId)
      const store = storeFor(target.cwd)
      const reported = activeScenes?.get(target.sessionId)
      const listed = await store.listScenes()
      const requestedSlug = textOf(input.slug)
      const wanted = requestedSlug !== null
        ? normalizeSlug(requestedSlug, DEFAULT_SLUG)
        : (typeof reported?.slug === 'string' ? reported.slug : undefined)
      let entry = wanted === undefined ? undefined : listed.scenes.find((candidate) => candidate.slug === wanted)
      let active = entry !== undefined && reported !== undefined && reported.slug === entry.slug
      if (entry === undefined) {
        entry = newestScene(listed.scenes)
        active = false
      }
      if (entry === undefined) {
        return failure('no-scene', 'no scene is stored for this workspace yet; draw in the editor tab or import a scene first')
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

  return { refresh, open, importScene, exportScene, currentScene }
}
