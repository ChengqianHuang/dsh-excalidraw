import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as settle } from 'node:timers/promises'
import { createSceneController } from '../src/editor/controller.mjs'
import { createEditorApi } from '../src/editor/api.mjs'

const doc = (version) => ({ elements: [{ id: 'box', version }] })
const error = (code) => Object.assign(new Error(code), { code })

async function editor(t, { load, write, revision = 1 } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const writes = []
  const reads = []
  const transport = {
    async getJson(path, params, onResponse) {
      if (path === '/rev') return { revision }
      if (path === '/scenes') return { revision: 1, items: [{ slug: 'b' }] }
      reads.push(params.slug)
      const result = load ? await load(params.slug, reads.length) : doc(1)
      onResponse?.(new Response(null, { headers: { 'x-scene-version': 'a'.repeat(40) } }))
      return result
    },
    async postJson(path, payload) {
      if (path === '/active') return {}
      writes.push({ path, ...payload })
      return write ? write(path, writes.length) : { ok: true, revision: 2, version: 'b'.repeat(40) }
    },
  }
  const library = {
    newElementWith: (element, next) => ({ ...next, version: element.version + 1 }),
    getSceneVersion: (elements) => elements[0]?.version ?? 0,
    hashElementsVersion: (elements) => elements[0]?.versionNonce ?? 0,
    serializeAsJSON: (elements) => JSON.stringify({ elements }),
  }
  const controller = createSceneController({ initialSlug: 'a', sessionId: 'one', library, transport, t: (key) => key })
  const state = () => ({ ...controller.getSnapshot(), ...controller })
  t.after(controller.start())
  await settle()
  let elements = state().body?.elements ?? []
  function change(version, nonce) {
    elements = doc(version).elements
    if (nonce !== undefined) elements[0].versionNonce = nonce
    state().onChange(elements)
  }
  controller.apiRef.current = {
    getSceneElements: () => elements,
    getAppState: () => ({}),
    getFiles: () => ({}),
    updateScene(next) { elements = next.elements },
  }
  return { state, writes, reads, change, elements: () => elements, tick: async (ms) => {
    t.mock.timers.tick(ms)
    await settle()
  } }
}

test('save failure keeps the dirty canvas through switch and create, and retry saves it', async (t) => {
  const e = await editor(t, { write: (_, n) => {
    if (n < 3) throw error('disk-full')
    return { ok: true, revision: 2, version: 'b'.repeat(40) }
  } })
  e.change(2)
  await e.state().switchTo('b')
  assert.equal(e.state().slug, 'a')
  assert.match(e.state().problem, /disk-full/)
  assert.equal(await e.state().createScene('c'), false)
  assert.equal(e.state().slug, 'a')
  await e.state().switchTo('b')
  assert.equal(e.state().slug, 'b')
  await e.tick(800)
  assert.deepEqual(e.writes.map((w) => w.slug), ['a', 'a', 'a'])
})

test('switch waits for in-flight autosave and the final stroke on the old canvas', async (t) => {
  const gate = Promise.withResolvers()
  const e = await editor(t, { write: (_, n) => n === 1 ? gate.promise : { ok: true, revision: 3, version: 'c'.repeat(40) } })
  e.change(2)
  await e.tick(700)
  e.change(3)
  const switching = e.state().switchTo('b')
  await settle()
  assert.deepEqual(e.reads, ['a'])
  gate.resolve({ ok: true, revision: 2, version: 'b'.repeat(40) })
  await switching
  await e.tick(800)
  assert.equal(e.state().slug, 'b')
  assert.deepEqual(e.writes.map((w) => [w.slug, w.scene.elements[0].version]), [['a', 2], ['a', 3]])
  assert.equal(e.writes[1].baseVersion, 'b'.repeat(40))
})

test('delete waits for autosave and no late timer can resurrect the deleted canvas', async (t) => {
  const gate = Promise.withResolvers()
  const e = await editor(t, { write: (path) => path === '/save' ? gate.promise : { ok: true, revision: 3, version: 'c'.repeat(40) } })
  e.change(2)
  await e.tick(700)
  const deleting = e.state().removeScene()
  await settle()
  assert.deepEqual(e.writes.map((w) => w.path), ['/save'])
  gate.resolve({ ok: true, revision: 2, version: 'b'.repeat(40) })
  await deleting
  await e.tick(800)
  assert.deepEqual(e.writes.map((w) => w.path), ['/save', '/delete'])
  assert.equal(e.writes[1].baseVersion, 'b'.repeat(40))
  assert.equal(e.state().slug, 'b')
})

test('a failed or malformed load never substitutes an editable empty scene', async (t) => {
  const e = await editor(t, { load: (slug, n) => {
    if (n === 1 || slug === 'b') throw error('offline')
    return slug === 'broken' ? {} : doc(1)
  } })
  assert.equal(e.state().body, null)
  assert.match(e.state().problem, /offline/)
  await e.state().onReload()
  for (const slug of ['b', 'broken']) {
    await e.state().switchTo(slug)
    assert.equal(e.state().slug, 'a')
    assert.deepEqual(e.state().body.elements, doc(1).elements)
    assert.match(e.state().problem, /load.failed/)
  }
})

test('only an explicitly missing initial scene starts blank and uses create-only save', async (t) => {
  const e = await editor(t, { load: () => { throw error('no-scene') } })
  assert.deepEqual(e.state().body.elements, [])
  e.change(1)
  await e.tick(700)
  assert.equal(e.writes[0].baseVersion, 'missing')
})

test('a poll that returns after an edit cannot replace it, even with a pending save', async (t) => {
  const gate = Promise.withResolvers()
  const e = await editor(t, { revision: 2, load: (_, n) => n === 1 ? doc(1) : gate.promise })
  await e.tick(1500)
  e.change(3)
  gate.resolve(doc(2))
  await settle()
  assert.deepEqual(e.elements(), doc(3).elements)
  await e.tick(700)
  assert.equal(e.writes[0].baseVersion, 'a'.repeat(40))
})

test('failed polling retries the same revision and ignores a previous canvas response', async (t) => {
  const gate = Promise.withResolvers()
  const e = await editor(t, { revision: 2, load: (slug, n) => {
    if (n === 2) throw error('offline')
    return n === 3 ? gate.promise : doc(slug === 'b' ? 5 : 1)
  } })
  await e.tick(1500)
  assert.match(e.state().problem, /offline/)
  await e.tick(1500)
  assert.deepEqual(e.reads, ['a', 'a', 'a'])
  await e.state().switchTo('b')
  gate.resolve(doc(9))
  await settle()
  assert.equal(e.state().slug, 'b')
  assert.notDeepEqual(e.elements(), doc(9).elements)
})

test('a version conflict keeps local work until explicit reload and stops autosave', async (t) => {
  const e = await editor(t, { write: () => { throw error('conflict') } })
  e.change(2)
  await e.tick(700)
  assert.equal(e.state().conflict, true)
  e.change(3)
  await e.tick(700)
  await e.state().switchTo('b')
  assert.equal(e.state().slug, 'a')
  assert.equal(e.writes.length, 1)
  await e.state().onReload()
  assert.equal(e.state().conflict, false)
  assert.deepEqual(e.elements(), doc(1).elements)
})

test('editor transport preserves error codes and exposes the exact scene version', async (t) => {
  const api = createEditorApi()
  t.mock.method(globalThis, 'fetch', async (url) => url.endsWith('/scene')
    ? Response.json(doc(1), { headers: { 'x-scene-version': 'v1' } })
    : Response.json({ error: 'conflict', message: 'changed' }, { status: 409 }))
  let version
  await api.getJson('/scene', {}, (response) => { version = response.headers.get('x-scene-version') })
  assert.equal(version, 'v1')
  await assert.rejects(api.postJson('/save', {}), { code: 'conflict', message: 'changed' })
})

test('a failed in-flight save blocks a pending delete and retains the local edits', async (t) => {
  const gate = Promise.withResolvers()
  const e = await editor(t, { write: () => gate.promise })
  e.change(2)
  await e.tick(700)
  const deleting = e.state().removeScene()
  gate.reject(error('disk-full'))
  await deleting
  assert.equal(e.state().slug, 'a')
  assert.match(e.state().problem, /disk-full/)
  assert.deepEqual(e.writes.map((w) => w.path), ['/save'])
  assert.deepEqual(e.elements(), doc(2).elements)
})

test('failed load after delete detaches the removed editor and allows retry', async (t) => {
  const e = await editor(t, { load: (slug, n) => {
    if (n === 2) throw error('timeout')
    return doc(1)
  } })
  const old = e.state()
  await old.removeScene()
  assert.equal(e.state().body, null)
  assert.match(e.state().problem, /timeout/)
  old.onChange(doc(2).elements)
  await e.tick(700)
  assert.deepEqual(e.writes.map((w) => w.path), ['/delete'])
  await e.state().onReload()
  assert.equal(e.state().slug, 'b')
})

test('a create collision cannot replace the source canvas or start a conflict on it', async (t) => {
  const e = await editor(t, { write: (_, n) => {
    if (n === 2) throw error('conflict')
    return { ok: true, version: 'b'.repeat(40), revision: 2 }
  } })
  e.change(2)
  assert.equal(await e.state().createScene('B'), false)
  assert.equal(e.state().conflict, false)
  assert.equal(e.state().slug, 'a')
  assert.deepEqual(e.writes.map((w) => [w.slug, w.baseVersion]), [['a', 'a'.repeat(40)], ['b', 'missing']])
  e.change(3)
  await e.tick(700)
  assert.equal(e.writes[2].baseVersion, 'b'.repeat(40))
})

test('overlapping toolbar actions cannot replace a pending switch or discard a late edit', async (t) => {
  const gate = Promise.withResolvers()
  const e = await editor(t, { load: (slug) => slug === 'a' ? doc(1) : gate.promise })
  const switching = e.state().switchTo('b')
  await settle()
  await e.state().removeScene()
  await e.state().createScene('c')
  assert.equal(e.writes.length, 0)
  e.change(3)
  gate.resolve(doc(2))
  await switching
  assert.equal(e.state().slug, 'a')
  await e.tick(700)
  assert.equal(e.writes[0].slug, 'a')
  assert.deepEqual(e.writes[0].scene.elements, doc(3).elements)
})

test('an invalid save acknowledgement cannot mark work saved or drop version checks', async (t) => {
  const e = await editor(t, { write: () => ({}) })
  e.change(2)
  await e.state().switchTo('b')
  assert.equal(e.state().slug, 'a')
  assert.match(e.state().problem, /save.failed/)
  await e.state().switchTo('b')
  assert.equal(e.writes[1].baseVersion, 'a'.repeat(40))
})

test('a late editor notification while deleting cannot strand the tab or start another save', async (t) => {
  const gate = Promise.withResolvers()
  const e = await editor(t, { write: () => gate.promise })
  const deleting = e.state().removeScene()
  await settle()
  e.change(3)
  await e.tick(700)
  gate.resolve({ ok: true, revision: 2 })
  await deleting
  assert.equal(e.state().slug, 'b')
  assert.deepEqual(e.writes.map((w) => w.path), ['/delete'])
})

test('equal version sums with different Excalidraw element nonces still save', async (t) => {
  const e = await editor(t)
  e.change(1, 42)
  await e.tick(700)
  assert.equal(e.writes.length, 1)
  assert.equal(e.writes[0].scene.elements[0].versionNonce, 42)
  e.change(1, 42)
  await e.tick(700)
  assert.equal(e.writes.length, 1)
})

test('undo during an outstanding save writes the restored version before switching', async (t) => {
  const gate = Promise.withResolvers()
  const e = await editor(t, { write: (_, n) => n === 1 ? gate.promise
    : { ok: true, revision: 3, version: 'a'.repeat(40) } })
  e.change(2)
  await e.tick(700)
  e.change(1)
  const switching = e.state().switchTo('b')
  gate.resolve({ ok: true, revision: 2, version: 'b'.repeat(40) })
  await switching
  assert.deepEqual(e.writes.map((w) => w.scene.elements[0].version), [2, 1])
  assert.equal(e.state().slug, 'b')
})

test('restore drains edits first and remounts the same canvas with the returned files', async (t) => {
  const e = await editor(t, { write: path => path === '/save'
    ? { ok: true, revision: 2, version: 'b'.repeat(40) }
    : { ok: true, revision: 3, slug: 'a', version: 'c'.repeat(40), scene: { ...doc(3), files: { icon: {} } } } })
  const before = e.state().mount
  e.change(2)
  assert.equal(await e.state().restoreScene({ slug: 'a', id: 'one' }), true)
  assert.equal(e.state().mount, before + 1)
  assert.deepEqual(e.state().body.files, { icon: {} })
  assert.deepEqual(e.writes.map(w => [w.path, w.baseVersion]), [['/save', 'a'.repeat(40)], ['/restore', 'b'.repeat(40)]])
})

test('restore conflict never discards the present scene, deleted targets are create-only', async (t) => {
  const e = await editor(t, { write: () => { throw error('conflict') } })
  const before = e.state().body
  assert.equal(await e.state().restoreScene({ slug: 'gone', id: 'one' }), false)
  assert.equal(e.writes[0].baseVersion, 'missing')
  assert.equal(e.state().conflict, false)
  assert.equal(await e.state().restoreScene({ slug: 'a', id: 'two' }), false)
  assert.equal(e.state().conflict, true)
  assert.equal(e.state().body, before)
})

test('tidy is one native edit, participates in autosave and respects a version conflict', async (t) => {
  const e = await editor(t, {
    load: () => ({ elements: [
      { id: 'a', type: 'rectangle', x: 0, y: 0, width: 60, height: 20, version: 1 },
      { id: 't', type: 'text', text: 'A\nB', containerId: 'a', fontSize: 14, version: 1 },
    ] }),
    write: () => { throw error('conflict') },
  })
  const api = e.state().apiRef.current
  const update = api.updateScene
  const edits = []
  api.updateScene = (change) => { edits.push(change); update(change) }
  assert.equal(e.elements()[1].fontSize, 14)
  assert.equal(e.state().tidyDiagram(() => 100), true)
  assert.equal(e.elements()[1].fontSize, 20)
  assert.equal(edits.length, 1)
  assert.equal(edits[0].captureUpdate, 'IMMEDIATELY')
  assert.ok(e.elements()[0].height > 50)
  assert.equal(e.elements()[0].version, 2)
  assert.equal(e.state().tidyDiagram(() => 100), false)
  await e.tick(700)
  assert.equal(e.writes.length, 1)
  assert.equal(e.writes[0].baseVersion, 'a'.repeat(40))
  assert.deepEqual(e.writes[0].scene.elements, e.elements())
  assert.equal(e.state().conflict, true)
  assert.equal(e.state().tidyDiagram(() => 120), false)
  assert.equal(edits.length, 1)
})
