import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import test from 'node:test'
import { renderScene } from '../src/renderer.mjs'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

test('both READMEs link to each other and document the same installation commands and tools', async () => {
  const zh = await read('README.md')
  const en = await read('README.en.md')
  assert.ok(zh.includes('](README.en.md)'))
  assert.ok(en.includes('](README.md)'))
  const commands = (doc) => doc.match(/^dsh plugin .+$/gm)
  assert.ok(commands(zh)?.length)
  assert.deepEqual(commands(en), commands(zh))
  const registrations = (await read('lib/tools.js')).matchAll(/name: ['"](excalidraw_\w+)['"]/g)
  const tools = new Set(Array.from(registrations, ([, name]) => name))
  for (const doc of [zh, en]) {
    assert.deepEqual(new Set(doc.match(/excalidraw_\w+/g)), tools)
    for (const [, path] of doc.matchAll(/\]\(([^)#]+)/g)) {
      if (!path.includes(':')) await access(new URL(path, root))
    }
  }
})

for (const lang of ['zh', 'en']) {
  test(`README example (${lang}) renders to the published SVG`, async () => {
    const base = `docs/examples/orders.${lang}`
    const { elements, files } = JSON.parse(await read(base + '.excalidraw'))
    const result = renderScene(elements, { background: true, padding: 24, files })
    assert.deepEqual(result.skipped, [])
    assert.equal(result.svg, await read(base + '.svg'))
  })
}
