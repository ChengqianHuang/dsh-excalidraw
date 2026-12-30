import { DEFAULT_STROKE, fmt, escapeXml, cssColor, fontFamilyOf } from './primitives.mjs'
import { strokeWidthOf, dashArrayOf, opacityOf, commonPaint, group, rotationFor, cornerRadiusOf } from './paint.mjs'
import { arrowHeadPath } from './arrows.mjs'

export function renderRectangle(el, info, hatch) {
  const b = info.box;
  const radius = cornerRadiusOf(el, b);
  const round = radius > 0 ? ` rx="${fmt(radius)}" ry="${fmt(radius)}"` : '';
  return group(
    'rectangle',
    el.id,
    `<rect x="${fmt(b.x)}" y="${fmt(b.y)}" width="${fmt(b.width)}" ` +
      `height="${fmt(b.height)}"${round} ${commonPaint(el, hatch)}/>`,
    rotationFor(el, b),
  );
}

export function renderEllipse(el, info, hatch) {
  const b = info.box;
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  return group(
    'ellipse',
    el.id,
    `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(b.width / 2)}" ` +
      `ry="${fmt(b.height / 2)}" ${commonPaint(el, hatch)}/>`,
    rotationFor(el, b),
  );
}

export function renderDiamond(el, info, hatch) {
  const b = info.box;
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const points = [
    [cx, b.y],
    [b.x + b.width, cy],
    [cx, b.y + b.height],
    [b.x, cy],
  ]
    .map(([x, y]) => `${fmt(x)},${fmt(y)}`)
    .join(' ');
  return group(
    'diamond',
    el.id,
    `<polygon points="${points}" ${commonPaint(el, hatch)} stroke-linejoin="round"/>`,
    rotationFor(el, b),
  );
}

export function renderLinear(el, info) {
  const points = info.points;
  const strokeWidth = strokeWidthOf(el);
  const attrs = [
    `fill="none"`,
    `stroke="${cssColor(el.strokeColor, DEFAULT_STROKE)}"`,
    `stroke-width="${fmt(strokeWidth)}"`,
    'stroke-linecap="round"',
    'stroke-linejoin="round"',
  ];
  const dash = dashArrayOf(el.strokeStyle, strokeWidth);
  if (dash) attrs.push(`stroke-dasharray="${dash}"`);
  const opacity = opacityOf(el);
  if (opacity) attrs.push(`opacity="${opacity}"`);

  const pointList = points.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ');
  let inner = `<polyline points="${pointList}" ${attrs.join(' ')}/>`;

  if (el.type === 'arrow') {
    const color = cssColor(el.strokeColor, DEFAULT_STROKE);
    if (el.startArrowhead) {
      inner += arrowHeadPath(points, true, el.startArrowhead, strokeWidth, color);
    }
    if (el.endArrowhead) {
      inner += arrowHeadPath(points, false, el.endArrowhead, strokeWidth, color);
    }
  }

  return group(el.type, el.id, inner, rotationFor(el, info.box));
}

export function renderFrame(el, info) {
  const b = info.box;
  const stroke = cssColor(el.strokeColor, '#adb5bd');
  const fill = cssColor(el.backgroundColor, 'none');
  const angle = rotationFor(el, b);
  const name =
    typeof el.name === 'string' && el.name.length > 0
      ? `<text data-role="frame-name" x="${fmt(b.x)}" y="${fmt(b.y - 7)}" ` +
        `font-family="${escapeXml(fontFamilyOf(el.fontFamily))}" font-size="12" ` +
        `fill="#868e96">${escapeXml(el.name)}</text>`
      : '';
  return group(
    'frame',
    el.id,
    name +
      `<rect x="${fmt(b.x)}" y="${fmt(b.y)}" width="${fmt(b.width)}" ` +
      `height="${fmt(b.height)}" rx="8" ry="8" fill="${fill}" ` +
      `stroke="${stroke}" stroke-width="1" stroke-dasharray="6 4"/>`,
    angle,
  );
}

/** Only a self-contained raster/SVG image may become an `<image href>`. */
const SAFE_IMAGE_SRC = /^data:image\/(png|jpeg|jpg|gif|webp|avif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

export function renderImage(el, info, files) {
  const b = info.box;
  const opacity = opacityOf(el);
  const opacityAttr = opacity ? ` opacity="${opacity}"` : '';
  const fileId = typeof el.fileId === 'string' ? el.fileId : '';
  const dataURL = fileId !== '' && files !== null && typeof files === 'object' ? files[fileId]?.dataURL : undefined;
  if (typeof dataURL === 'string' && SAFE_IMAGE_SRC.test(dataURL)) {
    // Excalidraw stretches an image to its element box.
    return group(
      'image',
      el.id,
      `<image data-role="image" x="${fmt(b.x)}" y="${fmt(b.y)}" ` +
        `width="${fmt(b.width)}" height="${fmt(b.height)}" preserveAspectRatio="none" ` +
        `href="${dataURL}"${opacityAttr}/>`,
      rotationFor(el, b),
    );
  }
  return group(
    'image',
    el.id,
    `<rect data-role="image-placeholder" x="${fmt(b.x)}" y="${fmt(b.y)}" ` +
      `width="${fmt(b.width)}" height="${fmt(b.height)}" fill="#e9ecef" ` +
      `stroke="#adb5bd" stroke-width="1" stroke-dasharray="6 4"${opacityAttr}/>`,
    rotationFor(el, b),
  );
}
