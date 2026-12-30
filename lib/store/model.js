import { createHash } from 'node:crypto'
/** The slug grammar of CONTRACT §2. */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
/** Slug used when a name yields nothing usable. */
export const DEFAULT_SLUG = 'architecture'
/**
 * Suffix of a scene document file. The bytes are still an Excalidraw JSON
 * document; the extension is `.excalidraw` so the sidebar's file viewer
 * (`exts: ['excalidraw']`) claims the file by name.
 */
export const SCENE_SUFFIX = '.excalidraw'
/** The suffix older versions wrote; reads and the directory scan still accept it. */
export const LEGACY_SCENE_SUFFIX = '.excalidraw.json'
/** Suffix of a scene meta file. */
export const META_SUFFIX = '.meta.json'
/** The revision/index file name inside the store root. */
export const INDEX_FILE = 'index.json'
/** The lock file serializing one root's index read-modify-write cycles. */
export const LOCK_FILE = 'index.lock'
/** Anything larger than this is corrupt, not a scene index. */
export const MAX_INDEX_BYTES = 8 * 1024 * 1024
/** CONTRACT §1 default of `maxSceneBytes`. */
export const DEFAULT_MAX_SCENE_BYTES = 4194304

/** A refusal a route or tool can map to a wire code. */
export class StoreError extends Error {
  /**
   * @param {'bad-request' | 'no-scene' | 'conflict' | 'scene-too-large' | 'internal'} code
   * @param {string} message
   * @param {number} [status]
   */
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'StoreError'
    this.code = code
    this.status = status
  }
}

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

/** The slug a scene file name carries, or `undefined` for any other name. */
export function slugOfSceneFile(name) {
  if (typeof name !== 'string') return undefined
  const suffix = name.endsWith(LEGACY_SCENE_SUFFIX)
    ? LEGACY_SCENE_SUFFIX
    : name.endsWith(SCENE_SUFFIX)
      ? SCENE_SUFFIX
      : undefined
  if (suffix === undefined) return undefined
  const slug = name.slice(0, -suffix.length)
  return SLUG_PATTERN.test(slug) ? slug : undefined
}

/** One of a slug's scene file names; anything else falls back to the current suffix. */
export function sceneFileName(slug, candidate) {
  if (
    typeof candidate === 'string' &&
    (candidate === `${slug}${SCENE_SUFFIX}` || candidate === `${slug}${LEGACY_SCENE_SUFFIX}`)
  ) {
    return candidate
  }
  return `${slug}${SCENE_SUFFIX}`
}

export function contentVersion(bytes) {
  return createHash('sha1').update(bytes).digest('hex')
}

/**
 * The content fingerprint of one scene file: its size and modification time.
 * The index keeps it so a rewrite that leaves the element count unchanged is
 * still a change (CONTRACT §2: external edits must reach the revision).
 */
export function fingerprintOf(info, bytes) {
  if (info === undefined || info === null) return undefined
  if (!Number.isFinite(info.mtimeMs) || !Number.isFinite(info.size)) return undefined
  const fingerprint = { mtimeMs: info.mtimeMs, size: info.size }
  if (Buffer.isBuffer(bytes) || typeof bytes === 'string') {
    // mtime+size misses a rewrite that restores the timestamp at the same size;
    // a hash of the served bytes closes that gap on every path that has them.
    fingerprint.sha1 = contentVersion(bytes)
  }
  return fingerprint
}

export function isFingerprint(value) {
  return value !== null && typeof value === 'object' && Number.isFinite(value.mtimeMs) && Number.isFinite(value.size)
}

export function sameFingerprint(left, right) {
  if (left === undefined || right === undefined || left === null || right === null) return false
  if (typeof left.sha1 === 'string' && typeof right.sha1 === 'string') return left.sha1 === right.sha1
  return left.mtimeMs === right.mtimeMs && left.size === right.size
}

/** The ETag of one scene document: `"<revision>-<slug>"` (CONTRACT §3). */
export function sceneEtag(revision, slug) {
  return `"${revision}-${slug}"`
}

/**
 * The ETag of the revision projection (CONTRACT §3, extended by P2-7):
 * `"<revision>"` before a focus pointer exists, `"<revision>-<focus.at>"`
 * after it, so a client that cached the revision cannot be answered
 * "not modified" while the focus it watches has changed.
 */
export function revisionEtag(revision, focusAt) {
  // `rev-` namespaces the poll validator: a scene ETag is `"<revision>-<slug>"`,
  // so a numeric slug could otherwise alias a focus value (round 14).
  return Number.isFinite(focusAt) ? `"rev-${revision}-${Math.trunc(focusAt)}"` : `"rev-${revision}"`
}

/**
 * The largest revision the store will keep using: above it, `revision + 1` is
 * no longer exact (the frozen-revision bug of P2-4).
 */
export const MAX_REVISION = Number.MAX_SAFE_INTEGER - 1

/**
 * The next revision: monotonic even when the wall clock moves backwards.
 *
 * A stored value that is not a safe integer, or one that has reached the float
 * ceiling (`base + 1 === base`), is rebuilt from the clock. Clamping such a
 * value to the ceiling would only postpone the freeze by one write and the
 * client's `next <= current.revision` rule would then ignore every later
 * revision, so a corrupt revision is reset instead of clamped.
 */
export function nextRevision(previous, now) {
  const base = Number.isFinite(previous) ? Math.trunc(previous) : 0
  const clock = Number.isFinite(now) ? Math.trunc(now) : 0
  const rebuilt = clock > 0 ? clock : 1
  if (!Number.isSafeInteger(base) || base >= MAX_REVISION) return rebuilt
  return Math.max(base + 1, clock)
}

export function emptyIndex() {
  return { revision: 0, scenes: [] }
}

/** Coerce a parsed `index.json` into the shape the store relies on. */
export function normalizeIndex(raw) {
  const index = emptyIndex()
  if (raw === null || typeof raw !== 'object') return index
  // Only a safe integer is a usable revision; anything else (a tampered
  // `1e308`, `2^53`, a float) is rebuilt from the clock by `nextRevision`.
  if (
    typeof raw.revision === 'number' &&
    Number.isSafeInteger(Math.trunc(raw.revision)) &&
    Math.trunc(raw.revision) > 0
  ) {
    index.revision = Math.min(Math.trunc(raw.revision), MAX_REVISION)
  }
  if (Array.isArray(raw.scenes)) {
    const seen = new Set()
    for (const candidate of raw.scenes) {
      if (candidate === null || typeof candidate !== 'object') continue
      const slug = candidate.slug
      if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug) || seen.has(slug)) continue
      seen.add(slug)
      const entry = {
        slug,
        file: sceneFileName(slug, candidate.file),
        name: typeof candidate.name === 'string' && candidate.name.trim() !== '' ? candidate.name.trim() : slug,
        sceneId: typeof candidate.sceneId === 'string' && candidate.sceneId !== '' ? candidate.sceneId : null,
        elements: Number.isFinite(candidate.elements) ? Math.max(0, Math.trunc(candidate.elements)) : 0,
        updatedAt: Number.isFinite(candidate.updatedAt) ? Math.trunc(candidate.updatedAt) : 0,
      }
      if (isFingerprint(candidate.fingerprint)) {
        entry.fingerprint = { mtimeMs: candidate.fingerprint.mtimeMs, size: candidate.fingerprint.size }
        if (typeof candidate.fingerprint.sha1 === 'string') entry.fingerprint.sha1 = candidate.fingerprint.sha1
      }
      index.scenes.push(entry)
    }
  }
  const focus = raw.focus
  if (
    focus !== null &&
    typeof focus === 'object' &&
    typeof focus.sessionId === 'string' &&
    focus.sessionId !== '' &&
    Number.isFinite(focus.at)
  ) {
    index.focus = { sessionId: focus.sessionId, at: Math.trunc(focus.at) }
  }
  return index
}

export function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
