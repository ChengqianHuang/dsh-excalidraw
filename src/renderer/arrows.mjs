import { DEFAULT_STROKE, isFiniteNumber, fmt, cssColor } from './primitives.mjs'

/**
 * One arrowhead as SVG markup, in absolute scene coordinates.
 *
 * @param {Array<[number, number]>} points absolute polyline points
 * @param {boolean} atStart true for the first point, false for the last
 * @param {string} type `arrow`, `triangle`, `triangle_outline`, `bar`, `dot`
 *   or `circle`; anything else (including `null`/`none`) draws nothing
 * @param {number} [strokeWidth=2]
 * @param {string} [strokeColor='#1e1e1e']
 * @returns {string} markup, or an empty string when there is no head
 */
export function arrowHeadPath(
  points,
  atStart,
  type,
  strokeWidth = 2,
  strokeColor = DEFAULT_STROKE,
) {
  if (!Array.isArray(points) || points.length < 2) return '';
  const kind = typeof type === 'string' ? type.toLowerCase() : '';
  if (!kind || kind === 'none' || kind === 'null' || kind === 'undefined') return '';

  const tipIndex = atStart ? 0 : points.length - 1;
  const tip = points[tipIndex];
  if (!Array.isArray(tip) || !isFiniteNumber(tip[0]) || !isFiniteNumber(tip[1])) {
    return '';
  }

  let previous = null;
  if (atStart) {
    for (let i = 1; i < points.length; i += 1) {
      if (Math.hypot(points[i][0] - tip[0], points[i][1] - tip[1]) > 1e-6) {
        previous = points[i];
        break;
      }
    }
  } else {
    for (let i = points.length - 2; i >= 0; i -= 1) {
      if (Math.hypot(points[i][0] - tip[0], points[i][1] - tip[1]) > 1e-6) {
        previous = points[i];
        break;
      }
    }
  }
  if (!previous) return '';

  const direction = Math.atan2(tip[1] - previous[1], tip[0] - previous[0]);
  const sw = isFiniteNumber(strokeWidth) && strokeWidth > 0 ? Math.min(strokeWidth, 100) : 2;
  const size = Math.max(12, Math.min(30, sw * 6));
  const ux = Math.cos(direction);
  const uy = Math.sin(direction);
  const px = -uy;
  const py = ux;
  const stroke = cssColor(strokeColor, DEFAULT_STROKE);

  const bx1 = tip[0] - ux * size + px * size * 0.55;
  const by1 = tip[1] - uy * size + py * size * 0.55;
  const bx2 = tip[0] - ux * size - px * size * 0.55;
  const by2 = tip[1] - uy * size - py * size * 0.55;

  if (kind === 'arrow') {
    return (
      `<path d="M ${fmt(bx1)} ${fmt(by1)} L ${fmt(tip[0])} ${fmt(tip[1])} ` +
      `L ${fmt(bx2)} ${fmt(by2)}" fill="none" stroke="${stroke}" ` +
      `stroke-width="${fmt(sw)}" stroke-linecap="round" stroke-linejoin="round"/>`
    );
  }
  if (kind === 'triangle' || kind === 'triangle_outline') {
    const fill = kind === 'triangle' ? stroke : 'none';
    return (
      `<path d="M ${fmt(tip[0])} ${fmt(tip[1])} L ${fmt(bx1)} ${fmt(by1)} ` +
      `L ${fmt(bx2)} ${fmt(by2)} Z" fill="${fill}" stroke="${stroke}" ` +
      `stroke-width="${fmt(sw)}" stroke-linejoin="round"/>`
    );
  }
  if (kind === 'bar') {
    const half = size * 0.6;
    return (
      `<line x1="${fmt(tip[0] + px * half)}" y1="${fmt(tip[1] + py * half)}" ` +
      `x2="${fmt(tip[0] - px * half)}" y2="${fmt(tip[1] - py * half)}" ` +
      `stroke="${stroke}" stroke-width="${fmt(sw)}" stroke-linecap="round"/>`
    );
  }
  if (kind === 'dot' || kind === 'circle') {
    return (
      `<circle cx="${fmt(tip[0])}" cy="${fmt(tip[1])}" r="${fmt(size * 0.35)}" ` +
      `fill="${stroke}" stroke="none"/>`
    );
  }
  // Unknown head types are ignored rather than guessed.
  return '';
}
