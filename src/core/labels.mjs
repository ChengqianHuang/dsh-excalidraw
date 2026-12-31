import { advances } from './font-advances.mjs'

const DEFAULT_NODE_SIZE = 24
const MIN_NODE_SIZE = 20
const NODE_PADDING = 12
const lineHeights = { 2: 1.15, 3: 1.2, 6: 1.35, 7: 1.15, 9: 1.15 }
const positive = (value) => Number.isFinite(value) && value > 0

// The Node host has no DOM. Use the bundled Latin metrics, a full em for
// CJK/fallback glyphs, and zero for combining marks. The editor can supply
// a live measurement of each final line with kerning and font fallback.
function glyphWidth(char, table) {
  const code = char.codePointAt(0)
  if (code >= 32 && code <= 126) return table[code - 32]
  return /[\p{Mark}\u200d]/u.test(char) ? 0 : 1000
}

function wrap(source, size, family, limit) {
  const table = advances[family === 2 ? 9 : family] ?? advances[5]
  const lines = []
  // Wrap in one pass. Never measure a growing prefix for every character.
  for (const paragraph of source.split('\n')) {
    let line = '',
      units = 0
    for (const token of paragraph.match(/[a-z0-9_]+|./gisu) ?? []) {
      let tokenUnits = 0
      for (const char of token) tokenUnits += glyphWidth(char, table)
      if (line && ((units + tokenUnits) * size) / 1000 > limit) {
        lines.push([line, units])
        line = ''
        units = 0
      }
      for (const char of token) {
        const width = glyphWidth(char, table)
        if (line && ((units + width) * size) / 1000 > limit) {
          lines.push([line, units])
          line = ''
          units = 0
        }
        line += char
        units += width
      }
    }
    lines.push([line, units])
  }
  return lines
}

export function fitLabel(box, label, measure) {
  // Match the SVG renderer's legacy size fallback before measuring or wrapping.
  const requested = positive(label.fontSize) ? label.fontSize : label.baseFontSize
  const size = positive(requested) ? Math.max(requested, MIN_NODE_SIZE) : DEFAULT_NODE_SIZE
  const family = Number.isInteger(label.fontFamily) ? label.fontFamily : 5
  const lineHeight = positive(label.lineHeight) ? label.lineHeight : (lineHeights[family] ?? 1.25)
  const original = typeof label.originalText === 'string' && label.originalText ? label.originalText : label.text
  if (!original || typeof original !== 'string' || size > 4096 || lineHeight > 10) return
  const source = original.replace(/\r\n?/g, '\n').replace(/\t/g, '        ')
  // Same inscribed text region as Excalidraw, with a little spare width to
  // accommodate font substitution on a different device.
  const fraction = box.type === 'diamond' ? 0.5 : box.type === 'ellipse' ? Math.SQRT1_2 : 1
  const inset = NODE_PADDING * 2
  const limit = Math.max(size * 4, (box.width ?? 0) * fraction - inset)
  const lines = wrap(source, size, family, limit)
  let width = 1
  for (const [line, units] of lines) {
    const live = measure?.(line, size, family)
    width = Math.max(width, positive(live) ? live : (units * size) / 1000)
  }
  const height = lines.length * lineHeight * size
  box.width = Math.max(box.width ?? 0, Math.ceil((width + inset) / fraction))
  box.height = Math.max(box.height ?? 0, Math.ceil((height + inset) / fraction))
  const textAlign = label.textAlign ?? 'center',
    verticalAlign = label.verticalAlign ?? 'middle'
  const dx = (box.width * fraction - inset - width) / 2,
    dy = (box.height * fraction - inset - height) / 2
  Object.assign(label, {
    text: lines.map(([line]) => line).join('\n'),
    originalText: original,
    fontSize: size,
    fontFamily: family,
    lineHeight,
    textAlign,
    verticalAlign,
    width,
    height,
    containerId: box.id,
    x: box.x + (box.width - width) / 2 + (textAlign === 'left' ? -dx : textAlign === 'right' ? dx : 0),
    y: box.y + (box.height - height) / 2 + (verticalAlign === 'top' ? -dy : verticalAlign === 'bottom' ? dy : 0),
  })
}
