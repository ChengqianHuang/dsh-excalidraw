import { LOCK_FILE, StoreError } from './model.js'

import { randomUUID } from 'node:crypto'
import { mkdir, lstat, open, readFile, rmdir, unlink, utimes } from 'node:fs/promises'
import { join } from 'node:path'
/** A lock file older than this belongs to a writer that died: take it over.
 *  Comfortably above {@link LOCK_HEARTBEAT_MS} so a slow writer is not stolen. */
const LOCK_STALE_MS = 6000
/** While the lock is held its mtime is refreshed, so liveness outranks age. */
const LOCK_HEARTBEAT_MS = 500
/** How long to wait between lock attempts. */
const LOCK_RETRY_MS = 10
/** How long to wait for another writer before answering an internal error. */
const LOCK_WAIT_MS = 10_000

export class IndexLock {
  constructor(root, waitMs = LOCK_WAIT_MS) {
    this.root = root
    this.lockWaitMs = Number.isFinite(waitMs) && waitMs > 0 ? Math.trunc(waitMs) : LOCK_WAIT_MS
    this.heldLock = null
  }
  /**
   * Serialize one `index.json` read-modify-write cycle across every process
   * that writes this root (P1-2). The lock is an exclusive-create file; a lock
   * older than {@link LOCK_STALE_MS} belongs to a writer that died and is taken
   * over, so a crash cannot wedge the store forever.
   *
   * @template T
   * @param {() => Promise<T>} work
   * @returns {Promise<T>}
   */
  /**
   * Take the index lock, run `work`, release. Every retry goes through `retry()`
   * so a lock path that cannot be cleared (a non-empty directory, an immutable
   * file) fails after LOCK_WAIT_MS instead of spinning the event loop forever.
   */
  async withIndexLock(work, signal) {
    const lockPath = join(this.root, LOCK_FILE)
    await mkdir(this.root, { recursive: true })
    const token = `${process.pid}-${randomUUID()}`
    const deadline = Date.now() + this.lockWaitMs

    const retry = async () => {
      signal?.throwIfAborted?.()
      if (Date.now() > deadline) {
        throw new StoreError('internal', 'the scene index is locked by another writer', 500)
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, LOCK_RETRY_MS))
    }

    /** Best-effort removal of a pathological node at the lock path. */
    const clearOdd = async (path) => {
      const odd = await lstat(path).catch(() => null)
      if (odd === null) return false
      if (odd.isSymbolicLink()) {
        await unlink(path).catch(() => {})
        return true
      }
      if (odd.isDirectory()) {
        await rmdir(path).catch(() => {})
        return true
      }
      return false
    }

    this.heldLock = { path: lockPath, token }
    let handle = null
    while (handle === null) {
      signal?.throwIfAborted?.()
      try {
        handle = await open(lockPath, 'wx')
        await handle.writeFile(token)
        break
      } catch (error) {
        if (error?.code !== 'EEXIST') {
          // A directory, a dangling symlink or an unreadable node at the lock
          // path: clear it and retry, bounded by the same deadline.
          if (await clearOdd(lockPath)) {
            await retry()
            continue
          }
        }
        if (await clearOdd(lockPath)) {
          await retry()
          continue
        }
        const info = await lstat(lockPath).catch(() => null)
        if (info !== null && info.isFile() && Date.now() - info.mtimeMs > LOCK_STALE_MS) {
          // Takeovers are serialized by a second lock file, and the path is
          // re-checked while it is held: no stealer can move a lock that a live
          // writer re-acquired between the stat and the removal.
          const stealPath = `${lockPath}.steal`
          let steal = null
          try {
            steal = await open(stealPath, 'wx')
          } catch (stealError) {
            if (stealError?.code !== 'EEXIST') {
              await clearOdd(stealPath)
            } else {
              // A stealer that died mid-takeover left `.steal` behind; without
              // this, a stale lock could never be taken over again (round 16).
              const stale = await lstat(stealPath).catch(() => null)
              if (stale !== null && Date.now() - stale.mtimeMs > LOCK_STALE_MS) {
                await unlink(stealPath).catch(() => {})
              }
            }
          }
          if (steal === null) {
            await retry()
            continue
          }
          try {
            const again = await lstat(lockPath).catch(() => null)
            if (again !== null && again.isFile() && Date.now() - again.mtimeMs > LOCK_STALE_MS) {
              await unlink(lockPath).catch(() => {})
            }
          } finally {
            try {
              await steal.close()
            } catch {
              // Already closed.
            }
            await unlink(stealPath).catch(() => {})
          }
          await retry()
          continue
        }
        await retry()
      }
    }
    // A writer that is slow rather than dead must not be mistaken for stale.
    const heartbeat = setInterval(() => {
      const now = new Date()
      utimes(lockPath, now, now).catch(() => {})
    }, LOCK_HEARTBEAT_MS)
    heartbeat.unref?.()
    try {
      signal?.throwIfAborted?.()
      return await work()
    } finally {
      this.heldLock = null
      clearInterval(heartbeat)
      try {
        await handle.close()
      } catch {
        // Already closed.
      }
      // Release only a lock this call still owns.
      const owner = await readFile(lockPath, 'utf8').catch(() => null)
      if (owner === token) await unlink(lockPath).catch(() => {})
    }
  }

  /**
   * The lock we believed we held may have been deleted or replaced: confirm the
   * token is still ours before committing an index write (round 16). Without
   * this a second writer could RMW concurrently and drop entries.
   */
  async assertLockOwned() {
    const held = this.heldLock
    if (held === undefined || held === null) {
      throw new StoreError('internal', 'the scene index lock is no longer held', 500)
    }
    const owner = await readFile(held.path, 'utf8').catch(() => null)
    if (owner !== held.token) {
      throw new StoreError('internal', 'the scene index lock was taken over by another writer', 500)
    }
  }
}
