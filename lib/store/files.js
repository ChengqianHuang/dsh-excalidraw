import {
  SLUG_PATTERN,
  SCENE_SUFFIX,
  LEGACY_SCENE_SUFFIX,
  META_SUFFIX,
  MAX_INDEX_BYTES,
  StoreError,
  sceneFileName,
  contentVersion,
} from './model.js'

import { mkdir, lstat, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
/** Distinguishes concurrent atomic writes of one process (module-wide). */
let temporaryCounter = 0

/** A temporary name no other writer can collide with: `<file>.<pid>.<n>.tmp`. */
function temporaryName(file) {
  temporaryCounter += 1
  return `${file}.${process.pid}.${temporaryCounter}.tmp`
}

export class SceneFiles {
  constructor(root, maxSceneBytes) {
    this.root = root
    this.maxSceneBytes = maxSceneBytes
  }
  /** Relative file name of a scene document written now. */
  fileOf(slug) {
    return `${slug}${SCENE_SUFFIX}`
  }

  /** Absolute path of one of a slug's scene files (current or legacy name). */
  sceneFilePath(slug, file) {
    const name = sceneFileName(slug, file)
    return this.fencedPath(slug, name === `${slug}${LEGACY_SCENE_SUFFIX}` ? LEGACY_SCENE_SUFFIX : SCENE_SUFFIX)
  }

  /** Path of one scene's meta sidecar. */
  metaPath(slug) {
    return join(this.root, `${slug}${META_SUFFIX}`)
  }

  /** Create the store root on demand (CONTRACT §2: `<cwd>/<scenesDir>`). */
  async ensureRoot() {
    await mkdir(this.root, { recursive: true })
  }

  /**
   * Read one scene file with a stat pair that brackets the read. A write landing
   * between the read and the stat used to record the NEW fingerprint next to the
   * OLD bytes, which made the client's next ETag a 304 for content it never saw.
   * When the file will not hold still, no stat is claimed (`info` undefined) and
   * the caller answers the current revision without adopting anything.
   *
   * @param {string} path
   * @returns {Promise<{ bytes: Buffer, info: import('node:fs').Stats | undefined }>}
   */
  async readVerified(path) {
    let bytes = Buffer.alloc(0)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let before
      try {
        before = await lstat(path)
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
        return { bytes, info: undefined, missing: true }
      }
      if (!before.isFile()) throw new StoreError('no-scene', 'not a regular scene file')
      if (before.size > this.maxSceneBytes) throw new StoreError('scene-too-large', 'scene exceeds the size limit', 413)
      bytes = await readFile(path)
      let after
      try {
        after = await lstat(path)
      } catch {
        continue
      }
      if (after.mtimeMs === before.mtimeMs && after.size === before.size && bytes.length === before.size) {
        return { bytes, info: before }
      }
    }
    return { bytes, info: undefined, missing: false }
  }

  /**
   * Find one scene's document: the current `<slug>.excalidraw` first, the
   * legacy `<slug>.excalidraw.json` second. A path that exists but is not a
   * regular file is refused rather than skipped, so a symlink cannot shadow
   * the legacy file.
   *
   * @param {string} slug - an already validated slug.
   * @param {boolean} [allowMissing] - a version check uses undefined for absence.
   * @returns {Promise<{ path: string, file: string, info: import('node:fs').Stats } | undefined>}
   */
  async locateScene(slug, allowMissing = false) {
    for (const suffix of [SCENE_SUFFIX, LEGACY_SCENE_SUFFIX]) {
      const path = this.fencedPath(slug, suffix)
      let info
      try {
        info = await lstat(path)
      } catch (error) {
        if (error?.code !== 'ENOENT' && (allowMissing || error?.code !== 'ENOTDIR')) throw error
        continue
      }
      if (!info.isFile()) throw new StoreError('no-scene', `"${slug}" is not a scene file`)
      return { path, file: `${slug}${suffix}`, info }
    }
    if (allowMissing) return undefined
    throw new StoreError('no-scene', `no scene "${slug}"`)
  }

  // Read the actual file, including legacy documents. The watcher and the
  // cached workspace revision may both lag behind another writer.
  async readCurrent(slug) {
    const located = await this.locateScene(this.requireSlug(slug), true)
    if (!located) return undefined
    if (located.info.size > this.maxSceneBytes) {
      throw new StoreError('scene-too-large', `scene "${slug}" exceeds the size limit`, 413)
    }
    const { bytes, info } = await this.readVerified(located.path)
    if (!info) throw new StoreError('conflict', 'scene changed while reading', 409)
    return { bytes, version: contentVersion(bytes), path: located.path }
  }

  async sceneVersion(slug) {
    return (await this.readCurrent(slug))?.version ?? 'missing'
  }

  // The check and mutation share the cross-process index lock.
  async checkVersion(slug, expected) {
    const current = await this.readCurrent(slug)
    if (expected === undefined) return current
    if (typeof expected !== 'string' || !/^(missing|[a-f0-9]{40})$/.test(expected)) {
      throw new StoreError('bad-request', 'invalid baseVersion')
    }
    if (expected !== (current?.version ?? 'missing')) {
      throw new StoreError('conflict', `scene "${slug}" changed on disk`, 409)
    }
    return current
  }
  /** Validate and resolve a scene file path, fencing it inside the root. */
  fencedPath(slug, suffix = SCENE_SUFFIX) {
    return this.fencedName(`${slug}${suffix}`)
  }

  /** Resolve one file name inside the scene root, refusing any escape. */
  fencedName(name) {
    if (typeof name !== 'string' || name === '' || name.includes('/') || name.includes('\\')) {
      throw new StoreError('bad-request', 'invalid file name in the scene directory')
    }
    const file = resolve(this.root, name)
    const prefix = this.root.endsWith(sep) ? this.root : `${this.root}${sep}`
    if (file !== this.root && !file.startsWith(prefix)) {
      throw new StoreError('bad-request', 'scene path escapes the scene directory')
    }
    return file
  }

  /** Enforce the slug grammar; a path-like value never reaches the filesystem. */
  requireSlug(rawSlug) {
    if (typeof rawSlug !== 'string' || !SLUG_PATTERN.test(rawSlug)) {
      throw new StoreError('bad-request', 'invalid scene slug')
    }
    return rawSlug
  }

  async readJsonSafe(file) {
    try {
      // A bounded read: an index this large is corruption, not a scene list.
      const info = await stat(file)
      if (!info.isFile() || info.size > MAX_INDEX_BYTES) return undefined
      return JSON.parse(await readFile(file, 'utf8'))
    } catch {
      return undefined
    }
  }

  async atomicWrite(file, data) {
    // A fixed `<file>.tmp` let two writers of one root rename each other's
    // temporary away (P1-2); the name is unique per process and call.
    const temporary = temporaryName(file)
    try {
      await writeFile(temporary, data)
      await rename(temporary, file)
    } catch (error) {
      try {
        await unlink(temporary)
      } catch {
        // The write itself failed: nothing to remove.
      }
      throw error
    }
  }
}
