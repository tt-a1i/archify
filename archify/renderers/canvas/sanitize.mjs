import { parse } from '../../shared/vendor/html-parser.mjs';
import { throwDiagnosticError } from '../shared/diagnostics.mjs';
import { translateMessage } from '../shared/i18n.mjs';
import {
  CANVAS_BUDGETS,
  SVG_NS,
  classifyUrlReference,
  escapeXmlAttr,
  escapeXmlText,
  extractCssUrls,
  isEventHandlerAttr,
  isHrefAttr,
  parseFiniteViewBox,
} from '../shared/svg-policy.mjs';
import { focusNodeTitle, svgAccessibleText, svgRootAttrEntries } from '../shared/svg-semantics.mjs';

const WRAPPER_PREFIX = '<!doctype html><html><body>';
const WRAPPER_SUFFIX = '</body></html>';

// Canonical SVG tag casing for controlled XML serialization.
const CANONICAL_TAGS = new Map([
  ['svg', 'svg'],
  ['g', 'g'],
  ['defs', 'defs'],
  ['path', 'path'],
  ['rect', 'rect'],
  ['circle', 'circle'],
  ['ellipse', 'ellipse'],
  ['line', 'line'],
  ['polyline', 'polyline'],
  ['polygon', 'polygon'],
  ['text', 'text'],
  ['tspan', 'tspan'],
  ['title', 'title'],
  ['desc', 'desc'],
  ['lineargradient', 'linearGradient'],
  ['radialgradient', 'radialGradient'],
  ['stop', 'stop'],
  ['marker', 'marker'],
  ['clippath', 'clipPath'],
]);

const CANONICAL_ATTRS = new Map([
  ['viewbox', 'viewBox'],
  ['preserveaspectratio', 'preserveAspectRatio'],
  ['pathlength', 'pathLength'],
  ['refx', 'refX'],
  ['refy', 'refY'],
  ['markerwidth', 'markerWidth'],
  ['markerheight', 'markerHeight'],
  ['markerunits', 'markerUnits'],
  ['gradientunits', 'gradientUnits'],
  ['gradienttransform', 'gradientTransform'],
  ['spreadmethod', 'spreadMethod'],
  ['clippathunits', 'clipPathUnits'],
  ['textlength', 'textLength'],
  ['lengthadjust', 'lengthAdjust'],
]);

const SHAPE_TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const BOUNDARY_SHAPE_TAGS = new Set(['rect', 'circle', 'ellipse', 'polygon', 'path']);
const DRAWABLE_EDGE_TAGS = new Set(['path', 'line', 'polyline']);
const MARKER_ALLOWED_CHILDREN = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'g']);
const CLIP_PATH_ALLOWED_CHILDREN = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'g']);
const TEXT_CONTAINER_TAGS = new Set(['text', 'tspan', 'title', 'desc']);
const PLAIN_TEXT_ONLY_TAGS = new Set(['title', 'desc']);
const DEFS_RESOURCE_TAGS = new Set(['linearGradient', 'radialGradient', 'marker', 'clipPath']);

const ALLOWED_SEMANTIC_CLASSES = new Set([
  'c-grid', 'c-mask', 'c-lane-rule', 'c-lane-wash',
  'c-frontend', 'c-backend', 'c-database', 'c-cloud', 'c-security', 'c-messagebus', 'c-external',
  't-primary', 't-heading', 't-muted', 't-dim',
  't-frontend', 't-backend', 't-database', 't-cloud', 't-security', 't-messagebus', 't-external',
  't-edge-default', 't-edge-emphasis', 't-edge-security', 't-edge-dashed',
  'a-default', 'a-emphasis', 'a-security', 'a-dashed',
  'm-default', 'm-emphasis', 'm-security', 'm-dashed',
]);

export const ALLOWED_THEME_VARS = new Set([
  '--bg', '--grid', '--canvas-dot',
  '--text', '--text-muted', '--text-dim', '--text-faint', '--text-heading',
  '--panel', '--panel-border', '--lane-fill', '--lane-stroke',
  '--arrow', '--arrow-emphasis', '--arrow-security', '--arrow-dashed', '--edge-label',
  '--mask', '--reader-accent',
  '--frontend-fill', '--frontend-stroke', '--frontend-card-fill',
  '--backend-fill', '--backend-stroke', '--backend-card-fill',
  '--database-fill', '--database-stroke', '--database-card-fill',
  '--cloud-fill', '--cloud-stroke', '--cloud-card-fill',
  '--security-fill', '--security-stroke', '--security-card-fill',
  '--messagebus-fill', '--messagebus-stroke', '--messagebus-card-fill',
  '--external-fill', '--external-stroke', '--external-card-fill',
]);

const NAMED_COLORS = new Set([
  'aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige', 'bisque', 'black',
  'blanchedalmond', 'blue', 'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse',
  'chocolate', 'coral', 'cornflowerblue', 'cornsilk', 'crimson', 'cyan', 'darkblue', 'darkcyan',
  'darkgoldenrod', 'darkgray', 'darkgreen', 'darkgrey', 'darkkhaki', 'darkmagenta',
  'darkolivegreen', 'darkorange', 'darkorchid', 'darkred', 'darksalmon', 'darkseagreen',
  'darkslateblue', 'darkslategray', 'darkslategrey', 'darkturquoise', 'darkviolet', 'deeppink',
  'deepskyblue', 'dimgray', 'dimgrey', 'dodgerblue', 'firebrick', 'floralwhite', 'forestgreen',
  'fuchsia', 'gainsboro', 'ghostwhite', 'gold', 'goldenrod', 'gray', 'green', 'greenyellow',
  'grey', 'honeydew', 'hotpink', 'indianred', 'indigo', 'ivory', 'khaki', 'lavender',
  'lavenderblush', 'lawngreen', 'lemonchiffon', 'lightblue', 'lightcoral', 'lightcyan',
  'lightgoldenrodyellow', 'lightgray', 'lightgreen', 'lightgrey', 'lightpink', 'lightsalmon',
  'lightseagreen', 'lightskyblue', 'lightslategray', 'lightslategrey', 'lightsteelblue',
  'lightyellow', 'lime', 'limegreen', 'linen', 'magenta', 'maroon', 'mediumaquamarine',
  'mediumblue', 'mediumorchid', 'mediumpurple', 'mediumseagreen', 'mediumslateblue',
  'mediumspringgreen', 'mediumturquoise', 'mediumvioletred', 'midnightblue', 'mintcream',
  'mistyrose', 'moccasin', 'navajowhite', 'navy', 'oldlace', 'olive', 'olivedrab', 'orange',
  'orangered', 'orchid', 'palegoldenrod', 'palegreen', 'paleturquoise', 'palevioletred',
  'papayawhip', 'peachpuff', 'peru', 'pink', 'plum', 'powderblue', 'purple', 'rebeccapurple',
  'red', 'rosybrown', 'royalblue', 'saddlebrown', 'salmon', 'sandybrown', 'seagreen',
  'seashell', 'sienna', 'silver', 'skyblue', 'slateblue', 'slategray', 'slategrey', 'snow',
  'springgreen', 'steelblue', 'tan', 'teal', 'thistle', 'tomato', 'turquoise', 'violet',
  'wheat', 'white', 'whitesmoke', 'yellow', 'yellowgreen', 'transparent', 'currentcolor',
]);

const FORBIDDEN_IDS = new Set([
  '__proto__', 'constructor', 'prototype', 'tostring', 'valueof', 'hasownproperty',
]);

const CONSERVATIVE_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,127}$/;
const GRAPHIC_ID_RE = /^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/;
const NON_FINITE_RE = /\b(?:NaN|Infinity|undefined)\b/i;
const DANGEROUS_SCHEME_RE = /(?:javascript|vbscript|data)\s*:/i;
const SEMANTIC_TEXT_ATTRS = new Set([
  'data-node-label', 'data-node-sublabel', 'data-node-context', 'data-node-tag',
  'data-node-detail', 'data-edge-label', 'data-edge-detail', 'aria-label',
]);

const AUTHOR_ALLOWED_ATTRS = new Set([
  // Root & structural
  'xmlns', 'viewBox', 'preserveAspectRatio', 'id', 'class', 'aria-hidden',
  // Geometry
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'width', 'height', 'dx', 'dy', 'points', 'd', 'pathLength',
  'refX', 'refY', 'markerWidth', 'markerHeight', 'markerUnits', 'orient',
  'gradientUnits', 'gradientTransform', 'spreadMethod', 'offset', 'fx', 'fy', 'fr',
  'clipPathUnits', 'rotate', 'textLength', 'lengthAdjust',
  // Transform
  'transform',
  // Paint & presentation
  'fill', 'stroke', 'stop-color', 'color',
  'stroke-width', 'stroke-dasharray', 'stroke-dashoffset',
  'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'fill-opacity', 'stroke-opacity', 'stop-opacity', 'opacity',
  'fill-rule', 'clip-rule', 'vector-effect', 'paint-order', 'shape-rendering', 'visibility',
  // Typography
  'font-size', 'font-weight', 'font-style', 'font-family',
  'letter-spacing', 'text-anchor', 'dominant-baseline', 'alignment-baseline',
  'text-decoration', 'writing-mode', 'xml:space',
  // Local references
  'marker-start', 'marker-mid', 'marker-end', 'clip-path',
  // Controlled author data-* attributes
  'data-node-id', 'data-node-label', 'data-node-sublabel', 'data-node-context',
  'data-node-kind', 'data-node-tag', 'data-node-detail',
  'data-edge-from', 'data-edge-to', 'data-edge-label', 'data-edge-id', 'data-edge-detail',
  'data-label-boundary', 'data-decoration',
]);

const COMPILED_EXTRA_ATTRS = new Set([
  'role', 'lang', 'tabindex', 'aria-labelledby', 'aria-label', 'aria-pressed',
  'data-diagram-type', 'data-animation', 'data-preset', 'data-quality-profile',
  'data-quality-gates', 'data-parent-href', 'data-edge-key',
]);

const LENGTH_ATTRS = new Set([
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'width', 'height', 'dx', 'dy', 'pathLength',
  'refX', 'refY', 'markerWidth', 'markerHeight', 'fx', 'fy', 'fr',
  'stroke-width', 'stroke-dashoffset', 'stroke-miterlimit', 'letter-spacing', 'textLength',
]);

const NON_NEGATIVE_LENGTH_ATTRS = new Set([
  'r', 'rx', 'ry', 'width', 'height', 'markerWidth', 'markerHeight', 'fr',
  'stroke-width', 'stroke-miterlimit', 'pathLength', 'textLength',
]);

const OPACITY_ATTRS = new Set(['opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity']);
const PAINT_ATTRS = new Set(['fill', 'stroke', 'stop-color', 'color']);
const MARKER_REF_ATTRS = new Set(['marker-start', 'marker-mid', 'marker-end']);

const ENUM_ATTRS = new Map([
  ['stroke-linecap', new Set(['butt', 'round', 'square'])],
  ['stroke-linejoin', new Set(['miter', 'round', 'bevel', 'arcs', 'miter-clip'])],
  ['fill-rule', new Set(['nonzero', 'evenodd'])],
  ['clip-rule', new Set(['nonzero', 'evenodd'])],
  ['vector-effect', new Set(['none', 'non-scaling-stroke'])],
  ['shape-rendering', new Set(['auto', 'optimizeSpeed', 'crispEdges', 'geometricPrecision'])],
  ['visibility', new Set(['visible', 'hidden', 'collapse'])],
  ['font-style', new Set(['normal', 'italic', 'oblique'])],
  ['text-anchor', new Set(['start', 'middle', 'end'])],
  ['dominant-baseline', new Set(['auto', 'middle', 'central', 'hanging', 'text-before-edge', 'text-after-edge', 'alphabetic', 'ideographic', 'mathematical'])],
  ['alignment-baseline', new Set(['auto', 'baseline', 'before-edge', 'text-before-edge', 'middle', 'central', 'after-edge', 'text-after-edge', 'ideographic', 'alphabetic', 'hanging', 'mathematical'])],
  ['text-decoration', new Set(['none', 'underline', 'line-through', 'overline'])],
  ['writing-mode', new Set(['horizontal-tb', 'vertical-rl', 'vertical-lr'])],
  ['markerUnits', new Set(['strokeWidth', 'userSpaceOnUse'])],
  ['gradientUnits', new Set(['userSpaceOnUse', 'objectBoundingBox'])],
  ['clipPathUnits', new Set(['userSpaceOnUse', 'objectBoundingBox'])],
  ['spreadMethod', new Set(['pad', 'reflect', 'repeat'])],
  ['lengthAdjust', new Set(['spacing', 'spacingAndGlyphs'])],
  ['aria-hidden', new Set(['true', 'false'])],
  ['xml:space', new Set(['default', 'preserve'])],
]);

function buildLineIndex(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return (offset) => {
    const clamped = Math.max(0, Math.min(source.length, offset));
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= clamped) low = mid;
      else high = mid - 1;
    }
    return { svgLine: low + 1, svgColumn: clamped - starts[low] + 1 };
  };
}

function makeDiagnostic(code, message, { location = null, subject = {}, evidence = {}, supportedFixes = [] } = {}) {
  return {
    code,
    severity: 'error',
    message,
    subject: {
      diagramType: 'canvas',
      ...subject,
    },
    evidence: {
      ...(location ? { svgLine: location.svgLine, svgColumn: location.svgColumn } : {}),
      ...evidence,
    },
    supportedFixes,
  };
}

function fail(diagnostics) {
  const list = Array.isArray(diagnostics) ? diagnostics : [diagnostics];
  throwDiagnosticError(list[0]?.message || 'Canvas SVG validation failed.', list);
}

function isSafeNumber(value) {
  return /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) && Number.isFinite(Number(value));
}

function isSafeLengthOrPercent(value, { nonNegative = false } = {}) {
  const trimmed = String(value).trim();
  const match = trimmed.match(/^(-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(px|%|em|rem|pt)?$/);
  if (!match) return false;
  const num = Number(match[1]);
  if (!Number.isFinite(num)) return false;
  if (nonNegative && num < 0) return false;
  return true;
}

function isSafeOpacity(value) {
  const trimmed = String(value).trim();
  if (trimmed.endsWith('%')) {
    const num = Number(trimmed.slice(0, -1));
    return Number.isFinite(num) && num >= 0 && num <= 100;
  }
  if (!isSafeNumber(trimmed)) return false;
  const num = Number(trimmed);
  return num >= 0 && num <= 1;
}

function isSafeOffset(value) {
  const trimmed = String(value).trim();
  if (trimmed.endsWith('%')) {
    const num = Number(trimmed.slice(0, -1));
    return Number.isFinite(num) && num >= 0 && num <= 100;
  }
  if (!isSafeNumber(trimmed)) return false;
  const num = Number(trimmed);
  return num >= 0 && num <= 1;
}

function isSafeDashArray(value) {
  const trimmed = String(value).trim();
  if (trimmed === 'none') return true;
  const parts = trimmed.split(/[\s,]+/).filter(Boolean);
  return parts.length > 0 && parts.length <= 64 && parts.every((part) => isSafeLengthOrPercent(part, { nonNegative: true }));
}

function isSafeTransform(value) {
  const trimmed = String(value).trim();
  if (!trimmed) return true;
  if (trimmed.length > 2048) return false;
  const fnRe = /\s*(translate|scale|rotate|matrix|skewX|skewY)\s*\(([^()]*)\)\s*,?/gy;
  let lastIndex = 0;
  let count = 0;
  let match;
  while ((match = fnRe.exec(trimmed)) !== null) {
    count += 1;
    if (count > 32) return false;
    const fn = match[1];
    const args = match[2].trim().split(/[\s,]+/).filter(Boolean);
    if (!args.every(isSafeNumber)) return false;
    if (fn === 'translate' && ![1, 2].includes(args.length)) return false;
    if (fn === 'scale' && ![1, 2].includes(args.length)) return false;
    if (fn === 'rotate' && ![1, 3].includes(args.length)) return false;
    if (fn === 'matrix' && args.length !== 6) return false;
    if ((fn === 'skewX' || fn === 'skewY') && args.length !== 1) return false;
    lastIndex = fnRe.lastIndex;
  }
  return count > 0 && lastIndex === trimmed.length;
}

function isSafeFontFamily(value) {
  const trimmed = String(value).trim();
  if (!trimmed || trimmed.length > 256) return false;
  if (/[;{}()<>\\]/.test(trimmed) || DANGEROUS_SCHEME_RE.test(trimmed)) return false;
  return /^[A-Za-z0-9\s,'"-]+$/.test(trimmed);
}

function isSafeFontWeight(value) {
  const trimmed = String(value).trim();
  if (['normal', 'bold', 'bolder', 'lighter'].includes(trimmed)) return true;
  if (/^\d{3}$/.test(trimmed)) {
    const n = Number(trimmed);
    return n >= 100 && n <= 900;
  }
  return false;
}

function isSafeFontSize(value) {
  const trimmed = String(value).trim();
  const match = trimmed.match(/^((?:\d+\.?\d*|\.\d+))(px|pt|em|rem)?$/);
  if (!match) return false;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 && n <= 512;
}

function isSafePaintOrder(value) {
  const parts = String(value).trim().split(/\s+/).filter(Boolean);
  if (!parts.length || parts.length > 3) return false;
  const allowed = new Set(['normal', 'fill', 'stroke', 'markers']);
  return parts.every((part) => allowed.has(part));
}

function isSafePreserveAspectRatio(value) {
  return /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/.test(String(value).trim());
}

function isSafeOrient(value) {
  const trimmed = String(value).trim();
  if (trimmed === 'auto' || trimmed === 'auto-start-reverse') return true;
  const match = trimmed.match(/^(-?(?:\d+\.?\d*|\.\d+))(deg|rad|grad|turn)?$/);
  return Boolean(match && Number.isFinite(Number(match[1])));
}

function isSafeColor(value) {
  const trimmed = String(value).trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'none' || NAMED_COLORS.has(lower)) return true;
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) return true;
  const varMatch = trimmed.match(/^var\(\s*(--[a-z0-9-]+)\s*\)$/);
  if (varMatch) return ALLOWED_THEME_VARS.has(varMatch[1]);
  const rgbMatch = trimmed.match(/^rgba?\(\s*([^()]+)\s*\)$/i);
  if (rgbMatch) {
    const inner = rgbMatch[1].replace(/\s*\/\s*/, ',');
    const parts = inner.includes(',') ? inner.split(',').map((p) => p.trim()) : inner.split(/\s+/);
    if (parts.length !== 3 && parts.length !== 4) return false;
    return parts.every((part) => {
      if (part.endsWith('%')) {
        const n = Number(part.slice(0, -1));
        return Number.isFinite(n) && n >= 0 && n <= 100;
      }
      return isSafeNumber(part);
    });
  }
  const hslMatch = trimmed.match(/^hsla?\(\s*([^()]+)\s*\)$/i);
  if (hslMatch) {
    const inner = hslMatch[1].replace(/\s*\/\s*/, ',');
    const parts = inner.includes(',') ? inner.split(',').map((p) => p.trim()) : inner.split(/\s+/);
    if (parts.length !== 3 && parts.length !== 4) return false;
    const hue = parts[0].replace(/(?:deg|rad|grad|turn)$/i, '');
    if (!isSafeNumber(hue)) return false;
    return parts.slice(1).every((part) => {
      if (part.endsWith('%')) {
        const n = Number(part.slice(0, -1));
        return Number.isFinite(n) && n >= 0 && n <= 100;
      }
      return isSafeNumber(part);
    });
  }
  return false;
}

function parseLocalUrlRef(value) {
  const match = String(value).trim().match(/^url\(\s*#([A-Za-z_][A-Za-z0-9_.:-]*)\s*\)$/);
  return match ? match[1] : null;
}

function isSafePoints(value) {
  const parts = String(value).trim().split(/[\s,]+/).filter(Boolean);
  return parts.length >= 4 && parts.length % 2 === 0 && parts.every(isSafeNumber);
}

const PATH_COMMAND_ARITY = {
  M: 2, m: 2, L: 2, l: 2, H: 1, h: 1, V: 1, v: 1,
  C: 6, c: 6, S: 4, s: 4, Q: 4, q: 4, T: 2, t: 2,
  A: 7, a: 7, Z: 0, z: 0,
};

const NUMBER_TOKEN_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;

// W3C SVG path grammar validator supporting M/L/H/V/C/S/Q/T/A/Z (including compact arc flags).
export function validateCanvasPathData(d, maxCommands = CANVAS_BUDGETS.maxSinglePathCommands) {
  const source = String(d || '');
  let i = 0;
  const len = source.length;
  let commandCount = 0;
  let currentCmd = null;

  const skipSep = () => {
    while (i < len && (source[i] === ' ' || source[i] === '\t' || source[i] === '\n' || source[i] === '\r' || source[i] === ',')) {
      i += 1;
    }
  };

  skipSep();
  if (i >= len) return { ok: false, reason: 'Path data is empty.', offset: 0 };
  if (source[i] !== 'M' && source[i] !== 'm') {
    return { ok: false, reason: 'Path data must begin with an M or m moveto command.', offset: i };
  }

  while (i < len) {
    skipSep();
    if (i >= len) break;
    const ch = source[i];
    if (Object.hasOwn(PATH_COMMAND_ARITY, ch)) {
      currentCmd = ch;
      i += 1;
    } else if (currentCmd === null || currentCmd === 'Z' || currentCmd === 'z') {
      return { ok: false, reason: `Unexpected token ${JSON.stringify(ch)} in path data.`, offset: i };
    } else if (currentCmd === 'M') {
      currentCmd = 'L';
    } else if (currentCmd === 'm') {
      currentCmd = 'l';
    }

    const arity = PATH_COMMAND_ARITY[currentCmd];
    commandCount += 1;
    if (commandCount > maxCommands) {
      return { ok: false, reason: `Path exceeds the ${maxCommands}-command budget.`, offset: i, budget: true };
    }

    if (arity === 0) continue;

    for (let argIndex = 0; argIndex < arity; argIndex += 1) {
      skipSep();
      if (i >= len) {
        return { ok: false, reason: `Incomplete ${currentCmd} command in path data.`, offset: i };
      }
      if ((currentCmd === 'A' || currentCmd === 'a') && (argIndex === 3 || argIndex === 4)) {
        if (source[i] !== '0' && source[i] !== '1') {
          return { ok: false, reason: `Invalid arc flag ${JSON.stringify(source[i])} in ${currentCmd} command.`, offset: i };
        }
        i += 1;
        continue;
      }
      const match = NUMBER_TOKEN_RE.exec(source.slice(i));
      if (!match) {
        return { ok: false, reason: `Expected finite coordinate in ${currentCmd} command.`, offset: i };
      }
      const value = Number(match[0]);
      if (!Number.isFinite(value)) {
        return { ok: false, reason: `Non-finite coordinate ${JSON.stringify(match[0].slice(0, 32))} in ${currentCmd} command.`, offset: i };
      }
      i += match[0].length;
    }
  }

  return { ok: true, commandCount };
}

function findIllegalXml10Char(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      code <= 0x08
      || code === 0x0B
      || code === 0x0C
      || (code >= 0x0E && code <= 0x1F)
      || code === 0xFFFE
      || code === 0xFFFF
    ) {
      return { offset: i, codeUnit: `U+${code.toString(16).toUpperCase().padStart(4, '0')}` };
    }
    if (code >= 0xD800 && code <= 0xDFFF) {
      const next = text.charCodeAt(i + 1);
      if (code <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) {
        i += 1;
        continue;
      }
      return { offset: i, codeUnit: `U+${code.toString(16).toUpperCase().padStart(4, '0')}` };
    }
  }
  return null;
}

function checkPreParseSafety(svgSource, budgets, locate) {
  if (typeof svgSource !== 'string' || !svgSource.trim()) {
    fail(makeDiagnostic('canvas/empty-svg', 'Canvas svg must be a non-empty <svg> markup string.', {
      supportedFixes: ['provide a complete <svg viewBox="...">...</svg> document in the svg field'],
    }));
  }
  const bytes = Buffer.byteLength(svgSource, 'utf8');
  if (bytes > budgets.maxSvgBytes) {
    fail(makeDiagnostic('canvas/budget-svg-bytes', `Canvas SVG is ${bytes} bytes, exceeding the ${budgets.maxSvgBytes}-byte limit.`, {
      evidence: { bytes, maxSvgBytes: budgets.maxSvgBytes },
      supportedFixes: ['simplify paths or reduce SVG markup size below 1 MiB'],
    }));
  }
  const illegalRaw = findIllegalXml10Char(svgSource);
  if (illegalRaw) {
    fail(makeDiagnostic('canvas/malformed-text', `Canvas SVG contains an illegal XML 1.0 character (${illegalRaw.codeUnit}).`, {
      location: locate(illegalRaw.offset),
      evidence: illegalRaw,
      supportedFixes: ['remove control characters, NUL bytes, and unpaired surrogates from the SVG string'],
    }));
  }
  for (const [pattern, code, label, fix] of [
    [/<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST)\b/i, 'canvas/disallowed-dtd', 'XML DTD or entity declaration', 'remove DOCTYPE and ENTITY declarations from the SVG'],
    [/<\?/, 'canvas/disallowed-pi', 'XML processing instruction (<?...?>)', 'remove <?xml ...?> or processing instructions; the Host adds XML headers during export'],
    [/<!\[CDATA\[/i, 'canvas/disallowed-cdata', 'CDATA section (<![CDATA[...]]>)', 'remove CDATA blocks and use plain escaped SVG text'],
    [/<!--/, 'canvas/disallowed-comment', 'XML/HTML comment (<!-- ... -->)', 'remove author comments from the canvas SVG'],
  ]) {
    const hit = pattern.exec(svgSource);
    if (hit) {
      fail(makeDiagnostic(code, `Canvas SVG must not contain a ${label}.`, {
        location: locate(hit.index),
        supportedFixes: [fix],
      }));
    }
  }
}

function verifyExactTagIntegrity(node, wrapped, svgStart, svgEnd, intervals, locate) {
  const loc = node.sourceCodeLocation;
  if (!loc || !loc.startTag) {
    fail(makeDiagnostic('canvas/malformed-structure', `SVG element <${node.tagName}> was synthesized by HTML error recovery.`, {
      supportedFixes: ['ensure every SVG element is explicitly opened and properly closed'],
    }));
  }
  if (loc.startOffset < svgStart || loc.endOffset > svgEnd) {
    fail(makeDiagnostic('canvas/malformed-structure', `SVG element <${node.tagName}> spans outside the <svg> root.`, {
      location: locate(loc.startOffset - WRAPPER_PREFIX.length),
      supportedFixes: ['keep all markup strictly inside a single <svg>...</svg> root'],
    }));
  }
  const rawStart = wrapped.slice(loc.startTag.startOffset, loc.startTag.endOffset);
  const startTagNameMatch = rawStart.match(/^<\s*([A-Za-z][A-Za-z0-9:_-]*)/);
  if (!startTagNameMatch) {
    fail(makeDiagnostic('canvas/malformed-structure', 'Malformed opening tag in SVG markup.', {
      location: locate(loc.startTag.startOffset - WRAPPER_PREFIX.length),
      supportedFixes: ['fix the malformed opening tag syntax'],
    }));
  }
  const rawStartName = startTagNameMatch[1];
  const isSelfClosing = /\/>\s*$/.test(rawStart);
  if (loc.endTag) {
    const rawEnd = wrapped.slice(loc.endTag.startOffset, loc.endTag.endOffset);
    const endTagNameMatch = rawEnd.match(/^<\/\s*([A-Za-z][A-Za-z0-9:_-]*)\s*>$/);
    if (!endTagNameMatch || endTagNameMatch[1].toLowerCase() !== rawStartName.toLowerCase()) {
      fail(makeDiagnostic('canvas/mismatched-tag', `Mismatched closing tag ${rawEnd} for <${rawStartName}>.`, {
        location: locate(loc.endTag.startOffset - WRAPPER_PREFIX.length),
        supportedFixes: [`close <${rawStartName}> with </${rawStartName}>`],
      }));
    }
    intervals.push([loc.startTag.startOffset, loc.startTag.endOffset]);
    intervals.push([loc.endTag.startOffset, loc.endTag.endOffset]);
  } else if (isSelfClosing && (!node.childNodes || node.childNodes.length === 0)) {
    intervals.push([loc.startTag.startOffset, loc.startTag.endOffset]);
  } else {
    fail(makeDiagnostic('canvas/unclosed-tag', `Unclosed SVG element <${rawStartName}> (missing </${rawStartName}> or self-closing '/>').`, {
      location: locate(loc.startTag.startOffset - WRAPPER_PREFIX.length),
      supportedFixes: [`add a matching </${rawStartName}> closing tag or self-close with '/>'`],
    }));
  }

  for (const child of node.childNodes || []) {
    if (child.nodeName === '#text') {
      if (!child.sourceCodeLocation) {
        fail(makeDiagnostic('canvas/malformed-structure', 'Unexpected synthesized text node inside SVG.', {
          location: locate(loc.startOffset - WRAPPER_PREFIX.length),
          supportedFixes: ['ensure valid well-formed SVG markup'],
        }));
      }
      intervals.push([child.sourceCodeLocation.startOffset, child.sourceCodeLocation.endOffset]);
    } else if (child.nodeName === '#comment') {
      fail(makeDiagnostic('canvas/disallowed-comment', 'Canvas SVG must not contain comments.', {
        location: child.sourceCodeLocation ? locate(child.sourceCodeLocation.startOffset - WRAPPER_PREFIX.length) : null,
        supportedFixes: ['remove all XML/HTML comments from the SVG'],
      }));
    } else if (child.tagName) {
      verifyExactTagIntegrity(child, wrapped, svgStart, svgEnd, intervals, locate);
    } else {
      fail(makeDiagnostic('canvas/malformed-structure', `Unsupported DOM node ${JSON.stringify(child.nodeName)} inside SVG.`, {
        supportedFixes: ['use only well-formed SVG elements and text'],
      }));
    }
  }
}

function verifyNoUncoveredSourceGaps(wrapped, svgStart, svgEnd, intervals, locate) {
  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cursor = svgStart;
  for (const [start, end] of intervals) {
    if (start > cursor) {
      const gap = wrapped.slice(cursor, start);
      if (gap.trim().length > 0 || gap.includes('<') || gap.includes('>')) {
        fail(makeDiagnostic('canvas/malformed-structure', `Unexpected or stray SVG markup ${JSON.stringify(gap.slice(0, 60))}.`, {
          location: locate(cursor - WRAPPER_PREFIX.length),
          supportedFixes: ['remove stray closing tags or malformed markup inside the <svg>'],
        }));
      }
    }
    if (end > cursor) cursor = end;
  }
  if (cursor < svgEnd) {
    const tail = wrapped.slice(cursor, svgEnd);
    if (tail.trim().length > 0 || tail.includes('<') || tail.includes('>')) {
      fail(makeDiagnostic('canvas/malformed-structure', `Unexpected trailing SVG markup ${JSON.stringify(tail.slice(0, 60))}.`, {
        location: locate(cursor - WRAPPER_PREFIX.length),
        supportedFixes: ['remove stray markup inside the <svg>'],
      }));
    }
  }
}

function canonicalAttrName(rawName) {
  const lower = rawName.toLowerCase();
  if (CANONICAL_ATTRS.has(lower)) return CANONICAL_ATTRS.get(lower);
  return lower;
}

function isPrototypePollutionName(id) {
  return FORBIDDEN_IDS.has(String(id || '').toLowerCase());
}

function extractTextContent(node) {
  let out = '';
  for (const child of node.children || []) {
    if (child.kind === 'text') out += child.value;
    else if (child.kind === 'element') out += extractTextContent(child);
  }
  return out;
}

function validateAndCollectTree(svgNode, { mode, budgets, locate }) {
  const compiled = mode === 'compiled';
  const allowedAttrs = compiled
    ? new Set([...AUTHOR_ALLOWED_ATTRS, ...COMPILED_EXTRA_ATTRS])
    : AUTHOR_ALLOWED_ATTRS;

  let elementCount = 0;
  let totalTextChars = 0;
  let totalPathCommands = 0;
  const authorIds = new Map(); // id -> { tag, node, location }
  const urlRefs = []; // { attrName, targetId, ownerTag, location }

  const visit = (node, depth, context) => {
    elementCount += 1;
    if (elementCount > budgets.maxElements) {
      fail(makeDiagnostic('canvas/budget-elements', `Canvas SVG has more than ${budgets.maxElements} elements.`, {
        location: locate(node.sourceCodeLocation.startOffset - WRAPPER_PREFIX.length),
        evidence: { maxElements: budgets.maxElements },
        supportedFixes: ['reduce the number of SVG elements below 10,000'],
      }));
    }
    if (depth > budgets.maxDepth) {
      fail(makeDiagnostic('canvas/budget-depth', `Canvas SVG nesting depth exceeds ${budgets.maxDepth}.`, {
        location: locate(node.sourceCodeLocation.startOffset - WRAPPER_PREFIX.length),
        evidence: { depth, maxDepth: budgets.maxDepth },
        supportedFixes: ['flatten deeply nested <g> groups to depth <= 32'],
      }));
    }

    const location = locate(node.sourceCodeLocation.startOffset - WRAPPER_PREFIX.length);
    if (node.namespaceURI !== SVG_NS) {
      fail(makeDiagnostic('canvas/disallowed-namespace', `Element <${node.tagName}> is not in the SVG namespace (${node.namespaceURI}).`, {
        location,
        evidence: { tagName: node.tagName, namespaceURI: node.namespaceURI },
        supportedFixes: ['use only pure SVG elements without HTML or MathML markup'],
      }));
    }

    const lowerTag = String(node.tagName || '').toLowerCase();
    const canonicalTag = CANONICAL_TAGS.get(lowerTag);
    if (!canonicalTag) {
      fail(makeDiagnostic('canvas/disallowed-element', `Element <${node.tagName}> is not allowed in canvas SVG.`, {
        location,
        evidence: { element: node.tagName },
        supportedFixes: ['replace disallowed elements (<script>, <style>, <foreignObject>, <a>, <image>, <use>, <filter>, <mask>, animations) with safe SVG primitives'],
      }));
    }
    if (canonicalTag === 'svg' && depth > 0) {
      fail(makeDiagnostic('canvas/disallowed-element', 'Nested <svg> elements are not allowed in canvas SVG.', {
        location,
        evidence: { element: 'svg' },
        supportedFixes: ['use <g transform="..."> instead of nested <svg> elements'],
      }));
    }
    if (context.inMarker && !MARKER_ALLOWED_CHILDREN.has(canonicalTag)) {
      fail(makeDiagnostic('canvas/disallowed-element', `Element <${canonicalTag}> is not allowed inside <marker>.`, {
        location,
        evidence: { element: canonicalTag, parent: 'marker' },
        supportedFixes: ['use basic geometric shapes (<path>, <polygon>, <circle>, <rect>, <line>, <g>) inside <marker>'],
      }));
    }
    if (context.inClipPath && !CLIP_PATH_ALLOWED_CHILDREN.has(canonicalTag)) {
      fail(makeDiagnostic('canvas/disallowed-element', `Element <${canonicalTag}> is not allowed inside <clipPath>.`, {
        location,
        evidence: { element: canonicalTag, parent: 'clipPath' },
        supportedFixes: ['use measurable geometry (<rect>, <circle>, <ellipse>, <polygon>, <path>, <g>) inside <clipPath>'],
      }));
    }
    if (context.plainTextOnly) {
      fail(makeDiagnostic('canvas/disallowed-element', `Child element <${canonicalTag}> is not allowed inside <title> or <desc>.`, {
        location,
        supportedFixes: ['keep <title> and <desc> as plain text only'],
      }));
    }
    if (canonicalTag === 'stop' && context.parentTag !== 'linearGradient' && context.parentTag !== 'radialGradient') {
      fail(makeDiagnostic('canvas/disallowed-element', '<stop> must be a direct child of <linearGradient> or <radialGradient>.', {
        location,
        supportedFixes: ['place <stop> elements directly inside a gradient definition'],
      }));
    }
    if ((canonicalTag === 'linearGradient' || canonicalTag === 'radialGradient') && context.parentTag !== 'defs') {
      fail(makeDiagnostic('canvas/disallowed-element', `<${canonicalTag}> must be defined inside <defs>.`, {
        location,
        supportedFixes: ['move gradient definitions inside a <defs> block'],
      }));
    }

    const attrs = new Map();
    for (const rawAttr of node.attrs || []) {
      const rawName = rawAttr.prefix ? `${rawAttr.prefix}:${rawAttr.name}` : rawAttr.name;
      const name = canonicalAttrName(rawName);
      const value = rawAttr.value;

      if (isEventHandlerAttr(name)) {
        fail(makeDiagnostic('canvas/disallowed-attribute', `Event handler attribute "${rawName}" is forbidden.`, {
          location,
          evidence: { element: canonicalTag, attribute: rawName },
          supportedFixes: ['remove all on* event handler attributes'],
        }));
      }
      if (name === 'style') {
        fail(makeDiagnostic('canvas/disallowed-attribute', 'Inline style attributes are forbidden in canvas SVG.', {
          location,
          evidence: { element: canonicalTag, attribute: 'style' },
          supportedFixes: ['use SVG presentation attributes (fill, stroke, opacity, font-size, etc.) or allowed semantic classes instead of style="..."'],
        }));
      }
      if (isHrefAttr(name) || name === 'xml:base') {
        fail(makeDiagnostic('canvas/disallowed-attribute', `Attribute "${rawName}" is forbidden in canvas SVG.`, {
          location,
          evidence: { element: canonicalTag, attribute: rawName },
          supportedFixes: ['remove href, xlink:href, and xml:base attributes'],
        }));
      }
      if (name.startsWith('xmlns:')) {
        fail(makeDiagnostic('canvas/disallowed-attribute', `Custom XML namespace declaration "${rawName}" is forbidden.`, {
          location,
          evidence: { element: canonicalTag, attribute: rawName },
          supportedFixes: ['remove extra xmlns:* declarations'],
        }));
      }
      if (!allowedAttrs.has(name)) {
        fail(makeDiagnostic('canvas/disallowed-attribute', `Attribute "${rawName}" is not allowed on <${canonicalTag}>.`, {
          location,
          evidence: { element: canonicalTag, attribute: rawName },
          supportedFixes: ['remove unsupported attributes or use documented semantic data-* attributes'],
        }));
      }
      if (attrs.has(name)) {
        fail(makeDiagnostic('canvas/duplicate-attribute', `Duplicate attribute "${name}" on <${canonicalTag}>.`, {
          location,
          supportedFixes: [`keep only one "${name}" attribute on <${canonicalTag}>`],
        }));
      }
      if (!SEMANTIC_TEXT_ATTRS.has(name) && DANGEROUS_SCHEME_RE.test(value)) {
        fail(makeDiagnostic('canvas/disallowed-url', `Disallowed URI scheme in "${name}" on <${canonicalTag}>.`, {
          location,
          evidence: { element: canonicalTag, attribute: name },
          supportedFixes: ['remove javascript:, vbscript:, and data: URIs'],
        }));
      }
      const illegalAttrChar = findIllegalXml10Char(value);
      if (illegalAttrChar) {
        fail(makeDiagnostic('canvas/malformed-text', `Decoded attribute "${name}" on <${canonicalTag}> contains an illegal XML 1.0 character (${illegalAttrChar.codeUnit}).`, {
          location,
          evidence: { element: canonicalTag, attribute: name, ...illegalAttrChar },
          supportedFixes: ['remove control character entities (e.g. &#x1;..&#x1F;) from SVG attributes'],
        }));
      }
      if (!SEMANTIC_TEXT_ATTRS.has(name) && NON_FINITE_RE.test(value)) {
        fail(makeDiagnostic('canvas/non-finite-value', `Attribute "${name}" on <${canonicalTag}> contains a non-finite token.`, {
          location,
          evidence: { element: canonicalTag, attribute: name, value },
          supportedFixes: ['replace NaN, Infinity, or undefined with finite numeric values'],
        }));
      }

      // Attribute-specific validation
      if (name === 'xmlns') {
        if (canonicalTag !== 'svg' || value.trim() !== SVG_NS) {
          fail(makeDiagnostic('canvas/invalid-attribute', `xmlns must be "${SVG_NS}" on the root <svg> only.`, {
            location,
            supportedFixes: [`set xmlns="${SVG_NS}" only on the root <svg>`],
          }));
        }
      } else if (name === 'viewBox') {
        if (canonicalTag !== 'svg' && canonicalTag !== 'marker') {
          fail(makeDiagnostic('canvas/invalid-attribute', `viewBox is only allowed on <svg> or <marker>.`, {
            location,
            supportedFixes: ['remove viewBox from non-root/non-marker elements'],
          }));
        }
        const vb = parseFiniteViewBox(value);
        if (!vb) {
          fail(makeDiagnostic('canvas/invalid-viewbox', `Invalid viewBox ${JSON.stringify(value)} on <${canonicalTag}>.`, {
            location,
            supportedFixes: ['set viewBox to four finite numbers with positive width and height, e.g. "0 0 960 600"'],
          }));
        }
      } else if (name === 'preserveAspectRatio') {
        if (!isSafePreserveAspectRatio(value)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid preserveAspectRatio ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: ['use standard SVG preserveAspectRatio values such as "xMidYMid meet" or "none"'],
          }));
        }
      } else if (name === 'id') {
        const trimmed = value.trim();
        if (!GRAPHIC_ID_RE.test(trimmed) || isPrototypePollutionName(trimmed)) {
          fail(makeDiagnostic('canvas/invalid-id', `Invalid element id ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: ['use a conservative ASCII identifier for id'],
          }));
        }
        if (authorIds.has(trimmed)) {
          fail(makeDiagnostic('canvas/duplicate-id', `Duplicate SVG id ${JSON.stringify(trimmed)}.`, {
            location,
            evidence: { id: trimmed },
            supportedFixes: [`rename duplicate id ${JSON.stringify(trimmed)} so every id is unique`],
          }));
        }
        authorIds.set(trimmed, { tag: canonicalTag, node, location });
        attrs.set(name, trimmed);
        continue;
      } else if (name === 'class') {
        const tokens = value.trim().split(/\s+/).filter(Boolean);
        const bad = tokens.find((token) => !ALLOWED_SEMANTIC_CLASSES.has(token));
        if (bad) {
          fail(makeDiagnostic('canvas/disallowed-class', `CSS class ${JSON.stringify(bad)} is not in the allowed Archify semantic class list.`, {
            location,
            evidence: { className: bad },
            supportedFixes: ['use only built-in Archify semantic classes (.c-*, .t-*, .a-*, .m-*) or explicit SVG paint attributes'],
          }));
        }
      } else if (name === 'transform' || name === 'gradientTransform') {
        if (!isSafeTransform(value)) {
          fail(makeDiagnostic('canvas/invalid-transform', `Invalid ${name} ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: ['use only finite translate, scale, rotate, matrix, skewX, or skewY transforms'],
          }));
        }
      } else if (name === 'd') {
        const pathCheck = validateCanvasPathData(value, budgets.maxSinglePathCommands);
        if (!pathCheck.ok) {
          fail(makeDiagnostic(
            pathCheck.budget ? 'canvas/budget-path-commands' : 'canvas/invalid-path',
            `Invalid path data on <${canonicalTag}>: ${pathCheck.reason}`,
            {
              location,
              evidence: { offset: pathCheck.offset, reason: pathCheck.reason },
              supportedFixes: ['repair the SVG path d attribute or reduce path command count'],
            },
          ));
        }
        totalPathCommands += pathCheck.commandCount;
        if (totalPathCommands > budgets.maxTotalPathCommands) {
          fail(makeDiagnostic('canvas/budget-path-commands', `Total SVG path commands exceed ${budgets.maxTotalPathCommands}.`, {
            location,
            evidence: { totalPathCommands, maxTotalPathCommands: budgets.maxTotalPathCommands },
            supportedFixes: ['simplify path geometry so total path commands stay within 100,000'],
          }));
        }
      } else if (name === 'points') {
        if (!isSafePoints(value)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid points attribute on <${canonicalTag}>.`, {
            location,
            supportedFixes: ['provide at least two finite x,y coordinate pairs in points'],
          }));
        }
      } else if (PAINT_ATTRS.has(name)) {
        const trimmed = value.trim();
        const urlId = (name === 'fill' || name === 'stroke') ? parseLocalUrlRef(trimmed) : null;
        if (urlId) {
          urlRefs.push({ attrName: name, targetId: urlId, ownerTag: canonicalTag, expectedKinds: new Set(['linearGradient', 'radialGradient']), location });
        } else if (extractCssUrls(trimmed).length > 0 || !isSafeColor(trimmed)) {
          const urls = extractCssUrls(trimmed);
          const code = urls.length > 0 && classifyUrlReference(urls[0]) !== 'local-fragment'
            ? 'canvas/disallowed-url'
            : 'canvas/invalid-paint';
          fail(makeDiagnostic(code, `Invalid ${name} value ${JSON.stringify(value)} on <${canonicalTag}>.`, {
            location,
            evidence: { element: canonicalTag, attribute: name, value },
            supportedFixes: ['use hex/rgb/hsl/named colors, none, a whitelisted var(--token), or url(#localGradientId)'],
          }));
        }
      } else if (MARKER_REF_ATTRS.has(name)) {
        const trimmed = value.trim();
        if (trimmed !== 'none') {
          const urlId = parseLocalUrlRef(trimmed);
          if (!urlId) {
            fail(makeDiagnostic('canvas/invalid-reference', `Invalid ${name} reference ${JSON.stringify(value)}; expected "none" or "url(#localMarkerId)".`, {
              location,
              supportedFixes: ['reference a local <marker id="..."> via url(#id) or use "none"'],
            }));
          }
          urlRefs.push({ attrName: name, targetId: urlId, ownerTag: canonicalTag, expectedKinds: new Set(['marker']), location });
        }
      } else if (name === 'clip-path') {
        const trimmed = value.trim();
        if (trimmed !== 'none') {
          const urlId = parseLocalUrlRef(trimmed);
          if (!urlId) {
            fail(makeDiagnostic('canvas/invalid-reference', `Invalid clip-path reference ${JSON.stringify(value)}; expected "none" or "url(#localClipPathId)".`, {
              location,
              supportedFixes: ['reference a local <clipPath id="..."> via url(#id) or use "none"'],
            }));
          }
          urlRefs.push({ attrName: name, targetId: urlId, ownerTag: canonicalTag, expectedKinds: new Set(['clipPath']), location });
        }
      } else if (LENGTH_ATTRS.has(name)) {
        if (!isSafeLengthOrPercent(value, { nonNegative: NON_NEGATIVE_LENGTH_ATTRS.has(name) })) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid numeric/length attribute ${name}=${JSON.stringify(value)} on <${canonicalTag}>.`, {
            location,
            supportedFixes: [`set ${name} to a finite${NON_NEGATIVE_LENGTH_ATTRS.has(name) ? ' non-negative' : ''} number or percentage`],
          }));
        }
      } else if (OPACITY_ATTRS.has(name)) {
        if (!isSafeOpacity(value)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid opacity ${name}=${JSON.stringify(value)} on <${canonicalTag}>.`, {
            location,
            supportedFixes: [`set ${name} to a finite number between 0 and 1 (or 0%-100%)`],
          }));
        }
      } else if (name === 'offset') {
        if (!isSafeOffset(value)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid gradient stop offset ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: ['set offset to a value between 0 and 1 or 0% and 100%'],
          }));
        }
      } else if (name === 'stroke-dasharray') {
        if (!isSafeDashArray(value)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid stroke-dasharray ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: ['use "none" or non-negative numeric dash lengths'],
          }));
        }
      } else if (name === 'font-size') {
        if (!isSafeFontSize(value)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid font-size ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: ['use a positive finite font-size (e.g., "14" or "14px")'],
          }));
        }
      } else if (name === 'font-weight') {
        if (!isSafeFontWeight(value)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid font-weight ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: ['use normal, bold, bolder, lighter, or a numeric weight 100-900'],
          }));
        }
      } else if (name === 'font-family') {
        if (!isSafeFontFamily(value)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid font-family ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: ['use a safe comma-separated font-family name list without special characters'],
          }));
        }
      } else if (name === 'paint-order') {
        if (!isSafePaintOrder(value)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid paint-order ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: ['use fill, stroke, markers, or normal'],
          }));
        }
      } else if (name === 'orient') {
        if (!isSafeOrient(value)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid marker orient ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: ['use "auto", "auto-start-reverse", or a finite angle'],
          }));
        }
      } else if (name === 'rotate') {
        const parts = value.trim().split(/[\s,]+/).filter(Boolean);
        if (!parts.length || !parts.every(isSafeNumber)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid rotate attribute ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: ['provide finite numeric rotation angles'],
          }));
        }
      } else if (ENUM_ATTRS.has(name)) {
        if (!ENUM_ATTRS.get(name).has(value.trim())) {
          fail(makeDiagnostic('canvas/invalid-attribute', `Invalid ${name} value ${JSON.stringify(value)}.`, {
            location,
            supportedFixes: [`use one of: ${[...ENUM_ATTRS.get(name)].join(', ')}`],
          }));
        }
      } else if (name === 'data-label-boundary') {
        if (!BOUNDARY_SHAPE_TAGS.has(canonicalTag)) {
          fail(makeDiagnostic('canvas/invalid-attribute', `data-label-boundary is only allowed on <rect>, <circle>, <ellipse>, <polygon>, or <path>.`, {
            location,
            supportedFixes: ['move data-label-boundary to the enclosing shape element inside the node'],
          }));
        }
        if (value !== '' && value !== 'true') {
          fail(makeDiagnostic('canvas/invalid-attribute', `data-label-boundary must be "" or "true".`, {
            location,
            supportedFixes: ['set data-label-boundary="" or data-label-boundary="true"'],
          }));
        }
      } else if (name === 'data-decoration') {
        if (value !== 'true') {
          fail(makeDiagnostic('canvas/invalid-attribute', 'data-decoration must be "true".', {
            location,
            supportedFixes: ['set data-decoration="true" only on pure background decoration groups or shapes'],
          }));
        }
      }

      attrs.set(name, value);
    }

    // Forbid data-decoration on or around semantic nodes, semantic edges, or text elements
    const inDecoration = context.inDecoration || attrs.has('data-decoration');
    if (inDecoration && (
      attrs.has('data-node-id') || attrs.has('data-edge-from') || attrs.has('data-edge-to')
      || attrs.has('data-node-label') || canonicalTag === 'text' || canonicalTag === 'tspan'
    )) {
      fail(makeDiagnostic('canvas/invalid-decoration', 'data-decoration="true" cannot be placed on or wrap a semantic node, semantic edge, or text element.', {
        location,
        supportedFixes: ['apply data-decoration="true" only to non-semantic background grid, halo, or ornamental geometry without text descendants'],
      }));
    }

    const childNodes = [];
    for (const child of node.childNodes || []) {
      if (child.nodeName === '#text') {
        const text = child.value;
        const illegalTextChar = findIllegalXml10Char(text);
        if (illegalTextChar) {
          fail(makeDiagnostic('canvas/malformed-text', `Decoded text inside <${canonicalTag}> contains an illegal XML 1.0 character (${illegalTextChar.codeUnit}).`, {
            location: locate(child.sourceCodeLocation.startOffset - WRAPPER_PREFIX.length),
            evidence: { element: canonicalTag, ...illegalTextChar },
            supportedFixes: ['remove control character entities (e.g. &#x1;..&#x1F;) from SVG text content'],
          }));
        }
        if (text.trim().length > 0 && !TEXT_CONTAINER_TAGS.has(canonicalTag)) {
          fail(makeDiagnostic('canvas/disallowed-text', `Unexpected text content inside <${canonicalTag}>.`, {
            location: locate(child.sourceCodeLocation.startOffset - WRAPPER_PREFIX.length),
            supportedFixes: ['wrap visible text inside <text> or <tspan> elements'],
          }));
        }
        if (TEXT_CONTAINER_TAGS.has(canonicalTag)) {
          totalTextChars += text.length;
          if (totalTextChars > budgets.maxTextChars) {
            fail(makeDiagnostic('canvas/budget-text', `Total SVG text exceeds the ${budgets.maxTextChars}-character limit.`, {
              location: locate(child.sourceCodeLocation.startOffset - WRAPPER_PREFIX.length),
              evidence: { totalTextChars, maxTextChars: budgets.maxTextChars },
              supportedFixes: ['shorten text labels so total SVG text stays under 50,000 characters'],
            }));
          }
          childNodes.push({ kind: 'text', value: text });
        }
      } else if (child.tagName) {
        childNodes.push(visit(child, depth + 1, {
          parentTag: canonicalTag,
          inMarker: context.inMarker || canonicalTag === 'marker',
          inClipPath: context.inClipPath || canonicalTag === 'clipPath',
          inDecoration,
          plainTextOnly: PLAIN_TEXT_ONLY_TAGS.has(canonicalTag),
        }));
      }
    }

    return {
      kind: 'element',
      tag: canonicalTag,
      attrs,
      children: childNodes,
      location,
      depth,
    };
  };

  const root = visit(svgNode, 0, { parentTag: null, inMarker: false, inClipPath: false, inDecoration: false, plainTextOnly: false });

  // Validate root viewBox & aspect ratio budget
  const viewBoxRaw = root.attrs.get('viewBox');
  const viewBox = parseFiniteViewBox(viewBoxRaw);
  if (!viewBox) {
    fail(makeDiagnostic('canvas/missing-viewbox', 'Root <svg> requires a finite positive viewBox (e.g., viewBox="0 0 960 600").', {
      location: root.location,
      supportedFixes: ['add a finite positive viewBox attribute to the root <svg>'],
    }));
  }
  const aspect = Math.max(viewBox.width / viewBox.height, viewBox.height / viewBox.width);
  if (viewBox.width < budgets.minViewBoxExtent || viewBox.height < budgets.minViewBoxExtent
    || viewBox.width > budgets.maxViewBoxExtent || viewBox.height > budgets.maxViewBoxExtent
    || aspect > budgets.maxAspectRatio) {
    fail(makeDiagnostic('canvas/budget-viewbox', `Root viewBox ${viewBox.width}x${viewBox.height} (aspect ${aspect.toFixed(2)}) exceeds canvas bounds.`, {
      location: root.location,
      evidence: { viewBox, aspect: Number(aspect.toFixed(2)), maxAspectRatio: budgets.maxAspectRatio },
      supportedFixes: [`use viewBox dimensions between ${budgets.minViewBoxExtent} and ${budgets.maxViewBoxExtent} with aspect ratio <= ${budgets.maxAspectRatio}:1`],
    }));
  }

  // Validate all local url(#id) references
  for (const ref of urlRefs) {
    const target = authorIds.get(ref.targetId);
    if (!target) {
      fail(makeDiagnostic('canvas/dangling-reference', `Attribute ${ref.attrName}="url(#${ref.targetId})" references an undefined local id.`, {
        location: ref.location,
        evidence: { attribute: ref.attrName, targetId: ref.targetId },
        supportedFixes: [`define id="${ref.targetId}" inside <defs> or remove the broken url(#...) reference`],
      }));
    }
    if (!ref.expectedKinds.has(target.tag)) {
      fail(makeDiagnostic('canvas/invalid-reference', `Attribute ${ref.attrName}="url(#${ref.targetId})" points to <${target.tag}> instead of ${[...ref.expectedKinds].join('/')}.`, {
        location: ref.location,
        evidence: { attribute: ref.attrName, targetId: ref.targetId, targetTag: target.tag },
        supportedFixes: [`point ${ref.attrName} to a matching ${[...ref.expectedKinds].join(' or ')} definition`],
      }));
    }
  }

  return {
    root,
    viewBox,
    authorIds,
    stats: {
      elementCount,
      totalTextChars,
      totalPathCommands,
    },
  };
}

function hasDrawableDescendant(el) {
  if (DRAWABLE_EDGE_TAGS.has(el.tag)) return true;
  return el.children.some((child) => child.kind === 'element' && hasDrawableDescendant(child));
}

function validateAndCompileSemantics(root, { mode, meta, qualityProfile, budgets }) {
  const compiled = mode === 'compiled';
  const nodesById = new Map();
  const edges = [];

  // Ensure no semantic node/edge is nested below root children
  const assertNoNestedSemantics = (el, insideRootChild) => {
    for (const child of el.children) {
      if (child.kind !== 'element') continue;
      if (insideRootChild) {
        if (child.attrs.has('data-node-id')) {
          fail(makeDiagnostic('canvas/nested-semantic-node', `Semantic node "${child.attrs.get('data-node-id')}" must be a direct child of the root <svg>.`, {
            location: child.location,
            subject: { id: child.attrs.get('data-node-id') },
            supportedFixes: ['move <g data-node-id="..."> so it is a direct child of the root <svg> (nested groups are allowed inside each node)'],
          }));
        }
        if (child.attrs.has('data-edge-from') || child.attrs.has('data-edge-to')) {
          fail(makeDiagnostic('canvas/nested-semantic-edge', 'Semantic edges (data-edge-from / data-edge-to) must be direct children of the root <svg>.', {
            location: child.location,
            supportedFixes: ['move the semantic edge element so it is a direct child of the root <svg>'],
          }));
        }
      }
      assertNoNestedSemantics(child, true);
    }
  };
  assertNoNestedSemantics(root, false);

  // Pass 1: validate semantic nodes (direct children of <svg>)
  for (const child of root.children) {
    if (child.kind !== 'element') continue;
    const isNode = child.attrs.has('data-node-id');
    const isEdge = child.attrs.has('data-edge-from') || child.attrs.has('data-edge-to');

    if (isNode && isEdge) {
      fail(makeDiagnostic('canvas/conflicting-semantics', 'An element cannot declare both data-node-id and data-edge-from/to.', {
        location: child.location,
        supportedFixes: ['separate semantic nodes and semantic edges into distinct direct children of <svg>'],
      }));
    }
    if (!isNode) continue;

    if (child.tag !== 'g') {
      fail(makeDiagnostic('canvas/invalid-semantic-node', `Semantic node must be a <g data-node-id="..."> element, found <${child.tag}>.`, {
        location: child.location,
        supportedFixes: ['wrap the semantic node geometry and label inside a <g data-node-id="..."> direct child of <svg>'],
      }));
    }

    const nodeId = (child.attrs.get('data-node-id') || '').trim();
    if (!CONSERVATIVE_ID_RE.test(nodeId) || isPrototypePollutionName(nodeId)) {
      fail(makeDiagnostic('canvas/invalid-node-id', `Invalid data-node-id ${JSON.stringify(nodeId)}.`, {
        location: child.location,
        subject: { id: nodeId },
        supportedFixes: ['use an ASCII identifier matching ^[A-Za-z][A-Za-z0-9_-]*$ (and not a reserved property name)'],
      }));
    }
    if (nodesById.has(nodeId)) {
      fail(makeDiagnostic('canvas/duplicate-node-id', `Duplicate semantic node id ${JSON.stringify(nodeId)}.`, {
        location: child.location,
        subject: { id: nodeId },
        supportedFixes: [`assign a unique data-node-id instead of repeating ${JSON.stringify(nodeId)}`],
      }));
    }
    if (nodesById.size >= budgets.maxSemanticNodes) {
      fail(makeDiagnostic('canvas/budget-semantic-nodes', `Semantic node count exceeds ${budgets.maxSemanticNodes}.`, {
        location: child.location,
        evidence: { maxSemanticNodes: budgets.maxSemanticNodes },
        supportedFixes: [`keep semantic nodes at or below ${budgets.maxSemanticNodes}`],
      }));
    }

    const directTexts = child.children.filter((item) => item.kind === 'element' && item.tag === 'text' && !item.attrs.has('data-decoration'));
    const authoredLabel = (child.attrs.get('data-node-label') || '').trim();
    let resolvedLabel = authoredLabel;
    if (!resolvedLabel) {
      if (directTexts.length === 1) {
        const textValue = extractTextContent(directTexts[0]).trim().replace(/\s+/g, ' ');
        if (textValue) resolvedLabel = textValue;
      }
    }
    if (!resolvedLabel) {
      fail(makeDiagnostic('canvas/missing-node-label', `Semantic node "${nodeId}" requires a non-empty data-node-label (or a single direct <text> child).`, {
        location: child.location,
        subject: { id: nodeId },
        supportedFixes: [`add data-node-label="..." to <g data-node-id="${nodeId}">`],
      }));
    }

    // Identify simple single-line primary direct <text> for Direct Edit
    if (!compiled) {
      const simpleDirectTexts = directTexts.filter((textEl) =>
        !textEl.children.some((c) => c.kind === 'element') && extractTextContent(textEl).trim().length > 0,
      );
      let editableLabelEl = simpleDirectTexts.find((textEl) =>
        extractTextContent(textEl).trim().replace(/\s+/g, ' ') === resolvedLabel,
      );
      if (!editableLabelEl && directTexts.length === 1 && simpleDirectTexts.length === 1) {
        editableLabelEl = simpleDirectTexts[0];
      }
      if (editableLabelEl) {
        editableLabelEl.attrs.set('data-node-label', '');
      }
    }

    const metadata = {
      kind: child.attrs.get('data-node-kind') || undefined,
      sublabel: child.attrs.get('data-node-sublabel') || undefined,
      context: child.attrs.get('data-node-context') || undefined,
      tag: child.attrs.get('data-node-tag') || undefined,
    };

    if (!compiled) {
      const detail = [metadata.sublabel, metadata.context].filter((v) => v && String(v).trim()).join(', ');
      const aria = detail
        ? translateMessage(meta?.locale, 'node.focus.detail', { label: resolvedLabel, detail })
        : translateMessage(meta?.locale, 'node.focus', { label: resolvedLabel });
      child.attrs.set('id', `node-${nodeId}`);
      child.attrs.set('data-node-id', nodeId);
      child.attrs.set('data-node-label', resolvedLabel);
      child.attrs.set('tabindex', '0');
      child.attrs.set('role', 'button');
      child.attrs.set('aria-label', aria);
      child.attrs.set('aria-pressed', 'false');

      // Ensure a deterministic <title> inside the node for accessible fallback
      const existingTitleIndex = child.children.findIndex((c) => c.kind === 'element' && c.tag === 'title');
      const titleText = [resolvedLabel, metadata.sublabel, metadata.context, metadata.tag]
        .filter((v) => v && String(v).trim())
        .join(' · ');
      const titleNode = {
        kind: 'element',
        tag: 'title',
        attrs: new Map(),
        children: [{ kind: 'text', value: titleText }],
        location: child.location,
        depth: child.depth + 1,
      };
      if (existingTitleIndex >= 0) child.children[existingTitleIndex] = titleNode;
      else child.children.unshift(titleNode);
    } else {
      const expectedId = `node-${nodeId}`;
      if (child.attrs.get('id') !== expectedId || child.attrs.get('role') !== 'button' || child.attrs.get('tabindex') !== '0') {
        fail(makeDiagnostic('canvas/invalid-compiled-node', `Compiled semantic node "${nodeId}" is missing required host accessibility attributes.`, {
          location: child.location,
          subject: { id: nodeId },
          supportedFixes: ['re-render the canvas artifact with archify render/deliver/finalize'],
        }));
      }
    }

    nodesById.set(nodeId, { id: nodeId, label: resolvedLabel, element: child, location: child.location });
  }

  // Pass 2: validate semantic edges (direct children of <svg>)
  const logicalEdgesById = new Map();
  const logicalEdgesByKey = new Map();
  let nextEdgeKey = 0;

  for (const child of root.children) {
    if (child.kind !== 'element') continue;
    const hasFrom = child.attrs.has('data-edge-from');
    const hasTo = child.attrs.has('data-edge-to');
    if (!hasFrom && !hasTo) continue;
    if (!hasFrom || !hasTo) {
      fail(makeDiagnostic('canvas/incomplete-edge', 'Semantic edge must declare both data-edge-from and data-edge-to.', {
        location: child.location,
        supportedFixes: ['provide both data-edge-from="<nodeId>" and data-edge-to="<nodeId>" on the edge element'],
      }));
    }

    const from = (child.attrs.get('data-edge-from') || '').trim();
    const to = (child.attrs.get('data-edge-to') || '').trim();
    if (!nodesById.has(from) || !nodesById.has(to)) {
      fail(makeDiagnostic('canvas/dangling-edge-endpoint', `Semantic edge references unknown node(s): from=${JSON.stringify(from)}, to=${JSON.stringify(to)}.`, {
        location: child.location,
        evidence: { from, to },
        supportedFixes: ['ensure both data-edge-from and data-edge-to match declared data-node-id values'],
      }));
    }

    const edgeIdRaw = child.attrs.get('data-edge-id');
    const edgeId = edgeIdRaw != null ? edgeIdRaw.trim() : null;
    if (edgeId !== null) {
      if (!edgeId || /^\d+$/.test(edgeId) || !CONSERVATIVE_ID_RE.test(edgeId) || isPrototypePollutionName(edgeId)) {
        fail(makeDiagnostic('canvas/invalid-edge-id', `Invalid data-edge-id ${JSON.stringify(edgeIdRaw)} (must be a non-numeric conservative identifier).`, {
          location: child.location,
          supportedFixes: ['use a non-numeric ASCII identifier for data-edge-id, e.g. "api-to-db"'],
        }));
      }
    }

    const isDrawable = DRAWABLE_EDGE_TAGS.has(child.tag) || (child.tag === 'g' && hasDrawableDescendant(child));

    let logical;
    if (compiled) {
      const key = child.attrs.get('data-edge-key');
      if (!key || !/^\d+$/.test(key)) {
        fail(makeDiagnostic('canvas/invalid-edge-key', `Compiled semantic edge is missing numeric data-edge-key.`, {
          location: child.location,
          supportedFixes: ['re-render the canvas artifact with archify render/deliver/finalize'],
        }));
      }
      logical = logicalEdgesByKey.get(key);
      if (!logical) {
        logical = { key, from, to, id: edgeId, drawableCount: 0, labelCount: 0, parts: [], location: child.location };
        logicalEdgesByKey.set(key, logical);
        edges.push(logical);
      }
    } else if (edgeId && logicalEdgesById.has(edgeId)) {
      logical = logicalEdgesById.get(edgeId);
    } else {
      if (edges.length >= budgets.maxSemanticEdges) {
        fail(makeDiagnostic('canvas/budget-semantic-edges', `Semantic edge count exceeds ${budgets.maxSemanticEdges}.`, {
          location: child.location,
          evidence: { maxSemanticEdges: budgets.maxSemanticEdges },
          supportedFixes: [`keep semantic edges at or below ${budgets.maxSemanticEdges}`],
        }));
      }
      const key = String(nextEdgeKey);
      nextEdgeKey += 1;
      logical = { key, from, to, id: edgeId, drawableCount: 0, labelCount: 0, parts: [], location: child.location };
      if (edgeId) logicalEdgesById.set(edgeId, logical);
      logicalEdgesByKey.set(key, logical);
      edges.push(logical);
    }

    if (logical.from !== from || logical.to !== to || (logical.id || null) !== (edgeId || null)) {
      fail(makeDiagnostic('canvas/inconsistent-edge-group', `Fragments of logical edge ${JSON.stringify(edgeId || logical.key)} disagree on from/to/id.`, {
        location: child.location,
        evidence: { expected: { from: logical.from, to: logical.to, id: logical.id }, actual: { from, to, id: edgeId } },
        supportedFixes: ['ensure all elements sharing one data-edge-id declare identical data-edge-from and data-edge-to'],
      }));
    }

    if (isDrawable) {
      if (logical.labelCount > 0) {
        fail(makeDiagnostic('canvas/edge-order', `Drawable fragment for edge ${JSON.stringify(edgeId || logical.key)} appears after its label fragment.`, {
          location: child.location,
          supportedFixes: ['place the drawable edge <path>/<line>/<polyline> before any separate label fragment'],
        }));
      }
      logical.drawableCount += 1;
    } else {
      logical.labelCount += 1;
    }

    if (!compiled) {
      child.attrs.set('data-edge-from', from);
      child.attrs.set('data-edge-to', to);
      if (edgeId !== null) child.attrs.set('data-edge-id', edgeId);
      child.attrs.set('data-edge-key', logical.key);
    }
    logical.parts.push(child);
  }

  for (const logical of edges) {
    if (logical.drawableCount !== 1) {
      fail(makeDiagnostic('canvas/invalid-edge-geometry', `Logical edge ${JSON.stringify(logical.id || logical.key)} (${logical.from} -> ${logical.to}) must have exactly 1 drawable <path>/<line>/<polyline>, found ${logical.drawableCount}.`, {
        location: logical.location,
        evidence: { from: logical.from, to: logical.to, id: logical.id, drawableCount: logical.drawableCount },
        supportedFixes: ['provide exactly one drawable <path>, <line>, or <polyline> for each semantic edge (use distinct data-edge-id for parallel edges)'],
      }));
    }
  }

  return { nodesById, edges };
}

function rewriteGraphicIds(root) {
  const idMap = new Map();
  let seq = 0;

  const collect = (el) => {
    if (el.kind !== 'element') return;
    const id = el.attrs.get('id');
    // Host owns node-* IDs on semantic nodes and archify-diagram-title/description on root.
    const isHostNode = el.depth === 1 && el.tag === 'g' && el.attrs.has('data-node-id');
    if (id && !isHostNode) {
      const nextId = `cv-${seq}`;
      seq += 1;
      idMap.set(id, nextId);
      el.attrs.set('id', nextId);
    }
    for (const child of el.children) collect(child);
  };
  collect(root);

  if (idMap.size === 0) return;

  const rewriteRef = (value) => {
    const targetId = parseLocalUrlRef(value);
    if (!targetId || !idMap.has(targetId)) return value;
    return `url(#${idMap.get(targetId)})`;
  };

  const apply = (el) => {
    if (el.kind !== 'element') return;
    for (const attr of ['fill', 'stroke', 'marker-start', 'marker-mid', 'marker-end', 'clip-path']) {
      if (el.attrs.has(attr)) {
        el.attrs.set(attr, rewriteRef(el.attrs.get(attr)));
      }
    }
    for (const child of el.children) apply(child);
  };
  apply(root);
}

function serializeAstNode(node, indent = '') {
  if (node.kind === 'text') return escapeXmlText(node.value);
  const attrParts = [];
  for (const [name, value] of node.attrs.entries()) {
    attrParts.push(`${name}="${escapeXmlAttr(value)}"`);
  }
  const open = attrParts.length ? `<${node.tag} ${attrParts.join(' ')}` : `<${node.tag}`;
  if (node.children.length === 0) {
    return `${indent}${open}/>`;
  }
  const inlineText = node.tag === 'text' || node.tag === 'tspan' || node.tag === 'title' || node.tag === 'desc';
  if (inlineText) {
    const inner = node.children.map((child) => serializeAstNode(child, '')).join('');
    return `${indent}${open}>${inner}</${node.tag}>`;
  }
  const inner = node.children.map((child) => serializeAstNode(child, `${indent}  `)).join('\n');
  return `${indent}${open}>\n${inner}\n${indent}</${node.tag}>`;
}

function collectSourceMap(root) {
  const texts = [];
  const nodes = {};
  const edges = {};

  const walk = (el, currentNodeId = null, currentEdgeKey = null) => {
    if (el.kind !== 'element') return;
    const nodeId = el.depth === 1 && el.attrs.has('data-node-id') ? el.attrs.get('data-node-id') : currentNodeId;
    const edgeKey = el.depth === 1 && el.attrs.has('data-edge-key') ? el.attrs.get('data-edge-key') : currentEdgeKey;
    if (el.depth === 1 && nodeId) {
      nodes[nodeId] = [el.location.svgLine, el.location.svgColumn];
    }
    if (el.depth === 1 && edgeKey && !Object.hasOwn(edges, edgeKey)) {
      edges[edgeKey] = [el.location.svgLine, el.location.svgColumn];
    }
    if (el.tag === 'text') {
      texts.push([el.location.svgLine, el.location.svgColumn]);
    }
    for (const child of el.children) walk(child, nodeId, edgeKey);
  };
  walk(root);
  return { version: 1, texts, nodes, edges };
}

function verifyRoundTripStability(serializedSvg, expectedElementCount) {
  const wrapped = `${WRAPPER_PREFIX}${serializedSvg}${WRAPPER_SUFFIX}`;
  const doc = parse(wrapped, { sourceCodeLocationInfo: true });
  const html = doc.childNodes.find((n) => n.tagName === 'html');
  const body = html?.childNodes?.find((n) => n.tagName === 'body');
  const roots = (body?.childNodes || []).filter((n) => n.tagName);
  if (roots.length !== 1 || roots[0].tagName !== 'svg' || !roots[0].sourceCodeLocation?.endTag) {
    fail(makeDiagnostic('canvas/roundtrip-unstable', 'Reserialized canvas SVG failed round-trip structure verification.', {
      supportedFixes: ['simplify the SVG markup and retry'],
    }));
  }
  let count = 0;
  const stack = [roots[0]];
  while (stack.length) {
    const node = stack.pop();
    if (node.nodeName === '#comment') {
      fail(makeDiagnostic('canvas/roundtrip-unstable', 'Reserialized canvas SVG produced an unexpected comment node.', {
        supportedFixes: ['remove unusual character sequences from SVG attributes or text'],
      }));
    }
    if (node.tagName) {
      count += 1;
      if (node.namespaceURI !== SVG_NS) {
        fail(makeDiagnostic('canvas/roundtrip-unstable', `Reserialized canvas SVG escaped SVG namespace at <${node.tagName}>.`, {
          supportedFixes: ['remove unsupported markup from SVG'],
        }));
      }
      if (!node.sourceCodeLocation?.startTag) {
        fail(makeDiagnostic('canvas/roundtrip-unstable', 'Reserialized canvas SVG produced a parser-recovered node.', {
          supportedFixes: ['simplify the SVG markup and retry'],
        }));
      }
    }
    for (const child of node.childNodes || []) stack.push(child);
  }
  if (count !== expectedElementCount) {
    fail(makeDiagnostic('canvas/roundtrip-unstable', `Reserialized canvas SVG element count drifted (${count} !== ${expectedElementCount}).`, {
      evidence: { expectedElementCount, actualElementCount: count },
      supportedFixes: ['ensure all tags and attributes are well-formed'],
    }));
  }
}

function parseSingleSvgDocument(svgSource, budgets, locate) {
  checkPreParseSafety(svgSource, budgets, locate);

  const wrapped = `${WRAPPER_PREFIX}${svgSource}${WRAPPER_SUFFIX}`;
  const doc = parse(wrapped, { sourceCodeLocationInfo: true });
  const html = doc.childNodes.find((n) => n.tagName === 'html');
  const body = html?.childNodes?.find((n) => n.tagName === 'body');
  if (!body) {
    fail(makeDiagnostic('canvas/malformed-structure', 'Could not parse SVG document body.', {
      supportedFixes: ['provide one complete <svg viewBox="...">...</svg> element'],
    }));
  }

  const elementChildren = [];
  for (const child of body.childNodes || []) {
    if (child.nodeName === '#text') {
      if (child.value.trim().length > 0) {
        fail(makeDiagnostic('canvas/extra-content', 'Unexpected text outside the root <svg> element.', {
          location: child.sourceCodeLocation ? locate(child.sourceCodeLocation.startOffset - WRAPPER_PREFIX.length) : null,
          supportedFixes: ['remove any text outside <svg>...</svg>'],
        }));
      }
    } else if (child.nodeName === '#comment') {
      fail(makeDiagnostic('canvas/disallowed-comment', 'Comments outside or inside canvas SVG are forbidden.', {
        location: child.sourceCodeLocation ? locate(child.sourceCodeLocation.startOffset - WRAPPER_PREFIX.length) : null,
        supportedFixes: ['remove all comments from the SVG string'],
      }));
    } else if (child.tagName) {
      elementChildren.push(child);
    }
  }

  if (elementChildren.length !== 1 || elementChildren[0].tagName !== 'svg' || elementChildren[0].namespaceURI !== SVG_NS) {
    fail(makeDiagnostic('canvas/invalid-root', 'Canvas svg must contain exactly one root <svg> element.', {
      evidence: { rootCount: elementChildren.length, rootTag: elementChildren[0]?.tagName || null },
      supportedFixes: ['provide exactly one <svg viewBox="...">...</svg> root element'],
    }));
  }

  const svgNode = elementChildren[0];
  const loc = svgNode.sourceCodeLocation;
  if (!loc?.startTag || !loc?.endTag) {
    fail(makeDiagnostic('canvas/unclosed-root', 'Root <svg> element is missing a matching </svg> closing tag.', {
      location: loc ? locate(loc.startOffset - WRAPPER_PREFIX.length) : null,
      supportedFixes: ['close the root <svg> element with </svg>'],
    }));
  }

  const intervals = [];
  verifyExactTagIntegrity(svgNode, wrapped, loc.startOffset, loc.endOffset, intervals, locate);
  verifyNoUncoveredSourceGaps(wrapped, loc.startOffset, loc.endOffset, intervals, locate);
  return svgNode;
}

function buildRootCompiledAttrs(root, viewBox, meta, qualityProfile) {
  const attrs = new Map();
  attrs.set('xmlns', SVG_NS);
  attrs.set('viewBox', `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`);
  const hostEntries = svgRootAttrEntries(meta || {}, qualityProfile);
  const hostReserved = new Set(['xmlns', 'viewBox', 'id', 'data-diagram-type', ...hostEntries.map(([name]) => name)]);
  // Preserve validated author root presentation/transform attributes (fill, stroke, font-family, etc.).
  for (const [name, value] of root.attrs.entries()) {
    if (!hostReserved.has(name)) attrs.set(name, value);
  }
  attrs.set('data-diagram-type', 'canvas');

  // Consume unescaped Host root entries from svgRootAttrEntries() to prevent double-escaping.
  for (const [name, value] of hostEntries) {
    attrs.set(name, value);
  }
  return attrs;
}

export function sanitizeCanvasSvg(svgSource, { meta, qualityProfile, budgets = CANVAS_BUDGETS } = {}) {
  const locate = buildLineIndex(typeof svgSource === 'string' ? svgSource : '');
  const svgNode = parseSingleSvgDocument(svgSource, budgets, locate);
  const { root, viewBox, stats } = validateAndCollectTree(svgNode, { mode: 'authored', budgets, locate });
  const { nodesById, edges } = validateAndCompileSemantics(root, { mode: 'authored', meta, qualityProfile, budgets });

  // Rewrite all non-node author IDs (including any archify-* / node-* collisions) to cv-0, cv-1, ...
  rewriteGraphicIds(root);

  // Strip any author root-level <title>/<desc> so Host emits deterministic #archify-diagram-title/description.
  root.children = root.children.filter((child) => !(child.kind === 'element' && (child.tag === 'title' || child.tag === 'desc')));

  // Build source map before inserting Host title/desc (only <text>, nodes, edges are mapped).
  const sourceMap = collectSourceMap(root);

  // Compile Host root attributes and accessible title/desc.
  root.attrs = buildRootCompiledAttrs(root, viewBox, meta, qualityProfile);

  // Serialize body children with Host <title>/<desc> first.
  const accessibleMarkup = svgAccessibleText(meta || { title: 'Canvas' }, 'canvas');
  const rootOpenAttrs = [...root.attrs.entries()].map(([k, v]) => `${k}="${escapeXmlAttr(v)}"`).join(' ');
  const childrenMarkup = root.children.map((child) => serializeAstNode(child, '        ')).join('\n');
  const serializedSvg = `      <svg ${rootOpenAttrs}>\n${accessibleMarkup}${childrenMarkup ? `\n${childrenMarkup}` : ''}\n      </svg>`;

  // Count elements in final compiled AST (root + 2 accessible elements + all descendants).
  const countElements = (el) => 1 + el.children.filter((c) => c.kind === 'element').reduce((sum, c) => sum + countElements(c), 0);
  const expectedElements = countElements(root) + 2;
  verifyRoundTripStability(serializedSvg, expectedElements);

  return {
    svg: serializedSvg,
    viewBox,
    sourceMap,
    stats: {
      ...stats,
      semanticNodes: nodesById.size,
      semanticEdges: edges.length,
    },
  };
}

export function inspectCompiledCanvasSvg(svgSource, { budgets = CANVAS_BUDGETS } = {}) {
  const locate = buildLineIndex(typeof svgSource === 'string' ? svgSource : '');
  const svgNode = parseSingleSvgDocument(svgSource, budgets, locate);
  // Host injects root <title>/<desc> plus up to one <title> per semantic node.
  const compiledBudgets = {
    ...budgets,
    maxElements: budgets.maxElements + budgets.maxSemanticNodes + 2,
  };
  const { root, viewBox, stats } = validateAndCollectTree(svgNode, { mode: 'compiled', budgets: compiledBudgets, locate });
  if (root.attrs.get('data-diagram-type') !== 'canvas') {
    fail(makeDiagnostic('canvas/missing-root-marker', 'Compiled canvas <svg> must declare data-diagram-type="canvas".', {
      location: root.location,
      supportedFixes: ['render the artifact through archify render/deliver/finalize canvas'],
    }));
  }
  const { nodesById, edges } = validateAndCompileSemantics(root, { mode: 'compiled', budgets });
  const qualityProfile = root.attrs.get('data-quality-profile') === 'showcase' ? 'showcase' : 'standard';
  const hasTitle = root.children.some((c) => c.kind === 'element' && c.tag === 'title' && c.attrs.get('id') === 'archify-diagram-title');
  const hasDesc = root.children.some((c) => c.kind === 'element' && c.tag === 'desc' && c.attrs.get('id') === 'archify-diagram-description');
  if (!hasTitle || !hasDesc) {
    fail(makeDiagnostic('canvas/missing-accessible-text', 'Compiled canvas <svg> is missing #archify-diagram-title or #archify-diagram-description.', {
      location: root.location,
      supportedFixes: ['render the artifact through archify render/deliver/finalize canvas'],
    }));
  }
  return {
    viewBox,
    qualityProfile,
    stats: {
      ...stats,
      semanticNodes: nodesById.size,
      semanticEdges: edges.length,
    },
  };
}
