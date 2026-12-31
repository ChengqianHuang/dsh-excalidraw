import { resolveHostUrl } from '../shared/api.mjs'
import { FONTS } from '../fonts-data.mjs'

const STYLE_ID = 'dsh-excalidraw-styles'
const CSS = `
.dsh-xcal { display:flex; flex-direction:column; height:100%; min-height:0; font-size:12px; color:currentColor; background:transparent; }
/* The native conversation view fills the conversation pane, which may not be a
 flex column with a definite height: give it the frame it expects. */
.dsh-xcal-native { position:relative; min-height:320px; height:100%; }
.dsh-xcal-head { display:flex; align-items:center; gap:8px; padding:8px 10px; border-bottom:1px solid rgba(128,128,128,.22); flex:0 0 auto; }
.dsh-xcal-titles { display:flex; flex-direction:column; min-width:0; flex:1 1 auto; }
.dsh-xcal-title { font-weight:600; font-size:13px; line-height:1.2; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.dsh-xcal-sub { font-size:11px; opacity:.62; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.dsh-xcal-rev { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:10px; opacity:.6; padding:2px 6px; border:1px solid rgba(128,128,128,.28); border-radius:999px; white-space:nowrap; }
.dsh-xcal-btn { appearance:none; border:1px solid rgba(128,128,128,.32); background:transparent; color:inherit; border-radius:6px; font:inherit; font-size:11px; line-height:1; padding:6px 9px; cursor:pointer; white-space:nowrap; }
.dsh-xcal-btn:hover:not(:disabled) { background:rgba(128,128,128,.14); }
.dsh-xcal-btn:disabled { opacity:.45; cursor:default; }
.dsh-xcal-btn-primary { border-color:#3b5bdb; color:#3b5bdb; }
.dsh-xcal-tools { display:flex; align-items:center; gap:6px; padding:6px 10px; border-bottom:1px solid rgba(128,128,128,.14); flex:0 0 auto; }
.dsh-xcal-select { appearance:none; border:1px solid rgba(128,128,128,.32); background:transparent; color:inherit; border-radius:6px; font:inherit; font-size:11px; padding:5px 6px; max-width:170px; }
.dsh-xcal-canvas { position:relative; flex:1 1 auto; min-height:0; overflow:hidden; cursor:grab; touch-action:none; background:transparent; }
.dsh-xcal-canvas.dragging { cursor:grabbing; }
.dsh-xcal-canvas:focus-visible { outline:2px solid #6965db; outline-offset:-2px; }
.dsh-xcal-sel, .dsh-xcal-marquee { position:absolute; left:50%; top:50%; box-sizing:border-box; pointer-events:none; }
.dsh-xcal-sel { border:1.5px solid #6965db; border-radius:4px; }
.dsh-xcal-marquee { border:1px solid #6965db; background:rgba(105,101,219,.10); border-radius:2px; }
.dsh-xcal-hint { position:absolute; left:10px; bottom:10px; font-size:10px; opacity:.58; pointer-events:none; max-width:60%; }
.dsh-xcal-zoom { position:absolute; right:10px; bottom:10px; display:flex; align-items:center; gap:2px; padding:2px; border:1px solid rgba(128,128,128,.28); border-radius:8px; background:rgba(127,127,127,.10); }
.dsh-xcal-zbtn { appearance:none; border:0; background:transparent; color:inherit; font:inherit; font-size:11px; line-height:1; min-width:24px; height:24px; padding:0 6px; border-radius:6px; cursor:pointer; }
.dsh-xcal-zbtn:hover { background:rgba(128,128,128,.16); }
.dsh-xcal-viewport { position:absolute; inset:0; pointer-events:none; }
.dsh-xcal-viewport > div { position:absolute; left:50%; top:50%; }
.dsh-xcal-viewport > div > svg { display:block; width:100%; height:100%; max-width:none; max-height:none; }
.dsh-xcal-note { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; text-align:center; padding:24px; opacity:.7; font-size:12px; line-height:1.6; pointer-events:none; }
.dsh-xcal-note-error { color:#c92a2a; opacity:.95; }
.dsh-xcal-foot { display:flex; align-items:center; gap:8px; padding:6px 10px; border-top:1px solid rgba(128,128,128,.14); font-size:10px; opacity:.72; flex:0 0 auto; }
.dsh-xcal-dot { width:6px; height:6px; border-radius:50%; background:#40c057; flex:0 0 auto; }
.dsh-xcal-dot.stale { background:#fab005; }
.dsh-xcal-dot.error { background:#fa5252; }
.dsh-xcal-grow { flex:1 1 auto; }
`

/** The URL one shipped font is served from (versioned: the route is immutable). */
export function fontUrl(ctx, font) {
  const relative = `excalidraw/fonts/${encodeURIComponent(font.file)}${font.version ? `?v=${font.version}` : ''}`
  return String(resolveHostUrl(ctx, relative))
}

/** One `@font-face` rule for a shipped font, or '' when it cannot be resolved. */
export function fontFaceRule(ctx, font) {
  const url = fontUrl(ctx, font)
  if (url === '') return ''
  const range = font.unicodeRange ? `;unicode-range:${font.unicodeRange}` : ''
  return (
    `@font-face{font-family:'${font.family}';src:url("${url}") format("woff2");` +
    `font-weight:${font.weight ?? 400};font-style:${font.style ?? 'normal'};font-display:swap${range}}`
  )
}

/**
 * Register the Excalidraw web fonts the plugin ships (CONTRACT §6). The files
 * are served by the host half from the package itself, so no third-party
 * request is made while rendering a scene.
 */
export function injectFontFaces(ctx) {
  if (typeof document === 'undefined' || typeof document.head?.appendChild !== 'function') {
    return () => {}
  }
  // Idempotent: a second apply (hot reload, two mount points) reuses the rules
  // already in the document instead of stacking another <style>.
  const existing =
    typeof document.head.querySelector === 'function'
      ? document.head.querySelector('[data-dsh-excalidraw="fonts"]')
      : null
  if (existing !== null) return () => {}
  const rules = FONTS.map((font) => fontFaceRule(ctx, font)).filter((rule) => rule !== '')
  if (rules.length === 0) return () => {}
  const element = document.createElement('style')
  element.setAttribute('data-dsh-excalidraw', 'fonts')
  element.textContent = rules.join('\n')
  document.head.appendChild(element)
  // User-supplied fonts (config.extraFontsDir) arrive asynchronously; a failed
  // fetch must never affect the bundled faces already applied.
  fetchExtraFonts(ctx, element).catch(() => {})
  return () => {
    element.remove?.()
  }
}

/** Append `@font-face` rules for the fonts the user supplied (Excalifont). */
export async function fetchExtraFonts(ctx, element) {
  // Only a real page has a navigator; a non-browser host (tests, SSR) must not
  // open a network probe for optional fonts.
  if (typeof navigator === 'undefined' || typeof navigator.userAgent !== 'string') return
  // Optional fonts must never hold the page open: bound the probe and always
  // clear its timer (a lingering timeout keeps a test process alive).
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller === null ? null : setTimeout(() => controller.abort(), 4000)
  let listed
  try {
    listed = await fetch(String(resolveHostUrl(ctx, 'excalidraw/api/fonts')), {
      credentials: 'same-origin',
      ...(controller === null ? {} : { signal: controller.signal }),
    })
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
  if (!listed.ok) return
  const body = await listed.json()
  const extra = Array.isArray(body?.extra) ? body.extra : []
  const rules = extra
    .map((font) => {
      if (typeof font?.family !== 'string' || typeof font?.url !== 'string') return ''
      const url = String(resolveHostUrl(ctx, font.url.replace(/^\/+/, '')))
      const range = font.unicodeRange ? `;unicode-range:${font.unicodeRange}` : ''
      return (
        `@font-face{font-family:'${font.family}';src:url("${url}") format("woff2");` +
        `font-weight:${font.weight ?? 400};font-style:${font.style ?? 'normal'};font-display:swap${range}}`
      )
    })
    .filter((rule) => rule !== '')
  if (rules.length === 0) return
  element.textContent = `${element.textContent}\n${rules.join('\n')}`
}

export function ensureStyles() {
  if (typeof document === 'undefined') return () => {}
  if (document.getElementById(STYLE_ID) !== null) return () => {}
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
  return () => {
    if (style.parentNode !== null) style.parentNode.removeChild(style)
  }
}
