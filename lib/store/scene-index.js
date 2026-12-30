import {
  LEGACY_SCENE_SUFFIX,
  INDEX_FILE,
  MAX_INDEX_BYTES,
  slugOfSceneFile,
  sceneFileName,
  fingerprintOf,
  emptyIndex,
  normalizeIndex,
  messageOf,
} from './model.js'

import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
export class SceneIndex {
  constructor(files, lock, now, logger) {
    this.files = files
    this.root = files.root
    this.maxSceneBytes = files.maxSceneBytes
    this.lock = lock
    this.now = now
    this.logger = logger
    this.indexCache = null
    this.indexStamp = null
    this.indexDirty = false
  }
  /**
   * Describe every scene file in the directory as an index. Reads only: the
   * caller persists it (inside the lock) if it decides to. Used when the index
   * is missing or unreadable, so a damaged index cannot hide the scenes.
   *
   * @returns {Promise<{ revision: number, scenes: object[] }>}
   */
  async scanIndexFromFiles() {
    let names
    try {
      names = await readdir(this.root)
    } catch {
      return emptyIndex()
    }
    const found = new Map()
    for (const name of names) {
      const slug = slugOfSceneFile(name)
      if (slug === undefined) continue
      const legacy = name.endsWith(LEGACY_SCENE_SUFFIX)
      const previous = found.get(slug)
      if (previous === undefined || (previous.legacy && !legacy)) found.set(slug, { file: name, legacy })
    }
    if (found.size === 0) return emptyIndex()
    const scenes = []
    for (const [slug, actual] of found) {
      const entry = await this.describeFile(undefined, slug, actual.file).catch(() => null)
      if (entry !== null && entry !== undefined) scenes.push(entry)
    }
    return { revision: 0, scenes }
  }

  /** Describe one scene file, preferring an existing index entry / its meta. */
  async describeFile(entry, slug, file) {
    const sceneSlug = slug ?? entry.slug
    const fileName = sceneFileName(sceneSlug, file ?? entry?.file)
    const path = this.files.sceneFilePath(sceneSlug, fileName)
    const meta = await this.files.readJsonSafe(this.files.metaPath(sceneSlug))
    let elements = entry?.elements ?? 0
    let fingerprint
    try {
      const info = await stat(path)
      fingerprint = fingerprintOf(info)
      if (info.size <= this.maxSceneBytes) {
        const document = JSON.parse(await readFile(path, 'utf8'))
        if (Array.isArray(document?.elements)) elements = document.elements.length
      }
    } catch {
      // An unreadable/oversized file keeps the last known element count.
    }
    const described = {
      slug: sceneSlug,
      file: fileName,
      name: typeof meta?.name === 'string' && meta.name.trim() !== '' ? meta.name.trim() : (entry?.name ?? sceneSlug),
      sceneId: typeof meta?.sceneId === 'string' && meta.sceneId !== '' ? meta.sceneId : (entry?.sceneId ?? null),
      elements,
      updatedAt: entry?.updatedAt ?? (Number.isFinite(meta?.updatedAt) ? Math.trunc(meta.updatedAt) : this.now()),
    }
    if (fingerprint !== undefined) described.fingerprint = fingerprint
    return described
  }

  /**
   * Read (and cache) `index.json`.
   * @param {boolean} [fresh] - bypass the cache; a lock holder must see what
   *   the other process wrote before it took the lock.
   */
  async loadIndex(fresh = false) {
    // An out-of-bounds index is corruption: rebuild from the files instead of
    // parsing it into memory (round 16 — the cap used to guard only meta.json).
    const size = await stat(join(this.root, INDEX_FILE))
      .then((info) => info.size)
      .catch(() => 0)
    if (size > MAX_INDEX_BYTES) {
      this.logger?.warn?.(`dsh-excalidraw: index.json is ${size} bytes, rebuilding from the scene files`)
      const rebuilt = await this.scanIndexFromFiles()
      this.indexDirty = true
      this.indexCache = rebuilt
      // Inside a mutation the rebuilt index can replace the oversized file right
      // away; a plain read leaves the persistence to the next write.
      if (this.lock.heldLock !== null && this.lock.heldLock !== undefined) {
        await this.writeIndex(rebuilt)
      }
      return rebuilt
    }
    const file = join(this.root, INDEX_FILE)
    let info
    try {
      info = await stat(file)
    } catch {
      this.indexCache = emptyIndex()
      this.indexStamp = null
      return this.indexCache
    }
    const stamp = `${info.size}:${info.mtimeMs}`
    if (!fresh && this.indexCache !== null && this.indexStamp === stamp) return this.indexCache
    try {
      this.indexCache = normalizeIndex(JSON.parse(await readFile(file, 'utf8')))
      this.indexStamp = stamp
    } catch (error) {
      this.logger?.warn?.(`index.json is unreadable (${messageOf(error)}); rebuilding it from the directory`)
      this.indexCache = await this.scanIndexFromFiles()
      this.indexStamp = null
      this.indexDirty = true
    }
    return this.indexCache
  }

  async writeIndex(index) {
    // Fencing: never commit while our lock file says someone else owns it.
    if (this.lock.heldLock !== null && this.lock.heldLock !== undefined) await this.lock.assertLockOwned()
    this.indexDirty = false
    const file = join(this.root, INDEX_FILE)
    await this.files.atomicWrite(file, `${JSON.stringify(index, null, 2)}\n`)
    this.indexCache = index
    try {
      const info = await stat(file)
      this.indexStamp = `${info.size}:${info.mtimeMs}`
    } catch {
      this.indexStamp = null
    }
  }
}
