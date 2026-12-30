// A restore replaces the entire document. This summary is informational only:
// never rebuild a scene from a diff (z-order, bindings and files would be lost).
function visibleElements(elements) {
  const byId = new Map()
  for (const item of elements) {
    if (item?.isDeleted) continue
    if (!item?.id || byId.has(item.id)) return null
    byId.set(item.id, item)
  }
  return byId
}

export function compareElements(current, target) {
  const before = visibleElements(current)
  const after = visibleElements(target)
  if (!before || !after) return null
  const changes = { added: 0, modified: 0, removed: 0 }
  for (const [id, item] of after) {
    if (!before.has(id)) changes.added++
    else if (JSON.stringify(item) !== JSON.stringify(before.get(id))) changes.modified++
  }
  for (const id of before.keys()) if (!after.has(id)) changes.removed++
  return changes
}
