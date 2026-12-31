import { repairDiagram } from '../core/diagram.mjs'
import { slugify, DEFAULT_SLUG, newSceneDocument, editorDocument } from '../core/scene.mjs'
import { startPolling } from '../shared/polling.mjs'

function emptyDocument(slug) {
  return { elements: [], appState: {}, files: {}, slug, baseVersion: 'missing' }
}

/** A single DSH session. No React lifecycle or DOM dependency. */
export function createSceneController({ initialSlug, sessionId, library, t, transport }) {
  const { getJson, postJson } = transport
  const apiRef = { current: null }
  const listeners = new Set()
  let view = {
    mount: 0,
    body: null,
    slug: initialSlug,
    scenes: [],
    status: 'idle',
    problem: '',
    conflict: false,
    busy: false,
  }
  const state = {
    slug: initialSlug,
    revision: 0,
    baseVersion: 'missing',
    saved: null,
    observed: null,
    dirty: false,
    saving: null,
    timer: null,
    ready: false,
    disposed: false,
    deleting: false,
    generation: 0,
    listRequest: 0,
    afterDelete: false,
    pollFailed: false,
  }

  function publish(patch) {
    view = { ...view, ...patch }
    for (const listener of listeners) listener()
  }

  function start() {
    const generation = ++state.generation
    state.disposed = false
    initialDocument()
      .then(({ next, revision }) => {
        if (generation !== state.generation) return
        state.revision = revision
        selectDocument(next)
      })
      .catch((error) => {
        if (generation === state.generation) fail('load.failed', error)
      })
    const stopPolling = startPolling(poll)
    return () => {
      stopPolling()
      state.generation++
      state.disposed = true
      cancelTimer()
      if (state.dirty) void flush()
    }
  }

  function versionOf(elements) {
    // A replacement or reorder can leave the sum of versions unchanged.
    const version = library?.getSceneVersion?.(elements)
    if (!Number.isFinite(version)) return JSON.stringify(elements)
    return `${version}:${library.hashElementsVersion?.(elements) ?? 0}`
  }

  function fail(key, error) {
    publish({
      status: key === 'save.failed' ? 'failed' : 'error',
      problem: `${t(key)}: ${error instanceof Error ? error.message : String(error)}`,
    })
  }

  function cancelTimer() {
    if (state.timer !== null) clearTimeout(state.timer)
    state.timer = null
  }

  function pauseForConflict() {
    cancelTimer()
    publish({ conflict: true })
  }

  async function loadScene(slug) {
    let baseVersion
    const raw = await getJson('/scene', { session: sessionId, slug }, (response) => {
      baseVersion = response.headers.get('x-scene-version')
    })
    return editorDocument(slug, baseVersion, raw)
  }

  async function listScenes() {
    const id = ++state.listRequest
    const listed = await getJson('/scenes', { session: sessionId })
    if (!Array.isArray(listed?.items)) throw new Error('Invalid scene list')
    if (id === state.listRequest && !state.disposed) publish({ scenes: listed.items })
    // A list response says nothing about which bytes reached the editor.
    return listed
  }

  function refreshList() {
    listScenes().catch(() => {}) // A successful save remains successful.
  }

  function selectDocument(next, update = false) {
    cancelTimer()
    state.generation++
    const version = versionOf(next.elements)
    if (update && apiRef.current) {
      state.applying = true
      try {
        const files = Object.values(next.files)
        if (files.length) apiRef.current.addFiles?.(files)
        apiRef.current.updateScene({ elements: next.elements, captureUpdate: 'NEVER' })
      } finally {
        state.applying = false
      }
    }
    Object.assign(state, {
      slug: next.slug,
      baseVersion: next.baseVersion,
      ready: true,
      afterDelete: false,
      saved: version,
      observed: version,
      dirty: false,
      pollFailed: false,
    })
    publish({
      mount: update ? view.mount : view.mount + 1,
      body: next,
      slug: next.slug,
      conflict: false,
      problem: '',
      status: 'saved',
    })
  }

  async function initialDocument() {
    const listed = await listScenes().catch(() => null)
    try {
      const next = await loadScene(initialSlug)
      return { next, revision: listed?.revision ?? 0 }
    } catch (error) {
      if (error.code !== 'no-scene' || !listed || listed.items.some((item) => item.slug === initialSlug)) throw error
      return { next: emptyDocument(initialSlug), revision: listed.revision }
    }
  }

  async function writeDocument(slug, name, scene, baseVersion) {
    const written = await postJson('/save', {
      session: sessionId,
      slug,
      name,
      source: 'editor',
      baseVersion,
      scene,
    })
    if (
      written?.ok !== true ||
      typeof written.version !== 'string' ||
      !written.version ||
      !Number.isFinite(written.revision) ||
      (written.slug !== undefined && written.slug !== slug)
    ) {
      throw new Error('Invalid save response')
    }
    return written
  }

  async function saveOnce() {
    const api = apiRef.current
    if (!api || !library) return false
    try {
      const elements = api.getSceneElements()
      const version = versionOf(elements)
      if (version !== state.saved) {
        publish({ status: 'saving' })
        const scene = JSON.parse(library.serializeAsJSON(elements, api.getAppState(), api.getFiles(), 'local'))
        const written = await writeDocument(state.slug, state.slug, scene, state.baseVersion)
        state.saved = version
        state.baseVersion = written.version
        state.revision = written.revision
        if (!state.disposed) refreshList()
      }
      // A stroke (including undo) may have arrived during the request.
      state.dirty = versionOf(api.getSceneElements()) !== state.saved
      publish({ status: state.dirty ? 'dirty' : 'saved' })
      publish({ problem: '' })
      return true
    } catch (error) {
      if (error.code === 'conflict') pauseForConflict()
      fail('save.failed', error)
      return false
    }
  }

  // Every caller awaits the same write. Drain subsequent edits before a
  // navigation can replace the API or change the target slug.
  async function flush() {
    cancelTimer()
    while (state.dirty || state.saving) {
      if (view.conflict) return false
      state.saving ??= saveOnce().finally(() => {
        state.saving = null
      })
      if (!(await state.saving)) return false
      cancelTimer()
    }
    return true
  }

  function onChange(elements, slug = state.slug) {
    if (state.applying || state.disposed || state.deleting || state.afterDelete) return
    if (slug !== state.slug) return
    const version = versionOf(apiRef.current?.getSceneElements() ?? elements)
    if (version === state.observed) return
    state.observed = version
    state.generation++
    state.dirty = true
    if (view.conflict) return
    publish({ status: 'dirty' })
    cancelTimer()
    state.timer = setTimeout(flush, 700)
  }

  // Serialize toolbar actions. The canvas is inert while an action runs.
  // A late change from the editor must still invalidate a pending load.
  async function transition(action, kind = 'load') {
    const reload = kind === 'reload'
    if (view.busy || state.disposed || (!state.ready && !reload)) return false
    state.generation++
    publish({ busy: true })
    try {
      if (!reload && !(await flush())) return false
      if (reload && state.saving && !(await state.saving)) return false
      if (state.disposed) return false
      const generation = state.generation
      const next = await action()
      if (state.disposed || generation !== state.generation) return false
      selectDocument(next, reload && !state.afterDelete && next.slug === state.slug)
      return true
    } catch (error) {
      if (error.code === 'conflict' && (kind === 'delete' || kind === 'restore')) pauseForConflict()
      if (kind === 'recover' && error.code === 'conflict') refreshList()
      const key =
        kind === 'restore' || kind === 'recover'
          ? 'history.failed'
          : kind === 'delete' && !state.afterDelete
            ? 'delete.failed'
            : kind === 'create'
              ? 'save.failed'
              : 'load.failed'
      fail(key, error)
      return false
    } finally {
      publish({ busy: false })
    }
  }

  // This is one native undoable edit. Reuse the ordinary onChange/save path
  // so the same conflict checks apply even if another save is in flight.
  function tidyDiagram(measure) {
    const api = apiRef.current
    if (!api || !state.ready || state.disposed || view.busy || view.conflict) return false
    try {
      const current = api.getSceneElementsIncludingDeleted?.() ?? api.getSceneElements()
      const repaired = repairDiagram(current, measure)
      if (!repaired.some((el, i) => el !== current[i])) return false
      const elements = repaired.map((el, i) => (el === current[i] ? el : library.newElementWith(current[i], el)))
      api.updateScene({ elements, captureUpdate: 'IMMEDIATELY' })
      onChange(elements)
      return true
    } catch (error) {
      fail('tidy.failed', error)
      return false
    }
  }

  function switchTo(next) {
    if (next === state.slug) return
    return transition(() => loadScene(next))
  }

  function createScene(draft) {
    const name = draft.trim()
    if (!name) return false
    return transition(async () => {
      const slug = slugify(name, 'diagram')
      const written = await writeDocument(slug, name, newSceneDocument(), 'missing')
      refreshList()
      return { ...emptyDocument(written.slug ?? slug), baseVersion: written.version }
    }, 'create')
  }

  async function remainingDocument() {
    const { items } = await listScenes()
    return items.length ? loadScene(items[0].slug) : emptyDocument(DEFAULT_SLUG)
  }

  function removeScene() {
    return transition(async () => {
      state.deleting = true
      try {
        const removed = await postJson('/delete', {
          session: sessionId,
          slug: state.slug,
          baseVersion: state.baseVersion,
        })
        if (removed?.ok !== true) throw new Error('Invalid delete response')
      } finally {
        state.deleting = false
      }
      // Once deleted, a failed list/read must never re-enable the old API.
      state.afterDelete = true
      state.ready = false
      cancelTimer()
      state.dirty = false
      apiRef.current = null
      publish({ body: null })
      return remainingDocument()
    }, 'delete')
  }

  function restoreScene({ slug, id }) {
    if (view.conflict) return false
    return transition(
      async () => {
        const baseVersion = slug === state.slug ? state.baseVersion : 'missing'
        const restored = await postJson('/restore', { session: sessionId, slug, id, baseVersion })
        if (restored?.ok !== true || restored.slug !== slug || !Number.isFinite(restored.revision))
          throw new Error('Invalid restore response')
        const next = editorDocument(slug, restored.version, restored.scene)
        refreshList()
        return next
      },
      slug === state.slug ? 'restore' : 'recover',
    )
  }

  function onReload() {
    return transition(async () => {
      if (state.afterDelete) return remainingDocument()
      if (!state.ready) return (await initialDocument()).next
      try {
        return await loadScene(state.slug)
      } catch (error) {
        if (error.code === 'no-scene' && view.conflict) return remainingDocument()
        throw error
      }
    }, 'reload')
  }

  async function poll({ stopped, setDelay }) {
    const generation = state.generation
    const stale = () => stopped() || generation !== state.generation || view.busy || !state.ready
    try {
      if (stale() || view.conflict) return
      const snapshot = await getJson('/rev', { session: sessionId })
      setDelay(snapshot.pollMs)
      const revision = snapshot.revision
      if (stale() || !Number.isFinite(revision) || revision === state.revision || state.dirty || state.saving) return
      let next
      try {
        next = await loadScene(state.slug)
      } catch (error) {
        if (error.code !== 'no-scene' || state.baseVersion !== 'missing') throw error
      }
      if (stale() || state.dirty || state.saving) return
      if (next && next.baseVersion !== state.baseVersion) selectDocument(next, true)
      else if (state.pollFailed) {
        state.pollFailed = false
        publish({ problem: '' })
        publish({ status: 'saved' })
      }
      state.revision = revision
      refreshList()
    } catch (error) {
      if (!stale() && !state.dirty) {
        state.pollFailed = true
        if (error.code === 'no-scene') pauseForConflict()
        fail('load.failed', error)
      }
    }
  }

  return {
    getSnapshot: () => view,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    start,
    apiRef,
    flush,
    onChange,
    switchTo,
    tidyDiagram,
    createScene,
    removeScene,
    restoreScene,
    onReload,
  }
}
