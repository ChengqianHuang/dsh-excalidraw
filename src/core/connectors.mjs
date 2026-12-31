const center = (box) => [box.x + box.width / 2, box.y + box.height / 2]
const finitePoint = (point) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)
const round = (n) => Math.round(n * 1e6) / 1e6

// Group both ends together so an incoming and an outgoing line cannot
// accidentally take the same port. Keep manual bends in world coordinates.
function endpoint(edge, key, box, other) {
  const [cx, cy] = center(box)
  const dx = other[0] - cx,
    dy = other[1] - cy
  const horizontal = Math.abs(dx) * box.height >= Math.abs(dy) * box.width
  const side = horizontal ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'top' : 'bottom'
  return { edge, key, box, horizontal, side, order: horizontal ? other[1] : other[0] }
}

function place(port, ratio) {
  const { box, horizontal, side, edge, key } = port
  const sign = side === 'right' || side === 'bottom' ? 1 : -1
  const binding = edge.arrow[key]
  const gap = Number.isFinite(binding.gap) && binding.gap > 0 ? Math.min(binding.gap, 16) : 5
  const offset = ratio * 2 - 1
  const extent = box.type === 'ellipse' ? Math.sqrt(1 - offset ** 2) : box.type === 'diamond' ? 1 - Math.abs(offset) : 1
  const [cx, cy] = center(box)
  const point = [
    cx + (horizontal ? sign * ((box.width * extent) / 2 + gap) : (box.width * offset) / 2),
    cy + (horizontal ? (box.height * offset) / 2 : sign * ((box.height * extent) / 2 + gap)),
  ].map(round)
  edge.points[key === 'startBinding' ? 0 : edge.points.length - 1] = point
  edge[key] = { box, horizontal, gap }
}

// Excalidraw's focus is the signed distance from the center to the
// supporting line, normalized by the shape's support in that direction.
// The focus is not a fraction along the side.
function bind(edge, key) {
  if (!edge[key]) return
  const { box, gap } = edge[key]
  const { arrow, points } = edge
  const start = key === 'startBinding'
  const [x, y] = points.at(start ? 0 : -1)
  const [ax, ay] = points.at(start ? 1 : -2)
  const [cx, cy] = center(box)
  const dx = ax - x,
    dy = ay - y
  const sx = (Math.abs(dy) * box.width) / 2,
    sy = (Math.abs(dx) * box.height) / 2
  const norm = box.type === 'diamond' ? Math.max(sx, sy) : sx + sy
  const focus = norm ? (dx * (y - cy) - dy * (x - cx)) / norm : 0
  const binding = { ...arrow[key], gap, focus: round(Math.max(-1, Math.min(1, focus))) }
  if (arrow.elbowed) {
    binding.fixedPoint = [(x - box.x) / box.width, (y - box.y) / box.height].map((n) =>
      Math.abs(n - 0.5) < 0.0001 ? 0.5001 : round(n),
    )
  }
  arrow[key] = binding
}

function elbows(edge) {
  const { points, startBinding: start, endBinding: end } = edge
  const [x, y] = points[0],
    [u, v] = points.at(-1)
  if (points.length > 2) {
    // Retain interior segments. Move only the end handles required to keep
    // the existing route orthogonal.
    if (start) points[1][start.horizontal ? 1 : 0] = start.horizontal ? y : x
    if (end) points.at(-2)[end.horizontal ? 1 : 0] = end.horizontal ? v : u
    if (points.every(([px, py], i) => i === 0 || px === points[i - 1][0] || py === points[i - 1][1])) return
    // A shared bend may no longer fit both new sides. Rebuild just this
    // invalid elbow; user-fixed segments are excluded before allocation.
    points.splice(1, points.length - 2)
  }
  if (x === u || y === v) return
  const horizontal = start?.horizontal ?? end?.horizontal
  if (start && end && start.horizontal !== end.horizontal) {
    points.splice(1, 0, horizontal ? [u, y] : [x, v])
  } else if (horizontal) {
    points.splice(1, 0, [(x + u) / 2, y], [(x + u) / 2, v])
  } else {
    points.splice(1, 0, [x, (y + v) / 2], [u, (y + v) / 2])
  }
}

function finish(edge) {
  const { arrow, points } = edge
  if (arrow.elbowed) elbows(edge)
  bind(edge, 'startBinding')
  bind(edge, 'endBinding')
  const [x, y] = points[0]
  let minX = x,
    minY = y,
    maxX = x,
    maxY = y
  arrow.points = points.map(([px, py]) => {
    minX = Math.min(minX, px)
    minY = Math.min(minY, py)
    maxX = Math.max(maxX, px)
    maxY = Math.max(maxY, py)
    return [round(px - x), round(py - y)]
  })
  Object.assign(arrow, { x, y, width: round(maxX - minX), height: round(maxY - minY) })
}

export function alignArrows(elements, boxes) {
  const groups = new Map()
  const edges = []
  for (const arrow of elements) {
    if (arrow.type !== 'arrow' || arrow.locked || arrow.angle || arrow.fixedSegments?.length) continue
    const start = boxes.get(arrow.startBinding?.elementId)
    const end = boxes.get(arrow.endBinding?.elementId)
    if (start === end) continue // no supported targets or a self-loop
    let points
    if (
      Array.isArray(arrow.points) &&
      arrow.points.length >= 2 &&
      arrow.points.every(finitePoint) &&
      Number.isFinite(arrow.x) &&
      Number.isFinite(arrow.y)
    ) {
      points = arrow.points.map(([x, y]) => [x + arrow.x, y + arrow.y])
    } else if (start && end) {
      points = [center(start), center(end)]
    } else continue
    const edge = { arrow, points }
    edges.push(edge)
    for (const [key, box, peer] of [
      ['startBinding', start, end],
      ['endBinding', end, start],
    ]) {
      if (!box) continue
      const adjacent = points.at(key === 'startBinding' ? 1 : -2)
      // An elbow's handles move during repair. Sorting by them would swap
      // neighboring anchors every time the same drawing was processed.
      const port = endpoint(edge, key, box, (points.length === 2 || arrow.elbowed) && peer ? center(peer) : adjacent)
      const group = box.id + ':' + port.side
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group).push(port)
    }
  }
  for (const ports of groups.values()) {
    ports.sort((a, b) => a.order - b.order || (a.edge.arrow.id < b.edge.arrow.id ? -1 : 1))
    ports.forEach((port, i) => place(port, (i + 1) / (ports.length + 1)))
  }
  for (const edge of edges) finish(edge)
}
