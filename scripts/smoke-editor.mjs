// Development-only integration check. npm test also runs from the packed
// plugin without React, jsdom, the SDK or a real DSH data directory.
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { createSessionEditor } from '../src/editor/surface.mjs'

const dom = new JSDOM('<html lang="en"><body><div id="tab"></div></body></html>', { url: 'http://localhost/' })
globalThis.window = dom.window
globalThis.document = dom.window.document
const { document } = dom.window
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const slug = 'architecture'
const doc = (id) => ({ elements: [{ id }] })
const writes = []
const enabled = new Set()
const transport = {
  sendReport() {},
  async getJson(path, params, headers) {
    if (path === '/prompt') return { enabled: enabled.has(params.session) }
    if (path === '/scenes') return { revision: 1, items: [{ slug }] }
    if (path === '/scene') {
      headers(new Response(null, { headers: { 'x-scene-version': 'v1' } }))
      return doc(params.session)
    }
    if (path === '/history') return params.id ? { scene: doc('old') } : { items: [{ id: 'one', slug, at: 1 }] }
    if (path === '/rev') return { revision: 1 }
    throw new Error(path)
  },
  async postJson(path, body) {
    if (path === '/active') return {}
    if (path === '/prompt') {
      if (body.enabled) enabled.add(body.session)
      else enabled.delete(body.session)
      return { enabled: enabled.has(body.session) }
    }
    writes.push({ path, ...body })
    return { ok: true, slug, revision: 2, version: 'v2', scene: doc('old') }
  },
}
// Model the SDK's mount-only initialData and imperative scene API.
function Canvas({ initialData, excalidrawAPI }) {
  const [elements] = React.useState(initialData.elements)
  React.useLayoutEffect(() => {
    excalidrawAPI({ getSceneElements: () => elements })
  }, [elements, excalidrawAPI])
  return h('output', null, elements[0].id)
}
const Editor = createSessionEditor(React, { load: () => ({ Excalidraw: Canvas }) }, transport)
const root = createRoot(document.getElementById('tab'))
const show = (sessionId) => act(async () => root.render(h(React.StrictMode, null, h(Editor, { sessionId }))))
async function click(label) {
  const button = [...document.querySelectorAll('button')].find((button) => button.textContent === label)
  assert.ok(button && !button.disabled, label + ' unavailable: ' + document.body.textContent)
  await act(async () => button.click())
}
try {
  await show('first')
  assert.equal(document.querySelector('output')?.textContent, 'first')
  const toggle = () => document.querySelector('[role="switch"]')
  await act(async () => toggle().click())
  assert.equal(toggle().checked, true)
  assert.deepEqual([...enabled], ['first'])
  await click('History')
  assert.match(document.body.textContent, /\+1\s+~0\s+−1/)
  await click('Restore version')
  assert.equal(document.querySelector('output')?.textContent, 'old')
  assert.deepEqual(writes, [{ path: '/restore', session: 'first', slug, id: 'one', baseVersion: 'v1' }])
  await show('second')
  assert.equal(document.querySelector('output')?.textContent, 'second')
  assert.equal(toggle().checked, false)
  await show('first')
  assert.equal(toggle().checked, true)
  console.log('DSH editor smoke passed (React StrictMode, history and session switch)')
} finally {
  await act(async () => root.unmount())
  dom.window.close()
}
