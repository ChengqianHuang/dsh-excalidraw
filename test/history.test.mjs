import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStore } from '../lib/store.js'

const slug = 'work'
const document = (id) => ({ elements: [{ id }], appState: { name: '测试' }, files: { image: { dataURL: 'data:abc' } } })
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-history-'))
  const store = createStore({ root, watch: false })
  t.after(async () => {
    store.close()
    await rm(root, { recursive: true, force: true })
  })
  const write = (id) => store.writeScene({ slug, document: document(id), name: '工作区', sceneId: 'remote' })
  return { store, root, write }
}

test('history survives restart, preserves metadata and can undo a restore', async (t) => {
  const { store, root, write } = await setup(t)
  const old = await write('before')
  await write('before')
  assert.deepEqual(await store.history.list(), [])
  const latest = await store.writeScene({ slug, name: slug, document: document('after'), tool: 'editor' })
  assert.equal(latest.name, '工作区')
  assert.equal(latest.sceneId, 'remote')
  store.close()
  const reopened = createStore({ root, watch: false })
  t.after(() => reopened.close())
  const [{ id }] = await reopened.history.list()
  await assert.rejects(reopened.restoreScene(slug, id), { code: 'bad-request' })
  await assert.rejects(reopened.restoreScene(slug, id, old.version), { code: 'conflict' })
  assert.equal((await reopened.history.list()).length, 1)
  const restored = await reopened.restoreScene(slug, id, latest.version)
  assert.deepEqual(restored.scene, document('before'))
  assert.equal(restored.version, old.version)
  assert.equal(restored.name, '工作区')
  const [undo] = await reopened.history.list()
  assert.deepEqual((await reopened.restoreScene(slug, undo.id, restored.version)).scene, document('after'))
})

test('legacy documents survive deletion and create-only recovery refuses a replacement', async (t) => {
  const { store, root } = await setup(t)
  await writeFile(join(root, 'work.excalidraw.json'), JSON.stringify(document('legacy')))
  await store.deleteScene(slug)
  const [{ id }] = await store.history.list()
  assert.equal(await store.sceneVersion(slug), 'missing')
  assert.deepEqual((await store.restoreScene(slug, id, 'missing')).scene, document('legacy'))
  await assert.rejects(store.restoreScene(slug, id, 'missing'), { code: 'conflict' })
})

test('a broken backup path blocks mutations. Damaged, linked and foreign versions cannot be restored', async (t) => {
  const { store, root, write } = await setup(t)
  const original = await write('a')
  const dir = join(root, '.history')
  await symlink(root, dir, 'dir')
  await assert.rejects(write('b'))
  await assert.rejects(store.deleteScene(slug))
  assert.equal(await store.sceneVersion(slug), original.version)
  await unlink(dir)
  const current = await write('b')
  const [{ id }] = await store.history.list()
  await assert.rejects(store.history.read('other', id), { code: 'bad-request' })
  await assert.rejects(store.history.read(slug, '../index.json'), { code: 'bad-request' })
  const path = join(dir, id)
  await writeFile(path, '{}')
  await assert.rejects(store.restoreScene(slug, id, current.version), { code: 'bad-request' })
  await unlink(path)
  await symlink(store.scenePath(slug), path)
  await assert.rejects(store.history.read(slug, id), { code: 'bad-request' })
  assert.equal(await store.sceneVersion(slug), current.version)
})

test('retention keeps the latest 30 workspace versions without pruning unrelated files', async (t) => {
  const { store, root, write } = await setup(t)
  await write('0')
  await write('1')
  const custom = join(root, '.history', 'notes.json')
  await writeFile(custom, 'private')
  for (let i = 2; i <= 33; i++) await write(String(i))
  const items = await store.history.list()
  assert.equal(items.length, 30)
  assert.deepEqual((await store.history.read(slug, items[0].id)).document, document('32'))
  assert.equal(await readFile(custom, 'utf8'), 'private')
})
