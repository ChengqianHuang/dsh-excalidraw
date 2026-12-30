import { resolveHostUrl } from '../shared/api.mjs'
import { fontUrl } from './styles.mjs'
import { fontStackOf, renderScene } from '../renderer.mjs'
import { FONTS } from '../fonts-data.mjs'

const MAX_PNG_DIMENSION = 2048;
const MIN_PNG_SCALE = 0.0005;
function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Save the rendered SVG as a file; the tab keeps no server-side state. */
/** Which shipped family a scene `fontFamily` key maps to (0 = none shipped). */
const SHIPPED_FAMILY = Object.freeze({
  // Family 5 falls through to Virgil in the renderer stack (Excalifont is not
  // redistributable), so its exports need Virgil embedded too.
  1: 'Virgil',
  5: 'Virgil',
  7: 'Lilita One',
  8: 'Comic Shanns',
});
/** Families 2/3/4/6 render with system fonts: nothing to embed. */
const SYSTEM_FAMILY_KEYS = new Set([2, 3, 4, 6]);

/** Base64 of an ArrayBuffer, chunked so a 56 KB font cannot blow the stack. */
export function base64Of(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/**
 * The `@font-face` rules an export needs, with the font bytes embedded.
 *
 * A downloaded SVG (and the `<img>` the PNG path rasterises) is a separate
 * document: the page's `@font-face` rules do not apply inside it, so the bytes
 * have to travel with the file. Only the families the scene actually uses are
 * embedded.
 */
// Fetched font bytes, kept for the page's lifetime: a second export must not
// re-download ~135 KB of woff2.
const fontBytes = new Map();
/** The renderer's fallback family key when an element's fontFamily is unusable. */
const DEFAULT_FAMILY_KEY = 5;

/** Parse a CSS `unicode-range` list into `[lo, hi]` pairs. */
export function parseUnicodeRange(value) {
  if (typeof value !== 'string' || value === '') return null;
  const ranges = [];
  for (const part of value.split(',')) {
    const match = /^\s*U\+([0-9a-f]+)(?:-([0-9a-f]+))?\s*$/i.exec(part);
    if (match === null) continue;
    const lo = Number.parseInt(match[1], 16);
    const hi = match[2] === undefined ? lo : Number.parseInt(match[2], 16);
    if (Number.isFinite(lo) && Number.isFinite(hi)) ranges.push([lo, hi]);
  }
  return ranges.length === 0 ? null : ranges;
}

/** Whether any character of `text` falls inside the given range list. */
export function matchesUnicodeRange(range, text) {
  const ranges = parseUnicodeRange(range);
  if (ranges === null) return true;
  for (const character of text) {
    const code = character.codePointAt(0);
    if (ranges.some(([lo, hi]) => code >= lo && code <= hi)) return true;
  }
  return false;
}

/** Every shipped family and character a scene actually draws text with. */
export function fontCharacters(scene) {
  const families = new Set();
  let characters = '';
  const add = (rawKey, text) => {
    const key = Number(rawKey ?? DEFAULT_FAMILY_KEY);
    if (SYSTEM_FAMILY_KEYS.has(key)) return;
    const family = SHIPPED_FAMILY[key] ?? SHIPPED_FAMILY[DEFAULT_FAMILY_KEY];
    if (family === undefined) return;
    families.add(family);
    characters += String(text ?? '');
  };
  for (const element of scene?.elements ?? []) {
    if (element === null || typeof element !== 'object' || element.isDeleted === true) continue;
    if (element.type === 'text') add(element.fontFamily, element.text);
    else if (element.type === 'frame' && typeof element.name === 'string' && element.name !== '') {
      add(DEFAULT_FAMILY_KEY, element.name);
    }
  }
  return { families, characters };
}

/** The extra fonts the host lists (cached for the page's lifetime). */
let extraFontList = null;
async function extraFontEntries(ctx) {
  if (extraFontList !== null) return extraFontList;
  try {
    const response = await fetch(String(resolveHostUrl(ctx, 'excalidraw/api/fonts')), { credentials: 'same-origin' });
    if (!response.ok) return [];
    const body = await response.json();
    extraFontList = Array.isArray(body?.extra) ? body.extra : [];
  } catch {
    return [];
  }
  return extraFontList;
}

/** Every family name in the renderer stack of a used font key. */
function stackNamesOf(scene) {
  const names = new Set();
  for (const element of scene?.elements ?? []) {
    if (element === null || typeof element !== 'object' || element.isDeleted === true) continue;
    let key;
    if (element.type === 'text') key = element.fontFamily ?? DEFAULT_FAMILY_KEY;
    else if (element.type === 'frame' && typeof element.name === 'string' && element.name !== '') key = DEFAULT_FAMILY_KEY;
    else continue;
    const stack = typeof fontStackOf === 'function' ? fontStackOf(key) : '';
    for (const name of String(stack).split(',')) {
      const clean = name.trim().replace(/^['"]|['"]$/g, '');
      if (clean !== '') names.add(clean);
    }
  }
  return names;
}

/** Embed a user-supplied font's bytes for an export (round 17). */
async function embedExtraFonts(ctx, scene, embedded, rules) {
  const names = stackNamesOf(scene);
  if (names.size === 0) return;
  const entries = await extraFontEntries(ctx);
  for (const entry of entries) {
    if (typeof entry?.family !== 'string' || typeof entry?.url !== 'string') continue;
    if (!names.has(entry.family) || embedded.has(entry.family)) continue;
    try {
      const response = await fetch(String(resolveHostUrl(ctx, entry.url.replace(/^\/+/, ''))), { credentials: 'same-origin' });
      if (!response.ok) continue;
      const data = base64Of(await response.arrayBuffer());
      const range = entry.unicodeRange ? `;unicode-range:${entry.unicodeRange}` : '';
      rules.push(`@font-face{font-family:'${entry.family}';src:url(data:font/woff2;base64,${data}) format("woff2");`
        + `font-weight:${entry.weight ?? 400};font-style:${entry.style ?? 'normal'}${range}}`);
      embedded.add(entry.family);
    } catch {
      /* a missing user font never blocks the export */
    }
  }
}

/** The embedded font rules for a scene, plus the families they cover. */
export async function exportFonts(ctx, scene) {
  const { families: used, characters } = fontCharacters(scene);
  if (used.size === 0) return { css: '', families: [] };
  const embedded = new Set();
  const rules = [];
  for (const font of FONTS) {
    if (!used.has(font.family)) continue;
    // Skip subsets whose unicode range shares no character with the scene.
    if (font.unicodeRange && !matchesUnicodeRange(font.unicodeRange, characters)) continue;
    try {
      let data = fontBytes.get(font.file);
      if (data === undefined) {
        const response = await fetch(fontUrl(ctx, font));
        if (!response.ok) continue;
        data = base64Of(await response.arrayBuffer());
        fontBytes.set(font.file, data);
      }
      const range = font.unicodeRange ? `;unicode-range:${font.unicodeRange}` : '';
      rules.push(`@font-face{font-family:'${font.family}';src:url(data:font/woff2;base64,${data}) format("woff2");`
        + `font-weight:${font.weight ?? 400};font-style:${font.style ?? 'normal'}${range}}`);
      embedded.add(font.family);
    } catch {
      /* one missing font must not block the export */
    }
  }
  await embedExtraFonts(ctx, scene, embedded, rules);
  return { css: rules.join('\n'), families: [...embedded] };
}

/** Backwards-compatible convenience: just the CSS for a scene's fonts. */
export async function embeddedFontCss(ctx, scene) {
  return (await exportFonts(ctx, scene)).css;
}

/** Human-readable provenance/licence notice for the embedded families. */
export function fontNotice(families) {
  const names = Array.isArray(families) ? families : [];
  if (names.length === 0) return '';
  const licences = names.map((family) => {
    if (family === 'Comic Shanns') return 'Comic Shanns (MIT, Copyright (c) 2018 Shannon Miwa and contributors)';
    if (family === 'Virgil') return 'Virgil (SIL OFL 1.1)';
    if (family === 'Lilita One') return 'Lilita One (SIL OFL 1.1, Copyright (c) 2011 Juan Montoreano)';
    return family;
  });
  return `Rendered by dsh-excalidraw. Embedded fonts: ${licences.join('; ')}. `
    + 'Licence texts ship with the plugin (fonts/ directory).';
}

/** The index of the `>` that closes the root `<svg …>` tag, or -1. */
export function rootTagEnd(svg) {
  if (typeof svg !== 'string') return -1;
  const start = svg.indexOf('<svg');
  if (start < 0) return -1;
  let quote = null;
  for (let index = start + 4; index < svg.length; index += 1) {
    const character = svg[index];
    if (quote !== null) {
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === '>') return index;
  }
  return -1;
}

/** Insert markup right inside the root `<svg>` element (no prolog, no self-closing root). */
export function injectIntoRoot(svg, inner) {
  const end = rootTagEnd(svg);
  if (end < 0 || svg[end - 1] === '/') return svg;
  return svg.slice(0, end + 1) + inner + svg.slice(end + 1);
}

/** Insert a `<metadata>` notice right inside the root, after the styles. */
export function withMetadata(svg, notice) {
  if (typeof notice !== 'string' || notice === '') return svg;
  const escaped = notice.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return injectIntoRoot(svg, `<metadata>${escaped}</metadata>`);
}

/** Insert a `<style>` with the given rules right inside the `<svg>` element. */
export function withStyle(svg, css) {
  if (typeof css !== 'string' || css === '') return svg;
  const safe = css.replace(/\]\]>/g, ']]]]><![CDATA[>');
  return injectIntoRoot(svg, `<style type="text/css"><![CDATA[${safe}]]></style>`);
}


/** The self-contained SVG an export writes (fonts embedded + notice). */
export async function exportSvg(ctx, scene, svg) {
  const { css, families } = await exportFonts(ctx, scene);
  const styled = withStyle(svg, css);
  return withMetadata(styled, fontNotice(families));
}

/** The input `downloadPng` rasterises: the SAME self-contained SVG. */
export function pngInput(rendered, selfContained) {
  return { ...rendered, svg: selfContained };
}

/**
 * Everything an export of this scene needs: the self-contained SVG and the
 * rasteriser input. One helper, so the PNG path cannot silently keep using the
 * bare SVG.
 */
export async function exportArtifacts(ctx, scene, rendered) {
  const svg = await exportSvg(ctx, scene, rendered.svg);
  return { svg, png: pngInput(rendered, svg) };
}

export async function downloadSvg(filename, svg) {
  downloadBlob(`${filename}.svg`, new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
}

/**
 * Rasterise the SVG through an <img> and one canvas — no rasteriser ships
 * with the plugin, and this stays inside the browser's own codecs.
 */
export async function downloadPng(filename, rendered) {
  const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(rendered.svg)}`;
  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('the SVG could not be rasterised'));
    image.src = svgUrl;
  });
  const longest = Math.max(rendered.width, 1, rendered.height);
  // Never let the lower clamp break the cap: a 200 000-unit scene must still
  // come out at most MAX_PNG_DIMENSION pixels on its long side.
  const scale = Math.min(2, Math.max(MIN_PNG_SCALE, MAX_PNG_DIMENSION / longest));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(rendered.width * scale));
  canvas.height = Math.max(1, Math.round(rendered.height * scale));
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no 2d context');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((value) => (value === null ? reject(new Error('the PNG could not be encoded')) : resolve(value)), 'image/png');
  });
  downloadBlob(`${filename}.png`, blob);
}

/* ------------------------------------------------------------------ */
/* canvas                                                              */
/* ------------------------------------------------------------------ */

/** Render one scene, turning a renderer crash into an error state. */
export function renderSafely(scene) {
  if (scene === null || scene === undefined) return null;
  try {
    // A scene that carries its own canvas colour keeps it here too: light
    // strokes drawn on a dark canvas would otherwise disappear against the
    // default white backing.
    const stored = scene.appState !== null && typeof scene.appState === 'object' ? scene.appState.viewBackgroundColor : undefined;
    const background = typeof stored === 'string' && stored.trim() !== '' ? stored : true;
    return renderScene(scene.elements, { padding: 24, background, files: scene.files });
  } catch (error) {
    return { svg: '', width: 0, height: 0, error: String(error?.message ?? error) };
  }
}
