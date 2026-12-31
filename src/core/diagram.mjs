import { fitLabel } from './labels.mjs'
import { alignArrows } from './connectors.mjs'

const shapes = new Set(['rectangle', 'diamond', 'ellipse'])
const editable = (el) => !el.locked && !el.angle
const validBox = (el) =>
  [el.x, el.y, el.width ?? 0, el.height ?? 0].every(Number.isFinite) && (el.width ?? 0) >= 0 && (el.height ?? 0) >= 0

// Return the original references for unchanged items. This lets the editor
// bump native versions only for actual edits, preserving undo and selection.
export function repairDiagram(elements, measure) {
  const byId = new Map(),
    boxes = new Map()
  for (const el of elements) {
    if (!el || el.isDeleted || typeof el.id !== 'string' || !el.id) continue
    if (byId.has(el.id)) return elements
    const copy = { ...el }
    byId.set(el.id, copy)
    if (shapes.has(el.type) && editable(el) && validBox(el)) boxes.set(el.id, copy)
  }
  const owners = new Map()
  for (const box of boxes.values()) {
    if (!Array.isArray(box.boundElements)) continue
    for (const ref of box.boundElements) {
      if (ref?.type === 'text') owners.set(ref.id, owners.has(ref.id) ? null : box)
    }
  }
  const refs = new Map()
  function attach(box, child) {
    if (!box) return
    if (!refs.has(box)) refs.set(box, new Map())
    refs.get(box).set(child.id, { id: child.id, type: child.type })
  }
  for (const el of byId.values()) {
    if (el.type === 'text') {
      const box = el.containerId ? boxes.get(el.containerId) : owners.get(el.id)
      if (!box) continue
      if (editable(el)) fitLabel(box, el, measure)
      attach(box, el)
    }
    if (el.type === 'arrow') {
      for (const key of ['startBinding', 'endBinding']) {
        const target = el[key]?.elementId
        if (el[key] && !byId.has(target) && editable(el)) el[key] = null
        attach(boxes.get(target), el)
      }
    }
  }
  for (const box of boxes.values()) {
    const links = [...(refs.get(box)?.values() ?? [])].sort((a, b) => (a.id < b.id ? -1 : 1))
    const old = Array.isArray(box.boundElements) ? box.boundElements : []
    if (links.length || old.length) {
      const keep = old.filter((ref) => ref?.type !== 'arrow' && ref?.type !== 'text')
      box.boundElements = [...keep, ...links]
    }
    if (!box.width || !box.height) boxes.delete(box.id)
  }
  alignArrows(byId.values(), boxes)
  return elements.map((el) => {
    const next = byId.get(el?.id)
    return !next || el.isDeleted || JSON.stringify(next) === JSON.stringify(el) ? el : next
  })
}
