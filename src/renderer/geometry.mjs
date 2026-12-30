import { MAX_COORD, clampCoord, SUPPORTED_TYPE_SET, isFiniteNumber } from './primitives.mjs'

export function normalizeBox(el) {
  if (!el || typeof el !== 'object') return null;
  let { x, y, width, height } = el;
  if (
    !isFiniteNumber(x) ||
    !isFiniteNumber(y) ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(height)
  ) {
    return null;
  }
  if (width < 0) {
    x += width;
    width = -width;
  }
  x = clampCoord(x);
  y = clampCoord(y);
  width = Math.min(clampCoord(width), MAX_COORD * 2);
  height = Math.min(clampCoord(height), MAX_COORD * 2);
  if (height < 0) {
    y += height;
    height = -height;
  }
  // Reject boxes whose far corner overflows to Infinity.
  if (!isFiniteNumber(x + width) || !isFiniteNumber(y + height)) return null;
  return { x, y, width, height };
}

export function linearPoints(el) {
  if (!Array.isArray(el.points) || el.points.length < 2) return null;
  const points = [];
  for (const point of el.points) {
    let px;
    let py;
    if (Array.isArray(point)) {
      px = point[0];
      py = point[1];
    } else if (point && typeof point === 'object') {
      px = point.x;
      py = point.y;
    } else {
      return null;
    }
    if (!isFiniteNumber(px) || !isFiniteNumber(py)) return null;
    // Points are added to the element origin: clamp before the sum overflows.
    const x = clampCoord(clampCoord(el.x) + clampCoord(px));
    const y = clampCoord(clampCoord(el.y) + clampCoord(py));
    points.push([x, y]);
  }
  return points;
}

function boundsOfPoints(points) {
  if (!Array.isArray(points) || points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (!isFiniteNumber(x) || !isFiniteNumber(y)) return null;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

function rotateBoxBounds(box, angle) {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x + box.width, box.y + box.height],
    [box.x, box.y + box.height],
  ]) {
    const dx = px - cx;
    const dy = py - cy;
    const x = cx + dx * cos - dy * sin;
    const y = cy + dx * sin + dy * cos;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

export function polylineMidpoint(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  if (!(total > 0)) return { x: points[0][0], y: points[0][1] };
  let remaining = total / 2;
  for (let i = 1; i < points.length; i += 1) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const segment = Math.hypot(x1 - x0, y1 - y0);
    if (segment >= remaining && segment > 0) {
      const t = remaining / segment;
      return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t };
    }
    remaining -= segment;
  }
  const last = points[points.length - 1];
  return { x: last[0], y: last[1] };
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export function inspect(el) {
  if (!el || typeof el !== 'object' || Array.isArray(el)) {
    return { ok: false, reason: 'invalid-element' };
  }
  if (el.isDeleted === true) return { ok: false, reason: 'deleted' };
  if (!SUPPORTED_TYPE_SET.has(el.type)) return { ok: false, reason: 'unknown-type' };
  const box = normalizeBox(el);
  if (!box) return { ok: false, reason: 'bad-geometry' };
  if (el.type === 'arrow' || el.type === 'line') {
    const points = linearPoints(el);
    if (!points) return { ok: false, reason: 'bad-points' };
    return { ok: true, box, points };
  }
  if (el.type === 'text' && (typeof el.text !== 'string' || el.text.length === 0)) {
    return { ok: false, reason: 'empty-text' };
  }
  return { ok: true, box };
}

/**
 * Axis-aligned union of the renderable elements' geometry.
 * Rotation is accounted for by rotating the corners around the element centre.
 * Returns `null` when nothing renderable is present.
 */
export function sceneBounds(elements) {
  if (!Array.isArray(elements)) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;

  for (const el of elements) {
    let info;
    try {
      info = inspect(el);
    } catch {
      continue;
    }
    if (!info.ok) continue;
    let bounds = info.points ? boundsOfPoints(info.points) : {
      minX: info.box.x,
      minY: info.box.y,
      maxX: info.box.x + info.box.width,
      maxY: info.box.y + info.box.height,
    };
    if (!bounds) continue;
    if (isFiniteNumber(el.angle) && el.angle !== 0) {
      bounds = rotateBoxBounds(info.box, el.angle);
    }
    if (bounds.maxX < bounds.minX || bounds.maxY < bounds.minY) continue;
    any = true;
    if (bounds.minX < minX) minX = bounds.minX;
    if (bounds.minY < minY) minY = bounds.minY;
    if (bounds.maxX > maxX) maxX = bounds.maxX;
    if (bounds.maxY > maxY) maxY = bounds.maxY;
  }

  if (!any) return null;
  return { minX, minY, maxX, maxY };
}

/* ------------------------------------------------------------------ */
/* Selection geometry (preview-only hit testing)                       */
/* ------------------------------------------------------------------ */

/**
 * The selectable geometry of every renderable element, in scene coordinates and
 * in paint order (the last entry is the topmost element).
 *
 * @param {Array<object>} elements
 * @returns {Array<{id: string, index: number, type: string, box: object, angle: number, points: Array<[number,number]>|null}>}
 */
export function elementGeometries(elements) {
  const result = [];
  if (!Array.isArray(elements)) return result;
  for (let index = 0; index < elements.length; index += 1) {
    const element = elements[index];
    let info;
    try {
      info = inspect(element);
    } catch {
      continue;
    }
    if (!info.ok) continue;
    result.push({
      id: typeof element.id === 'string' && element.id !== '' ? element.id : `element-${index}`,
      index,
      type: element.type,
      box: info.box,
      angle: isFiniteNumber(element.angle) ? element.angle : 0,
      points: info.points ?? null,
    });
  }
  return result;
}

/** Rotate a point into an element's own (unrotated) coordinate frame. */
function unrotate(point, geometry) {
  const angle = geometry.angle;
  if (angle === 0) return point;
  const cx = geometry.box.x + geometry.box.width / 2;
  const cy = geometry.box.y + geometry.box.height / 2;
  const dx = point.x - cx;
  const dy = point.y - cy;
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

/** Shortest distance from a point to a segment. */
function distanceToSegment(point, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - a[0], point.y - a[1]);
  let t = ((point.x - a[0]) * dx + (point.y - a[1]) * dy) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(point.x - (a[0] + dx * t), point.y - (a[1] + dy * t));
}

/**
 * Whether a scene point is inside (or close enough to) one geometry.
 *
 * Rectangles, ellipses, diamonds and text use their box (with `slop` pixels of
 * tolerance); arrows, lines and freedraw use their polyline, so a click near the
 * stroke works and the empty corner of a diagonal arrow does not.
 *
 * @param {object} geometry an entry of {@link elementGeometries}
 * @param {{x: number, y: number}} point scene coordinates
 * @param {number} [slop=6] tolerance in scene units
 */
export function hitsGeometry(geometry, point, slop = 6) {
  if (geometry === null || geometry === undefined) return false;
  const local = unrotate(point, geometry);
  if (geometry.points !== null) {
    const points = geometry.points;
    if (points.length === 1) return Math.hypot(local.x - points[0][0], local.y - points[0][1]) <= slop;
    for (let index = 1; index < points.length; index += 1) {
      if (distanceToSegment(local, points[index - 1], points[index]) <= slop) return true;
    }
    return false;
  }
  const box = geometry.box;
  const tolerance = geometry.type === 'text' ? 2 : slop;
  return local.x >= box.x - tolerance && local.x <= box.x + box.width + tolerance
    && local.y >= box.y - tolerance && local.y <= box.y + box.height + tolerance;
}

/**
 * The topmost selectable element under a scene point (last painted wins).
 *
 * @param {Array<object>} geometries result of {@link elementGeometries}
 * @param {{x: number, y: number}} point scene coordinates
 * @param {number} [slop=6]
 * @returns {object|null}
 */
export function hitTestGeometry(geometries, point, slop = 6) {
  if (!Array.isArray(geometries)) return null;
  for (let index = geometries.length - 1; index >= 0; index -= 1) {
    if (hitsGeometry(geometries[index], point, slop)) return geometries[index];
  }
  return null;
}

/** Whether an element's (rotated) bounds intersect a marquee rectangle. */
export function intersectsRect(geometry, rect) {
  if (geometry === null || geometry === undefined) return false;
  const bounds = geometry.angle === 0
    ? {
      minX: geometry.box.x, minY: geometry.box.y,
      maxX: geometry.box.x + geometry.box.width, maxY: geometry.box.y + geometry.box.height,
    }
    : rotateBoxBounds(geometry.box, geometry.angle);
  return bounds.maxX >= rect.minX && bounds.minX <= rect.maxX
    && bounds.maxY >= rect.minY && bounds.minY <= rect.maxY;
}

/**
 * Every element a marquee rectangle touches, in paint order.
 *
 * @param {Array<object>} geometries result of {@link elementGeometries}
 * @param {{minX: number, minY: number, maxX: number, maxY: number}} rect
 */
export function elementsInRect(geometries, rect) {
  if (!Array.isArray(geometries)) return [];
  return geometries.filter((geometry) => intersectsRect(geometry, rect));
}
