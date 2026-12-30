export const DEFAULT_PADDING = 24;
/** Coordinates beyond this are clamped: a scene of 1e308 made the viewBox Infinity. */
export const MAX_COORD = 1e7;

/** Clamp one coordinate into the renderable range. */
export function clampCoord(value) {
  return Math.max(-MAX_COORD, Math.min(MAX_COORD, value));
}
export const DEFAULT_STROKE = '#1e1e1e';
export const DEFAULT_FONT_SIZE = 20;
export const DEFAULT_LINE_HEIGHT = 1.25;

export const SUPPORTED_TYPES = Object.freeze([
  'rectangle',
  'ellipse',
  'diamond',
  'line',
  'arrow',
  'text',
  'frame',
  'image',
]);

export const SUPPORTED_TYPE_SET = new Set(SUPPORTED_TYPES);

/**
 * Excalidraw font families, mapped to web-safe fallback stacks. The first name
 * is the real Excalidraw font when it happens to be installed; the fallbacks
 * keep the SVG readable everywhere.
 */
const FONT_FAMILIES = Object.freeze({
  1: "Virgil, 'Segoe Print', 'Comic Sans MS', cursive",
  2: 'Helvetica, Arial, sans-serif',
  3: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace",
  4: "'Liberation Sans', Arial, Helvetica, sans-serif",
  5: "Excalifont, Virgil, 'Comic Sans MS', cursive",
  6: "Nunito, 'Segoe UI', sans-serif",
  7: "'Lilita One', Nunito, 'Segoe UI', sans-serif",
  8: "'Comic Shanns', 'Comic Mono', monospace",
});

/* ------------------------------------------------------------------ */
/* Small validation / formatting helpers                               */
/* ------------------------------------------------------------------ */

export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function positiveNumber(value) {
  return isFiniteNumber(value) && value > 0 ? value : null;
}

/**
 * Format a number for the SVG at most three decimals, never `NaN`, `undefined`
 * or `-0`, and never scientific notation for ordinary scene coordinates.
 */
export function fmt(value) {
  if (!isFiniteNumber(value)) return '0';
  const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
  if (Object.is(rounded, -0)) return '0';
  return String(rounded);
}

/**
 * Escape the four XML metacharacters that matter in both text content and
 * double-quoted attribute values.
 */
export function escapeXml(value) {
  return String(value)
    // A C0 control character is not a legal XML character: it made the whole
    // SVG unparsable (review round 5).
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Accept a CSS colour-ish string from the scene, reject anything that could
 * break out of the attribute or fetch an external resource, and map Excalidraw's
 * `transparent` to SVG's `none`.
 */
export function cssColor(value, fallback) {
  if (typeof value !== 'string') return fallback;
  // Control characters are not legal XML text: strip them before the shape
  // checks, or a hostile colour breaks the whole exported document.
  const trimmed = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, '').trim();
  if (!trimmed) return fallback;
  if (/[<>"'&\r\n]/.test(trimmed)) return fallback;
  if (/url\s*\(/i.test(trimmed)) return fallback;
  if (trimmed.toLowerCase() === 'transparent') return 'none';
  return trimmed;
}

/** The CSS stack the renderer uses for one Excalidraw family key. */
export function fontStackOf(value) {
  const key = typeof value === 'string' ? Number(value) : value;
  if (isFiniteNumber(key) && key !== 0 && FONT_FAMILIES[key]) return FONT_FAMILIES[key];
  return FONT_FAMILIES[5];
}

export function fontFamilyOf(value) {
  if (typeof value === 'string' && value.trim() && !/[<>"&]/.test(value)) {
    return value.trim();
  }
  const key = typeof value === 'string' ? Number(value) : value;
  if (isFiniteNumber(key) && FONT_FAMILIES[key]) return FONT_FAMILIES[key];
  return FONT_FAMILIES[5];
}
