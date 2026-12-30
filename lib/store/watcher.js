import { SCENE_SUFFIX, LEGACY_SCENE_SUFFIX, META_SUFFIX, INDEX_FILE, messageOf } from './model.js'

import { mkdir } from 'node:fs/promises'
import { watch as watchDirectory } from 'node:fs'
/** Low-frequency scan used when the directory watch is unavailable. */
const DEFAULT_POLL_MS = 5000

export class SceneWatcher {
  constructor({ root, logger, watch, pollMs, debounceMs, refresh, invalidate }) {
    this.refreshFromDisk = refresh
    this.invalidate = invalidate
    this.root = root
    this.logger = logger
    this.debounceMs = debounceMs
    this.pollMs = Number.isFinite(pollMs) && pollMs > 0 ? Math.trunc(pollMs) : DEFAULT_POLL_MS
    this.watchEnabled = watch !== false
    this.watcher = null
    this.watchTimer = null
    this.pollTimer = null
    this.closed = false
  }

  /**
   * Start the directory watch. Failures are logged and left as poll-only
   * (CONTRACT §2: "Watcher failures must degrade to poll only, never crash").
   */
  async start() {
    if (!this.watchEnabled || this.closed) return
    try {
      await mkdir(this.root, { recursive: true })
    } catch (error) {
      this.log('warn', `cannot create the scene directory ${this.root}: ${messageOf(error)}; falling back to polling`)
      this.startPolling()
      return
    }
    if (this.closed) return
    try {
      this.watcher = watchDirectory(this.root, { persistent: false })
      this.watcher.on('error', (error) => {
        this.log('warn', `scene directory watch failed (${messageOf(error)}); falling back to polling`)
        try {
          this.watcher?.close?.()
        } catch {
          // Nothing left to close.
        }
        this.watcher = null
        this.startPolling()
      })
      this.watcher.on('change', (_event, filename) => this.scheduleRefresh(filename))
    } catch (error) {
      this.log('warn', `scene directory watch could not start (${messageOf(error)}); falling back to polling`)
      this.watcher = null
      this.startPolling()
    }
  }

  /**
   * Start the low-frequency `refreshFromDisk` scan that CONTRACT §2 promises
   * when `fs.watch` is unavailable. Idempotent and unreferenced, so it never
   * keeps the process alive.
   */
  startPolling() {
    if (!this.watchEnabled || this.closed || this.pollTimer !== null) return
    this.pollTimer = setInterval(() => {
      this.refreshFromDisk().catch((error) => {
        this.log('warn', `scene poll refresh failed: ${messageOf(error)}`)
      })
    }, this.pollMs)
    this.pollTimer.unref?.()
  }

  /** Stop the watcher and drop the index cache. */
  close() {
    this.closed = true
    if (this.watchTimer !== null) {
      clearTimeout(this.watchTimer)
      this.watchTimer = null
    }
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    try {
      this.watcher?.close?.()
    } catch {
      // Already closed.
    }
    this.watcher = null
  }
  scheduleRefresh(filename) {
    if (this.closed) return
    if (filename === INDEX_FILE) {
      // Someone else rewrote the index: drop the cache so the next read (and
      // the `/rev` hot path) picks it up.
      this.invalidate()
      return
    }
    if (
      typeof filename === 'string' &&
      !filename.endsWith(SCENE_SUFFIX) &&
      !filename.endsWith(LEGACY_SCENE_SUFFIX) &&
      !filename.endsWith(META_SUFFIX)
    )
      return
    if (this.watchTimer !== null) return
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null
      this.refreshFromDisk().catch((error) => {
        this.log('warn', `scene watch refresh failed: ${messageOf(error)}`)
      })
    }, this.debounceMs)
    this.watchTimer.unref?.()
  }

  log(level, message) {
    const write = this.logger?.[level]
    if (typeof write !== 'function') return
    try {
      write.call(this.logger, message)
    } catch {
      // A broken logger must never break the store.
    }
  }
}
