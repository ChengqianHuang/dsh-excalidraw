import { DEFAULT_SLUG, parseSceneDocument } from '../core/scene.mjs'
/**
 * The slug to show when the caller did not name one: the explicit slug wins,
 * then the NEWEST stored scene (the store appends, and the tab follows the
 * last refresh), then the default.
 */
export function pickSceneSlug(items, explicit) {
  if (typeof explicit === 'string' && explicit !== '') return explicit
  if (!Array.isArray(items) || items.length === 0) return DEFAULT_SLUG
  let newest = items[items.length - 1]
  for (const entry of items) {
    const a = Number(entry?.updatedAt ?? 0)
    const b = Number(newest?.updatedAt ?? 0)
    if (a > b) newest = entry
  }
  return typeof newest?.slug === 'string' && newest.slug !== '' ? newest.slug : DEFAULT_SLUG
}

/**
 * Which scene a revision bump should load: a pinned (manually picked) slug
 * stays; otherwise `undefined` asks for the newest stored scene, so an
 * agent-driven refresh of another scene moves the tab with it.
 */
export function followTarget(pinned, currentSlug) {
  return pinned === true ? currentSlug : undefined
}

/** Parse an Excalidraw document from text; null when it is not one. */
export function parseScene(input) {
  const { document } = parseSceneDocument(input, { allowArray: true })
  if (!document) return null
  return { elements: document.elements, appState: document.appState ?? null, files: document.files ?? null }
}

export function formatClock(value) {
  const at = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(at)) return ''
  try {
    return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return new Date(at).toISOString().slice(11, 16)
  }
}
