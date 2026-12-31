const MIN_SCALE = 0.001
const MAX_SCALE = 8
const FIT_MARGIN = 0.94
export const USER_MIN_SCALE = 0.02
export const USER_MAX_SCALE = 16
export const ZOOM_STEP = 1.12
export const PAN_STEP = 40
export const DRAG_THRESHOLD = 3
export const HIT_SLOP = 6

/** One zoom factor from a wheel delta (honours line/page delta modes). */
export function wheelZoomFactor(deltaY, deltaMode = 0) {
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1
  const amount = Math.max(-50, Math.min(50, (Number(deltaY) || 0) / unit))
  return Math.pow(ZOOM_STEP, (-amount / 50) * 2.5)
}

/**
 * What a wheel/trackpad gesture means, the way Excalidraw reads it:
 * ctrl/meta (a pinch also reports ctrl) zooms, shift scrolls horizontally,
 * everything else scrolls the canvas.
 */
export function wheelIntent(event) {
  if (event?.ctrlKey === true || event?.metaKey === true) return 'zoom'
  if (event?.shiftKey === true) return 'pan-x'
  return 'pan'
}

/** Zoom around one host-relative point, keeping the scene point under it. */
export function zoomAt(view, point, factor, limits = {}) {
  const min = limits.min ?? USER_MIN_SCALE
  const max = limits.max ?? USER_MAX_SCALE
  const scale = Math.min(max, Math.max(min, view.scale * factor))
  const applied = scale / view.scale
  return {
    scale,
    x: point.x - (point.x - view.x) * applied,
    y: point.y - (point.y - view.y) * applied,
  }
}

export function panBy(view, dx, dy) {
  return { scale: view.scale, x: view.x + dx, y: view.y + dy }
}

// The renderer pads both sides equally. Scene coordinates can start anywhere,
// including far outside the positive quadrant of the SVG.
function sceneCentre({ bounds, width, height }) {
  return bounds
    ? { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }
    : { x: width / 2, y: height / 2 }
}

/** Host-relative screen point -> scene coordinates (the box is centred). */
export function screenToScene(view, rendered, point) {
  const centre = sceneCentre(rendered)
  return {
    x: (point.x - view.x) / view.scale + centre.x,
    y: (point.y - view.y) / view.scale + centre.y,
  }
}

/** Scene coordinates -> host-relative screen point. */
export function sceneToScreen(view, rendered, point) {
  const centre = sceneCentre(rendered)
  return {
    x: (point.x - centre.x) * view.scale + view.x,
    y: (point.y - centre.y) * view.scale + view.y,
  }
}

/** Union of the selected geometries' (rotated) scene bounds, or null. */
export function selectionBounds(geometries, ids) {
  if (!Array.isArray(geometries) || !Array.isArray(ids) || ids.length === 0) return null
  const wanted = new Set(ids)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let any = false
  for (const geometry of geometries) {
    if (!wanted.has(geometry.id)) continue
    const box = geometry.box
    const angle = geometry.angle ?? 0
    const cos = Math.abs(Math.cos(angle))
    const sin = Math.abs(Math.sin(angle))
    const halfW = (box.width * cos + box.height * sin) / 2
    const halfH = (box.width * sin + box.height * cos) / 2
    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    any = true
    minX = Math.min(minX, cx - halfW)
    minY = Math.min(minY, cy - halfH)
    maxX = Math.max(maxX, cx + halfW)
    maxY = Math.max(maxY, cy + halfH)
  }
  return any ? { minX, minY, maxX, maxY } : null
}

/** The selection rectangle in scene coordinates, normalised. */
export function marqueeRect(sceneA, sceneB) {
  return {
    minX: Math.min(sceneA.x, sceneB.x),
    minY: Math.min(sceneA.y, sceneB.y),
    maxX: Math.max(sceneA.x, sceneB.x),
    maxY: Math.max(sceneA.y, sceneB.y),
  }
}

/** Scene bounds -> the on-screen box (kept axis-aligned, rotated in CSS). */
export function geometryScreenBox(view, rendered, geometry) {
  const box = geometry.box
  const angle = geometry.angle ?? 0
  const width = Math.abs(box.width) * view.scale
  const height = Math.abs(box.height) * view.scale
  const centre = sceneToScreen(view, rendered, {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  })
  return {
    left: centre.x - width / 2,
    top: centre.y - height / 2,
    width,
    height,
    rotate: angle,
  }
}

export function fitScaleFor(rendered, width, height) {
  if (rendered === null || rendered.width <= 0 || rendered.height <= 0) return 1
  if (width < 8 || height < 8) return 1
  const raw = Math.min(width / rendered.width, height / rendered.height) * FIT_MARGIN
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, raw))
}
