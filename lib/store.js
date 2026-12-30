import { parseSceneDocument } from '../src/core/scene.mjs'
export * from './store/model.js'
import {
  DEFAULT_SLUG,
  LEGACY_SCENE_SUFFIX,
  DEFAULT_MAX_SCENE_BYTES,
  StoreError,
  normalizeSlug,
  slugOfSceneFile,
  contentVersion,
  fingerprintOf,
  isFingerprint,
  sameFingerprint,
  sceneEtag,
  nextRevision,
} from './store/model.js'
import { IndexLock } from './store/lock.js'
import { SceneFiles } from './store/files.js'
import { SceneWatcher } from './store/watcher.js'
import { SceneHistory } from './store/history.js'
import { SceneIndex } from './store/scene-index.js'

import { lstat, readFile, readdir, unlink } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
/**
 * The scene store (CONTRACT §2): one directory per conversation workspace,
 * holding scene documents, their meta sidecars, and `index.json`.
 *
 * Invariants implemented here:
 *  - `index.json` is the only revision source; `revision` strictly increases
 *    (`max(prev + 1, now)`), so a clock that jumps backwards cannot rewind it.
 *  - Every write is atomic: a unique `<file>.<pid>.<n>.tmp` then rename, and
 *    a failed rename removes the temporary file.
 *  - `index.json` read-modify-write cycles are serialized across processes by
 *    an exclusive lock file, so two hosts writing one root cannot lose an
 *    entry or hand out the same revision.
 *  - Scene paths are fenced: a slug is validated, the resolved path is
 *    prefix-checked against the root, and only a regular file (not a symlink)
 *    is served.
 *  - A scene larger than `maxSceneBytes` is refused on write and on read.
 *  - Every scene index entry carries a content fingerprint (size + mtime), so
 *    an external rewrite that keeps the element count is still a change.
 *  - `fs.watch` refreshes the index when files change outside the plugin; a
 *    watcher that cannot start degrades to poll-only, never throws.
 *  - `focus` (CONTRACT §2 auto-open handshake) is durable index state.
 */
/** True for an AbortSignal cancellation (name survives wrappers). */
function isAbortError(error) {
  return error?.name === 'AbortError' || error?.code === 'ABORT_ERR'
}

/**
 * One conversation workspace's scene directory.
 *
 * Construct it with an absolute root; call {@link SceneStore#start} once to
 * bring up the directory watch, and {@link SceneStore#close} on plugin
 * teardown.
 */
export class SceneStore {
  /**
   * @param {object} options
   * @param {string} options.root - absolute scene root (`<cwd>/<scenesDir>`).
   * @param {number} [options.maxSceneBytes]
   * @param {{ warn?: Function, info?: Function, debug?: Function }} [options.logger]
   * @param {() => number} [options.now] - injectable clock (tests).
   * @param {number} [options.debounceMs] - watcher debounce.
   * @param {number} [options.pollMs] - poll-only fallback interval (CONTRACT §2).
   * @param {boolean} [options.watch] - `false` disables the directory watch.
   */
  constructor(options) {
    const {
      root,
      maxSceneBytes = DEFAULT_MAX_SCENE_BYTES,
      logger,
      now = () => Date.now(),
      debounceMs = 100,
      pollMs,
      watch = true,
      lockWaitMs,
    } = options ?? {}
    if (typeof root !== 'string' || !isAbsolute(root)) {
      throw new StoreError('internal', 'the scene store root must be an absolute path', 500)
    }
    this.root = resolve(root)
    this.maxSceneBytes = Number.isFinite(maxSceneBytes) ? Math.trunc(maxSceneBytes) : DEFAULT_MAX_SCENE_BYTES
    this.logger = logger

    this.now = now
    this.queue = Promise.resolve()
    this.files = new SceneFiles(this.root, this.maxSceneBytes)
    this.history = new SceneHistory(this.files, logger)
    this.lock = new IndexLock(this.root, lockWaitMs)
    this.index = new SceneIndex(this.files, this.lock, now, logger)
    this.monitor = new SceneWatcher({
      root: this.root,
      watch,
      logger,
      debounceMs,
      pollMs,
      refresh: () => this.refreshFromDisk(),
      invalidate: () => {
        this.index.indexStamp = null
      },
    })
  }

  start() {
    return this.monitor.start()
  }
  close() {
    this.monitor.close()
    this.index.indexCache = null
    this.index.indexStamp = null
  }
  get watcher() {
    return this.monitor.watcher
  }
  get pollTimer() {
    return this.monitor.pollTimer
  }
  get heldLock() {
    return this.lock.heldLock
  }
  set heldLock(value) {
    this.lock.heldLock = value
  }
  assertLockOwned() {
    return this.lock.assertLockOwned()
  }
  sceneVersion(slug) {
    return this.files.sceneVersion(slug)
  }
  async restoreScene(slug, id, baseVersion) {
    if (baseVersion === undefined) throw new StoreError('bad-request', 'restore requires baseVersion')
    const snapshot = await this.history.read(slug, id)
    const result = await this.writeScene({ ...snapshot, tool: 'restore', source: 'history' }, { baseVersion })
    return { ...result, scene: snapshot.document }
  }
  /** Path of one scene document. */
  scenePath(slug) {
    return this.files.fencedPath(slug)
  }

  /**
   * Write one exported artifact next to the scenes (`<slug>.svg`). The atomic
   * write keeps a reader from seeing half a file.
   *
   * @param {string} rawSlug
   * @param {string} text
   * @returns {Promise<{ file: string, bytes: number }>}
   */
  async writeExport(rawSlug, text, options = {}) {
    const slug = this.files.requireSlug(rawSlug)
    if (typeof text !== 'string' || text === '') {
      throw new StoreError('bad-request', 'an export needs content')
    }
    // Embedded fonts are deterministic overhead the scene itself does not carry;
    // they must not turn a scene that fits into a `scene-too-large` refusal.
    const allowance = Number.isFinite(options.allowance) && options.allowance > 0 ? Math.trunc(options.allowance) : 0
    const limit = this.maxSceneBytes + allowance
    const size = Buffer.byteLength(text, 'utf8')
    if (size > limit) {
      throw new StoreError(
        'scene-too-large',
        `export "${slug}" would be ${size} bytes, above the ${limit}-byte limit`,
        413,
      )
    }
    await this.files.ensureRoot()
    const file = `${slug}.svg`
    await this.files.atomicWrite(this.files.fencedName(file), text)
    return { file, bytes: size }
  }

  /**
   * The revision projection (`/rev`): `{ revision, scenes, focus? }`.
   * Cheap on the hot path — an `index.json` stat validates the cached copy.
   */
  async snapshot() {
    const index = await this.index.loadIndex()
    return {
      revision: index.revision,
      scenes: index.scenes.map((entry) => ({ ...entry })),
      ...(index.focus === undefined ? {} : { focus: { ...index.focus } }),
    }
  }

  /**
   * Scenes that can actually be served, in index order.
   * @returns {Promise<{ revision: number, scenes: Array<{slug: string, file: string, name: string, sceneId: string | null, elements: number, updatedAt: number}> }>}
   */
  async listScenes() {
    let index = await this.index.loadIndex()
    if (index.scenes.length === 0 || this.index.indexDirty === true) {
      // A missing or corrupt index must not hide every scene forever: scan the
      // directory once, exactly like a watcher event would (P2-5).
      await this.refreshFromDisk()
      index = await this.index.loadIndex()
    }
    const scenes = []
    for (const entry of index.scenes) {
      try {
        const info = await lstat(this.files.sceneFilePath(entry.slug, entry.file))
        if (!info.isFile()) continue
      } catch {
        // The file vanished behind the index: the watcher (or the next read)
        // reconciles it; never advertise a scene that cannot be served.
        continue
      }
      scenes.push({ ...entry })
    }
    return { revision: index.revision, scenes }
  }

  /**
   * Read one scene document as the exact bytes on disk, with its ETag.
   *
   * @param {string} rawSlug
   * @returns {Promise<{ slug: string, bytes: Buffer, text: string, revision: number, etag: string, version: string }>}
   */
  async readScene(rawSlug) {
    const slug = this.files.requireSlug(rawSlug)
    const located = await this.files.locateScene(slug)
    const { info } = located
    if (info.size > this.maxSceneBytes) {
      throw new StoreError(
        'scene-too-large',
        `scene "${slug}" is ${info.size} bytes, above the ${this.maxSceneBytes}-byte limit`,
        413,
      )
    }
    let bytes
    let verified
    try {
      const read = await this.files.readVerified(located.path)
      bytes = read.bytes
      verified = read.info
      if (read.missing === true) throw new StoreError('no-scene', `no scene "${slug}"`)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      throw new StoreError('no-scene', `no scene "${slug}"`)
    }
    if (bytes.length > this.maxSceneBytes) {
      throw new StoreError(
        'scene-too-large',
        `scene "${slug}" is ${bytes.length} bytes, above the ${this.maxSceneBytes}-byte limit`,
        413,
      )
    }
    // The index is the only revision source, but an external write may land
    // between scans: adopt it before answering so the ETag moves with the
    // bytes instead of 304-ing a stale revision (P1-1).
    // Only a fingerprint that provably describes `bytes` may be adopted. When
    // the file will not hold still, the bytes still must not ride an unchanged
    // revision: bump, so a client caching this ETag cannot keep them forever.
    const revision =
      verified === undefined
        ? await this.adoptExternalChange(slug, located.file, undefined, bytes)
        : await this.adoptExternalChange(slug, located.file, verified, bytes)
    return {
      slug,
      file: located.file,
      bytes,
      text: bytes.toString('utf8'),
      revision,
      etag: sceneEtag(revision, slug),
      version: contentVersion(bytes),
    }
  }

  /**
   * Make the index agree with a scene file that was just read. A change the
   * watcher has not seen yet bumps the revision here, so `/scene` and `/rev`
   * cannot keep serving the old bytes under an unchanged ETag.
   *
   * An entry written before fingerprints existed is backfilled once without a
   * bump, because whether it changed is unknowable.
   *
   * @param {string} slug - an already validated slug.
   * @param {string} file - the actual scene file name the read used.
   * @param {import('node:fs').Stats | undefined} info - its stat.
   * @returns {Promise<number>} the revision this read must carry.
   */
  async adoptExternalChange(slug, file, info, bytes) {
    return this.mutate(() =>
      this.lock.withIndexLock(async () => {
        const index = await this.index.loadIndex(true)
        const position = index.scenes.findIndex((entry) => entry.slug === slug)
        const current = position === -1 ? undefined : index.scenes[position]
        const dirty = this.index.indexDirty === true

        if (info === undefined) {
          // The read raced a rewrite: advance the revision without claiming a
          // fingerprint, so these bytes never ride a stale revision.
          const revision = nextRevision(index.revision, this.now())
          await this.index.writeIndex({ ...index, revision })
          return revision
        }

        const fingerprint = fingerprintOf(info, bytes)
        const known = isFingerprint(current?.fingerprint)
        const drifted = known && !sameFingerprint(current.fingerprint, fingerprint)
        const moved = current !== undefined && current.file !== file
        let scenes = index.scenes
        let changed = false

        if (current === undefined || drifted || moved) {
          const refreshed = await this.index.describeFile(current, slug, file)
          if (fingerprint !== undefined) refreshed.fingerprint = fingerprint
          scenes =
            current === undefined
              ? [...index.scenes, refreshed]
              : index.scenes.map((entry, at) => (at === position ? refreshed : entry))
          changed = true
        } else if (!known && fingerprint !== undefined) {
          // Legacy entry: adopt a fingerprint once, without pretending the scene
          // changed.
          scenes = index.scenes.map((entry, at) => (at === position ? { ...entry, fingerprint } : entry))
        }

        if (index.scenes.length === 0) {
          // Reading one scene must not hide the others: when the index was
          // missing or unreadable, carry the directory's scenes over.
          const scanned = await this.index.scanIndexFromFiles()
          const present = new Set(scenes.map((entry) => entry.slug))
          scenes = [...scenes, ...scanned.scenes.filter((entry) => !present.has(entry.slug))]
          changed = true
        }

        if (!changed && !dirty) return index.revision
        // A scanned index (dirty) is not persisted yet; a changed one must be.
        const revision = changed || dirty ? nextRevision(index.revision, this.now()) : index.revision
        await this.index.writeIndex({ ...index, revision, scenes })
        return revision
      }),
    )
  }

  /**
   * Write one scene document and its meta sidecar atomically, then bump the
   * revision and record the scene in the index.
   *
   * @param {object} input
   * @param {string} [input.slug] - explicit or name-derived slug.
   * @param {string} [input.name] - display name.
   * @param {string | null} [input.sceneId]
   * @param {object} input.document - the Excalidraw scene document.
   * @param {string} [input.source]
   * @param {string} [input.tool]
   * @param {{signal?: AbortSignal, baseVersion?: string}} [options]
   * @returns {Promise<{slug: string, version: string, file: string, name: string, sceneId: string | null, elements: number, updatedAt: number, revision: number}>}
   */
  async writeScene(input, options = {}) {
    const { slug: rawSlug, name, sceneId = null, document, source = null, tool = null } = input ?? {}
    // The tool passes the signal inside the input; keep accepting the options
    // form too. Without this the cancellation path was never reached (round 18).
    const signal = options?.signal ?? input?.signal
    const parsed = parseSceneDocument(document)
    if (!parsed.document || parsed.document !== document) {
      throw new StoreError('bad-request', parsed.message ?? 'a scene document must be an object')
    }
    const slug = normalizeSlug(rawSlug, DEFAULT_SLUG)
    const requestedName = typeof name === 'string' && name.trim() !== '' ? name.trim() : slug
    const text = JSON.stringify(document)
    const size = Buffer.byteLength(text, 'utf8')
    if (size > this.maxSceneBytes) {
      throw new StoreError(
        'scene-too-large',
        `scene "${slug}" would be ${size} bytes, above the ${this.maxSceneBytes}-byte limit`,
        413,
      )
    }
    return this.mutate(async () => {
      signal?.throwIfAborted?.()
      await this.files.ensureRoot()
      const updatedAt = this.now()

      return this.lock.withIndexLock(async () => {
        signal?.throwIfAborted?.()
        const current = await this.files.checkVersion(slug, options.baseVersion)
        const previous = current?.path === this.files.fencedPath(slug)
        const index = await this.index.loadIndex(true)
        const old = current && index.scenes.find((entry) => entry.slug === slug)
        const displayName = tool === 'editor' && requestedName === slug ? (old?.name ?? requestedName) : requestedName
        const revision = nextRevision(index.revision, this.now())
        const previousMeta = await lstat(this.files.metaPath(slug))
          .then((info) => info.isFile())
          .catch(() => false)
        // Keep the bytes a cancelled refresh has to put back (bounded by the same
        // size limit as the scene itself).
        const previousText = previous ? current.bytes : null
        const previousMetaText =
          previousMeta && signal ? await readFile(this.files.metaPath(slug), 'utf8').catch(() => null) : null
        // Fencing: if our lock was stolen, do not write at all.
        await this.assertLockOwned()
        const snapshot = await this.history.capture(slug, current, old, revision, text)
        await this.assertLockOwned()
        await this.files.atomicWrite(this.files.fencedPath(slug), text)
        const meta = {
          slug,
          name: displayName,
          sceneId: tool === 'editor' ? (old?.sceneId ?? sceneId) : sceneId,
          source,
          tool,
          updatedAt,
        }
        await this.files.atomicWrite(this.files.metaPath(slug), `${JSON.stringify(meta, null, 2)}\n`)
        const scenes = index.scenes.filter((entry) => entry.slug !== slug)
        const entry = {
          slug,
          file: this.files.fileOf(slug),
          name: displayName,
          sceneId: meta.sceneId,
          elements: document.elements.length,
          updatedAt,
        }
        const written = await lstat(this.files.fencedPath(slug)).catch(() => null)
        const fingerprint = written === null ? undefined : fingerprintOf(written, text)
        if (fingerprint !== undefined) entry.fingerprint = fingerprint
        scenes.push(entry)
        try {
          signal?.throwIfAborted?.()
          await this.index.writeIndex({ ...index, revision, scenes })
        } catch (error) {
          if (isAbortError(error)) {
            // "Writes nothing": a *new* slug loses the files it just created, and
            // a refresh puts the previous bytes back instead of leaving a scene
            // the index never recorded (round 18).
            await this.history.discard(snapshot)
            if (!previous) await unlink(this.files.fencedPath(slug)).catch(() => {})
            else if (previousText !== null)
              await this.files.atomicWrite(this.files.fencedPath(slug), previousText).catch(() => {})
            if (!previousMeta) await unlink(this.files.metaPath(slug)).catch(() => {})
            else if (previousMetaText !== null)
              await this.files.atomicWrite(this.files.metaPath(slug), previousMetaText).catch(() => {})
          }
          throw error
        }
        await this.history.prune(snapshot)
        return {
          slug,
          version: fingerprint?.sha1 ?? contentVersion(text),
          file: this.files.fileOf(slug),
          name: displayName,
          sceneId: meta.sceneId,
          elements: document.elements.length,
          updatedAt,
          revision,
        }
      }, signal)
    })
  }

  /**
   * Delete one stored scene: its document, meta sidecar, exported SVG and its
   * index entry. The revision is bumped so every open client reloads or
   * re-lists; deleting the last scene leaves an empty index.
   *
   * @param {string} rawSlug
   * @param {{signal?: AbortSignal, baseVersion?: string}} [options]
   * @returns {Promise<{slug: string, revision: number, scenes: number}>}
   */
  async deleteScene(rawSlug, options = {}) {
    const slug = this.files.requireSlug(rawSlug)
    const signal = options.signal
    return this.mutate(() =>
      this.lock.withIndexLock(async () => {
        signal?.throwIfAborted?.()
        await this.files.ensureRoot()
        const index = await this.index.loadIndex(true)
        const entry = index.scenes.find((candidate) => candidate.slug === slug)
        // Every derivative this store can have written for the slug, so a deleted
        // scene cannot come back through an export file or a legacy name.
        const files = new Set([
          this.files.fencedPath(slug),
          this.files.fencedPath(slug, LEGACY_SCENE_SUFFIX),
          this.files.metaPath(slug),
          this.files.fencedPath(slug, '.svg'),
        ])
        if (entry !== undefined) files.add(this.files.sceneFilePath(slug, entry.file))
        const current = await this.files.checkVersion(slug, options.baseVersion)
        await this.assertLockOwned()
        const revision = nextRevision(index.revision, this.now())
        const snapshot = await this.history.capture(slug, current, entry, revision)
        await this.assertLockOwned()
        let removed = 0
        for (const file of files) {
          try {
            await unlink(file)
            removed += 1
          } catch (error) {
            if (error?.code !== 'ENOENT') throw error
          }
        }
        if (entry === undefined && removed === 0) {
          throw new StoreError('no-scene', `no scene "${slug}" is stored for this workspace`, 404)
        }
        const scenes = index.scenes.filter((candidate) => candidate.slug !== slug)
        await this.index.writeIndex({ ...index, revision, scenes })
        await this.history.prune(snapshot)
        return { slug, revision, scenes: scenes.length }
      }, signal),
    )
  }

  /**
   * Bump the revision without touching a scene (the `excalidraw_open`
   * handshake needs a fresh focus target).
   * @returns {Promise<number>} the new revision.
   */
  async bump(now = this.now(), options = {}) {
    return this.mutate(() =>
      this.lock.withIndexLock(async () => {
        const index = await this.index.loadIndex(true)
        const revision = nextRevision(index.revision, now)
        await this.index.writeIndex({ ...index, revision })
        return revision
      }, options.signal),
    )
  }

  /**
   * Record the auto-open focus pointer (CONTRACT §2). `at` defaults to the
   * current revision; the caller normally passes the revision it just wrote.
   *
   * @param {{ sessionId: string, at?: number }} input
   * @returns {Promise<{ revision: number, focus: { sessionId: string, at: number } }>}
   */
  async markFocus(input, options = {}) {
    const sessionId = input?.sessionId
    if (typeof sessionId !== 'string' || sessionId === '') {
      throw new StoreError('bad-request', 'the focus pointer needs a session id')
    }
    return this.mutate(() =>
      this.lock.withIndexLock(async () => {
        options.signal?.throwIfAborted?.()
        const index = await this.index.loadIndex(true)
        const at = Number.isFinite(input.at) ? Math.trunc(input.at) : index.revision
        const focus = { sessionId, at }
        await this.index.writeIndex({ ...index, focus })
        return { revision: index.revision, focus: { ...focus } }
      }, options.signal),
    )
  }

  /**
   * Reconcile `index.json` with the scene files on disk. Runs on watcher
   * events and on demand; a no-op (same revision) when nothing changed, so our
   * own writes cannot trigger a feedback bump.
   *
   * @returns {Promise<{ changed: boolean, revision: number }>}
   */
  async refreshFromDisk() {
    return this.mutate(() =>
      this.lock.withIndexLock(async () => {
        const index = await this.index.loadIndex(true)
        let names
        try {
          names = await readdir(this.root)
        } catch {
          return { changed: false, revision: index.revision }
        }
        // One entry per slug; the current extension wins when both names exist.
        const found = new Map()
        for (const name of names) {
          const slug = slugOfSceneFile(name)
          if (slug === undefined) continue
          const legacy = name.endsWith(LEGACY_SCENE_SUFFIX)
          const previous = found.get(slug)
          if (previous === undefined || (previous.legacy && !legacy)) found.set(slug, { file: name, legacy })
        }

        const next = []
        let changed = false
        let backfill = false
        const kept = new Set()
        for (const entry of index.scenes) {
          const actual = found.get(entry.slug)
          if (actual === undefined) {
            changed = true
            continue
          }
          kept.add(entry.slug)
          const refreshed = await this.index.describeFile(entry, entry.slug, actual.file)
          if (!isFingerprint(entry.fingerprint)) {
            // An index written before content fingerprints existed: record one
            // now (once) without a revision bump, so the next real change is
            // detected from this point on.
            backfill = true
          } else if (
            !sameFingerprint(entry.fingerprint, refreshed.fingerprint) ||
            refreshed.file !== entry.file ||
            refreshed.elements !== entry.elements ||
            refreshed.name !== entry.name ||
            refreshed.sceneId !== entry.sceneId
          ) {
            changed = true
          }
          next.push(refreshed)
        }
        for (const slug of [...found.keys()].filter((candidate) => !kept.has(candidate)).sort()) {
          next.push(await this.index.describeFile(undefined, slug, found.get(slug).file))
          changed = true
        }
        if (!changed && !backfill && this.index.indexDirty !== true) {
          return { changed: false, revision: index.revision }
        }
        if (next.length === 0) {
          if (index.scenes.length === 0) {
            // Nothing on disk and nothing recorded: no index write, no revision.
            this.index.indexDirty = false
            return { changed: false, revision: index.revision }
          }
          // Every scene disappeared externally: prune the index and bump, or
          // `/rev` keeps advertising scenes that `/scenes` no longer has.
          const revision = nextRevision(index.revision, this.now())
          await this.index.writeIndex({ ...index, revision, scenes: [], focus: null })
          return { changed: true, revision }
        }
        if (!changed) {
          // A scanned index (or a legacy one) must reach the disk, and the
          // revision it carries is not trustworthy: take it from the clock.
          const revision = this.index.indexDirty === true ? nextRevision(index.revision, this.now()) : index.revision
          await this.index.writeIndex({ ...index, revision, scenes: next })
          return { changed: this.index.indexDirty === true, revision }
        }

        const revision = nextRevision(index.revision, this.now())
        await this.index.writeIndex({ ...index, revision, scenes: next })
        return { changed: true, revision }
      }),
    )
  }

  /** Serialize every mutation, so index read-modify-write cycles never race. */
  mutate(work) {
    const result = this.queue.then(work)
    this.queue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}
/**
 * Create a scene store.
 * @param {ConstructorParameters<typeof SceneStore>[0]} options
 * @returns {SceneStore}
 */
export function createStore(options) {
  return new SceneStore(options)
}
