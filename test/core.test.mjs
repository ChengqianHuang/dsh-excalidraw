import { test } from 'node:test'
import assert from 'node:assert/strict'
import { editorDocument, parseSceneDocument, slugify, newSceneDocument } from '../src/core/scene.mjs'
import { compareElements } from '../src/core/changes.mjs'

test('scene names use the same canonical slug for editor creates and workspace imports', () => {
  assert.equal(slugify('  Café & Web  '), 'cafe-web')
  assert.equal(slugify('图纸', 'diagram'), 'diagram')
  assert.equal(slugify('x'.repeat(63) + ' y'), 'x'.repeat(63))
})

test('only tolerant readers accept legacy element arrays, with wire metadata kept separate', () => {
  const raw = '[{"id":"a"}]'
  assert.equal(parseSceneDocument(raw).error, 'bad-request')
  assert.deepEqual(editorDocument('x', 'v', raw), {
    slug: 'x',
    baseVersion: 'v',
    elements: [{ id: 'a' }],
    appState: {},
    files: {},
  })
  const scene = newSceneDocument()
  assert.equal(parseSceneDocument(scene).document, scene)
  assert.notEqual(newSceneDocument().elements, scene.elements)
  assert.throws(() => editorDocument('x', 'v', '{}'), /Invalid/)
})

test('restore comparison respects bindings and tombstones and avoids guesses for ambiguous ids', () => {
  const before = [{ id: 'a', boundElements: [] }, { id: 'gone' }, { id: 'b', isDeleted: true }]
  const after = [{ id: 'a', boundElements: [{ id: 'b', type: 'arrow' }] }, { id: 'b' }, { id: 'gone', isDeleted: true }]
  assert.deepEqual(compareElements(before, after), { added: 1, modified: 1, removed: 1 })
  assert.equal(compareElements([], [{}, {}]), null)
  assert.equal(compareElements([{ id: 'a' }, { id: 'a' }], []), null)
})
