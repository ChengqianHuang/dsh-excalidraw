/** The slug grammar of CONTRACT §2. */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
/** Slug used when a name yields nothing usable. */
export const DEFAULT_SLUG = 'architecture'
/**
 * Derive a slug from a scene name: lowercase, accents stripped, every run of
 * non-alphanumerics collapsed to one `-`, trimmed, capped at 64 characters
 * (CONTRACT §2).
 *
 * @param {unknown} name
 * @param {string} [fallback]
 * @returns {string} a string satisfying {@link SLUG_PATTERN}.
 */
export function slugify(name, fallback = DEFAULT_SLUG) {
  const raw = typeof name === 'string' ? name : ''
  let slug = raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 64)
    .replace(/-+$/, '')
  if (slug === '') slug = fallback
  return SLUG_PATTERN.test(slug) ? slug : fallback
}

/**
 * Turn any caller-supplied slug into a valid one. An already valid slug is
 * kept verbatim (an explicit slug wins, CONTRACT §4); anything else is
 * slugified, never used as a path.
 *
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
export function normalizeSlug(value, fallback = DEFAULT_SLUG) {
  if (typeof value === 'string' && SLUG_PATTERN.test(value)) return value
  return slugify(value, fallback)
}

/** Parse one imported document (object or JSON text); `elements` is required. */
export function parseSceneDocument(raw, { allowArray = false } = {}) {
  if (raw === null || raw === undefined) return { error: 'bad-request', message: 'the scene document is empty' }
  let document = raw
  if (typeof raw === 'string') {
    try {
      document = JSON.parse(raw)
    } catch {
      return { error: 'bad-request', message: 'the scene document is not valid JSON' }
    }
  }
  if (allowArray && Array.isArray(document)) return { document: { elements: document } }
  if (document === null || typeof document !== 'object' || Array.isArray(document)) {
    return { error: 'bad-request', message: 'the scene document must be a JSON object' }
  }
  if (!Array.isArray(document.elements)) {
    return { error: 'bad-request', message: 'the scene document must carry an elements array' }
  }
  return { document }
}

export function newSceneDocument() {
  return { type: 'excalidraw', version: 2, source: 'dsh-excalidraw', elements: [], appState: {}, files: {} }
}

// Wire metadata never becomes part of the persisted Excalidraw document.
export function editorDocument(slug, baseVersion, raw) {
  const { document } = parseSceneDocument(raw, { allowArray: true })
  if (!document) throw new Error('Invalid Excalidraw document')
  if (typeof baseVersion !== 'string' || !baseVersion) throw new Error('Missing scene version')
  return {
    slug,
    baseVersion,
    elements: document.elements,
    appState: document.appState ?? {},
    files: document.files ?? {},
  }
}
