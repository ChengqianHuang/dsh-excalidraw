/** One scene per mounted editor tab. React and the transport belong to the host. */
function slugify(name, fallback) {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return ascii !== '' ? ascii : fallback
}

function emptyDocument(slug) {
  return { elements: [], appState: {}, files: {}, slug, baseVersion: 'missing' }
}

export function createUseEditorScene(React, { getJson, postJson }) {
  const { useEffect, useRef, useState } = React

  // EditorBody is keyed by session. Each instance owns its timers, requests
  // and editor API, including any last save still draining after unmount.
  return function useEditorScene({ initialSlug, sessionId, library, t }) {
    const [body, setBody] = useState(null)
    const [scenes, setScenes] = useState([])
    const [status, setStatus] = useState('idle')
    const [problem, setProblem] = useState('')
    const [conflict, setConflict] = useState(false)
    const [busy, setBusy] = useState(false)
    const apiRef = useRef(null)
    const state = useRef({
      slug: initialSlug, revision: 0, baseVersion: 'missing',
      saved: null, observed: null, dirty: false, saving: null, timer: null,
      busy: false, conflict: false, ready: false, disposed: false, deleting: false,
      generation: 0, listRequest: 0, afterDelete: false, pollFailed: false,
    }).current

    function versionOf(elements) {
      // A replacement or reorder can leave the sum of versions unchanged.
      const version = library?.getSceneVersion?.(elements)
      if (!Number.isFinite(version)) return JSON.stringify(elements)
      return `${version}:${library.hashElementsVersion?.(elements) ?? 0}`
    }

    function fail(key, error) {
      setStatus(key === 'save.failed' ? 'failed' : 'error')
      setProblem(`${t(key)}: ${error instanceof Error ? error.message : String(error)}`)
    }

    function cancelTimer() {
      if (state.timer !== null) clearTimeout(state.timer)
      state.timer = null
    }

    function pauseForConflict() {
      cancelTimer()
      state.conflict = true
      setConflict(true)
    }

    async function loadScene(slug) {
      let baseVersion
      const raw = await getJson('/scene', { session: sessionId, slug }, (response) => {
        baseVersion = response.headers.get('x-scene-version')
      })
      const document = Array.isArray(raw) ? { elements: raw } : raw
      if (!Array.isArray(document?.elements)) throw new Error('Invalid Excalidraw document')
      if (!baseVersion) throw new Error('Missing scene version')
      return {
        slug, baseVersion, elements: document.elements,
        appState: document.appState ?? {}, files: document.files ?? {},
      }
    }

    async function listScenes() {
      const id = ++state.listRequest
      const listed = await getJson('/scenes', { session: sessionId })
      if (!Array.isArray(listed?.items)) throw new Error('Invalid scene list')
      if (id === state.listRequest && !state.disposed) setScenes(listed.items)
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
        slug: next.slug, baseVersion: next.baseVersion, ready: true, afterDelete: false,
        saved: version, observed: version, dirty: false, conflict: false, pollFailed: false,
      })
      setBody(next)
      setConflict(false)
      setProblem('')
      setStatus('saved')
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

    useEffect(() => {
      let stopped = false
      state.disposed = false
      initialDocument().then(({ next, revision }) => {
        if (stopped) return
        state.revision = revision
        selectDocument(next)
      }).catch((error) => {
        if (!stopped) fail('load.failed', error)
      })
      return () => {
        stopped = true
        state.disposed = true
        cancelTimer()
        if (state.dirty) flush()
      }
    }, [])

    useEffect(() => {
      if (body === null || sessionId === undefined) return
      postJson('/active', { session: sessionId, slug: body.slug, name: body.slug }).catch(() => {})
    }, [body?.slug, sessionId])

    async function writeDocument(slug, name, scene, baseVersion) {
      const written = await postJson('/save', {
        session: sessionId, slug, name, source: 'editor', baseVersion, scene,
      })
      if (written?.ok !== true || typeof written.version !== 'string' || !written.version || !Number.isFinite(written.revision)
        || (written.slug !== undefined && written.slug !== slug)) {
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
          setStatus('saving')
          const scene = JSON.parse(library.serializeAsJSON(elements, api.getAppState(), api.getFiles(), 'local'))
          const written = await writeDocument(state.slug, state.slug, scene, state.baseVersion)
          state.saved = version
          state.baseVersion = written.version
          state.revision = written.revision
          if (!state.disposed) refreshList()
        }
        // A stroke (including undo) may have arrived during the request.
        state.dirty = versionOf(api.getSceneElements()) !== state.saved
        setStatus(state.dirty ? 'dirty' : 'saved')
        setProblem('')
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
        if (state.conflict) return false
        state.saving ??= saveOnce().finally(() => { state.saving = null })
        if (!await state.saving) return false
        cancelTimer()
      }
      return true
    }

    function onChange(elements) {
      if (state.applying || state.disposed || state.deleting || state.afterDelete) return
      if (body && body.slug !== state.slug) return
      const version = versionOf(apiRef.current?.getSceneElements() ?? elements)
      if (version === state.observed) return
      state.observed = version
      state.generation++
      state.dirty = true
      if (state.conflict) return
      setStatus('dirty')
      cancelTimer()
      state.timer = setTimeout(flush, 700)
    }

    // Serialize toolbar actions. The canvas is inert while an action runs.
    // A late change from the editor must still invalidate a pending load.
    async function transition(action, kind = 'load') {
      const reload = kind === 'reload'
      if (state.busy || state.disposed || (!state.ready && !reload)) return false
      state.busy = true
      state.generation++
      setBusy(true)
      try {
        if (!reload && !await flush()) return false
        if (reload && state.saving && !await state.saving) return false
        if (state.disposed) return false
        const generation = state.generation
        const next = await action()
        if (state.disposed || generation !== state.generation) return false
        selectDocument(next, reload && !state.afterDelete && next.slug === state.slug)
        return true
      } catch (error) {
        if (error.code === 'conflict' && kind === 'delete') pauseForConflict()
        const key = kind === 'delete' && !state.afterDelete ? 'delete.failed'
          : kind === 'create' ? 'save.failed' : 'load.failed'
        fail(key, error)
        return false
      } finally {
        state.busy = false
        setBusy(false)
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
        const written = await writeDocument(slug, name, {
          type: 'excalidraw', version: 2, source: 'dsh-excalidraw', elements: [], appState: {}, files: {},
        }, 'missing')
        refreshList()
        return { ...emptyDocument(written.slug ?? slug), baseVersion: written.version }
      }, 'create')
    }

    async function remainingDocument() {
      const { items } = await listScenes()
      return items.length ? loadScene(items[0].slug) : emptyDocument('architecture')
    }

    function removeScene() {
      return transition(async () => {
        state.deleting = true
        try {
          const removed = await postJson('/delete', { session: sessionId, slug: state.slug, baseVersion: state.baseVersion })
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
        setBody(null)
        return remainingDocument()
      }, 'delete')
    }

    function onReload() {
      return transition(async () => {
        if (state.afterDelete) return remainingDocument()
        if (!state.ready) return (await initialDocument()).next
        try {
          return await loadScene(state.slug)
        } catch (error) {
          if (error.code === 'no-scene' && state.conflict) return remainingDocument()
          throw error
        }
      }, 'reload')
    }

    useEffect(() => {
      let stopped = false
      let interval = 1500
      let timer
      async function tick() {
        const generation = state.generation
        const stale = () => stopped || generation !== state.generation || state.busy || !state.ready
        try {
          if (stale() || state.conflict || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) return
          const snapshot = await getJson('/rev', { session: sessionId })
          if (snapshot.pollMs > 0) interval = snapshot.pollMs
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
            setProblem('')
            setStatus('saved')
          }
          state.revision = revision
          refreshList()
        } catch (error) {
          if (!stale() && !state.dirty) {
            state.pollFailed = true
            if (error.code === 'no-scene') pauseForConflict()
            fail('load.failed', error)
          }
        } finally {
          if (!stopped) timer = setTimeout(tick, interval)
        }
      }
      timer = setTimeout(tick, interval)
      return () => {
        stopped = true
        clearTimeout(timer)
      }
    }, [])

    return {
      apiRef, body, slug: body?.slug ?? initialSlug, scenes, status, problem, conflict, busy,
      onChange, switchTo, createScene, removeScene, onReload,
    }
  }
}
