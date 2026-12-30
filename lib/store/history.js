import { lstat, mkdir, readFile, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { contentVersion, StoreError } from './model.js'
import { parseSceneDocument } from '../../src/core/scene.mjs'

const FILE = /^([a-z0-9][a-z0-9-]{0,63})\.(\d{1,16})\.([a-f0-9]{40})\.json$/
const LIMIT = 30
const BUDGET = 64 * 1024 * 1024
const META_LIMIT = 16384

// Workspace-local snapshots. No second mutable index or background timer.
// The owning SceneStore holds the workspace lock while capturing and pruning.
export class SceneHistory {
  constructor(files, logger) {
    this.files = files
    this.dir = files.fencedName('.history')
    this.logger = logger
  }

  async directory(create = false) {
    if (create) {
      await mkdir(this.dir, { mode: 0o700 }).catch((error) => {
        if (error.code !== 'EEXIST') throw error
      })
    }
    try {
      if (!(await lstat(this.dir)).isDirectory()) throw new StoreError('internal', 'unsafe history directory', 500)
      return true
    } catch (error) {
      if (error.code === 'ENOENT' && !create) return false
      throw error
    }
  }

  async list() {
    if (!(await this.directory())) return []
    const items = []
    for (const file of await readdir(this.dir, { withFileTypes: true })) {
      const match = FILE.exec(file.name)
      if (!match || !file.isFile()) continue
      items.push({ id: file.name, slug: match[1], at: Number(match[2]) })
    }
    return items.sort((a, b) => b.at - a.at)
  }

  async read(slug, id) {
    this.files.requireSlug(slug)
    const match = typeof id === 'string' && FILE.exec(id)
    if (!match || match[1] !== slug) throw new StoreError('bad-request', 'invalid history id')
    if (await this.directory()) {
      const path = join(this.dir, id)
      try {
        const info = await lstat(path)
        if (!info.isFile() || info.size > this.files.maxSceneBytes + META_LIMIT)
          throw new StoreError('bad-request', 'invalid history file')
        const bytes = await readFile(path)
        if (contentVersion(bytes) !== match[3]) throw new StoreError('bad-request', 'damaged history file')
        let record
        try {
          record = JSON.parse(bytes.toString('utf8'))
        } catch {
          throw new StoreError('bad-request', 'invalid history JSON')
        }
        const { document } = parseSceneDocument(record?.document, { allowArray: true })
        if (!document || record.slug !== slug) throw new StoreError('bad-request', 'invalid history document')
        return { slug, name: record.name, sceneId: record.sceneId, document }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
    throw new StoreError('no-scene', 'history version no longer available', 404)
  }

  async capture(slug, previous, entry, revision, nextText) {
    if (!previous || (nextText !== undefined && previous.bytes.equals(Buffer.from(nextText)))) return
    await this.directory(true)
    const metadata = { slug, name: entry?.name ?? slug, sceneId: entry?.sceneId ?? null }
    const keepMeta = Buffer.byteLength(JSON.stringify(metadata)) < META_LIMIT - 32
    // Keep even a malformed file recoverable on disk. Never splice untrusted
    // JSON into the snapshot envelope. Valid documents retain unknown fields.
    let data
    try {
      data = { document: JSON.parse(previous.bytes.toString('utf8')) }
    } catch {
      data = { raw: previous.bytes.toString('utf8') }
    }
    const text = JSON.stringify({ ...(keepMeta ? metadata : { slug }), ...data })
    const id = slug + '.' + revision + '.' + contentVersion(text) + '.json'
    await this.files.atomicWrite(join(this.dir, id), text)
    return id
  }

  async discard(id) {
    if (id) await unlink(join(this.dir, id)).catch(() => {})
  }

  async prune(id) {
    if (!id) return
    try {
      let bytes = 0
      const items = await this.list()
      for (const [i, item] of items.entries()) {
        const path = join(this.dir, item.id)
        bytes += (await lstat(path)).size
        if (i >= LIMIT || (i > 0 && bytes > BUDGET)) await unlink(path)
      }
    } catch (error) {
      // The current scene has already committed. Retrying that save would conflict.
      this.logger?.warn?.('dsh-excalidraw: history cleanup failed (' + error.code + ')')
    }
  }
}
