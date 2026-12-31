import test from 'node:test'
import assert from 'node:assert/strict'
import { repairDiagram } from '../src/core/diagram.mjs'
import { renderScene } from '../src/renderer.mjs'

const box = (id, x = 0, y = 0) => ({ type: 'rectangle', id, x, y, width: 100, height: 60 })
const link = (id, from, to) => ({
  type: 'arrow',
  id,
  x: 1,
  y: 2,
  width: 50,
  height: 40,
  points: [
    [0, 0],
    [50, 40],
  ],
  startBinding: { elementId: from, focus: 0 },
  endBinding: { elementId: to, focus: 0 },
})
const point = (e, index) => [e.x + e.points.at(index)[0], e.y + e.points.at(index)[1]]

test('fit the bound label before placing arrow endpoints, without mutating input', () => {
  const label = {
    id: 't',
    type: 'text',
    containerId: 'a',
    text: '订单服务\n校验库存\n提交订单',
    fontSize: 20,
    lineHeight: 1.25,
  }
  const input = [box('a'), label, link('e', 'a', 'b'), box('b', 300)]
  const before = structuredClone(input)
  const [a, t, e, b] = repairDiagram(input)
  assert.equal(t.height, 75)
  assert.ok(a.height >= t.height + 10)
  assert.equal(t.y, (a.height - t.height) / 2)
  assert.equal(e.y, a.height / 2)
  assert.equal(e.x, a.width + e.startBinding.gap)
  assert.deepEqual(point(e, -1), [b.x - e.endBinding.gap, b.height / 2])
  assert.deepEqual(a.boundElements.map((r) => r.id).sort(), ['e', 't'])
  assert.deepEqual(b.boundElements, [{ id: 'e', type: 'arrow' }])
  assert.deepEqual(input, before)
  assert.deepEqual(repairDiagram([a, t, e, b]), [a, t, e, b])
})

test('bound node labels default to 24, floor at 20 and keep larger sizes before measuring', () => {
  for (const [fontSize, expected] of [[undefined, 24], [0, 24], [14, 20], [20, 20], [22, 22], [32, 32]]) {
    const label = { type: 'text', id: 't', containerId: 'a', text: '订单服务', fontSize }
    const [a, t, arrow] = repairDiagram([box('a'), label, link('e', 'a', 'b'), box('b', 500)], (line, size) => {
      assert.equal(size, expected)
      return line.length * size
    })
    assert.equal(t.fontSize, expected)
    assert.equal(t.width, expected * 4)
    assert.equal(t.x, 12)
    assert.ok(a.height >= t.height + 24)
    assert.equal(arrow.x, a.width + arrow.startBinding.gap)
    assert.equal(label.fontSize, fontSize)
  }
})

test('legacy baseFontSize is respected when fontSize is absent', () => {
  const text = { type: 'text', id: 't', containerId: 'a', text: '缓存', baseFontSize: 30 }
  assert.equal(repairDiagram([box('a'), text])[1].fontSize, 30)
  assert.equal(repairDiagram([box('a'), { ...text, fontSize: 16 }])[1].fontSize, 20)
})

test('node padding fits each inscribed region and repeated cleanup stays stable', () => {
  for (const [type, fraction] of [['rectangle', 1], ['diamond', 0.5], ['ellipse', Math.SQRT1_2]]) {
    const shape = { ...box('a'), type }
    const label = { id: 't', type: 'text', text: '库存管理\n重试队列', containerId: 'a', fontSize: 12 }
    const [a, t] = repairDiagram([shape, label])
    assert.equal(t.fontSize, 20)
    assert.ok(a.width * fraction >= t.width + 24)
    assert.ok(a.height * fraction >= t.height + 24)
    assert.equal(t.originalText, label.text)
    const again = repairDiagram([a, t])
    assert.equal(again[0], a)
    assert.equal(again[1], t)
  }
})

test('cleanup leaves headings, arrow captions, locked and rotated text alone', () => {
  const text = { type: 'text', text: '说明', fontSize: 14 }
  const labels = [
    { ...text, id: 'heading' },
    { ...text, id: 'caption', containerId: 'e' },
    { ...text, id: 'locked', containerId: 'a', locked: true },
    { ...text, id: 'rotated', containerId: 'b', angle: 0.5 },
    { ...text, id: 'protected', containerId: 'c' },
  ]
  const fixed = repairDiagram([...labels, box('a'), box('b', 400), { ...box('c'), locked: true }, link('e', 'a', 'b')])
  labels.forEach((el, i) => assert.equal(fixed[i], el))
})

test('mixed incoming and outgoing edges share a side in spatial order, independent of input order', () => {
  const input = [box('a'), box('b', 400, -40), box('c', 400, 40), link('lower', 'c', 'a'), link('upper', 'a', 'b')]
  const fixed = repairDiagram(input)
  const [, , , lower, upper] = fixed
  assert.ok(point(lower, -1)[1] > upper.y)
  assert.notEqual(lower.endBinding.focus, upper.startBinding.focus)
  assert.deepEqual(repairDiagram(input.toReversed()).toReversed(), fixed)
  assert.notEqual(renderScene(input).svg, renderScene(fixed).svg)
  assert.deepEqual(repairDiagram(fixed), fixed)
})

test('native elbow bindings have normalized fixed points and right angles', () => {
  const [, , e] = repairDiagram([box('a'), box('b', 400, 120), { ...link('e', 'a', 'b'), elbowed: true }])
  assert.ok(e.startBinding.fixedPoint[0] >= 1)
  assert.ok(e.endBinding.fixedPoint[0] <= 0)
  for (let i = 1; i < e.points.length; i++)
    assert.ok(e.points[i][0] === e.points[i - 1][0] || e.points[i][1] === e.points[i - 1][1])
})

test('manual bends stay in absolute space, unbound, locked, rotated and deleted elements stay intact', () => {
  const bent = {
    ...link('e', 'a', 'b'),
    points: [
      [0, 0],
      [170, 230],
      [225, 230],
      [300, 60],
    ],
  }
  const untouched = [
    { ...link('locked', 'a', 'b'), locked: true },
    { ...link('d', 'a', 'b'), isDeleted: true },
    { ...link('r', 'a', 'b'), angle: 0.6 },
    { ...link('free', 'a', 'b'), startBinding: null, endBinding: null },
  ]
  const [, , e, ...rest] = repairDiagram([box('a'), box('b', 400), bent, ...untouched])
  assert.deepEqual(point(e, 1), point(bent, 1))
  assert.deepEqual(point(e, 2), point(bent, 2))
  assert.deepEqual(rest, untouched)
})

test('rebuild reverse links, drop dangling references, never guess unbound targets', () => {
  const a = {
    ...box('a'),
    boundElements: [
      { type: 'arrow', id: 'gone' },
      { type: 'text', id: 't' },
    ],
  }
  const t = { id: 't', type: 'text', text: 'WiWi', fontSize: 20 }
  const [fixed, text, arrow] = repairDiagram([a, t, link('e', 'a', 'missing')])
  assert.equal(arrow.endBinding, null)
  assert.equal(text.containerId, 'a')
  assert.deepEqual(fixed.boundElements.map((x) => x.id).sort(), ['e', 't'])
  assert.deepEqual(point(arrow, -1), [51, 42])
})

test('long labels wrap without losing the source text, and browser measurement can override host widths', () => {
  const text = { type: 'text', id: 't', text: '文字'.repeat(30), containerId: 'a', fontSize: 16 }
  const [a, t] = repairDiagram([box('a'), text])
  assert.equal(t.originalText, text.text)
  assert.ok(t.text.includes('\n'))
  assert.ok(t.width <= a.width - 10 && t.height <= a.height - 10)
  assert.deepEqual(repairDiagram([a, t]), [a, t])
  const [wide, label] = repairDiagram([box('a'), { ...text, text: 'abc' }], () => 130)
  assert.ok(wide.width >= 140)
  assert.equal(label.width, 130)
})

test('two passes keep parallel elbow and ordinary arrow ports in place', () => {
  const input = [box('a'), box('b', 400, 100), link('line', 'a', 'b'), { ...link('elbow', 'a', 'b'), elbowed: true }]
  const fixed = repairDiagram(input)
  assert.deepEqual(repairDiagram(fixed), fixed)
})

test('missing box sizes and arrow coordinates can be inferred from explicit links', () => {
  const input = [
    { id: 'a', type: 'diamond', x: 20, y: 0 },
    { id: 'title', type: 'text', containerId: 'a', text: '交易核对' },
    { id: 'e', type: 'arrow', startBinding: { elementId: 'a' }, endBinding: { elementId: 'b' } },
    { ...box('b', 400), type: 'ellipse' },
  ]
  const [a, t, e, b] = repairDiagram(input)
  assert.ok(a.width / 2 > t.width && a.height / 2 > t.height)
  assert.equal(e.x, a.x + a.width + 5)
  assert.equal(point(e, -1)[0], b.x - 5)
  assert.deepEqual(e.points[0], [0, 0])
})

test('fixed segments and ambiguous duplicate ids are never rerouted', () => {
  const fixed = { ...link('arrow', 'a', 'b'), elbowed: true, fixedSegments: [{ index: 1 }] }
  assert.equal(repairDiagram([box('a'), box('b', 400), fixed])[2], fixed)
  const duplicate = [box('a'), box('a', 400), link('e', 'a', 'b')]
  assert.equal(repairDiagram(duplicate), duplicate)
})
