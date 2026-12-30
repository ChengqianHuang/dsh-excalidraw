import { messageOf, isAbort, errorCodeOf, textOf, redact, failure, newestScene } from './common.js'
import { DEFAULT_SLUG, normalizeSlug, slugify } from '../store.js'
import { sceneFileRef } from '../session.js'
import { createMcpClient, extractToolPayload } from '../mcp.js'

/**
 * Pull one scene from the configured MCP server into the caller's store.
 *
 * @param {{ sessionId?: unknown, sceneId?: unknown, slug?: unknown, name?: unknown }} input
 * @returns {Promise<object>} the canonical tool result.
 */
export async function refresh(
  { config, resolveSession, storeFor, logger, resolveToken, mcpFactory = createMcpClient },
  input = {},
) {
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
        "no Excalidraw+ MCP token is configured: set the dsh-excalidraw row's mcpToken, export EXCALIDRAW_MCP_TOKEN, or add an Authorization: Bearer header to the profile's mcp-excalidraw row",
      )
    }

    const listed = await store.listScenes().catch(() => ({ revision: 0, scenes: [] }))
    const requestedSceneId = textOf(input.sceneId)
    const requestedSlug = textOf(input.slug)
    const bySlug =
      requestedSlug === null
        ? undefined
        : listed.scenes.find((candidate) => candidate.slug === normalizeSlug(requestedSlug, DEFAULT_SLUG))
    // The scene id must belong to the scene that will be written: reusing the
    // last entry's id while writing another slug overwrote that file with a
    // different scene (review round 5, P0).
    const existing =
      requestedSceneId !== null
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
    const slug = requestedSlug !== null ? normalizeSlug(requestedSlug, DEFAULT_SLUG) : (existing?.slug ?? slugify(name))
    const entry = listed.scenes.find((candidate) => candidate.slug === slug)
    const baseVersion = entry === undefined ? 'missing' : (entry.fingerprint?.sha1 ?? (await store.sceneVersion(slug)))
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
    const written = await store.writeScene(
      {
        slug,
        name,
        sceneId,
        document: payload,
        source: 'excalidraw-mcp',
        tool: 'get_scene_content',
      },
      { signal, baseVersion },
    )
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
        logger?.warn?.(
          `dsh-excalidraw: could not record the auto-open focus pointer: ${redact(messageOf(error), token)}`,
        )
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
