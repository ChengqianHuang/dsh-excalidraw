import { DEFAULT_STROKE, DEFAULT_FONT_SIZE, DEFAULT_LINE_HEIGHT, SUPPORTED_TYPE_SET, positiveNumber, fmt, escapeXml, cssColor, fontFamilyOf } from './primitives.mjs'
import { opacityOf, group, rotationFor } from './paint.mjs'
import { normalizeBox, linearPoints, polylineMidpoint } from './geometry.mjs'

function findContainer(el, byId) {
  if (typeof el.containerId !== 'string' || el.containerId.length === 0) return null;
  const container = byId.get(el.containerId);
  if (!container || container.isDeleted === true) return null;
  if (!SUPPORTED_TYPE_SET.has(container.type)) return null;
  return container;
}

export function renderText(el, info, state) {
  const text = el.text;
  if (typeof text !== 'string' || text.length === 0) return null;
  const lines = text.split('\n');
  const fontSize = Math.min(
    4096,
    positiveNumber(el.fontSize) ?? positiveNumber(el.baseFontSize) ?? DEFAULT_FONT_SIZE,
  );
  const lineHeight = Math.min(10, positiveNumber(el.lineHeight) ?? DEFAULT_LINE_HEIGHT);
  const step = fontSize * lineHeight;
  const blockHeight = step * lines.length;
  const box = info.box;
  const container = findContainer(el, state.byId);

  let textAnchor = 'start';
  let anchorX;
  let top;
  let chip = '';
  let rotationSource = el;
  let rotationBox = box;
  let positioned = false;

  if (container) {
    const containerBox = normalizeBox(container);
    if (containerBox) {
      if (container.type === 'arrow' || container.type === 'line') {
        const points = linearPoints(container);
        if (points) {
          const midpoint = polylineMidpoint(points);
          textAnchor = 'middle';
          anchorX = midpoint.x;
          top = midpoint.y - blockHeight / 2;
          const chipWidth = Math.max(0, box.width) + 8;
          const chipHeight = Math.max(0, box.height) + 6;
          chip =
            `<rect data-role="label-chip" x="${fmt(midpoint.x - chipWidth / 2)}" ` +
            `y="${fmt(midpoint.y - chipHeight / 2)}" width="${fmt(chipWidth)}" ` +
            `height="${fmt(chipHeight)}" rx="3" ry="3" fill="#ffffff"/>`;
          rotationSource = container;
          rotationBox = containerBox;
          positioned = true;
        }
      } else {
        // CONTRACT §6: bound text is centred in its container, honouring
        // verticalAlign. Horizontal centring wins over textAlign here.
        textAnchor = 'middle';
        anchorX = containerBox.x + containerBox.width / 2;
        const vertical = el.verticalAlign;
        if (vertical === 'top') {
          top = containerBox.y + 5;
        } else if (vertical === 'bottom') {
          top = containerBox.y + containerBox.height - 5 - blockHeight;
        } else {
          top = containerBox.y + containerBox.height / 2 - blockHeight / 2;
        }
        rotationSource = container;
        rotationBox = containerBox;
        positioned = true;
      }
    }
  }

  if (!positioned) {
    // Standalone text (or bound text whose container is gone/invalid).
    const align = el.textAlign;
    if (align === 'center') {
      textAnchor = 'middle';
      anchorX = box.x + box.width / 2;
    } else if (align === 'right') {
      textAnchor = 'end';
      anchorX = box.x + box.width;
    } else {
      textAnchor = 'start';
      anchorX = box.x;
    }
    const vertical = el.verticalAlign;
    if (vertical === 'middle') {
      top = box.y + box.height / 2 - blockHeight / 2;
    } else if (vertical === 'bottom') {
      top = box.y + box.height - blockHeight;
    } else {
      top = box.y;
    }
  }

  const color = cssColor(el.strokeColor, DEFAULT_STROKE);
  const font = fontFamilyOf(el.fontFamily);
  const opacity = opacityOf(el);
  const tspans = lines
    .map(
      (line, index) =>
        `<tspan x="${fmt(anchorX)}" y="${fmt(top + step * index + step / 2)}">` +
        `${escapeXml(line)}</tspan>`,
    )
    .join('');
  const textMarkup =
    `<text text-anchor="${textAnchor}" font-family="${escapeXml(font)}" ` +
    `font-size="${fmt(fontSize)}" fill="${color}" dominant-baseline="central" ` +
    `xml:space="preserve"${opacity ? ` opacity="${opacity}"` : ''}>${tspans}</text>`;

  return group('text', el.id, chip + textMarkup, rotationFor(rotationSource, rotationBox));
}
