import { DEFAULT_STROKE, isFiniteNumber, fmt, escapeXml, cssColor } from './primitives.mjs'

export function strokeWidthOf(el) {
  if (isFiniteNumber(el.strokeWidth)) {
    return el.strokeWidth > 0 ? Math.min(el.strokeWidth, 100) : 1;
  }
  return 2;
}

export function dashArrayOf(style, strokeWidth) {
  if (style === 'dashed') return `${fmt(strokeWidth * 4)} ${fmt(strokeWidth * 2)}`;
  if (style === 'dotted') return `${fmt(strokeWidth * 0.1)} ${fmt(strokeWidth * 2)}`;
  return null;
}

export function opacityOf(el) {
  if (!isFiniteNumber(el.opacity)) return null;
  const clamped = Math.max(0, Math.min(100, el.opacity));
  if (clamped >= 100) return null;
  return fmt(clamped / 100);
}

/**
 * Register (once) the SVG `<pattern>` that draws a hachure/cross-hatch fill the
 * way Excalidraw does — parallel strokes, not a solid tint — and return its id.
 *
 * The tile stays axis-aligned and the *pattern transform* rotates it: rotating a
 * line inside a tiny tile clips it against the tile edge (which drew single
 * pixels instead of strokes). Cross-hatch layers a second, opposite-angle tile
 * through a pattern whose content references the first one.
 */
function hatchPatternOf(hatch, style, color, strokeWidth) {
  if (!hatch || !(hatch.ids instanceof Map) || !Array.isArray(hatch.defs)) return null;
  const gap = Math.max(4, Math.min(24, strokeWidth * 4));
  const width = Math.max(1, strokeWidth);
  const key = `${style}|${color}|${fmt(gap)}|${fmt(width)}`;
  const existing = hatch.ids.get(key);
  if (existing !== undefined) return existing;
  const id = `hatch-${hatch.ids.size + 1}`;
  hatch.ids.set(key, id);
  const tile = (angle) => `<pattern id="${id}-${angle < 0 ? 'b' : 'a'}" patternUnits="userSpaceOnUse" `
    + `width="${fmt(gap)}" height="${fmt(gap)}" patternTransform="rotate(${angle})">`
    + `<line x1="${fmt(gap / 2)}" y1="0" x2="${fmt(gap / 2)}" y2="${fmt(gap)}" stroke="${color}" `
    + `stroke-width="${fmt(width)}"/></pattern>`;
  if (style === 'cross-hatch') {
    hatch.defs.push(tile(41), tile(-41));
    hatch.defs.push(
      `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${fmt(gap)}" height="${fmt(gap)}">`
        + `<rect width="${fmt(gap)}" height="${fmt(gap)}" fill="url(#${id}-a)"/>`
        + `<rect width="${fmt(gap)}" height="${fmt(gap)}" fill="url(#${id}-b)"/></pattern>`,
    );
  } else {
    hatch.defs.push(
      `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${fmt(gap)}" height="${fmt(gap)}" `
        + `patternTransform="rotate(${style === 'zigzag' ? 0 : 41})">`
        + `<line x1="${fmt(gap / 2)}" y1="0" x2="${fmt(gap / 2)}" y2="${fmt(gap)}" stroke="${color}" `
        + `stroke-width="${fmt(width)}"/></pattern>`,
    );
  }
  return id;
}

function fillAttrsOf(el, hatch) {
  const fill = cssColor(el.backgroundColor, 'none');
  if (fill === 'none') return 'fill="none"';
  const style = el.fillStyle;
  if (style === 'hachure' || style === 'cross-hatch' || style === 'zigzag') {
    const id = hatchPatternOf(hatch, style, fill, strokeWidthOf(el));
    if (id !== null) return `fill="url(#${id})"`;
    // No pattern registry (a caller rendering one element): keep a light tint.
    return `fill="${fill}" fill-opacity="0.35"`;
  }
  return `fill="${fill}"`;
}

export function commonPaint(el, hatch) {
  const strokeWidth = strokeWidthOf(el);
  const attrs = [
    fillAttrsOf(el, hatch),
    `stroke="${cssColor(el.strokeColor, DEFAULT_STROKE)}"`,
    `stroke-width="${fmt(strokeWidth)}"`,
  ];
  const dash = dashArrayOf(el.strokeStyle, strokeWidth);
  if (dash) {
    attrs.push(`stroke-dasharray="${dash}"`);
    if (el.strokeStyle === 'dotted') attrs.push('stroke-linecap="round"');
  }
  const opacity = opacityOf(el);
  if (opacity) attrs.push(`opacity="${opacity}"`);
  return attrs.join(' ');
}

export function group(type, id, inner, transform = '') {
  const idAttr =
    typeof id === 'string' && id.length > 0 ? ` data-id="${escapeXml(id)}"` : '';
  return `<g data-el="${type}"${idAttr}${transform}>${inner}</g>`;
}

export function rotationFor(el, box) {
  if (!isFiniteNumber(el.angle) || el.angle === 0) return '';
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const degrees = (el.angle * 180) / Math.PI;
  return ` transform="rotate(${fmt(degrees)} ${fmt(cx)} ${fmt(cy)})"`;
}

export function cornerRadiusOf(el, box) {
  if (!el.roundness || typeof el.roundness !== 'object') return 0;
  const type = el.roundness.type;
  if (type !== 1 && type !== 2 && type !== 3) return 0;
  const shortest = Math.min(box.width, box.height);
  if (!(shortest > 0)) return 0;
  const radius = Math.min(32, shortest * 0.25);
  return radius >= 0.5 ? radius : 0;
}
