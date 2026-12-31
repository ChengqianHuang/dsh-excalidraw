// Optional integration test with the installed DSH packages. Only session log
// storage is in memory. No DSH profile, project files or model calls needed.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerPrompt } from '../lib/host/prompt.js'

const host = createRequire(resolve(process.argv[2] ?? '.', 'package.json'))
const load = (name) => import(pathToFileURL(host.resolve('@deepseek-ai/' + name)).href)
const { Context, Service } = await load('cordis')
const { SystemPrompt, renderPrompt } = await load('dsh-system-prompt')
const { assembleContextFor } = await load('dsh-agent')
const ctx = new Context()
const states = new Map()
let projection
ctx.provide('sessionProjections', {
  register(definition) {
    projection = definition
    return { stateOf: (session) => states.get(session) ?? definition.init() }
  },
})
const empty = { get: () => '' }
const prompt = new SystemPrompt(ctx, { includeHarnessIdentity: false, personaPrefix: empty, personaSuffix: empty })
await prompt[Service.init]()
const settings = registerPrompt(ctx)
await new Promise((resolve) => setImmediate(resolve))
const session = (id) => ({ id, header: { id, cwd: '/same-workspace' }, surface: { nodes: [] } })
const a = session('A'),
  b = session('B')
async function step(session, expected, count) {
  const assembly = await prompt.assemble(assembleContextFor({ session }))
  assert.equal(renderPrompt(assembly).includes('excalidraw_current'), expected)
  const updates = assembly.systemUpdates(false)
  let state = states.get(session) ?? projection.init()
  for (const { message } of updates) {
    state = projection.apply(state, { type: 'system/message', data: { message } })
    session.surface.nodes.push(message)
  }
  states.set(session, state)
  const sections = updates
    .flatMap((u) => u.message.source.sections)
    .filter((row) => row.name === 'dsh-excalidraw:canvas')
  assert.equal(sections.length, count)
  assert.equal(
    state.sections.some((row) => row.text.includes('excalidraw_current')),
    expected,
  )
  console.log(session.id, expected ? 'hint' : 'empty', sections.length, 'canvas updates')
}
await step(a, false, 0)
await step(b, false, 0)
settings.setPromptEnabled(a.id, true)
await step(a, true, 1)
await step(b, false, 0)
await step(a, true, 0)
settings.setPromptEnabled(a.id, false)
await step(a, false, 1)
await step(a, false, 0)
settings.setPromptEnabled(b.id, true)
await step(b, true, 1)
await step(a, false, 0)
assert.equal(renderPrompt(await prompt.assemble({})).includes('excalidraw_current'), false)
