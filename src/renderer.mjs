// Shared by the DSH conversation view, file preview and host SVG export.
export { SUPPORTED_TYPES, escapeXml, fontStackOf } from './renderer/primitives.mjs'
export { arrowHeadPath } from './renderer/arrows.mjs'
export { sceneBounds, elementGeometries, hitsGeometry, hitTestGeometry, intersectsRect, elementsInRect } from './renderer/geometry.mjs'
import { DEFAULT_PADDING, isFiniteNumber, fmt, cssColor } from './renderer/primitives.mjs'
import { inspect, sceneBounds } from './renderer/geometry.mjs'
import { renderRectangle, renderEllipse, renderDiamond, renderLinear, renderFrame, renderImage } from './renderer/shapes.mjs'
import { renderText } from './renderer/text.mjs'

function renderElement(el, info, state) {
  switch (el.type) {
    case 'rectangle':
      return renderRectangle(el, info, state?.hatch);
    case 'ellipse':
      return renderEllipse(el, info, state?.hatch);
    case 'diamond':
      return renderDiamond(el, info, state?.hatch);
    case 'line':
    case 'arrow':
      return renderLinear(el, info);
    case 'frame':
      return renderFrame(el, info);
    case 'image':
      return renderImage(el, info, state?.files);
    case 'text':
      return renderText(el, info, state);
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ */
/* Public entry point                                                  */
/* ------------------------------------------------------------------ */

function normalizePadding(value) {
  if (!isFiniteNumber(value) || value < 0) return DEFAULT_PADDING;
  return Math.min(value, 100000);
}

/**
 * Render an Excalidraw `elements` array to a standalone SVG string.
 *
 * @param {Array<object>} elements
 * @param {{ padding?: number, background?: boolean | string }} [options]
 * @returns {{ svg: string, width: number, height: number, bounds: object|null,
 *             rendered: number, skipped: Array<{id: any, type: any, reason: string}> }}
 */
export function renderScene(elements, options = {}) {
  const list = Array.isArray(elements) ? elements : [];
  const opts = options && typeof options === 'object' ? options : {};
  const padding = normalizePadding(opts.padding);
  // `true` keeps the historical white backing; a colour string paints exactly
  // that colour, which is how a scene's own `appState.viewBackgroundColor`
  // survives into the read-only view. An empty value means "no backing".
  const background = opts.background === true
    ? '#ffffff'
    : typeof opts.background === 'string' && opts.background.trim() !== ''
      ? cssColor(opts.background, '#ffffff')
      : null;

  const byId = new Map();
  for (const el of list) {
    if (el && typeof el === 'object' && typeof el.id === 'string' && el.id.length > 0) {
      byId.set(el.id, el);
    }
  }

  const bounds = sceneBounds(list);
  const paddedWidth = bounds ? bounds.maxX - bounds.minX + padding * 2 : padding * 2;
  const paddedHeight = bounds ? bounds.maxY - bounds.minY + padding * 2 : padding * 2;
  const width = Math.max(1, paddedWidth);
  const height = Math.max(1, paddedHeight);
  const minX = bounds ? bounds.minX - padding : 0;
  const minY = bounds ? bounds.minY - padding : 0;

  const svgParts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}" height="${fmt(height)}" ` +
      `viewBox="${fmt(minX)} ${fmt(minY)} ${fmt(width)} ${fmt(height)}" fill="none">`,
  ];

  if (background !== null) {
    svgParts.push(
      `<rect data-el="background" x="${fmt(minX)}" y="${fmt(minY)}" ` +
        `width="${fmt(width)}" height="${fmt(height)}" fill="${background}"/>`,
    );
  }

  const hatch = { ids: new Map(), defs: [] };
  const state = { byId, hatch, files: opts.files ?? null };
  const skipped = [];
  let rendered = 0;

  for (let index = 0; index < list.length; index += 1) {
    const el = list[index];
    let info;
    try {
      info = inspect(el);
    } catch {
      skipped.push({ id: null, type: null, reason: 'invalid-element' });
      continue;
    }
    if (!info.ok) {
      skipped.push({
        id: el && typeof el === 'object' ? el.id ?? null : null,
        type: el && typeof el === 'object' ? el.type ?? null : null,
        reason: info.reason,
      });
      continue;
    }
    try {
      const markup = renderElement(el, info, state);
      if (markup) {
        svgParts.push(markup);
        rendered += 1;
      } else {
        skipped.push({
          id: el.id ?? null,
          type: el.type ?? null,
          reason: 'render-error',
        });
      }
    } catch {
      skipped.push({
        id: el.id ?? null,
        type: el.type ?? null,
        reason: 'render-error',
      });
    }
  }

  if (hatch.defs.length > 0) {
    // <defs> may appear after the referencing elements in SVG, but emitting it
    // before the body keeps the file readable and streaming-friendly.
    svgParts.splice(svgParts.length, 0, `<defs>${hatch.defs.join('')}</defs>`);
  }
  svgParts.push('</svg>');
  const svg = `${svgParts.join('\n')}\n`;

  return { svg, width, height, bounds, rendered, skipped };
}
