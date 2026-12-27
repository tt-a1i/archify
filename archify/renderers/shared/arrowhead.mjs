import { rectsOverlap } from './geometry.mjs';
import { decodeNumericReferences, isSelfClosingTag, parseHtmlSvgAttrs, parseSvgLength, parseSvgNumberList, svgTagsWithViewports, SVG_TAG_TOKEN } from './svg-tags.mjs';

const ARROWHEAD_POINTS = [[0, 7], [10, 3.5], [0, 0]];
// The open chevron used by the connector families: a filled concave outline
// whose sharp tip sits on the marker reference point and whose rounded arm
// ends stay inside the 10 x 7 marker viewport. Geometry checks use its hull.
export const CHEVRON_POINTS = Object.freeze([
  [9, 3.5], [4.06, 0.17], [3.55, 0.06], [3.11, 0.35], [3.01, 0.86], [3.3, 1.29], [6.57, 3.5],
  [3.3, 5.71], [3.01, 6.14], [3.11, 6.65], [3.55, 6.94], [4.06, 6.83],
].map(point => Object.freeze(point)));
export const CHEVRON_POLYGON = CHEVRON_POINTS.map(([x, y]) => `${x} ${y}`).join(', ');
const CHEVRON_HULL = convexHull(CHEVRON_POINTS);
// Renderers predict collisions before choosing a marker family, so their
// standard shape covers both the legacy triangle and the chevron.
const STANDARD_HULL = convexHull([...ARROWHEAD_POINTS, ...CHEVRON_POINTS]);
const STANDARD_ARROWHEAD = { refX: 9, refY: 3.5, scaleX: 1, scaleY: 1, markerUnits: 'strokeWidth', angle: null, hull: STANDARD_HULL };
const CHEVRON_MARKER = { ...STANDARD_ARROWHEAD, hull: CHEVRON_HULL };
const ARROWHEAD_ID = /^arrowhead(?:-[\w-]+)?$/;
const SVG_ANGLE = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|rad|grad|turn)?$/i;
const SVG_ALIGNMENT = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/;
const ALIGNMENT_FRACTION = { Min: 0, Mid: 0.5, Max: 1 };
const RADIANS_PER_UNIT = new Map([['deg', Math.PI / 180], ['rad', 1], ['grad', Math.PI / 200], ['turn', 2 * Math.PI]]);
const REF_X = new Map([['left', 0], ['center', 5], ['right', 10]]);
const REF_Y = new Map([['top', 0], ['center', 3.5], ['bottom', 7]]);
const DESCRIPTIVE_ELEMENTS = new Set(['title', 'desc', 'metadata']);
const INHERITED_PAINT = {
  visibility: 'visible', fill: 'black', 'fill-opacity': '1',
  stroke: 'none', 'stroke-opacity': '1', 'stroke-width': '1', color: 'black',
};
const MARKER_PRESENTATION = new Set([
  ...Object.keys(INHERITED_PAINT), 'display', 'opacity', 'overflow',
]);
const UNSUPPORTED_MARKER_EFFECTS = new Set([
  'all', 'animation', 'animation-name', 'content-visibility',
  'd', 'transform', 'transform-origin', 'transform-box', 'translate', 'rotate', 'scale', 'offset', 'zoom',
  'clip', 'clip-path', 'mask', 'filter', 'overflow-x', 'overflow-y',
  'marker', 'marker-start', 'marker-mid', 'marker-end', 'vector-effect', 'stroke-dasharray', 'stroke-dashoffset',
]);
const CSS_ESCAPE = /\\(?:[0-9a-f]{1,6}(?:\r\n|[ \t\n\f\r])?|[^\n\r\f])/gi;
const CSS_DECLARATION = new RegExp(
  '^((?:--|-?(?:[_a-z\\u0080-\\uffff]|' + CSS_ESCAPE.source + '))'
  + '(?:[\\w\\u0080-\\uffff-]|' + CSS_ESCAPE.source + ')*)\\s*:\\s*(.*?)\\s*(!\\s*important)?\\s*$', 'is',
);
const CSS_STYLE_TOKEN = new RegExp([
  /\/\*[\s\S]*?(?:\*\/|$)/.source,
  /"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n\f])*"|'(?:\\(?:\r\n|[\s\S])|[^'\\\r\n\f])*'/.source,
  CSS_ESCAPE.source,
  /[()[\]{};'"\\]/.source,
].join('|'), 'gi');
const CSS_CLOSING_TOKEN = new Map([['(', ')'], ['[', ']'], ['{', '}']]);
const SVG_STYLE_ENTITIES = { '&quot;': '"', '&apos;': "'", '&amp;': '&', '&lt;': '<', '&gt;': '>' };
const VISIBILITY_VALUES = new Set(['visible', 'hidden', 'collapse', 'inherit', 'initial', 'unset']);
const CSS_NAMED_COLORS = new Set(`
  aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood
  cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod
  darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon
  darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray
  dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green
  greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon
  lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon
  lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen
  magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue
  mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite
  navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred
  papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown
  salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen
  steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen
`.trim().split(/\s+/));
const CSS_NUMBER = /[+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?/;
const CSS_NUMBER_OR_PERCENT = new RegExp(`^${CSS_NUMBER.source}%?$`);
const CSS_HUE = new RegExp(`^${CSS_NUMBER.source}(?:deg|grad|rad|turn)?$`);

function convexHull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => {
    const out = [];
    for (const point of list) {
      while (out.length >= 2 && cross(out.at(-2), out.at(-1), point) <= 0) out.pop();
      out.push(point);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

// Work within one subpath. SVG uses the last direction reaching its endpoint,
// even if the last command is stationary or its endpoint derivative vanishes.
export function markerApproach(commands) {
  const tip = commands?.at(-1)?.end;
  if (!tip) return null;
  const reachesTip = point => Math.hypot(tip[0] - point[0], tip[1] - point[1]) > 1e-9;
  for (let index = commands.length - 1; index >= 0; index -= 1) {
    const { start, control } = commands[index];
    if (control && reachesTip(control)) return { start: control, end: tip };
    if (reachesTip(start)) return { start, end: tip };
  }
  // A drawable subpath with no direction uses the positive x-axis.
  return { start: [tip[0] - 1, tip[1]], end: tip };
}

// The SVG endpoint is the marker's reference point.
export function arrowheadTriangle(tip, before, stroke, definition = STANDARD_ARROWHEAD) {
  if (!tip || !before || !definition || definition.empty) return null;
  const { refX, refY, markerUnits, angle } = definition;
  const visiblePoints = definition.points ?? definition.hull ?? ARROWHEAD_POINTS;
  const unitFactor = markerUnits === 'userSpaceOnUse' ? 1 : stroke;
  const scaleX = definition.scaleX * unitFactor;
  const scaleY = definition.scaleY * unitFactor;
  if (!(scaleX > 0 && scaleY > 0 && Number.isFinite(scaleX) && Number.isFinite(scaleY))) return null;
  const dx = tip[0] - before[0];
  const dy = tip[1] - before[1];
  const length = Math.hypot(dx, dy);
  if (length === 0) return null;
  const ux = angle === null ? dx / length : Math.cos(angle);
  const uy = angle === null ? dy / length : Math.sin(angle);
  const points = visiblePoints.map(([vx, vy]) => {
    const x = (vx - refX) * scaleX;
    const y = (vy - refY) * scaleY;
    return [tip[0] + x * ux - y * uy, tip[1] + x * uy + y * ux];
  });
  const xs = points.map(point => point[0]);
  const ys = points.map(point => point[1]);
  return { points, bounds: { x: Math.min(...xs), y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) } };
}

// Use the drawn chevron when the connector family is already known.
export function chevronArrowhead(tip, before, stroke) {
  return arrowheadTriangle(tip, before, stroke, CHEVRON_MARKER);
}

export function arrowheadForPath(commands, stroke) {
  const approach = markerApproach(commands);
  return approach ? arrowheadTriangle(approach.end, approach.start, stroke) : null;
}

// The bounds check handles the rectangle's axes. Each edge of the visible
// arrowhead supplies another separating axis.
export function maskCoversArrowhead(rect, marker) {
  if (!marker || !rectsOverlap(rect, marker.bounds)) return false;
  const { points } = marker;
  const count = points.length;
  const center = [
    points.reduce((sum, [x]) => sum + x, 0) / count,
    points.reduce((sum, [, y]) => sum + y, 0) / count,
  ];
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const corners = [[rect.x, rect.y], [right, rect.y], [right, bottom], [rect.x, bottom]];
  return points.every(([x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % count];
    const project = ([a, b]) => (nextX - x) * (b - y) - (nextY - y) * (a - x);
    const sign = Math.sign(project(center));
    return corners.some(corner => sign * project(corner) > 1e-7);
  });
}

function markerAngle(value) {
  const orient = decodeNumericReferences(value).trim();
  // auto-start-reverse behaves like auto at marker-end.
  if (orient === 'auto' || orient === 'auto-start-reverse') return null;
  const match = orient.match(SVG_ANGLE);
  return match ? Number(match[1]) * RADIANS_PER_UNIT.get((match[2] ?? 'deg').toLowerCase()) : NaN;
}

function matchesSvgNumbers(value, expected) {
  const numbers = parseSvgNumberList(value);
  return numbers?.length === expected.length && numbers.every((number, index) => number === expected[index]);
}

// Return the convex outline of a recognised standard marker shape.
function standardPolygonHull(value) {
  const points = parseSvgNumberList(value);
  if (points?.length === 8 && points[6] === points[0] && points[7] === points[1]) points.length = 6;
  if (points?.length === 6 && ARROWHEAD_POINTS.every(([x, y]) =>
    [0, 2, 4].some(index => points[index] === x && points[index + 1] === y))) return ARROWHEAD_POINTS;
  if (points?.length === CHEVRON_POINTS.length * 2
    && CHEVRON_POINTS.every(([x, y], index) => points[index * 2] === x && points[index * 2 + 1] === y)) return CHEVRON_HULL;
  return null;
}

function hasUnsupportedMarkerEffect(name) {
  const property = name.replace(/^-webkit-/, '');
  return UNSUPPORTED_MARKER_EFFECTS.has(property) || property.startsWith('mask-') || property.startsWith('offset-');
}

function decodeCssEscapes(value) {
  return value.replace(CSS_ESCAPE, escape => {
    const code = escape.slice(1);
    if (!/^[0-9a-f]/i.test(code)) return code;
    const point = Number.parseInt(code, 16);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : '\uFFFD';
  });
}

function splitMarkerStyle(style) {
  const declarations = [];
  const closingTokens = [];
  let declaration = '';
  let previousEnd = 0;
  // Semicolons in strings, functions, and custom property blocks are value text.
  for (const { 0: token, index } of style.matchAll(CSS_STYLE_TOKEN)) {
    declaration += style.slice(previousEnd, index);
    previousEnd = index + token.length;
    if (token.startsWith('/*')) {
      if (token.length < 4 || !token.endsWith('*/')) return null;
      declaration += ' ';
      continue;
    }
    if (CSS_CLOSING_TOKEN.has(token)) closingTokens.push(CSS_CLOSING_TOKEN.get(token));
    if (token === ')' || token === ']' || token === '}') {
      if (closingTokens.pop() !== token) return null;
    }
    if (token === '"' || token === "'" || token === '\\') return null;
    if (token === ';' && closingTokens.length === 0) {
      declarations.push(declaration);
      declaration = '';
    } else {
      declaration += token;
    }
  }
  if (closingTokens.length > 0) return null;
  declarations.push(declaration + style.slice(previousEnd));
  return declarations;
}

function trimCssWhitespace(value) {
  return value.replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, '');
}

function presentationValue(value) {
  return trimCssWhitespace(value).replace(/[A-Z]/g, letter => letter.toLowerCase());
}

function markerPresentation(attrs, outsideMarker) {
  const properties = {};
  const unsupported = name => name === 'all' || (!outsideMarker && hasUnsupportedMarkerEffect(name));
  for (const [name, value] of Object.entries(attrs)) {
    if ((!outsideMarker && name === 'hidden') || unsupported(name)) return null;
    if (MARKER_PRESENTATION.has(name)) properties[name] = presentationValue(decodeNumericReferences(value));
  }

  const style = (attrs.style ?? '').replace(/&(?:quot;|apos;|amp;|lt;|gt;|#(?:x[0-9a-f]+|[0-9]+);?)/gi,
    entity => SVG_STYLE_ENTITIES[entity] ?? decodeNumericReferences(entity));
  const declarations = splitMarkerStyle(style);
  if (!declarations) return null;
  const important = new Set();
  for (const declaration of declarations) {
    if (!declaration.trim()) continue;
    const match = declaration.trim().match(CSS_DECLARATION);
    if (!match) return null;
    const [, property, value, priority] = match;
    const name = decodeCssEscapes(property).toLowerCase();
    if (name.startsWith('--')) continue;
    if (!value || unsupported(name)) return null;
    if (!MARKER_PRESENTATION.has(name)) continue;
    if (!priority && important.has(name)) continue;
    if (priority) important.add(name);
    properties[name] = presentationValue(decodeCssEscapes(value));
  }
  if (Object.values(properties).some(value => value === 'revert' || value === 'revert-layer')) return null;
  return properties;
}

function isZeroOpacity(value = '') {
  return !/[a-z]$/i.test(value) && parseSvgLength(value, 1) <= 0;
}

// Accept numeric rgb()/hsl() forms whose alpha we can resolve without CSS evaluation.
function functionalColor(functionName, args) {
  const legacy = args.includes(',');
  const parts = args.split(legacy ? ',' : '/').map(trimCssWhitespace);
  const channels = legacy ? parts.slice(0, 3) : parts[0].split(/[ \t\n\f\r]+/);
  const alpha = parts[legacy ? 3 : 1];
  if (parts.length > (legacy ? 4 : 2) || channels.length !== 3) return 'unsupported';
  const hsl = functionName.startsWith('hsl');
  const validChannels = channels.every((channel, index) =>
    (!legacy && channel === 'none') || (hsl && index === 0
      ? CSS_HUE.test(channel)
      : CSS_NUMBER_OR_PERCENT.test(channel) && (!legacy || !hsl || channel.endsWith('%'))));
  if (!validChannels || (legacy && !hsl && channels.some(channel => channel.endsWith('%') !== channels[0].endsWith('%')))) {
    return 'unsupported';
  }
  if (alpha === undefined) return 'opaque';
  if (!legacy && alpha === 'none') return 'none';
  if (!CSS_NUMBER_OR_PERCENT.test(alpha)) return 'unsupported';
  return Number.parseFloat(alpha) <= 0 ? 'none' : 'opaque';
}

function literalColor(value) {
  if (value === 'transparent') return 'none';
  if (CSS_NAMED_COLORS.has(value) || /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(value)) return 'opaque';
  if (/^#(?:[0-9a-f]{4}|[0-9a-f]{8})$/.test(value)) {
    return Number.parseInt(value.slice(value.length === 5 ? -1 : -2), 16) === 0 ? 'none' : 'opaque';
  }
  const fn = value.match(/^(rgba?|hsla?)\(([^()]*)\)$/);
  return fn ? functionalColor(fn[1], fn[2]) : 'unsupported';
}

function markerPaintColor(value, color) {
  if (value === 'none') return 'none';
  const resolved = value === 'currentcolor' ? color : value;
  const variable = resolved.match(/^var\([ \t\n\f\r]*--[\w-]+[ \t\n\f\r]*(?:,([\s\S]*))?\)$/);
  // Archify's theme supplies solid colors. A fallback must also be known to paint.
  if (variable) {
    const [, fallback] = variable;
    return fallback === undefined || literalColor(trimCssWhitespace(fallback)) === 'opaque' ? 'opaque' : 'unsupported';
  }
  return literalColor(resolved);
}

function standardMarkerPaint(ancestors, elements) {
  const paint = { ...INHERITED_PAINT };
  let overflowVisible = false;
  let empty = false;
  let opacity = '1';
  let display = 'inline';
  for (const [index, { attrs, name }] of [...ancestors, ...elements].entries()) {
    const outsideMarker = index < ancestors.length;
    const properties = markerPresentation(attrs, outsideMarker);
    if (!properties) return null;
    if (properties.visibility && !VISIBILITY_VALUES.has(properties.visibility)) return null;
    if (properties.display !== 'inherit') display = properties.display ?? 'inline';
    if (properties.opacity !== 'inherit') opacity = properties.opacity ?? '1';
    // Chromium cannot resolve markers inside a <defs> explicitly hidden by display.
    if (outsideMarker && name === 'defs' && display === 'none') return null;
    if (index === ancestors.length) overflowVisible = properties.overflow === 'visible';
    // A referenced marker ignores its own display. Its children use display normally.
    if (!outsideMarker) empty ||= isZeroOpacity(opacity) || (index > ancestors.length && display === 'none');
    for (const [name, initial] of Object.entries(INHERITED_PAINT)) {
      const value = properties[name];
      if (name === 'color' && value === 'currentcolor') continue;
      if (value && value !== 'inherit' && value !== 'unset') paint[name] = value === 'initial' ? initial : value;
    }
  }

  const fill = markerPaintColor(paint.fill, paint.color);
  const stroke = markerPaintColor(paint.stroke, paint.color);
  if (fill === 'unsupported' || stroke === 'unsupported') return null;
  const strokeWidth = parseSvgLength(paint['stroke-width'], 1);
  // An unresolved width may still paint a stroke.
  const hasStroke = stroke === 'opaque' && !isZeroOpacity(paint['stroke-opacity']) && !(strokeWidth <= 0);
  const hasFill = fill === 'opaque' && !isZeroOpacity(paint['fill-opacity']);
  if (empty || ['hidden', 'collapse'].includes(paint.visibility) || (!hasFill && !hasStroke)) return { empty: true };
  // A stroke can extend beyond the polygon or leave its interior unpainted.
  if (hasStroke) return null;
  return { overflowVisible };
}

function standardPolygonElements(contents) {
  const tokens = contents.matchAll(SVG_TAG_TOKEN);
  let previousEnd = 0;
  function skipDescriptiveElement(name) {
    let depth = 1;
    for (const token of tokens) {
      if (token[2]?.toLowerCase() !== name) continue;
      if (token[1]) {
        depth -= 1;
        if (depth === 0) {
          previousEnd = token.index + token[0].length;
          return true;
        }
      } else if (!isSelfClosingTag(token[0])) {
        depth += 1;
      }
    }
    return false;
  }

  function nextElement(insidePolygon = false) {
    for (const token of tokens) {
      const [tag, closing, rawName] = token;
      const name = rawName?.toLowerCase();
      if (contents.slice(previousEnd, token.index).trim()) return null;
      previousEnd = token.index + tag.length;
      if (name) {
        if (closing || !DESCRIPTIVE_ELEMENTS.has(name)) return { tag, closing, name };
        if (!isSelfClosingTag(tag) && !skipDescriptiveElement(name)) return null;
      } else if (insidePolygon && tag.startsWith('<![CDATA[') && tag.slice(9, -3).trim()) {
        return null;
      }
    }
    return null;
  }

  const elements = [];
  let element = nextElement();
  while (element?.name === 'g' && !element.closing) {
    if (isSelfClosingTag(element.tag)) return null;
    elements.push(parseHtmlSvgAttrs(element.tag));
    element = nextElement();
  }
  if (element?.name !== 'polygon' || element.closing) return null;
  const polygon = parseHtmlSvgAttrs(element.tag);
  const hull = standardPolygonHull(polygon.points);
  if (!hull) return null;
  if (!isSelfClosingTag(element.tag)) {
    const closing = nextElement(true);
    if (!closing?.closing || closing.name !== 'polygon') return null;
  }
  for (let remainingGroups = elements.length; remainingGroups > 0; remainingGroups -= 1) {
    const closing = nextElement();
    if (!closing?.closing || closing.name !== 'g') return null;
  }
  elements.push(polygon);
  const closing = nextElement();
  return closing?.closing && closing.name === 'marker' ? { elements, hull } : null;
}

// Clip against one side of the viewport in viewBox coordinates, preserving vertex order.
function clipArrowhead(points, axis, edge, direction) {
  const clipped = [];
  for (let index = 0; index < points.length; index += 1) {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    const from = direction * (start[axis] - edge);
    const to = direction * (end[axis] - edge);
    if ((from < 0 && to > 0) || (from > 0 && to < 0)) {
      const ratio = from / (from - to);
      const intersection = start.map((value, i) => value + ratio * (end[i] - value));
      intersection[axis] = edge;
      clipped.push(intersection);
    }
    if (to >= 0) clipped.push(end);
  }
  return clipped;
}

function markerViewBoxGeometry(preserveAspectRatio, markerWidth, markerHeight, overflowVisible, hull = ARROWHEAD_POINTS) {
  const tokens = decodeNumericReferences(preserveAspectRatio).trim().split(/\s+/);
  if (tokens[0] === 'defer') tokens.shift();
  const [align, mode = 'meet'] = tokens;
  if (tokens.length > 2 || (mode !== 'meet' && mode !== 'slice')) return null;
  const scaleX = markerWidth / 10;
  const scaleY = markerHeight / 7;
  if (align === 'none') return { scaleX, scaleY };
  const alignment = align?.match(SVG_ALIGNMENT);
  if (!alignment) return null;

  const scale = mode === 'meet' ? Math.min(scaleX, scaleY) : Math.max(scaleX, scaleY);
  const geometry = { scaleX: scale, scaleY: scale };
  if (mode === 'meet' || scaleX === scaleY || overflowVisible) return geometry;

  // Slice overflows along one axis. Alignment moves the viewport relative to
  // the polygon and ref point, which keep the same position relative to each other.
  const axis = scaleX < scaleY ? 0 : 1;
  const viewportSize = (axis === 0 ? markerWidth : markerHeight) / scale;
  const viewBoxSize = axis === 0 ? 10 : 7;
  const start = (viewBoxSize - viewportSize) * ALIGNMENT_FRACTION[alignment[axis + 1]];
  const points = clipArrowhead(clipArrowhead(hull, axis, start, 1), axis, start + viewportSize, -1);
  return points.length >= 3 ? { ...geometry, points } : null;
}

function markerViewportGeometry(markerWidth, markerHeight, overflowVisible, hull = ARROWHEAD_POINTS) {
  const geometry = { scaleX: 1, scaleY: 1 };
  if (overflowVisible || (markerWidth >= 10 && markerHeight >= 7)) return geometry;
  // The standard shapes start at or after zero on both axes. Only the far edges can clip them.
  const points = clipArrowhead(clipArrowhead(hull, 0, markerWidth, -1), 1, markerHeight, -1);
  return points.length >= 3 ? { ...geometry, points } : null;
}

function markerReference(value, keywords, percentageBasis) {
  return keywords.get(decodeNumericReferences(value).trim()) ?? parseSvgLength(value, percentageBasis);
}

function markerDefinition(attrs, contents, viewport, parent) {
  const { viewbox: viewBox } = attrs;
  const hasViewBox = viewBox !== undefined;
  const markerUnits = decodeNumericReferences(attrs.markerunits ?? 'strokeWidth');
  if (markerUnits !== 'strokeWidth' && markerUnits !== 'userSpaceOnUse') return null;
  if (hasViewBox && !matchesSvgNumbers(viewBox, [0, 0, 10, 7])) return null;
  const [viewportWidth, viewportHeight] = viewport;
  const markerWidth = parseSvgLength(attrs.markerwidth ?? '3', viewportWidth);
  const markerHeight = parseSvgLength(attrs.markerheight ?? '3', viewportHeight);
  if (!(markerWidth > 0 && markerHeight > 0)) return null;
  const shape = standardPolygonElements(contents);
  if (!shape) return null;
  const { elements, hull } = shape;
  const ancestors = [];
  for (let ancestor = parent; ancestor; ancestor = ancestor.parent) {
    ancestors.push({ name: ancestor.name, attrs: parseHtmlSvgAttrs(ancestor.tag) });
  }
  const paint = standardMarkerPaint(ancestors.reverse(), [attrs, ...elements].map(attrs => ({ attrs })));
  if (!paint || paint.empty) return paint;
  const { overflowVisible } = paint;
  const geometry = hasViewBox
    ? markerViewBoxGeometry(attrs.preserveaspectratio ?? 'xMidYMid meet', markerWidth, markerHeight, overflowVisible, hull)
    : markerViewportGeometry(markerWidth, markerHeight, overflowVisible, hull);
  if (!geometry) return null;

  // SVG 2 uses the marker viewBox when present. Without one, Chromium uses the enclosing SVG viewport.
  const [refWidth, refHeight] = hasViewBox ? [10, 7] : viewport;
  const refX = markerReference(attrs.refx ?? '0', REF_X, refWidth);
  const refY = markerReference(attrs.refy ?? '0', REF_Y, refHeight);
  const angle = markerAngle(attrs.orient ?? '0');
  if (!Number.isFinite(refX) || !Number.isFinite(refY) || (angle !== null && !Number.isFinite(angle))) return null;
  return { ...geometry, refX, refY, markerUnits, angle, ...(hull === ARROWHEAD_POINTS ? {} : { hull }) };
}

export function arrowheadMarkerDefinitions(svg) {
  const markers = new Map();
  for (const [token, viewport, parent] of svgTagsWithViewports(svg)) {
    const [tag, closing, name] = token;
    if (closing || name?.toLowerCase() !== 'marker') continue;
    const attrs = parseHtmlSvgAttrs(tag);
    if (!ARROWHEAD_ID.test(attrs.id) || markers.has(attrs.id)) continue;
    // Keep invalid definitions distinct from missing marker IDs.
    markers.set(attrs.id, isSelfClosingTag(tag) ? null : markerDefinition(attrs, svg.slice(token.index + tag.length), viewport, parent));
  }
  return markers;
}

// The renderers' bounded and change markers use the standard reference point
// and an even scale in user-space units.
export function fixedArrowheadScales(svg) {
  const scales = new Map();
  for (const [id, marker] of arrowheadMarkerDefinitions(svg)) {
    if (marker?.markerUnits === 'userSpaceOnUse' && marker.refX === 9 && marker.refY === 3.5
      && marker.angle === null && !marker.points && Math.abs(marker.scaleY - marker.scaleX) * 7 < 0.0001) {
      scales.set(id, marker.scaleX);
    }
  }
  return scales;
}

export function* labelArrowheadMaskPairs(labels, arrowheads) {
  for (const label of labels) {
    for (const { marker, relationIndex } of arrowheads) {
      if (maskCoversArrowhead(label, marker)) yield `${label.relationIndex}/${relationIndex}`;
    }
  }
}
