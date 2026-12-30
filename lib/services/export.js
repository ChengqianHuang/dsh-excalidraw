import { messageOf, isAbort, errorCodeOf, textOf, failure, newestScene } from './common.js'
import { DEFAULT_SLUG, normalizeSlug } from '../store.js'
import { sceneFileRef } from '../session.js'
import { fontStackOf, renderScene } from '../../src/renderer.mjs'
import { exportFonts, fontNotice, injectIntoRoot, listExtraFonts, readExtraFont, withStyle } from '../fonts.js'

/**
 * Deterministic overhead an embedded font sheet may add to an exported SVG.
 * Two copies of the largest family (Virgil, 56 KB) plus base64 inflation fit
 * comfortably; it is a bound, not a target.
 */
const FONT_EMBED_ALLOWANCE = 256 * 1024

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
 * Render one stored scene to SVG and write it next to the scene documents.
 * PNG stays a browser action (the tab's PNG button rasterises the SVG with the
 * browser's own codecs); the host ships no rasteriser.
 *
 * @param {{ sessionId?: unknown, slug?: unknown, format?: unknown, signal?: AbortSignal }} input
 * @returns {Promise<object>} the canonical tool result.
 */
export async function exportScene({ config, resolveSession, storeFor, logger }, input = {}) {
  const signal = input.signal
  try {
    signal?.throwIfAborted?.()
    const format = textOf(input.format) ?? 'svg'
    if (format !== 'svg') {
      return failure(
        'bad-request',
        `unsupported export format "${format}": only svg is exported on the host, PNG comes from the Design tab`,
      )
    }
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
