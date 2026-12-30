import { createStore } from '../store.js'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createSessionResolver, sceneRootOf } from '../session.js'
/** Bound of the per-workspace store cache (closed LRU-style on overflow). */
const MAX_STORES = 32

export function createWorkspaces(ctx, resolved) {
  const logger = ctx.logger
  // One store per workspace scene directory, created on first use and closed
  // on teardown (or when the cache overflows).
  const stores = new Map()
  const storeFor = (cwd) => {
    const root = sceneRootOf(cwd, resolved.scenesDir)
    const cached = stores.get(root)
    if (cached !== undefined) {
      // Touch: re-insert so eviction is least-recently-used.
      stores.delete(root)
      stores.set(root, cached)
      return cached
    }
    if (stores.size >= MAX_STORES) {
      const oldest = stores.keys().next()
      if (oldest.done !== true) {
        try {
          stores.get(oldest.value)?.close?.()
        } catch {
          // Already closed.
        }
        stores.delete(oldest.value)
      }
    }
    const store = createStore({ root, maxSceneBytes: resolved.maxSceneBytes, logger })
    stores.set(root, store)
    store.start().catch((error) => {
      logger?.warn?.(
        `dsh-excalidraw: the scene directory watch could not start: ${error instanceof Error ? error.message : String(error)}`,
      )
    })
    return store
  }

  /**
   * Best-effort cwd of a session that is no longer live: DSH persists the
   * workspace table (sessionIds -> path) under `$DSH_HOME/storages`. Read-only,
   * cached briefly, and never fatal — a miss just means "no cwd".
   */
  let persistedCache = { at: 0, byId: new Map() }
  async function persistedCwd(sessionId) {
    const now = Date.now()
    if (now - persistedCache.at > 5000) {
      const byId = new Map()
      try {
        const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
        const file = join(home, 'storages', 'workspace.json')
        const table = JSON.parse(await readFile(file, 'utf8'))
        const workspaces = table?.tables?.workspaces ?? {}
        for (const workspace of Object.values(workspaces)) {
          const path = workspace?.path
          if (typeof path !== 'string' || path === '') continue
          for (const id of Array.isArray(workspace?.sessionIds) ? workspace.sessionIds : []) {
            if (typeof id === 'string' && id !== '') byId.set(id, path)
          }
        }
      } catch {
        /* no persisted workspace table: nothing to fall back to */
      }
      persistedCache = { at: now, byId }
    }
    return persistedCache.byId.get(sessionId)
  }

  const sessionResolver = createSessionResolver({
    persistedCwd,
    getSession: (sessionId) => ctx.sessions.get(sessionId),
    getWorkingDirectory: () => ctx.get('workingDirectory'),
    // The real host exposes `sessions.list()` returning `Session[]`; an older
    // snapshot shape exposed `{ byId }`. Both are supported (P2-2).
    listSessions: () => {
      const list = ctx.sessions?.list
      if (typeof list === 'function') return list.call(ctx.sessions)
      return list?.getSnapshot?.()
    },
  })

  // ── Teardown ───────────────────────────────────────────────────────────
  ctx.effect(
    () => () => {
      for (const store of stores.values()) {
        try {
          store.close()
        } catch {
          // Nothing left to release.
        }
      }
      stores.clear()
    },
    'dsh-excalidraw: scene stores',
  )

  return {
    storeFor,
    resolveSession: sessionResolver.resolve,
    listFocuses: async () => {
      const found = []
      for (const store of stores.values()) {
        try {
          const snapshot = await store.snapshot()
          if (snapshot?.focus !== undefined && snapshot.focus !== null) found.push(snapshot.focus)
        } catch {
          // A store that cannot answer simply contributes nothing.
        }
      }
      return found
    },
  }
}
