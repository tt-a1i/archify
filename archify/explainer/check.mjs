import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { UPDATE_NOTICE_SCRIPT_SHA256 } from '../bin/update-notice.mjs';
import { checkRenderOutputHtml } from '../scripts/check-render-output.mjs';
import {
  endOfTag, firstHtmlAttrSpan, FORMATTING_TAGS, HTML_IMMEDIATE_CLOSE_TAGS,
  isSelfClosingTag, isShadowHostTag, parseHtmlSvgAttrs, walkHtmlTags,
} from '../renderers/shared/svg-tags.mjs';
import { parse as parseHtmlDocument } from '../story/vendor/html-parser.mjs';
import { parseExplainer } from './parse.mjs';
import { computeExplainerRevision } from './revision.mjs';
import {
  EXPLAINER_EXPORT_MAX_USE_BYTES, EXPLAINER_EXPORT_MAX_USE_DEPTH, EXPLAINER_EXPORT_MAX_USE_ELEMENTS,
  EXPLAINER_EXPORT_MAX_USE_EXPANSIONS, EXPLAINER_EXPORT_OMIT, EXPLAINER_PACKAGED_READER_JS,
  EXPLAINER_PACKAGED_READER_SHA256,
  EXPLAINER_READER_WORDS, unpackPageBundle,
} from './page-bundle.mjs';

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const SVG_NS = 'http://www.w3.org/2000/svg';
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';

export function decodeHtmlAttr(value) {
  if (!value.includes('&')) return value;
  const doc = parseHtmlDocument(`<!doctype html><meta content="${value.replaceAll('"', '&#34;')}">`);
  const htmlNode = doc.childNodes.find(node => node.nodeName === 'html');
  const headNode = htmlNode.childNodes.find(node => node.nodeName === 'head');
  return headNode.childNodes[0].attrs[0].value;
}

export function decodeHtmlText(value) {
  if (!value.includes('&')) return value;
  const doc = parseHtmlDocument(`<!doctype html><div>${value.replaceAll('<', '&lt;')}</div>`);
  const htmlNode = doc.childNodes.find(node => node.nodeName === 'html');
  const bodyNode = htmlNode.childNodes.find(node => node.nodeName === 'body');
  return bodyNode.childNodes[0].childNodes.map(node => node.value ?? '').join('');
}

const ASCII_WS_RE = /[ \t\n\f\r]/;
const DATA_IMAGE_URL_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,/i;
const SVG_DATA_IMAGE_URL_RE = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon)(?:;[a-z0-9.+-]+=[^,;]*)?(?:;base64)?,.+/i;
const UNIVERSAL_IMAGE_MIMES = new Set([
  'image/png', 'image/x-png', 'image/jpeg', 'image/jpg', 'image/pjpeg', 'image/webp', 'image/gif', 'image/svg+xml',
]);
const KNOWN_UNSUPPORTED_IMAGE_MIMES = new Set([
  'image/unknown',
]);
const DEPRECATED_FALSE_MEDIA_TYPES = new Set([
  'tty', 'tv', 'projection', 'handheld', 'braille', 'embossed', 'aural', 'speech',
]);
const FONT_REL_MEDIA_UNITS = new Set([
  'em', 'rem', 'ch', 'rch', 'ex', 'rex', 'cap', 'rcap', 'ic', 'ric', 'lh', 'rlh',
]);
const CSS_LENGTH_UNIT_RE = `(?:${[
  'px', 'em', 'rem', 'ch', 'rch', 'ex', 'rex', 'cap', 'rcap', 'ic', 'ric', 'lh', 'rlh',
  'vw', 'vh', 'vmin', 'vmax', 'svw', 'svh', 'lvw', 'lvh', 'dvw', 'dvh',
  'vi', 'vb', 'svi', 'svb', 'lvi', 'lvb', 'dvi', 'dvb',
  'svmin', 'svmax', 'lvmin', 'lvmax', 'dvmin', 'dvmax',
  'cqw', 'cqh', 'cqi', 'cqb', 'cqmin', 'cqmax',
  'cm', 'mm', 'q', 'in', 'pt', 'pc',
].join('|')})`;

function stripCssComments(input, commentSep = ' ') {
  const value = String(input ?? '');
  if (!value.includes('/*')) return value;
  let out = '';
  let quote = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < value.length) {
        out += value[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === '/' && value[i + 1] === '*') {
      const end = value.indexOf('*/', i + 2);
      out += commentSep;
      if (end === -1) break;
      i = end + 1;
      continue;
    }
    out += ch;
  }
  return out;
}

function splitMediaQueryList(input) {
  const value = String(input ?? '');
  const parts = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
    } else if (ch === '\\') {
      if (i + 1 < value.length && !/[\n\r\f]/.test(value[i + 1])) i += 1;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')' && depth > 0) {
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      parts.push(value.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

const CSS_WS_OPT = '[ \\t\\n\\f\\r]*';
const TRIM_CSS_WS_RE = /^[ \t\n\f\r]+|[ \t\n\f\r]+$/g;
const RUN_CSS_WS_RE = /[ \t\n\f\r]+/g;

function trimCssWs(value) {
  return String(value ?? '').replace(TRIM_CSS_WS_RE, '');
}

function collapseCssWs(value) {
  return trimCssWs(value).replace(RUN_CSS_WS_RE, ' ');
}

function isNeverMatchingMediaQuery(rawQuery) {
  const q = collapseCssWs(rawQuery).toLowerCase();
  if (!q || q === 'not all') return true;
  const typeMatch = q.match(/^(?:only )?([a-z-]+)(?: and \(.*\))?$/);
  if (typeMatch && DEPRECATED_FALSE_MEDIA_TYPES.has(typeMatch[1]) && !/\bor\b/.test(q)) return true;
  return false;
}

function isAlwaysMatchingMediaQuery(rawQuery) {
  const q = collapseCssWs(rawQuery).toLowerCase();
  if (!q) return false;
  if (q === 'all' || q === 'only all') return true;
  const notType = q.match(/^not ([a-z-]+)$/);
  if (notType && DEPRECATED_FALSE_MEDIA_TYPES.has(notType[1])) return true;
  return false;
}

const HTTP_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const HTTP_QUOTED_VALUE_RE = /^[\t \x21-\x7e\x80-\xff]*$/;
const DECODER_MIME_PARAMS = new Set(['codecs', 'profiles', 'itemtypes']);

function parseImageMimeType(input) {
  const s = String(input ?? '').replace(/^[ \t\n\r]+|[ \t\n\r]+$/g, '');
  const slash = s.indexOf('/');
  if (slash <= 0) return null;
  const type = s.slice(0, slash).toLowerCase();
  if (!HTTP_TOKEN_RE.test(type)) return null;
  let pos = slash + 1;
  const semi = s.indexOf(';', pos);
  const rawSubtype = (semi === -1 ? s.slice(pos) : s.slice(pos, semi)).replace(/[ \t\n\r]+$/, '');
  if (!rawSubtype || !HTTP_TOKEN_RE.test(rawSubtype)) return null;
  const subtype = rawSubtype.toLowerCase();
  const parameters = new Map();
  pos = semi === -1 ? s.length : semi;
  while (pos < s.length) {
    pos += 1;
    while (pos < s.length && (s[pos] === ' ' || s[pos] === '\t' || s[pos] === '\n' || s[pos] === '\r')) pos += 1;
    const nameStart = pos;
    while (pos < s.length && s[pos] !== ';' && s[pos] !== '=') pos += 1;
    const paramName = s.slice(nameStart, pos).toLowerCase();
    if (pos >= s.length) break;
    if (s[pos] === ';') continue;
    pos += 1;
    let paramValue = '';
    if (s[pos] === '"') {
      pos += 1;
      while (pos < s.length) {
        if (s[pos] === '"') { pos += 1; break; }
        if (s[pos] === '\\' && pos + 1 < s.length) pos += 1;
        paramValue += s[pos];
        pos += 1;
      }
      while (pos < s.length && s[pos] !== ';') pos += 1;
    } else {
      const valStart = pos;
      while (pos < s.length && s[pos] !== ';') pos += 1;
      paramValue = s.slice(valStart, pos).replace(/[ \t\n\r]+$/, '');
    }
    if (paramName && HTTP_TOKEN_RE.test(paramName) && HTTP_QUOTED_VALUE_RE.test(paramValue) && !parameters.has(paramName)) {
      parameters.set(paramName, paramValue);
    }
  }
  return { essence: `${type}/${subtype}`, parameters };
}

const CSS_RESOLUTION_UNIT_RE = '(?:dppx|x|dpi|dpcm)';
const MEDIA_BOUND_UNIT_RE = `(?:${CSS_LENGTH_UNIT_RE}|${CSS_RESOLUTION_UNIT_RE})`;
const MEDIA_BOUND_NUM_RE = '([+-]?(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)(?:e[+-]?[0-9]+)?)';
const MEDIA_BOUND_FEATURE_RE = '(width|height|device-width|device-height|resolution)';
const WEBKIT_DPR_BOUND_RE = new RegExp(`^-webkit-(min-|max-)?device-pixel-ratio:${MEDIA_BOUND_NUM_RE}$`);
const COLON_MIN_BOUND_RE = new RegExp(`^min-${MEDIA_BOUND_FEATURE_RE}:${MEDIA_BOUND_NUM_RE}(${MEDIA_BOUND_UNIT_RE})?$`);
const COLON_MAX_BOUND_RE = new RegExp(`^max-${MEDIA_BOUND_FEATURE_RE}:${MEDIA_BOUND_NUM_RE}(${MEDIA_BOUND_UNIT_RE})?$`);
const COLON_EQ_BOUND_RE = new RegExp(`^${MEDIA_BOUND_FEATURE_RE}:${MEDIA_BOUND_NUM_RE}(${MEDIA_BOUND_UNIT_RE})?$`);
const RANGE_LHS_BOUND_RE = new RegExp(`^${MEDIA_BOUND_FEATURE_RE}(>=|>|<=|<|=)${MEDIA_BOUND_NUM_RE}(${MEDIA_BOUND_UNIT_RE})?$`);
const RANGE_RHS_BOUND_RE = new RegExp(`^${MEDIA_BOUND_NUM_RE}(${MEDIA_BOUND_UNIT_RE})?(<=|<|>=|>|=)${MEDIA_BOUND_FEATURE_RE}$`);
const RANGE_CHAIN_ASC_RE = new RegExp(`^${MEDIA_BOUND_NUM_RE}(${MEDIA_BOUND_UNIT_RE})?(<=|<)${MEDIA_BOUND_FEATURE_RE}(<=|<)${MEDIA_BOUND_NUM_RE}(${MEDIA_BOUND_UNIT_RE})?$`);
const RANGE_CHAIN_DESC_RE = new RegExp(`^${MEDIA_BOUND_NUM_RE}(${MEDIA_BOUND_UNIT_RE})?(>=|>)${MEDIA_BOUND_FEATURE_RE}(>=|>)${MEDIA_BOUND_NUM_RE}(${MEDIA_BOUND_UNIT_RE})?$`);

const ABS_LENGTH_TO_PX = {
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  pt: 96 / 72,
  pc: 16,
};

const RESOLUTION_TO_DPPX = {
  dppx: 1,
  x: 1,
  dpi: 1 / 96,
  dpcm: 2.54 / 96,
};

const INITIAL_MEDIA_UNIT_ALIASES = {
  rem: 'em', rlh: 'lh', rch: 'ch', rex: 'ex', rcap: 'cap', ric: 'ic',
  vi: 'vw', vb: 'vh', svi: 'svw', svb: 'svh', lvi: 'lvw', lvb: 'lvh', dvi: 'dvw', dvb: 'dvh',
};

const VIEWPORT_MEDIA_UNITS = new Set([
  'vw', 'vh', 'vmin', 'vmax', 'svw', 'svh', 'svmin', 'svmax',
  'lvw', 'lvh', 'lvmin', 'lvmax', 'dvw', 'dvh', 'dvmin', 'dvmax',
]);

// Subpixel quantization bound: Blink LayoutUnit (1/64 px) and Gecko AppUnit (1/60 px)
// can round sub-step px thresholds together, while >= 2/60 px (1/30 px) guarantees separation.
function mediaQuantEps(unit = '*') {
  if (unit === '*') return 0;
  if (unit === 'px') return 1 / 30;
  if (unit === 'dppx') return 0.01;
  if (VIEWPORT_MEDIA_UNITS.has(unit) || unit.startsWith('cq')) return 2;
  if (FONT_REL_MEDIA_UNITS.has(unit)) return 0.05;
  return 1 / 30;
}

function initialAxisInterval(feat) {
  return feat === 'resolution'
    ? { lo: 0, loClosed: false, hi: Infinity, hiClosed: false }
    : { lo: 0, loClosed: true, hi: Infinity, hiClosed: false };
}

function flipRangeOp(op) {
  if (op === '<=') return '>=';
  if (op === '<') return '>';
  if (op === '>=') return '<=';
  if (op === '>') return '<';
  return '=';
}

function parseMediaFeatureBounds(compactFeature) {
  const webkitDpr = compactFeature.match(WEBKIT_DPR_BOUND_RE);
  if (webkitDpr) {
    const dprVal = Number(webkitDpr[2]);
    if (!Number.isFinite(dprVal)) return [];
    const dprOp = webkitDpr[1] === 'min-' ? '>=' : webkitDpr[1] === 'max-' ? '<=' : '=';
    return [{ feat: 'resolution', op: dprOp, val: dprVal, unit: 'dppx' }];
  }
  const toBound = (feat, op, rawNum, rawUnit) => {
    const rawVal = Number(rawNum);
    if (!Number.isFinite(rawVal)) return null;
    if (feat === 'resolution') {
      if (rawVal < 0 || !Object.hasOwn(RESOLUTION_TO_DPPX, rawUnit)) return null;
      return { feat, op, val: rawVal * RESOLUTION_TO_DPPX[rawUnit], unit: 'dppx' };
    }
    if (Object.hasOwn(RESOLUTION_TO_DPPX, rawUnit)) return null;
    if (rawVal !== 0 && !rawUnit) return null;
    if (rawVal === 0) return { feat, op, val: 0, unit: '*' };
    if (Object.hasOwn(ABS_LENGTH_TO_PX, rawUnit)) {
      return { feat, op, val: rawVal * ABS_LENGTH_TO_PX[rawUnit], unit: 'px' };
    }
    const normUnit = INITIAL_MEDIA_UNIT_ALIASES[rawUnit] || rawUnit;
    if (rawVal < 0 && (feat === 'width' || feat === 'height' || feat === 'device-width' || feat === 'device-height') && (op === '>=' || op === '<')) {
      return { feat, op: op === '>=' ? '>=' : '<', val: 0, unit: '*' };
    }
    if (rawVal > 0 && op !== '<' && op !== '>') {
      if (feat === 'width' && normUnit === 'vw') {
        if ((rawVal <= 100 && op === '>=') || (rawVal >= 100 && op === '<=') || (rawVal === 100 && op === '=')) {
          return { feat, op: '>=', val: 0, unit: '*' };
        }
      }
      if (feat === 'height' && normUnit === 'vh' && rawVal >= 100 && op === '<=') {
        return { feat, op: '>=', val: 0, unit: '*' };
      }
      if (feat === 'width' || feat === 'height') {
        const isSmallVp = normUnit === 'svmin'
          || (feat === 'width' ? normUnit === 'svw' : normUnit === 'svh');
        if (isSmallVp && rawVal <= 100 && op === '>=') {
          return { feat, op: '>=', val: 0, unit: '*' };
        }
        const isLargeVp = normUnit === 'vmax' || normUnit === 'lvmax'
          || (feat === 'width' ? normUnit === 'lvw' : normUnit === 'lvh');
        if (isLargeVp && rawVal >= 100 && op === '<=') {
          return { feat, op: '>=', val: 0, unit: '*' };
        }
      }
    }
    if ((feat === 'device-width' || feat === 'device-height') && rawVal < 0 && (op === '>=' || op === '<')) {
      return { feat, op: op === '>=' ? '>=' : '<', val: 0, unit: '*' };
    }
    return { feat, op, val: rawVal, unit: normUnit };
  };
  let m = compactFeature.match(COLON_MIN_BOUND_RE);
  if (m) { const b = toBound(m[1], '>=', m[2], m[3] || ''); return b ? [b] : []; }
  m = compactFeature.match(COLON_MAX_BOUND_RE);
  if (m) { const b = toBound(m[1], '<=', m[2], m[3] || ''); return b ? [b] : []; }
  m = compactFeature.match(COLON_EQ_BOUND_RE);
  if (m) { const b = toBound(m[1], '=', m[2], m[3] || ''); return b ? [b] : []; }
  m = compactFeature.match(RANGE_LHS_BOUND_RE);
  if (m) { const b = toBound(m[1], m[2], m[3], m[4] || ''); return b ? [b] : []; }
  m = compactFeature.match(RANGE_RHS_BOUND_RE);
  if (m) { const b = toBound(m[4], flipRangeOp(m[3]), m[1], m[2] || ''); return b ? [b] : []; }
  m = compactFeature.match(RANGE_CHAIN_ASC_RE);
  if (m) {
    const b1 = toBound(m[4], flipRangeOp(m[3]), m[1], m[2] || '');
    const b2 = toBound(m[4], m[5], m[6], m[7] || '');
    return b1 && b2 ? [b1, b2] : [];
  }
  m = compactFeature.match(RANGE_CHAIN_DESC_RE);
  if (m) {
    const b1 = toBound(m[4], flipRangeOp(m[3]), m[1], m[2] || '');
    const b2 = toBound(m[4], m[5], m[6], m[7] || '');
    return b1 && b2 ? [b1, b2] : [];
  }
  return [];
}

function isMediaIntervalEmpty(iv, unit = '*') {
  if (iv.lo === iv.hi) return !iv.loClosed || !iv.hiClosed;
  if (iv.lo > iv.hi) {
    if (!iv.loClosed || !iv.hiClosed) return true;
    return unit === '*' ? true : (iv.lo - iv.hi >= mediaQuantEps(unit));
  }
  return false;
}

function intersectBoundIntoInterval(iv, bound, unit = '*') {
  const { op, val } = bound;
  if (op === '>=' || op === '=') {
    if (val > iv.lo) { iv.lo = val; iv.loClosed = true; }
  } else if (op === '>') {
    if (val > iv.lo || (val === iv.lo && iv.loClosed)) {
      iv.lo = val;
      iv.loClosed = false;
    } else if (iv.lo === 0 && iv.loClosed && val < 0 && unit !== '*' && val > -mediaQuantEps(unit)) {
      iv.loClosed = false;
    }
  }
  if (op === '<=' || op === '=') {
    if (val < iv.hi) { iv.hi = val; iv.hiClosed = true; }
  } else if (op === '<') {
    if (val < iv.hi || (val === iv.hi && iv.hiClosed)) { iv.hi = val; iv.hiClosed = false; }
  }
  return iv;
}

function leftCoversTargetLo(iv, lo, loClosed, eps) {
  if (iv.lo > lo) return false;
  if (!loClosed || iv.loClosed) return true;
  if (iv.lo === lo) return false;
  return lo - iv.lo >= eps;
}

function rightCoversTargetHi(curHi, curHiClosed, hi, hiClosed, eps) {
  if (curHi < hi) return false;
  if (!hiClosed || curHiClosed) return true;
  if (curHi === hi) return false;
  return curHi - hi >= eps;
}

function intervalsCoverTarget(intervals, target, unit = '*') {
  if (isMediaIntervalEmpty(target, unit)) return true;
  const eps = mediaQuantEps(unit);
  if (target.lo > target.hi) {
    return intervals.some(raw => (
      !isMediaIntervalEmpty(raw, unit)
      && leftCoversTargetLo(raw, target.lo, true, eps)
      && rightCoversTargetHi(raw.hi, raw.hiClosed, target.hi, true, eps)
    ));
  }
  const valid = intervals.filter(raw => raw.lo < raw.hi || (raw.lo === raw.hi && raw.loClosed && raw.hiClosed));
  if (valid.length === 0) return false;
  let started = false;
  let curHi = -Infinity;
  let curHiClosed = false;
  for (const iv of valid) {
    if (!leftCoversTargetLo(iv, target.lo, target.loClosed, eps)) continue;
    if (!started || iv.hi > curHi || (iv.hi === curHi && iv.hiClosed)) {
      started = true;
      curHi = iv.hi;
      curHiClosed = iv.hiClosed;
    }
  }
  if (!started) return false;
  if (rightCoversTargetHi(curHi, curHiClosed, target.hi, target.hiClosed, eps)) return true;
  valid.sort((a, b) => (a.lo - b.lo) || ((b.loClosed ? 1 : 0) - (a.loClosed ? 1 : 0)));
  for (const iv of valid) {
    if (iv.lo > curHi) break;
    if (iv.lo === curHi && !curHiClosed && !iv.loClosed) continue;
    if (iv.lo < curHi && !curHiClosed && !iv.loClosed && curHi - iv.lo < eps) continue;
    if (iv.hi > curHi || (iv.hi === curHi && iv.hiClosed)) {
      curHi = iv.hi;
      curHiClosed = iv.hiClosed;
      if (rightCoversTargetHi(curHi, curHiClosed, target.hi, target.hiClosed, eps)) return true;
    }
  }
  return rightCoversTargetHi(curHi, curHiClosed, target.hi, target.hiClosed, eps);
}

function mediaBoundImplies(laterBound, earlierBound) {
  if (!laterBound || !earlierBound || laterBound.feat !== earlierBound.feat) return false;
  if (laterBound.unit !== earlierBound.unit && laterBound.unit !== '*' && earlierBound.unit !== '*') return false;
  const unit = laterBound.unit !== '*' ? laterBound.unit : earlierBound.unit;
  const lIv = intersectBoundIntoInterval(initialAxisInterval(laterBound.feat), laterBound, laterBound.unit);
  const eIv = intersectBoundIntoInterval(initialAxisInterval(earlierBound.feat), earlierBound, earlierBound.unit);
  return intervalsCoverTarget([eIv], lIv, unit);
}

const EXHAUSTIVE_ENUM_MEDIA_FEATURES = new Map([
  ['orientation', ['portrait', 'landscape']],
]);

const CSS_UNIT_EXACT_RE = new RegExp(`^${CSS_LENGTH_UNIT_RE}$`);
const CSS_MATH_FN_OPEN_RE = /(?<![a-z0-9_-])(calc|min|max|clamp|abs|hypot)\(/;
const CSS_TYPED_MATH_FNS = new Set([
  'calc', 'min', 'max', 'clamp', 'abs', 'sign', 'round', 'mod', 'rem', 'hypot',
  'sqrt', 'pow', 'exp', 'log', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
]);
const KNOWN_NON_DIM_CSS_FNS = new Set([
  'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'device-cmyk',
  'light-dark', 'contrast-color', 'url', 'src', 'image', 'image-set', 'cross-fade', 'element', 'paint',
  'linear-gradient', 'radial-gradient', 'conic-gradient', 'repeating-linear-gradient', 'repeating-radial-gradient',
  'repeating-conic-gradient', 'matrix', 'matrix3d', 'translate', 'translate3d', 'translatex', 'translatey',
  'translatez', 'scale', 'scale3d', 'scalex', 'scaley', 'scalez', 'rotate', 'rotate3d', 'rotatex', 'rotatey',
  'rotatez', 'skew', 'skewx', 'skewy', 'perspective', 'blur', 'brightness', 'contrast', 'drop-shadow', 'grayscale',
  'hue-rotate', 'invert', 'opacity', 'saturate', 'sepia', 'cubic-bezier', 'steps', 'linear', 'path', 'polygon',
  'circle', 'ellipse', 'inset', 'rect', 'xywh', 'ray', 'counter', 'counters', 'symbols', 'leader', 'target-counter',
  'target-counters', 'target-text', 'fit-content', 'minmax', 'repeat', 'var', 'attr',
]);
const PROGRESS_NUMBER_FNS = new Set(['progress', 'media-progress', 'container-progress']);
const ZERO_ARG_NUMBER_FNS = new Set(['sibling-index', 'sibling-count']);

function canonicalLengthDim(val, rawUnit) {
  if (!Number.isFinite(val)) return null;
  if (Object.hasOwn(ABS_LENGTH_TO_PX, rawUnit)) {
    return { kind: 'length', val: val * ABS_LENGTH_TO_PX[rawUnit], unit: 'px' };
  }
  if (Object.hasOwn(RESOLUTION_TO_DPPX, rawUnit)) {
    return { kind: 'resolution', val: val * RESOLUTION_TO_DPPX[rawUnit], unit: 'dppx' };
  }
  if (CSS_UNIT_EXACT_RE.test(rawUnit)) {
    const normUnit = INITIAL_MEDIA_UNIT_ALIASES[rawUnit] || rawUnit;
    return { kind: 'length', val, unit: normUnit };
  }
  return null;
}

const ABS_ANGLE_TO_DEG = Object.freeze({ deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 });
const ABS_TIME_TO_S = Object.freeze({ s: 1, ms: 0.001 });
const ABS_FREQ_TO_HZ = Object.freeze({ hz: 1, khz: 1000 });
const ZERO_DIMS = Object.freeze([0, 0, 0, 0, 0, 0, 0]);

function sameDimVec(a, b) {
  for (let i = 0; i < 7; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function dimVecSumAbs(d) {
  let s = 0;
  for (let i = 0; i < 7; i += 1) s += Math.abs(d[i]);
  return s;
}

function evalCssMathNode(fnName, inner, callDepth = 0) {
  if (callDepth > 16) return { kind: 'runtime-bounded' };
  let pos = 0;
  const n = inner.length;
  const skipWs = () => {
    let hadWs = false;
    while (pos < n) {
      const ch = inner[pos];
      if (ASCII_WS_RE.test(ch)) { hadWs = true; pos += 1; } else if (ch === '\x00') { pos += 1; } else break;
    }
    return hadWs;
  };
  const isCanonUnit = u => !u || u === 'px' || u === 'dppx';
  const canonUnitFor = d => {
    const absSum = dimVecSumAbs(d);
    if (d[0] !== 0 && absSum === Math.abs(d[0])) return 'px';
    if (d[1] !== 0 && absSum === Math.abs(d[1])) return 'dppx';
    return '';
  };
  const parseExpr = (exprDepth = 0) => {
    if (exprDepth > 16) return { kind: 'runtime-bounded' };
    let left = parseTerm(exprDepth);
    if (!left) return null;
    while (pos < n) {
      const save = pos;
      const hadLeftWs = skipWs();
      const op = inner[pos];
      if (op !== '+' && op !== '-') { pos = save; break; }
      if (!hadLeftWs) return null;
      pos += 1;
      if (!skipWs()) return null;
      const right = parseTerm(exprDepth);
      if (!right) return null;
      if (left.kind === 'runtime-bounded' || right.kind === 'runtime-bounded') {
        left = { kind: 'runtime-bounded' };
        continue;
      }
      if (left.kind === 'env-any') {
        left = right.kind === 'env-any' ? { kind: 'env-any' } : { kind: 'dim', dims: right.dims, exact: false, val: 0, unit: '' };
        continue;
      }
      if (right.kind === 'env-any') {
        left = { kind: 'dim', dims: left.dims, exact: false, val: 0, unit: '' };
        continue;
      }
      if (!sameDimVec(left.dims, right.dims)) return null;
      const isDimensionless = dimVecSumAbs(left.dims) === 0;
      if (left.exact && right.exact && (isDimensionless || left.unit === right.unit || left.val === 0 || right.val === 0)) {
        const nextVal = op === '+' ? left.val + right.val : left.val - right.val;
        if (Number.isFinite(nextVal)) {
          const nextUnit = isDimensionless ? '' : (left.unit === right.unit ? left.unit : (left.val === 0 ? right.unit : left.unit));
          left = { kind: 'dim', dims: left.dims, exact: true, val: nextVal, unit: nextUnit };
        } else {
          left = { kind: 'dim', dims: left.dims, exact: false, val: 0, unit: '' };
        }
      } else {
        left = { kind: 'dim', dims: left.dims, exact: false, val: 0, unit: '' };
      }
    }
    return left;
  };
  const parseTerm = exprDepth => {
    let left = parsePrimary(exprDepth);
    if (!left) return null;
    while (pos < n) {
      const save = pos;
      skipWs();
      const op = inner[pos];
      if (op !== '*' && op !== '/') { pos = save; break; }
      pos += 1;
      skipWs();
      const right = parsePrimary(exprDepth);
      if (!right) return null;
      if (left.kind === 'runtime-bounded' || right.kind === 'runtime-bounded') {
        left = { kind: 'runtime-bounded' };
        continue;
      }
      if (left.kind === 'env-any' || right.kind === 'env-any') {
        left = { kind: 'env-any' };
        continue;
      }
      const nextDims = [0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < 7; i += 1) {
        nextDims[i] = op === '*' ? left.dims[i] + right.dims[i] : left.dims[i] - right.dims[i];
      }
      if (left.exact && right.exact && (op === '*' || right.val !== 0)) {
        const v = op === '*' ? left.val * right.val : left.val / right.val;
        if (Number.isFinite(v)) {
          if (isCanonUnit(left.unit) && isCanonUnit(right.unit)) {
            left = { kind: 'dim', dims: nextDims, exact: true, val: v, unit: canonUnitFor(nextDims) };
            continue;
          }
          if (dimVecSumAbs(right.dims) === 0 && dimVecSumAbs(left.dims) === 1) {
            left = { kind: 'dim', dims: nextDims, exact: true, val: v, unit: left.unit };
            continue;
          }
          if (op === '*' && dimVecSumAbs(left.dims) === 0 && dimVecSumAbs(right.dims) === 1) {
            left = { kind: 'dim', dims: nextDims, exact: true, val: v, unit: right.unit };
            continue;
          }
        }
      }
      left = { kind: 'dim', dims: nextDims, exact: false, val: 0, unit: '' };
    }
    return left;
  };
  const parsePrimary = exprDepth => {
    skipWs();
    if (pos >= n) return null;
    const subFn = inner.slice(pos).match(/^([a-z_-][a-z0-9_-]*)\(/);
    if (subFn) {
      const fn = subFn[1];
      if (KNOWN_NON_DIM_CSS_FNS.has(fn)) return null;
      const closeIdx = readBalancedParenSpan(inner, pos + fn.length);
      if (closeIdx < 0) return null;
      const body = inner.slice(pos + fn.length + 1, closeIdx);
      pos = closeIdx + 1;
      if (CSS_TYPED_MATH_FNS.has(fn)) {
        return evalCssMathNode(fn, body, callDepth + 1);
      }
      const trimmedBody = body.replace(/[ \t\n\f\r\x00]/g, '');
      if (ZERO_ARG_NUMBER_FNS.has(fn)) {
        return trimmedBody === '' ? { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' } : null;
      }
      if (!trimmedBody) return null;
      if (PROGRESS_NUMBER_FNS.has(fn)) {
        return { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' };
      }
      if (fn === 'anchor-size') {
        return { kind: 'dim', dims: [1, 0, 0, 0, 0, 0, 0], exact: false, val: 0, unit: '' };
      }
      if (fn === 'env') {
        return /^[a-z_-][a-z0-9_-]*/.test(trimmedBody) ? { kind: 'env-any' } : null;
      }
      return null;
    }
    if (inner[pos] === '(') {
      if (exprDepth >= 16) {
        const closeIdx = readBalancedParenSpan(inner, pos);
        if (closeIdx < 0) return null;
        pos = closeIdx + 1;
        return { kind: 'runtime-bounded' };
      }
      pos += 1;
      const sub = parseExpr(exprDepth + 1);
      skipWs();
      if (!sub || inner[pos] !== ')') return null;
      pos += 1;
      return sub;
    }
    const constMatch = inner.slice(pos).match(/^(e|pi|-?infinity|nan)(?![a-z0-9_(-])/);
    if (constMatch) {
      pos += constMatch[0].length;
      const kw = constMatch[1];
      if (kw === 'e') return { kind: 'dim', dims: ZERO_DIMS, exact: true, val: Math.E, unit: '' };
      if (kw === 'pi') return { kind: 'dim', dims: ZERO_DIMS, exact: true, val: Math.PI, unit: '' };
      return { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' };
    }
    const numMatch = inner.slice(pos).match(/^([+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:e[+-]?[0-9]+)?)(%|[a-z-]*)/);
    if (!numMatch) return null;
    pos += numMatch[0].length;
    const numVal = Number(numMatch[1]);
    const rawUnit = numMatch[2];
    if (!Number.isFinite(numVal)) {
      if (!rawUnit) return { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' };
      if (Object.hasOwn(ABS_LENGTH_TO_PX, rawUnit) || CSS_UNIT_EXACT_RE.test(rawUnit)) {
        return { kind: 'dim', dims: [1, 0, 0, 0, 0, 0, 0], exact: false, val: 0, unit: '' };
      }
      if (!numMatch[1].startsWith('-') && Object.hasOwn(RESOLUTION_TO_DPPX, rawUnit)) {
        return { kind: 'dim', dims: [0, 1, 0, 0, 0, 0, 0], exact: false, val: 0, unit: '' };
      }
      if (Object.hasOwn(ABS_ANGLE_TO_DEG, rawUnit)) return { kind: 'dim', dims: [0, 0, 1, 0, 0, 0, 0], exact: false, val: 0, unit: '' };
      if (Object.hasOwn(ABS_TIME_TO_S, rawUnit)) return { kind: 'dim', dims: [0, 0, 0, 1, 0, 0, 0], exact: false, val: 0, unit: '' };
      if (Object.hasOwn(ABS_FREQ_TO_HZ, rawUnit)) return { kind: 'dim', dims: [0, 0, 0, 0, 1, 0, 0], exact: false, val: 0, unit: '' };
      if (rawUnit === 'fr') return { kind: 'dim', dims: [0, 0, 0, 0, 0, 1, 0], exact: false, val: 0, unit: '' };
      if (rawUnit === '%') return { kind: 'dim', dims: [0, 0, 0, 0, 0, 0, 1], exact: false, val: 0, unit: '' };
      return null;
    }
    if (!rawUnit) return { kind: 'dim', dims: ZERO_DIMS, exact: true, val: numVal, unit: '' };
    if (numVal < 0 && (Object.hasOwn(RESOLUTION_TO_DPPX, rawUnit) || rawUnit === 'fr')) return null;
    const canon = canonicalLengthDim(numVal, rawUnit);
    if (canon) {
      return canon.kind === 'resolution'
        ? { kind: 'dim', dims: [0, 1, 0, 0, 0, 0, 0], exact: true, val: canon.val, unit: canon.unit }
        : { kind: 'dim', dims: [1, 0, 0, 0, 0, 0, 0], exact: true, val: canon.val, unit: canon.unit };
    }
    if (Object.hasOwn(ABS_ANGLE_TO_DEG, rawUnit)) {
      return { kind: 'dim', dims: [0, 0, 1, 0, 0, 0, 0], exact: true, val: numVal * ABS_ANGLE_TO_DEG[rawUnit], unit: '' };
    }
    if (Object.hasOwn(ABS_TIME_TO_S, rawUnit)) {
      return { kind: 'dim', dims: [0, 0, 0, 1, 0, 0, 0], exact: true, val: numVal * ABS_TIME_TO_S[rawUnit], unit: '' };
    }
    if (Object.hasOwn(ABS_FREQ_TO_HZ, rawUnit)) {
      return { kind: 'dim', dims: [0, 0, 0, 0, 1, 0, 0], exact: true, val: numVal * ABS_FREQ_TO_HZ[rawUnit], unit: '' };
    }
    if (rawUnit === 'fr') return { kind: 'dim', dims: [0, 0, 0, 0, 0, 1, 0], exact: true, val: numVal, unit: '' };
    if (rawUnit === '%') return { kind: 'dim', dims: [0, 0, 0, 0, 0, 0, 1], exact: true, val: numVal, unit: '' };
    return null;
  };
  if (fnName === 'calc') {
    const res = parseExpr(0);
    skipWs();
    if (res && pos === n) return res;
    return /\benv\s*\(/.test(inner) ? { kind: 'env-any' } : null;
  }
  skipWs();
  if (pos >= n) return null;
  if (fnName === 'round') {
    const stratMatch = inner.slice(pos).match(/^(?:nearest|up|down|to-zero)(?=[ \t\n\f\r\x00]*,)/);
    if (stratMatch) {
      pos += stratMatch[0].length;
      skipWs();
      if (inner[pos] !== ',') return null;
      pos += 1;
    }
  }
  const args = [];
  for (;;) {
    skipWs();
    let arg = null;
    if (fnName === 'clamp' && (args.length === 0 || args.length === 2)) {
      const noneMatch = inner.slice(pos).match(/^none(?=[ \t\n\f\r\x00,]|$)/);
      if (noneMatch) {
        pos += 4;
        arg = { kind: 'clamp-none' };
      }
    }
    if (!arg) arg = parseExpr(0);
    if (!arg) return /\benv\s*\(/.test(inner) ? { kind: 'env-any' } : null;
    args.push(arg);
    if (args.length > 1024) return { kind: 'runtime-bounded' };
    skipWs();
    if (pos >= n) break;
    if (inner[pos] !== ',') return /\benv\s*\(/.test(inner) ? { kind: 'env-any' } : null;
    pos += 1;
  }
  if (args.length === 0) return null;
  if (args.some(a => a.kind === 'runtime-bounded')) return { kind: 'runtime-bounded' };
  const isAngleOrNumber = d => dimVecSumAbs(d) === 0 || (d[2] === 1 && dimVecSumAbs(d) === 1);
  if (fnName === 'abs') {
    if (args.length !== 1) return null;
    const a = args[0];
    if (a.kind === 'env-any') return { kind: 'env-any' };
    if (a.exact && Number.isFinite(a.val)) return { kind: 'dim', dims: a.dims, exact: true, val: Math.abs(a.val), unit: a.unit };
    return { kind: 'dim', dims: a.dims, exact: false, val: 0, unit: '' };
  }
  if (fnName === 'sign') {
    return args.length === 1 ? { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' } : null;
  }
  if (fnName === 'sqrt') {
    if (args.length !== 1) return null;
    const a = args[0];
    if (a.kind !== 'env-any' && dimVecSumAbs(a.dims) !== 0) return null;
    if (a.kind === 'dim' && a.exact && Number.isFinite(a.val) && a.val >= 0) {
      return { kind: 'dim', dims: ZERO_DIMS, exact: true, val: Math.sqrt(a.val), unit: '' };
    }
    return { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' };
  }
  if (fnName === 'pow') {
    if (args.length !== 2) return null;
    if (args.some(a => a.kind !== 'env-any' && dimVecSumAbs(a.dims) !== 0)) return null;
    return { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' };
  }
  if (fnName === 'exp') {
    if (args.length !== 1) return null;
    if (args[0].kind !== 'env-any' && dimVecSumAbs(args[0].dims) !== 0) return null;
    return { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' };
  }
  if (fnName === 'log') {
    if (args.length < 1 || args.length > 2) return null;
    if (args.some(a => a.kind !== 'env-any' && dimVecSumAbs(a.dims) !== 0)) return null;
    return { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' };
  }
  if (fnName === 'sin' || fnName === 'cos' || fnName === 'tan') {
    if (args.length !== 1) return null;
    if (args[0].kind !== 'env-any' && !isAngleOrNumber(args[0].dims)) return null;
    return { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' };
  }
  if (fnName === 'asin' || fnName === 'acos' || fnName === 'atan') {
    if (args.length !== 1) return null;
    if (args[0].kind !== 'env-any' && dimVecSumAbs(args[0].dims) !== 0) return null;
    return { kind: 'dim', dims: [0, 0, 1, 0, 0, 0, 0], exact: false, val: 0, unit: '' };
  }
  if (fnName === 'atan2') {
    if (args.length !== 2) return null;
    const nonEnvAtan = args.filter(a => a.kind !== 'env-any');
    if (nonEnvAtan.length === 2 && !sameDimVec(nonEnvAtan[0].dims, nonEnvAtan[1].dims)) return null;
    return { kind: 'dim', dims: [0, 0, 1, 0, 0, 0, 0], exact: false, val: 0, unit: '' };
  }
  if (fnName === 'mod' || fnName === 'rem') {
    if (args.length !== 2) return null;
    const nonEnvMod = args.filter(a => a.kind !== 'env-any');
    if (nonEnvMod.length === 0) return { kind: 'env-any' };
    const dm = nonEnvMod[0].dims;
    if (!nonEnvMod.every(a => sameDimVec(a.dims, dm))) return null;
    return { kind: 'dim', dims: dm, exact: false, val: 0, unit: '' };
  }
  if (fnName === 'round') {
    if (args.length < 1 || args.length > 2) return null;
    if (args.length === 1) {
      if (args[0].kind === 'env-any') return { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' };
      return dimVecSumAbs(args[0].dims) === 0 ? { kind: 'dim', dims: ZERO_DIMS, exact: false, val: 0, unit: '' } : null;
    }
    const nonEnvRnd = args.filter(a => a.kind !== 'env-any');
    if (nonEnvRnd.length === 0) return { kind: 'env-any' };
    const dr = nonEnvRnd[0].dims;
    if (!nonEnvRnd.every(a => sameDimVec(a.dims, dr))) return null;
    return { kind: 'dim', dims: dr, exact: false, val: 0, unit: '' };
  }
  if (fnName === 'clamp' && args.length !== 3) return /\benv\s*\(/.test(inner) ? { kind: 'env-any' } : null;
  const typedArgs = args.filter(a => a.kind !== 'clamp-none');
  const nonEnv = typedArgs.filter(a => a.kind !== 'env-any');
  if (nonEnv.length === 0) return { kind: 'env-any' };
  const d0 = nonEnv[0].dims;
  if (!nonEnv.every(a => sameDimVec(a.dims, d0))) return null;
  const isDimensionless = dimVecSumAbs(d0) === 0;
  const firstUnit = nonEnv[0].unit || '';
  if (!typedArgs.every(a => a.kind === 'dim' && a.exact && Number.isFinite(a.val) && (isDimensionless || (a.unit || '') === firstUnit))) {
    return { kind: 'dim', dims: d0, exact: false, val: 0, unit: '' };
  }
  let outVal;
  if (fnName === 'hypot') {
    outVal = Math.hypot(...args.map(a => a.val));
  } else if (fnName === 'clamp') {
    outVal = args[1].val;
    if (args[2].kind !== 'clamp-none') outVal = Math.min(outVal, args[2].val);
    if (args[0].kind !== 'clamp-none') outVal = Math.max(args[0].val, outVal);
  } else {
    outVal = args[0].val;
    for (let i = 1; i < args.length; i += 1) {
      if (fnName === 'min' ? args[i].val < outVal : args[i].val > outVal) outVal = args[i].val;
    }
  }
  if (!Number.isFinite(outVal)) return { kind: 'dim', dims: d0, exact: false, val: 0, unit: '' };
  return { kind: 'dim', dims: d0, exact: true, val: outVal, unit: isDimensionless ? '' : firstUnit };
}

function evalCssMathCall(fnName, inner, callDepth = 0) {
  const node = evalCssMathNode(fnName, inner, callDepth);
  if (!node) return null;
  if (node.kind === 'runtime-bounded' || node.kind === 'env-any') return node;
  const d = node.dims;
  const absSum = dimVecSumAbs(d);
  if (absSum === 0) {
    return node.exact && Number.isFinite(node.val) ? { kind: 'number', val: node.val } : { kind: 'number-mixed' };
  }
  if (d[0] === 1 && absSum === 1) {
    return node.exact && Number.isFinite(node.val) && node.unit ? { kind: 'length', val: node.val, unit: node.unit } : { kind: 'length-mixed' };
  }
  if (d[1] === 1 && absSum === 1) {
    return node.exact && Number.isFinite(node.val) && node.unit ? { kind: 'resolution', val: node.val, unit: node.unit } : { kind: 'resolution-mixed' };
  }
  return null;
}

function foldConstantCssMathLengths(input) {
  if (!input.includes('(')) return input;
  let out = input;
  let guard = 0;
  let searchFrom = 0;
  while (guard < 16 && searchFrom < out.length) {
    guard += 1;
    const m = out.slice(searchFrom).match(CSS_MATH_FN_OPEN_RE);
    if (!m) break;
    const start = searchFrom + m.index;
    const fnName = m[1];
    let i = start + m[0].length;
    let depth = 1;
    while (i < out.length && depth > 0) {
      if (out[i] === '(') depth += 1;
      else if (out[i] === ')') depth -= 1;
      i += 1;
    }
    if (depth !== 0) break;
    const beforeTrim = out.slice(0, start).replace(/[ \t\n\f\r\x00]+$/g, '');
    const afterTrim = out.slice(i).replace(/^[ \t\n\f\r\x00]+/g, '');
    if ((beforeTrim !== '' && !/[:<>=]$/.test(beforeTrim)) || (afterTrim !== '' && !/^[<>=]/.test(afterTrim))) {
      searchFrom = i;
      continue;
    }
    const evaluated = evalCssMathCall(fnName, out.slice(start + m[0].length, i - 1));
    if (!evaluated || (evaluated.kind !== 'length' && evaluated.kind !== 'resolution') || !Number.isFinite(evaluated.val)) {
      searchFrom = i;
      continue;
    }
    const clampedVal = evaluated.kind === 'resolution' ? Math.max(0, evaluated.val) : evaluated.val;
    const cleanVal = Math.abs(clampedVal) < 1e-12 ? 0 : clampedVal;
    const repl = `${cleanVal}${evaluated.unit}`;
    out = `${out.slice(0, start)}${repl}${out.slice(i)}`;
    searchFrom = start + repl.length;
  }
  return out;
}

function toMediaCaseFold(input) {
  return String(input ?? '').replace(
    /(?<![A-Za-z0-9_-])[eE][nN][vV]\(([ \t\n\f\r\x00]*)([A-Za-z_-][A-Za-z0-9_-]*)|(--[A-Za-z0-9_-]+)|[A-Z]+/g,
    (m, envWs, envIdent, customProp) => {
      if (envIdent !== undefined) return `env(${envWs}${envIdent}`;
      if (customProp !== undefined) return customProp;
      return m.toLowerCase();
    },
  );
}

function normalizeCompactMediaFeature(insideParens) {
  let s = toMediaCaseFold(trimCssWs(insideParens));
  if (!s || s.includes('"') || s.includes("'")) return s.replaceAll('\x00', ' ');
  if (s.includes('(')) s = foldConstantCssMathLengths(s);
  s = collapseCssWs(s.replaceAll('\x00', ' '));
  if (s.includes('(') || s.includes(')')) return s;
  if (/[<>=:][ \t\n\f\r]+[<>=:]/.test(s)) return s;
  const identColon = s.match(/^([a-z-]+)[ \t\n\f\r]*:[ \t\n\f\r]*([a-z-]+)$/);
  if (identColon && EXHAUSTIVE_ENUM_MEDIA_FEATURES.get(identColon[1])?.includes(identColon[2])) {
    return `${identColon[1]}:${identColon[2]}`;
  }
  const compact = s.replace(/[ \t\n\f\r]*(:|<=|>=|<|>|=)[ \t\n\f\r]*/g, '$1');
  return parseMediaFeatureBounds(compact).length > 0 ? compact : s;
}

function splitTopLevelMediaConjuncts(q) {
  if (q.startsWith('not ')) return null;
  let rest = q;
  let mediaType = 'all';
  const typePrefix = rest.match(/^(all|screen|print)(?:$| and (?=\())/);
  if (typePrefix) {
    mediaType = typePrefix[1];
    if (rest === mediaType) return { mediaType, conjuncts: [] };
    rest = rest.slice(mediaType.length + 5);
  }
  const conjuncts = [];
  let pos = 0;
  while (pos < rest.length) {
    if (rest[pos] !== '(') return null;
    let depth = 0;
    let quote = '';
    let i = pos;
    for (; i < rest.length; i += 1) {
      const ch = rest[i];
      if (quote) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '(') {
        depth += 1;
      } else if (ch === ')') {
        depth -= 1;
        if (depth === 0) { i += 1; break; }
      }
    }
    if (depth !== 0) return null;
    const innerRaw = rest.slice(pos + 1, i - 1).replace(/^[ \t\n\f\r\x00]+|[ \t\n\f\r\x00]+$/g, '');
    if (!innerRaw || innerRaw.startsWith('(') || /^not(?=[ \t\n\f\r\x00])/i.test(innerRaw)
      || (GENERAL_ENCLOSED_FN_RE.test(innerRaw) && evalMediaConditionKleene(innerRaw, true, 0) !== 'ERR')) {
      return null;
    }
    conjuncts.push(normalizeCompactMediaFeature(innerRaw));
    if (i === rest.length) break;
    if (rest.slice(i, i + 5) !== ' and ') return null;
    pos = i + 5;
  }
  return { mediaType, conjuncts };
}

const MEDIA_TYPE_SCREEN = 1;
const MEDIA_TYPE_PRINT = 2;
const MEDIA_TYPE_OTHER = 4;
const MEDIA_TYPE_ALL = MEDIA_TYPE_SCREEN | MEDIA_TYPE_PRINT | MEDIA_TYPE_OTHER;

function mediaTypeNameToMask(mediaType) {
  if (mediaType === 'screen') return MEDIA_TYPE_SCREEN;
  if (mediaType === 'print') return MEDIA_TYPE_PRINT;
  if (mediaType === 'not screen') return MEDIA_TYPE_ALL ^ MEDIA_TYPE_SCREEN;
  if (mediaType === 'not print') return MEDIA_TYPE_ALL ^ MEDIA_TYPE_PRINT;
  return MEDIA_TYPE_ALL;
}

function mediaTypesMaskLabel(mask) {
  if (mask === MEDIA_TYPE_ALL) return 'all';
  if (mask === MEDIA_TYPE_SCREEN) return 'screen';
  if (mask === MEDIA_TYPE_PRINT) return 'print';
  if (mask === (MEDIA_TYPE_ALL ^ MEDIA_TYPE_SCREEN)) return 'not screen';
  if (mask === (MEDIA_TYPE_ALL ^ MEDIA_TYPE_PRINT)) return 'not print';
  return `mask:${mask}`;
}

const UNCONDITIONAL_SOURCE_KEY = Symbol('unconditional');
const UNCONDITIONAL_MEDIA_CLAUSE = Object.freeze({
  key: UNCONDITIONAL_SOURCE_KEY,
  structured: true,
  mediaTypes: MEDIA_TYPE_ALL,
  conjuncts: Object.freeze([]),
});

function negateAtomicMediaFeature(rawInner) {
  const normNeg = normalizeCompactMediaFeature(rawInner);
  const enumColon = normNeg.match(/^([a-z-]+):([a-z-]+)$/);
  if (enumColon) {
    const vals = EXHAUSTIVE_ENUM_MEDIA_FEATURES.get(enumColon[1]);
    if (vals?.length === 2 && vals.includes(enumColon[2])) {
      const other = vals[0] === enumColon[2] ? vals[1] : vals[0];
      const text = `${enumColon[1]}:${other}`;
      return [{ text, bounds: [] }];
    }
  }
  const bList = parseMediaFeatureBounds(normNeg);
  if (bList.length === 1 && bList[0].op !== '=' && !VIEWPORT_MEDIA_UNITS.has(bList[0].unit)) {
    const b = bList[0];
    const negOp = b.op === '>=' ? '<' : b.op === '>' ? '<=' : b.op === '<=' ? '>' : '>=';
    const negBound = { feat: b.feat, op: negOp, val: b.val, unit: b.unit };
    const fallbackUnit = b.feat === 'resolution' ? 'dppx' : 'px';
    const text = `${b.feat}${negOp}${b.val}${b.unit === '*' ? fallbackUnit : b.unit}`;
    return [{ text, bounds: [negBound] }];
  }
  return null;
}

function conjunctItemsToClause(mediaTypeOrMask, items) {
  const mediaTypes = typeof mediaTypeOrMask === 'number' ? mediaTypeOrMask : mediaTypeNameToMask(mediaTypeOrMask);
  const label = mediaTypesMaskLabel(mediaTypes);
  const byText = new Map();
  for (const item of items) {
    if (!byText.has(item.text)) byText.set(item.text, item);
  }
  const unique = [...byText.values()].sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  const condStr = unique.map(c => `(${c.text})`).join(' and ');
  const key = mediaTypes === MEDIA_TYPE_ALL ? (condStr || 'all') : (condStr ? `${label} and ${condStr}` : label);
  return { key, structured: true, mediaTypes, conjuncts: unique };
}

const MEDIA_COND_OP_Y_RE = /(and|or)(?=[ \t\n\f\r\x00])/iy;

function splitMediaConditionTerms(s) {
  if (!s.startsWith('(')) return null;
  const terms = [];
  let pos = 0;
  let opKind = '';
  while (pos < s.length) {
    if (s[pos] !== '(') return null;
    const closeIdx = readBalancedParenSpan(s, pos);
    if (closeIdx < 0) return null;
    terms.push(s.slice(pos + 1, closeIdx));
    pos = closeIdx + 1;
    while (pos < s.length && /[ \t\n\f\r\x00]/.test(s[pos])) pos += 1;
    if (pos >= s.length) break;
    MEDIA_COND_OP_Y_RE.lastIndex = pos;
    const opMatch = MEDIA_COND_OP_Y_RE.exec(s);
    if (!opMatch) return null;
    const nextOp = opMatch[1].toLowerCase();
    if (opKind && opKind !== nextOp) return null;
    opKind = nextOp;
    pos += nextOp.length;
    while (pos < s.length && /[ \t\n\f\r\x00]/.test(s[pos])) pos += 1;
  }
  return terms.length > 0 ? { opKind, terms } : null;
}

function expandMediaConditionDnf(rawCond, depth = 0, budget = { work: 0 }) {
  if (depth > 16 || budget.work > 256) return null;
  const s = rawCond.replace(/^[ \t\n\f\r\x00]+|[ \t\n\f\r\x00]+$/g, '');
  if (!s) return null;
  if (/^not(?=[ \t\n\f\r\x00])/i.test(s)) {
    const rest = s.slice(3).replace(/^[ \t\n\f\r\x00]+/g, '');
    if (!rest.startsWith('(') || readBalancedParenSpan(rest, 0) !== rest.length - 1) return null;
    const inner = rest.slice(1, -1).replace(/^[ \t\n\f\r\x00]+|[ \t\n\f\r\x00]+$/g, '');
    if (!inner) return null;
    if (/^not(?=[ \t\n\f\r\x00])/i.test(inner)) {
      const subRest = inner.slice(3).replace(/^[ \t\n\f\r\x00]+/g, '');
      if (subRest.startsWith('(') && readBalancedParenSpan(subRest, 0) === subRest.length - 1) {
        return expandMediaConditionDnf(subRest, depth + 1, budget);
      }
      return null;
    }
    if (inner.startsWith('(')) {
      const split = splitMediaConditionTerms(inner);
      if (!split || split.terms.length > 64) return null;
      if (split.terms.length === 1) return expandMediaConditionDnf(`not (${split.terms[0]})`, depth + 1, budget);
      const flippedOp = split.opKind === 'and' ? ' or ' : ' and ';
      const deMorgan = split.terms.map(t => `(not (${t}))`).join(flippedOp);
      return expandMediaConditionDnf(deMorgan, depth + 1, budget);
    }
    budget.work += 1;
    if (budget.work > 256) return null;
    const negAtom = negateAtomicMediaFeature(inner);
    return negAtom ? [negAtom] : null;
  }
  const split = splitMediaConditionTerms(s);
  if (!split) return null;
  const termDnfs = [];
  for (const term of split.terms) {
    const trimmed = term.replace(/^[ \t\n\f\r\x00]+|[ \t\n\f\r\x00]+$/g, '');
    if (!trimmed) return null;
    if (trimmed.startsWith('(') || /^not(?=[ \t\n\f\r\x00])/i.test(trimmed)) {
      const sub = expandMediaConditionDnf(trimmed, depth + 1, budget);
      if (!sub) return null;
      termDnfs.push(sub);
    } else if (GENERAL_ENCLOSED_FN_RE.test(trimmed) && evalMediaConditionKleene(trimmed, true, 0) !== 'ERR') {
      return null;
    } else {
      budget.work += 1;
      if (budget.work > 256) return null;
      const norm = normalizeCompactMediaFeature(term);
      if (!norm) return null;
      termDnfs.push([[{ text: norm, bounds: parseMediaFeatureBounds(norm) }]]);
    }
  }
  if (!split.opKind) return termDnfs[0];
  if (split.opKind === 'or') {
    const flat = termDnfs.flat();
    return flat.length <= 32 ? flat : null;
  }
  const singleBranch = [];
  let prod = null;
  for (const td of termDnfs) {
    if (!prod && td.length === 1) {
      for (const item of td[0]) singleBranch.push(item);
      continue;
    }
    if (!prod) prod = [singleBranch];
    const next = [];
    for (const a of prod) {
      for (const b of td) {
        budget.work += a.length + b.length;
        if (budget.work > 256) return null;
        next.push([...a, ...b]);
        if (next.length > 32) return null;
      }
    }
    prod = next;
  }
  return prod || [singleBranch];
}

function parseMediaQueryClauses(rawQuery) {
  let q = toMediaCaseFold(trimCssWs(rawQuery))
    .replace(/[ \t\n\f\r]*\x00[ \t\n\f\r]*/g, m => (/[ \t\n\f\r]/.test(m) ? ' ' : '\x00'))
    .replace(/\x00(?=\()/g, ' ')
    .replace(RUN_CSS_WS_RE, ' ');
  q = q.replace(/^only (all|screen|print)(?=$| and )/, '$1').replace(/^all and (?=\(|not[ \x00])/, '');
  if (q === 'all' || q === 'screen' || q === 'print' || q === 'not screen' || q === 'not print') {
    return [conjunctItemsToClause(q, [])];
  }
  const negTypeAnd = q.match(/^not (all|screen|print) and (?=\(|not[ \x00])/);
  if (negTypeAnd) {
    const posMask = mediaTypeNameToMask(negTypeAnd[1]);
    const innerCond = q.slice(negTypeAnd[0].length);
    const negDnf = expandMediaConditionDnf(`not (${innerCond})`, 0);
    if (negDnf && negDnf.length > 0) {
      const out = negDnf.map(items => conjunctItemsToClause(posMask, items));
      const compMask = MEDIA_TYPE_ALL ^ posMask;
      if (compMask !== 0) out.unshift(conjunctItemsToClause(compMask, []));
      return out;
    }
    return [{ key: collapseCssWs(q.replaceAll('\x00', ' ')), structured: false }];
  }
  let mediaTypes = MEDIA_TYPE_ALL;
  let condPart = q;
  const typeMatch = q.match(/^(screen|print) and (?=\(|not[ \x00])/);
  if (typeMatch) {
    mediaTypes = mediaTypeNameToMask(typeMatch[1]);
    condPart = q.slice(typeMatch[0].length);
  }
  if (condPart.startsWith('(') || /^not(?=[ \t\n\f\r\x00])/i.test(condPart)) {
    const dnf = expandMediaConditionDnf(condPart, 0);
    if (dnf && dnf.length > 0) {
      return dnf.map(items => conjunctItemsToClause(mediaTypes, items));
    }
  }
  const parsed = splitTopLevelMediaConjuncts(q);
  if (!parsed) return [{ key: collapseCssWs(q.replaceAll('\x00', ' ')), structured: false }];
  return [conjunctItemsToClause(parsed.mediaType, parsed.conjuncts.map(text => ({ text, bounds: parseMediaFeatureBounds(text) })))];
}

function clauseImpliesConjunct(laterClause, eConj) {
  if (laterClause.conjuncts.some(lConj => lConj.text === eConj.text)) return true;
  if (eConj.bounds.length === 0) return false;
  return eConj.bounds.every(eb => laterClause.conjuncts.some(
    lConj => lConj.bounds.some(lb => mediaBoundImplies(lb, eb)),
  ));
}

function clauseAxisInterval(clause, feat, unit) {
  const iv = initialAxisInterval(feat);
  for (const conj of clause.conjuncts) {
    for (const b of conj.bounds) {
      if (b.feat === feat && (b.unit === unit || b.unit === '*')) {
        intersectBoundIntoInterval(iv, b, b.unit === '*' ? '*' : unit);
      }
    }
  }
  return iv;
}

function mediaClauseDominates(earlier, later) {
  if (earlier.key === UNCONDITIONAL_SOURCE_KEY || earlier.key === later.key) return true;
  if (!earlier.structured || !later.structured) return false;
  if ((earlier.mediaTypes & later.mediaTypes) !== later.mediaTypes) return false;
  return earlier.conjuncts.every(eConj => clauseImpliesConjunct(later, eConj));
}

function mediaClausesCoverNumericAxis(eligibleClauses, later) {
  const axes = new Map();
  const addAxis = (feat, unit) => {
    if (!axes.has(feat)) axes.set(feat, new Set());
    if (unit !== '*') axes.get(feat).add(unit);
  };
  for (const conj of later.conjuncts) {
    for (const b of conj.bounds) addAxis(b.feat, b.unit);
  }
  for (const eClause of eligibleClauses) {
    for (const conj of eClause.conjuncts) {
      for (const b of conj.bounds) addAxis(b.feat, b.unit);
    }
  }
  for (const [feat, units] of axes.entries()) {
    const defaultUnit = feat === 'resolution' ? 'dppx' : 'px';
    const unitList = units.size > 0 ? [...units] : [defaultUnit];
    for (const unit of unitList) {
      const targetIv = clauseAxisInterval(later, feat, unit);
      if (isMediaIntervalEmpty(targetIv, unit)) return true;
      const parts = [];
      for (const eClause of eligibleClauses) {
        const compatible = eClause.conjuncts.every(eConj => (
          (eConj.bounds.length > 0 && eConj.bounds.every(b => b.feat === feat && (b.unit === unit || b.unit === '*')))
          || clauseImpliesConjunct(later, eConj)
        ));
        if (compatible) parts.push(clauseAxisInterval(eClause, feat, unit));
      }
      if (parts.length > 0 && intervalsCoverTarget(parts, targetIv, unit)) return true;
    }
  }
  return false;
}

function mediaClausesCoverSingleMedium(eligibleClauses, later) {
  if (eligibleClauses.some(e => mediaClauseDominates(e, later))) return true;
  if (mediaClausesCoverNumericAxis(eligibleClauses, later)) return true;
  for (const [enumFeat, allValues] of EXHAUSTIVE_ENUM_MEDIA_FEATURES.entries()) {
    const prefix = `${enumFeat}:`;
    let usedInEligible = false;
    for (const eClause of eligibleClauses) {
      if (eClause.conjuncts.some(c => c.text.startsWith(prefix))) { usedInEligible = true; break; }
    }
    const laterEnumVals = later.conjuncts.filter(c => c.text.startsWith(prefix)).map(c => c.text.slice(prefix.length));
    if (laterEnumVals.length > 1 && new Set(laterEnumVals).size > 1) return true;
    if (!usedInEligible) continue;
    const targetVals = laterEnumVals.length > 0 ? [laterEnumVals[0]] : allValues;
    const allBranchesCovered = targetVals.every(val => {
      const branchText = `${enumFeat}:${val}`;
      const branchClause = laterEnumVals.length > 0
        ? later
        : { ...later, conjuncts: [...later.conjuncts, { text: branchText, bounds: [] }] };
      return eligibleClauses.some(e => mediaClauseDominates(e, branchClause))
        || mediaClausesCoverNumericAxis(eligibleClauses, branchClause);
    });
    if (allBranchesCovered) return true;
  }
  return false;
}

function mediaClausesCoverClause(eligibleClauses, later) {
  if (!later.structured) return false;
  for (const bit of [MEDIA_TYPE_SCREEN, MEDIA_TYPE_PRINT, MEDIA_TYPE_OTHER]) {
    if ((later.mediaTypes & bit) === 0) continue;
    const bitEligible = eligibleClauses.filter(e => e.structured && (e.mediaTypes & bit) === bit);
    if (bitEligible.length === 0) return false;
    if (!mediaClausesCoverSingleMedium(bitEligible, { ...later, mediaTypes: bit })) return false;
  }
  return true;
}

function isStructuredClauseUnsatisfiable(clause) {
  if (!clause.structured) return false;
  if (clause.conjuncts.some(c => {
    const kv = evalMediaInParensKleene(c.text, 0);
    return kv === 'ERR' || kv === KV_U;
  })) return true;
  for (const [enumFeat] of EXHAUSTIVE_ENUM_MEDIA_FEATURES.entries()) {
    const prefix = `${enumFeat}:`;
    const vals = clause.conjuncts.filter(c => c.text.startsWith(prefix)).map(c => c.text.slice(prefix.length));
    if (vals.length > 1 && new Set(vals).size > 1) return true;
  }
  const axes = new Map();
  for (const conj of clause.conjuncts) {
    for (const b of conj.bounds) {
      if (!axes.has(b.feat)) axes.set(b.feat, new Set());
      if (b.unit !== '*') axes.get(b.feat).add(b.unit);
    }
  }
  for (const [feat, units] of axes.entries()) {
    const defaultUnit = feat === 'resolution' ? 'dppx' : 'px';
    const unitList = units.size > 0 ? [...units] : [defaultUnit];
    for (const unit of unitList) {
      if (isMediaIntervalEmpty(clauseAxisInterval(clause, feat, unit), unit)) return true;
    }
  }
  return false;
}

const FORBIDDEN_MEDIA_TYPE_IDENTS = new Set(['only', 'not', 'and', 'or', 'layer']);
const KNOWN_BOOL_DIM_FEATURES = new Set(['width', 'height', 'device-width', 'device-height', 'resolution', '-webkit-device-pixel-ratio']);
const KNOWN_STRICT_DIM_RE = /^(?:(?:min-|max-)?(?:width|height|device-width|device-height|resolution)|-webkit-(?:min-|max-)?device-pixel-ratio)$/;
const CSS_IDENT_SIMPLE_RE = /^(?:-[a-z_]|[a-z_])[a-z0-9_-]*$/;

const KV_T = 1;
const KV_F = 2;
const KV_M = KV_T | KV_F;
const KV_U = 4;
const KV_ANY = KV_T | KV_F | KV_U;

function kleeneNot(mask) {
  let out = mask & KV_U;
  if (mask & KV_T) out |= KV_F;
  if (mask & KV_F) out |= KV_T;
  return out;
}

function kleeneAnd(a, b) {
  let out = 0;
  for (const x of [KV_T, KV_F, KV_U]) {
    if (!(a & x)) continue;
    for (const y of [KV_T, KV_F, KV_U]) {
      if (!(b & y)) continue;
      if (x === KV_F || y === KV_F) out |= KV_F;
      else if (x === KV_U || y === KV_U) out |= KV_U;
      else out |= KV_T;
    }
  }
  return out;
}

function kleeneOr(a, b) {
  let out = 0;
  for (const x of [KV_T, KV_F, KV_U]) {
    if (!(a & x)) continue;
    for (const y of [KV_T, KV_F, KV_U]) {
      if (!(b & y)) continue;
      if (x === KV_T || y === KV_T) out |= KV_T;
      else if (x === KV_U || y === KV_U) out |= KV_U;
      else out |= KV_F;
    }
  }
  return out;
}

function readBalancedParenSpan(s, openIdx) {
  if (s[openIdx] !== '(') return -1;
  let depth = 0;
  let quote = '';
  for (let i = openIdx; i < s.length; i += 1) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ';' || ch === '{' || ch === '}') {
      return -1;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function evalMediaFeatureAtom(rawInner) {
  for (let i = 0, q = ''; i < rawInner.length; i += 1) {
    const ch = rawInner[i];
    if (q) {
      if (ch === '\\') i += 1;
      else if (ch === q) q = '';
    } else if (ch === '"' || ch === "'") {
      q = ch;
    } else if (ch === ';' || ch === '{' || ch === '}' || ch === '[' || ch === ']' || ch === '!') {
      return KV_U;
    }
  }
  const norm = normalizeCompactMediaFeature(rawInner);
  if (!norm) return 'ERR';
  if (KNOWN_BOOL_DIM_FEATURES.has(norm)) return norm === 'resolution' ? KV_T : KV_M;
  const bounds = parseMediaFeatureBounds(norm);
  if (bounds.length > 0) {
    const explicitUnits = new Set(bounds.map(b => b.unit).filter(u => u !== '*'));
    if (explicitUnits.size > 1) return KV_M;
    const feat = bounds[0].feat;
    const unit = explicitUnits.size === 1 ? [...explicitUnits][0] : '*';
    const iv = initialAxisInterval(feat);
    for (const b of bounds) intersectBoundIntoInterval(iv, b, b.unit);
    if (isMediaIntervalEmpty(iv, unit)) return KV_F;
    if (intervalsCoverTarget([iv], initialAxisInterval(feat), unit)) return KV_T;
    return KV_M;
  }
  const rawTrimmed = rawInner.toLowerCase().replace(/^[ \t\n\f\r\x00]+|[ \t\n\f\r\x00]+$/g, '');
  const colonIdx = norm.indexOf(':');
  if (colonIdx !== -1) {
    const prop = norm.slice(0, colonIdx).trim();
    const val = norm.slice(colonIdx + 1).trim();
    if (!CSS_IDENT_SIMPLE_RE.test(prop) || !val || val.includes(':')) return KV_U;
    if (KNOWN_STRICT_DIM_RE.test(prop)) {
      const rawColon = rawTrimmed.indexOf(':');
      const rawVal = rawColon === -1 ? '' : rawTrimmed.slice(rawColon + 1);
      const expected = prop.includes('device-pixel-ratio') ? 'number' : prop.includes('resolution') ? 'resolution' : 'length';
      return isRuntimeValidDimExpr(rawVal, expected) ? KV_M : KV_U;
    }
    if (prop === 'orientation') return (val === 'portrait' || val === 'landscape') ? KV_M : KV_U;
    return KV_ANY;
  }
  if (CSS_IDENT_SIMPLE_RE.test(norm)) {
    if (/^(?:min-|max-|-webkit-min-|-webkit-max-)/.test(norm)) return KV_U;
    return KV_ANY;
  }
  if (/[<>=]/.test(norm) && !/[<>=][ \t\n\f\r]+[<>=]/.test(norm)) {
    const topParts = splitTopLevelRangeTokens(rawTrimmed);
    if (!topParts) return KV_U;
    const idents = topParts.filter((_, idx) => idx % 2 === 0 && CSS_IDENT_SIMPLE_RE.test(_));
    if (idents.length !== 1) return KV_U;
    const featIdent = idents[0];
    if (featIdent === 'orientation' || /^(?:min-|max-|-webkit-)/.test(featIdent)) return KV_U;
    if (KNOWN_STRICT_DIM_RE.test(featIdent)) {
      const expected = featIdent === 'resolution' ? 'resolution' : 'length';
      if (topParts.length === 3) {
        const other = topParts[0] === featIdent ? topParts[2] : topParts[0];
        return isRuntimeValidDimExpr(other, expected) ? KV_M : KV_U;
      }
      if (topParts.length === 5 && topParts[2] === featIdent) {
        const asc = (topParts[1] === '<' || topParts[1] === '<=') && (topParts[3] === '<' || topParts[3] === '<=');
        const desc = (topParts[1] === '>' || topParts[1] === '>=') && (topParts[3] === '>' || topParts[3] === '>=');
        if ((asc || desc) && isRuntimeValidDimExpr(topParts[0], expected) && isRuntimeValidDimExpr(topParts[4], expected)) {
          return KV_M;
        }
      }
      return KV_U;
    }
    if (topParts.length === 3 || topParts.length === 5) return KV_ANY;
  }
  return KV_U;
}

function splitTopLevelRangeTokens(s) {
  const parts = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth < 0) return null;
    } else if (depth === 0 && (ch === '<' || ch === '>' || ch === '=')) {
      const lhs = s.slice(start, i).replace(/^[ \t\n\f\r\x00]+|[ \t\n\f\r\x00]+$/g, '');
      if (!lhs) return null;
      parts.push(lhs);
      let op = ch;
      if ((ch === '<' || ch === '>') && s[i + 1] === '=') { op += '='; i += 1; }
      parts.push(op);
      start = i + 1;
    }
  }
  if (quote || depth !== 0) return null;
  const tail = s.slice(start).replace(/^[ \t\n\f\r\x00]+|[ \t\n\f\r\x00]+$/g, '');
  if (!tail) return null;
  parts.push(tail);
  return (parts.length === 3 || parts.length === 5) ? parts : null;
}

function isRuntimeValidDimExpr(rawExpr, expectedKind) {
  const s = rawExpr.replace(/^[ \t\n\f\r\x00]+|[ \t\n\f\r\x00]+$/g, '');
  if (!s) return false;
  const lit = s.match(/^([+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:e[+-]?[0-9]+)?)([a-z-]*)$/);
  if (lit) {
    const val = Number(lit[1]);
    const unit = lit[2];
    if (!Number.isFinite(val)) {
      if (expectedKind === 'number') return unit === '';
      if (expectedKind === 'resolution') return !lit[1].startsWith('-') && Object.hasOwn(RESOLUTION_TO_DPPX, unit);
      return Object.hasOwn(ABS_LENGTH_TO_PX, unit) || CSS_UNIT_EXACT_RE.test(unit);
    }
    if (expectedKind === 'number') return unit === '';
    if (expectedKind === 'resolution') return val >= 0 && Object.hasOwn(RESOLUTION_TO_DPPX, unit);
    return (val === 0 && unit === '') || Object.hasOwn(ABS_LENGTH_TO_PX, unit) || CSS_UNIT_EXACT_RE.test(unit);
  }
  const fnMatch = s.match(/^([a-z_-][a-z0-9_-]*)\(/);
  if (!fnMatch) return false;
  const fn = fnMatch[1];
  if (KNOWN_NON_DIM_CSS_FNS.has(fn)) return false;
  const closeIdx = readBalancedParenSpan(s, fn.length);
  if (closeIdx !== s.length - 1) return false;
  const body = s.slice(fn.length + 1, closeIdx);
  if (!CSS_TYPED_MATH_FNS.has(fn)) {
    const trimmedBody = body.replace(/[ \t\n\f\r\x00]/g, '');
    if (ZERO_ARG_NUMBER_FNS.has(fn)) {
      return trimmedBody === '' && expectedKind === 'number';
    }
    if (!trimmedBody) return false;
    if (PROGRESS_NUMBER_FNS.has(fn)) return expectedKind === 'number';
    if (fn === 'anchor-size') return expectedKind === 'length';
    if (fn === 'env') return /^[a-z_-][a-z0-9_-]*/.test(trimmedBody);
    return false;
  }
  const res = evalCssMathCall(fn, body, 0);
  if (!res) return false;
  if (res.kind === 'runtime-bounded' || res.kind === 'env-any') return true;
  if (expectedKind === 'length') return res.kind === 'length' || res.kind === 'length-mixed';
  if (expectedKind === 'resolution') return res.kind === 'resolution' || res.kind === 'resolution-mixed';
  return res.kind === 'number' || res.kind === 'number-mixed';
}

const GENERAL_ENCLOSED_FN_RE = /^(?:--|(?:-[a-z_]|[a-z_]))[a-z0-9_-]*\(/i;

function readMediaInParensSpan(str, pos) {
  if (str[pos] === '(') {
    const closeIdx = readBalancedParenSpan(str, pos);
    if (closeIdx < 0) return null;
    return { isFn: false, inner: str.slice(pos + 1, closeIdx), end: closeIdx + 1 };
  }
  const fnMatch = str.slice(pos).match(GENERAL_ENCLOSED_FN_RE);
  if (fnMatch) {
    const openIdx = pos + fnMatch[0].length - 1;
    const closeIdx = readBalancedParenSpan(str, openIdx);
    if (closeIdx < 0) return null;
    return { isFn: true, inner: '', end: closeIdx + 1 };
  }
  return null;
}

function evalMediaConditionKleene(rawCond, allowOr, depth = 0) {
  if (depth > 32) return KV_ANY;
  const s = rawCond.replace(/^[ \t\n\f\r\x00]+|[ \t\n\f\r\x00]+$/g, '');
  if (!s) return 'ERR';
  const notMatch = s.match(/^not(?=[ \t\n\f\r\x00])/i);
  if (notMatch) {
    const rest = s.slice(3).replace(/^[ \t\n\f\r\x00]+/g, '');
    const tok = readMediaInParensSpan(rest, 0);
    if (!tok || tok.end !== rest.length) return 'ERR';
    const sub = tok.isFn ? KV_ANY : evalMediaInParensKleene(tok.inner, depth + 1);
    return sub === 'ERR' ? 'ERR' : kleeneNot(sub);
  }
  let pos = 0;
  let opKind = '';
  let acc = null;
  while (pos < s.length) {
    const tok = readMediaInParensSpan(s, pos);
    if (!tok) return 'ERR';
    const term = tok.isFn ? KV_ANY : evalMediaInParensKleene(tok.inner, depth + 1);
    if (term === 'ERR') return 'ERR';
    acc = acc === null ? term : (opKind === 'and' ? kleeneAnd(acc, term) : kleeneOr(acc, term));
    pos = tok.end;
    while (pos < s.length && /[ \t\n\f\r\x00]/.test(s[pos])) pos += 1;
    if (pos >= s.length) break;
    MEDIA_COND_OP_Y_RE.lastIndex = pos;
    const opMatch = MEDIA_COND_OP_Y_RE.exec(s);
    if (!opMatch) return 'ERR';
    const nextOp = opMatch[1].toLowerCase();
    if (nextOp === 'or' && !allowOr) return 'ERR';
    if (opKind && opKind !== nextOp) return 'ERR';
    opKind = nextOp;
    pos += nextOp.length;
    while (pos < s.length && /[ \t\n\f\r\x00]/.test(s[pos])) pos += 1;
  }
  if ((acc & KV_T) && (acc & KV_F) && !(acc & KV_U) && !rawCond.includes('\\')) {
    const dnf = expandMediaConditionDnf(s, 0);
    if (dnf) {
      const clauses = dnf.map(items => conjunctItemsToClause('all', items)).filter(c => !isStructuredClauseUnsatisfiable(c));
      if (clauses.length === 0) return KV_F;
      if (clauses.some(c => mediaClauseDominates(c, UNCONDITIONAL_MEDIA_CLAUSE))
        || mediaClausesCoverClause(clauses, UNCONDITIONAL_MEDIA_CLAUSE)) {
        return KV_T;
      }
    }
  }
  return acc ?? 'ERR';
}

function evalMediaInParensKleene(rawInner, depth) {
  const trimmed = rawInner.replace(/^[ \t\n\f\r\x00]+|[ \t\n\f\r\x00]+$/g, '');
  if (!trimmed) return 'ERR';
  if (trimmed.startsWith('(') || /^not(?=[ \t\n\f\r\x00])/i.test(trimmed)) {
    const cond = evalMediaConditionKleene(trimmed, true, depth);
    return cond === 'ERR' ? KV_U : cond;
  }
  if (GENERAL_ENCLOSED_FN_RE.test(trimmed)) {
    const cond = evalMediaConditionKleene(trimmed, true, depth);
    if (cond !== 'ERR') return cond;
  }
  return evalMediaFeatureAtom(rawInner);
}

function kleeneMaskToQueryTruth(mask) {
  const effective = (mask & (KV_T | KV_F)) | ((mask & KV_U) ? KV_F : 0);
  if (effective === KV_T) return 'always';
  if (effective === KV_F) return 'never';
  return 'maybe';
}

function evaluateMediaQueryClauseTruth(rawQuery) {
  let sawUnquotedBackslash = false;
  for (let i = 0, d = 0, q = ''; i < rawQuery.length; i += 1) {
    const ch = rawQuery[i];
    if (q) {
      if (ch === '\\') i += 1;
      else if (ch === q) q = '';
    } else if (ch === '"' || ch === "'") {
      q = ch;
    } else if (ch === '\\') {
      sawUnquotedBackslash = true;
      if (i + 1 < rawQuery.length && !/[\n\r\f]/.test(rawQuery[i + 1])) i += 1;
    } else if (ch === ';' || ch === '{' || ch === '}') {
      return 'never';
    } else if (ch === '(') {
      d += 1;
    } else if (ch === ')') {
      d -= 1;
      if (d < 0) return 'never';
    }
    if (i === rawQuery.length - 1 && (q || d !== 0)) return 'never';
  }
  if (sawUnquotedBackslash) return 'maybe';
  const s = rawQuery.replace(/^[ \t\n\f\r\x00]+|[ \t\n\f\r\x00]+$/g, '');
  if (!s) return 'never';
  if (s.startsWith('(') || /^not[ \t\n\f\r\x00]+(?:\(|(?:--|(?:-[a-z_]|[a-z_]))[a-z0-9_-]*\()/i.test(s) || GENERAL_ENCLOSED_FN_RE.test(s)) {
    const kv = evalMediaConditionKleene(s, true, 0);
    return kv === 'ERR' ? 'never' : kleeneMaskToQueryTruth(kv);
  }
  const headMatch = s.match(/^(?:(not|only)[ \t\n\f\r\x00]+)?([a-z_-][a-z0-9_-]*)/i);
  if (!headMatch) return 'never';
  const modifier = (headMatch[1] || '').toLowerCase();
  const mediaType = headMatch[2].toLowerCase();
  if (!CSS_IDENT_SIMPLE_RE.test(mediaType) || FORBIDDEN_MEDIA_TYPE_IDENTS.has(mediaType)) return 'never';
  const typeKv = mediaType === 'all' ? KV_T : (mediaType === 'screen' || mediaType === 'print') ? KV_M : KV_F;
  const rest = s.slice(headMatch[0].length).replace(/^[ \t\n\f\r\x00]+/g, '');
  if (!rest) {
    const finalKv = modifier === 'not' ? kleeneNot(typeKv) : typeKv;
    return kleeneMaskToQueryTruth(finalKv);
  }
  const andMatch = rest.match(/^and(?=[ \t\n\f\r\x00])/i);
  if (!andMatch) return 'never';
  const condStr = rest.slice(3).replace(/^[ \t\n\f\r\x00]+/g, '');
  if (!condStr.startsWith('(') && !/^not(?=[ \t\n\f\r\x00])/i.test(condStr) && !GENERAL_ENCLOSED_FN_RE.test(condStr)) return 'never';
  const condKv = evalMediaConditionKleene(condStr, false, 0);
  if (condKv === 'ERR') return 'never';
  const combined = kleeneAnd(typeKv, condKv);
  const finalKv = modifier === 'not' ? kleeneNot(combined) : combined;
  return kleeneMaskToQueryTruth(finalKv);
}

function closeCssMediaAtEof(input) {
  let quote = '';
  let escaped = false;
  let parenDepth = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = '';
      } else if (ch === '\n' || ch === '\r' || ch === '\f') {
        return input;
      }
      continue;
    }
    if (ch === '\\') {
      if (i + 1 < input.length && !/[\n\r\f]/.test(input[i + 1])) i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
    }
  }
  if (!quote && parenDepth === 0) return input;
  let out = input;
  if (quote) {
    if (escaped) out = out.slice(0, -1);
    out += quote;
  }
  if (parenDepth > 0) out += ')'.repeat(parenDepth);
  return out;
}

function isMediaListNeverMatching(rawMedia, ignorePrintOnly = false) {
  if (rawMedia === undefined || rawMedia === null) return false;
  const rawCommentMarked = stripCssComments(String(rawMedia), '\x00');
  const trimmed = trimCssWs(rawCommentMarked.replaceAll('\x00', ' '));
  if (trimmed.length === 0) return false;
  const queries = splitMediaQueryList(closeCssMediaAtEof(rawCommentMarked));
  if (queries.length === 0) return false;
  return queries.every(rawQ => {
    const q = rawQ.replaceAll('\x00', ' ');
    if (ignorePrintOnly && /^(?:only[ \t\n\f\r]+)?print(?=$|[ \t\n\f\r]+and(?=[ \t\n\f\r(]))/i.test(trimCssWs(q))) {
      return true;
    }
    if (!rawQ.includes('\\') && isNeverMatchingMediaQuery(q)) return true;
    return evaluateMediaQueryClauseTruth(rawQ) === 'never';
  });
}

function describePictureSourceCondition(attrs) {
  let alwaysType = true;
  let typeKey = UNCONDITIONAL_SOURCE_KEY;
  if (Object.hasOwn(attrs, 'type')) {
    const rawType = String(attrs.type ?? '');
    if (!/^[ ]*$/.test(rawType)) {
      const asciiTrimmed = trimCssWs(rawType);
      if (asciiTrimmed.length === 0 || asciiTrimmed.startsWith(';')) {
        alwaysType = false;
        typeKey = asciiTrimmed.length === 0 ? 'mime:__ws__' : 'mime:__empty_essence__';
      } else {
        const parsedMime = parseImageMimeType(asciiTrimmed);
        if (!parsedMime
          || !parsedMime.essence.startsWith('image/')
          || KNOWN_UNSUPPORTED_IMAGE_MIMES.has(parsedMime.essence)) {
          return { reachability: 'never', typeKey: '', mediaClauses: [] };
        }
        const decoderParams = [];
        for (const [name, val] of parsedMime.parameters.entries()) {
          if (DECODER_MIME_PARAMS.has(name)) decoderParams.push(`${name}=${val}`);
        }
        if (!UNIVERSAL_IMAGE_MIMES.has(parsedMime.essence) || decoderParams.length > 0) {
          alwaysType = false;
          decoderParams.sort();
          typeKey = `mime:${parsedMime.essence}${decoderParams.length ? `;${decoderParams.join(';')}` : ''}`;
        }
      }
    }
  }
  let alwaysMedia = true;
  let mediaClauses = [UNCONDITIONAL_MEDIA_CLAUSE];
  if (Object.hasOwn(attrs, 'media')) {
    const rawCommentMarked = stripCssComments(attrs.media, '\x00');
    const trimmed = trimCssWs(rawCommentMarked.replaceAll('\x00', ' '));
    if (trimmed.length > 0) {
      const commentMarked = closeCssMediaAtEof(rawCommentMarked);
      const queries = splitMediaQueryList(commentMarked);
      alwaysMedia = false;
      const clauses = [];
      for (const rawQ of queries) {
        const q = rawQ.replaceAll('\x00', ' ');
        if (!rawQ.includes('\\')) {
          if (isNeverMatchingMediaQuery(q)) continue;
          if (isAlwaysMatchingMediaQuery(q)) {
            alwaysMedia = true;
            break;
          }
        }
        const truth = evaluateMediaQueryClauseTruth(rawQ);
        if (truth === 'never') continue;
        if (truth === 'always') {
          alwaysMedia = true;
          break;
        }
        if (rawQ.includes('\\')) {
          clauses.push({ key: trimCssWs(rawQ), structured: false });
          continue;
        }
        for (const parsedClause of parseMediaQueryClauses(rawQ)) {
          if (isStructuredClauseUnsatisfiable(parsedClause)) continue;
          clauses.push(parsedClause);
        }
      }
      if (!alwaysMedia) {
        if (clauses.length === 0) return { reachability: 'never', typeKey: '', mediaClauses: [] };
        const structuredClauses = clauses.filter(c => c.structured);
        if (structuredClauses.some(c => mediaClauseDominates(c, UNCONDITIONAL_MEDIA_CLAUSE))
          || (structuredClauses.length > 0 && mediaClausesCoverClause(structuredClauses, UNCONDITIONAL_MEDIA_CLAUSE))) {
          alwaysMedia = true;
        } else {
          mediaClauses = clauses;
        }
      }
    }
  }
  return {
    reachability: alwaysType && alwaysMedia ? 'always' : 'maybe',
    typeKey,
    mediaClauses: alwaysMedia ? [UNCONDITIONAL_MEDIA_CLAUSE] : mediaClauses,
  };
}

function parseSrcsetDescriptorInfo(descriptors) {
  let width = null;
  let density = null;
  let hasH = false;
  for (const token of descriptors) {
    if (/^[0-9]+w$/.test(token)) {
      const w = Number(token.slice(0, -1));
      if (width !== null || density !== null || !(w >= 1 && w <= 2147483647)) return null;
      width = w;
    } else if (/^-?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?x$/.test(token)) {
      const x = Number(token.slice(0, -1));
      if (width !== null || density !== null || hasH || !(x >= 0 && Number.isFinite(Math.fround(x)))) return null;
      density = x;
    } else if (/^[0-9]+h$/.test(token)) {
      const h = Number(token.slice(0, -1));
      if (hasH || density !== null || !(h >= 1 && h <= 2147483647)) return null;
      hasH = true;
    } else {
      return null;
    }
  }
  if (hasH && width === null) return null;
  return { width, density: width === null && density === null ? 1 : density };
}

function parseSrcsetCandidates(input) {
  const value = String(input ?? '');
  const candidates = [];
  let pos = 0;
  const len = value.length;
  while (pos < len) {
    while (pos < len && (ASCII_WS_RE.test(value[pos]) || value[pos] === ',')) pos += 1;
    if (pos >= len) break;
    const urlStart = pos;
    while (pos < len && !ASCII_WS_RE.test(value[pos])) pos += 1;
    let url = value.slice(urlStart, pos);
    const descriptors = [];
    if (url.endsWith(',')) {
      while (url.endsWith(',')) url = url.slice(0, -1);
    } else {
      while (pos < len && ASCII_WS_RE.test(value[pos])) pos += 1;
      let state = 'descriptor';
      let current = '';
      while (pos < len) {
        const ch = value[pos];
        if (state === 'descriptor') {
          if (ASCII_WS_RE.test(ch)) {
            if (current) {
              descriptors.push(current);
              current = '';
            }
            state = 'after';
            pos += 1;
          } else if (ch === ',') {
            if (current) {
              descriptors.push(current);
              current = '';
            }
            pos += 1;
            break;
          } else if (ch === '(') {
            current += ch;
            state = 'parens';
            pos += 1;
          } else {
            current += ch;
            pos += 1;
          }
        } else if (state === 'parens') {
          current += ch;
          if (ch === ')') state = 'descriptor';
          pos += 1;
        } else if (ASCII_WS_RE.test(ch)) {
          pos += 1;
        } else {
          state = 'descriptor';
        }
      }
      if (current) descriptors.push(current);
    }
    candidates.push({
      url,
      info: url.length > 0 ? parseSrcsetDescriptorInfo(descriptors) : null,
    });
  }
  return candidates;
}

function parseSrcsetUrls(input) {
  return parseSrcsetCandidates(input).map(item => item.url);
}

function buildEffectiveSourceUrls(srcsetValue, defaultSrc = null) {
  if (srcsetValue === undefined) return defaultSrc ? [defaultSrc] : [];
  const seenWidths = new Set();
  const seenDensities = new Set();
  const urls = [];
  for (const { url, info } of parseSrcsetCandidates(srcsetValue)) {
    if (!info) continue;
    if (info.width !== null) {
      if (seenWidths.has(info.width)) continue;
      seenWidths.add(info.width);
    } else {
      if (seenDensities.has(info.density)) continue;
      seenDensities.add(info.density);
    }
    urls.push(url);
  }
  if (defaultSrc && seenWidths.size === 0 && !seenDensities.has(1)) {
    urls.push(defaultSrc);
  }
  return urls;
}

function hasExplainerMarker(html) {
  if (!/data-archify-artifact|archify-explainer-prepared|&#|&(?:hyphen|dash);/i.test(html)) return false;
  const candidateRe = /<(html|script)(?=[ \t\n\f\r/>])/gi;
  let match;
  while ((match = candidateRe.exec(html)) !== null) {
    const start = match.index;
    const name = match[1].toLowerCase();
    const afterName = start + 1 + name.length;
    const gt = endOfTag(html, afterName);
    if (gt === -1) return html.indexOf('>', afterName) !== -1;
    const inner = html.slice(afterName, gt);
    if (/<(?:html|script)(?=[ \t\n\f\r/>])/i.test(inner)) return true;
    candidateRe.lastIndex = gt + 1;
    const token = html.slice(start, gt + 1);
    if (name === 'html') {
      if (!/data-archify-artifact/i.test(token)) continue;
      const doc = parseHtmlDocument(`<!doctype html>${token}`);
      const attrs = doc.childNodes.find(node => node.nodeName === 'html')?.attrs ?? [];
      if (attrs.some(attr => attr.name === 'data-archify-artifact' && attr.value.toLowerCase() === 'explainer')) return true;
    } else if (/\bid\s*=/i.test(token)) {
      const doc = parseHtmlDocument(`<!doctype html>${token}</script>`);
      const head = doc.childNodes.find(node => node.nodeName === 'html')?.childNodes.find(node => node.nodeName === 'head');
      const attrs = head?.childNodes[0]?.attrs ?? [];
      if (attrs.some(attr => attr.name === 'id' && attr.value === 'archify-explainer-prepared')) return true;
    }
  }
  return false;
}

const parsedDomViews = new WeakMap();

export function findExplainerMarkup(html) {
  if (!hasExplainerMarker(html)) return null;
  const view = parseDomView(html, { scriptingEnabled: true });
  if (view.rootAttrs['data-archify-artifact']?.toLowerCase() === 'explainer'
    || view.scripts.some(script => script.attrs.id === 'archify-explainer-prepared')) return view;
  return null;
}

export const isExplainerHtml = html => findExplainerMarkup(html) !== null;
const hash = value => createHash('sha256').update(value).digest('hex');
const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function scanHtml(html, { scriptingEnabled = true } = {}) {
  const elements = [];
  const scripts = [];
  const openSvgScripts = new Map();
  const inBodyItems = new WeakSet();
  // Scope decoded attributes to a single scan so sliced strings from prior
  // multi-megabyte documents are never retained across checks.
  const decodedAttrs = new Map();
  const decode = value => {
    if (!value.includes('&')) return value;
    const cached = decodedAttrs.get(value);
    if (cached !== undefined) return cached;
    const result = decodeHtmlAttr(value);
    if (decodedAttrs.size < 512) decodedAttrs.set(value, result);
    return result;
  };
  let root;
  let line = 1;
  let nextNewline = html.indexOf('\n');
  let nextCr = html.indexOf('\r');

  walkHtmlTags(html, {
    scriptingEnabled,
    onOpen(context, _parent, templateDepth, _noscriptDepth, shadowRoot) {
      if (templateDepth > 0 || context.shadowTemplate || shadowRoot) return;
      const { tag, ns, token, start: index, end, textEnd, selfClosing } = context;
      const attrs = parseHtmlSvgAttrs(token);
      for (const [name, value] of Object.entries(attrs)) {
        if (value.includes('&')) attrs[name] = decode(value);
      }
      const documentRoot = tag === 'html' && ns === 'html';
      if (documentRoot && root) {
        for (const [name, value] of Object.entries(attrs)) {
          if (!Object.hasOwn(root.attrs, name)) {
            Object.defineProperty(root.attrs, name, { value, writable: true, enumerable: true, configurable: true });
          }
        }
        return;
      }

      // Advance once through line breaks, including standalone CR and skipped raw text.
      while (nextNewline >= 0 && nextNewline < index) {
        line += 1;
        nextNewline = html.indexOf('\n', nextNewline + 1);
      }
      while (nextCr >= 0 && nextCr < index) {
        if (html[nextCr + 1] !== '\n') line += 1;
        nextCr = html.indexOf('\r', nextCr + 1);
      }
      const element = { tag, attrs, line, index };
      if (documentRoot) root = element;
      else if (context.inBody) inBodyItems.add(element);
      elements.push(element);

      if (tag === 'script' && (ns === 'html' || ns === 'svg')) {
        const script = { ...element, text: textEnd === undefined ? '' : html.slice(end, textEnd) };
        if (context.inBody) inBodyItems.add(script);
        scripts.push(script);
        if (ns === 'svg' && !selfClosing) openSvgScripts.set(context, script);
      }
    },
    onDetachBody() {
      for (let idx = elements.length - 1; idx >= 0; idx -= 1) {
        if (inBodyItems.has(elements[idx])) elements.splice(idx, 1);
      }
      for (let idx = scripts.length - 1; idx >= 0; idx -= 1) {
        if (inBodyItems.has(scripts[idx])) scripts.splice(idx, 1);
      }
      openSvgScripts.clear();
    },
    onClose(context, start) {
      const script = openSvgScripts.get(context);
      if (script) {
        script.text = html.slice(context.end, start);
        openSvgScripts.delete(context);
      }
    },
  });
  for (const [context, script] of openSvgScripts) script.text = html.slice(context.end);

  return { elements, scripts };
}

function isCompactableDataImageUrl(value) {
  if (value.length < 160 || !/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(value)) return false;
  const comma = value.indexOf(',');
  return comma !== -1 && !/[^A-Za-z0-9+/=]/.test(value.slice(comma + 1));
}

function countNewlines(text) {
  let count = 0;
  let pos = text.indexOf('\n');
  while (pos !== -1) {
    count += 1;
    pos = text.indexOf('\n', pos + 1);
  }
  let cr = text.indexOf('\r');
  while (cr !== -1) {
    if (text[cr + 1] !== '\n') count += 1;
    cr = text.indexOf('\r', cr + 1);
  }
  return count;
}

function compactHtmlForDom(html, scriptingEnabled) {
  const hasSelect = /<select(?=[\s/>])/i.test(html);
  const hasFrameset = /<frameset(?=[\s/>])/i.test(html);
  if (html.length <= 32768 && !hasSelect && !hasFrameset) {
    return { source: html, scriptTexts: null, assetUrls: null, imgAttr: null, srcsetAttr: null, srcsetTokenRe: null, selectAttr: null, detachedSpans: null };
  }
  const taken = new Set();
  const scanTaken = str => {
    for (const match of str.matchAll(/archifyref([0-9a-z]{1,8})z/gi)) {
      taken.add(match[1].toLowerCase());
    }
  };
  scanTaken(html);
  if (html.includes('&#')) {
    const decodedRefs = html.replace(/&#(?:x0*([0-9a-f]{1,6})(?![0-9a-f])|0*([0-9]{1,7})(?![0-9]));?/gi, (_, hex, dec) => {
      const cp = parseInt(hex || dec, hex ? 16 : 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '\ufffd';
    });
    scanTaken(decodedRefs);
  }
  let nonce = 0;
  while (taken.has(nonce.toString(36))) nonce += 1;
  const prefix = `archifyref${nonce.toString(36)}z`;
  const selectAttr = hasSelect ? `data-${prefix}select` : null;
  const imgAttr = html.length > 32768 ? `data-${prefix}img` : null;
  const srcsetAttr = html.length > 32768 ? `data-${prefix}srcset` : null;
  const srcsetTokenRe = srcsetAttr ? new RegExp(`${prefix}u[0-9]+`, 'g') : null;
  const scriptTexts = new Map();
  const assetUrls = new Map();
  const edits = [];
  const rootHtmlSpans = [];
  const detachedSpans = [];
  let seq = 0;
  let editSeq = 0;
  const pushEdit = (from, to, text) => edits.push({ from, to, text, seq: editSeq++ });
  const proxiedDepthByScope = new Map();
  walkHtmlTags(html, {
    scriptingEnabled,
    onOpen(context, _parent, templateDepth, _noscriptDepth, shadowRoot) {
      const { tag, ns, inBody, start, end, textEnd, token } = context;
      if (inBody && templateDepth === 0 && !shadowRoot && ns === 'html' && tag === 'html') {
        rootHtmlSpans.push({ from: start, to: end });
      }
      if (selectAttr && templateDepth === 0 && !context.shadowTemplate) {
        if (ns === 'html' && tag === 'select') {
          context.proxiedSelect = true;
          context.proxiedScope = shadowRoot;
          proxiedDepthByScope.set(shadowRoot, (proxiedDepthByScope.get(shadowRoot) ?? 0) + 1);
          pushEdit(start, start + 7, `<math ${selectAttr}=""`);
          if (isSelfClosingTag(token)) pushEdit(end - 2, end, ' ><mtext>');
          else pushEdit(end - 1, end, '><mtext>');
          return;
        }
        if ((proxiedDepthByScope.get(shadowRoot) ?? 0) > 0
          && !(ns === 'html' && FORMATTING_TAGS.has(tag))
          && !(ns === 'html' && tag === 'template')) {
          context.proxiedInner = true;
        }
      }
      if (!imgAttr) return;
      if (ns === 'html' && (tag === 'img' || tag === 'source') && end - start > 256) {
        if (tag === 'img') {
          const srcSpan = firstHtmlAttrSpan(token, 'src');
          if (srcSpan && isCompactableDataImageUrl(srcSpan.value)) {
            const key = `${prefix}i${seq++}`;
            assetUrls.set(key, srcSpan.value);
            const attrNewlines = countNewlines(token.slice(srcSpan.from, srcSpan.to - srcSpan.value.length));
            pushEdit(start + srcSpan.from, start + srcSpan.to, `src="" ${imgAttr}="${key}"${'\n'.repeat(attrNewlines)}`);
          }
        }
        const srcsetSpan = firstHtmlAttrSpan(token, 'srcset');
        if (srcsetSpan && srcsetSpan.value.length >= 256) {
          if (!srcsetSpan.value.includes('&') && !srcsetSpan.value.includes('\r') && !srcsetSpan.value.includes('\0')) {
            const key = `${prefix}c${seq++}`;
            assetUrls.set(key, srcsetSpan.value);
            const attrNewlines = countNewlines(token.slice(srcsetSpan.from, srcsetSpan.to));
            pushEdit(start + srcsetSpan.from, start + srcsetSpan.to, `srcset="" ${srcsetAttr}="full:${key}"${'\n'.repeat(attrNewlines)}`);
          } else {
            const rawAttrSlice = token.slice(srcsetSpan.from, srcsetSpan.to);
            const matchedKeys = [];
            for (const m of rawAttrSlice.matchAll(/data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]{160,}/gi)) {
              const key = `${prefix}u${seq++}`;
              assetUrls.set(key, m[0]);
              matchedKeys.push(key);
              pushEdit(start + srcsetSpan.from + m.index, start + srcsetSpan.from + m.index + m[0].length, key);
            }
            if (matchedKeys.length > 0) {
              pushEdit(start + srcsetSpan.from, start + srcsetSpan.from, `${srcsetAttr}="toks:${matchedKeys.join(' ')}" `);
            }
          }
        }
      } else if (ns === 'html' && tag === 'script' && textEnd !== undefined && textEnd - end > 256) {
        const scriptBody = html.slice(end, textEnd);
        const key = `${prefix}s${seq++}`;
        scriptTexts.set(key, scriptBody);
        pushEdit(end, textEnd, key + '\n'.repeat(countNewlines(scriptBody)));
      }
    },
    onDetachBody(bodyStart, framesetStart) {
      if (bodyStart < 0 || framesetStart <= bodyStart) return;
      detachedSpans.push({ from: bodyStart, to: framesetStart });
      while (edits.length > 0 && edits[edits.length - 1].from >= bodyStart) edits.pop();
      proxiedDepthByScope.clear();
      let pos = bodyStart;
      for (const span of rootHtmlSpans) {
        if (span.from < pos || span.to > framesetStart) continue;
        if (span.from > pos) {
          pushEdit(pos, span.from, '\n'.repeat(countNewlines(html.slice(pos, span.from))));
        }
        pos = span.to;
      }
      if (pos < framesetStart) {
        pushEdit(pos, framesetStart, '\n'.repeat(countNewlines(html.slice(pos, framesetStart))));
      }
    },
    onClose(context, closeStart, closeEnd) {
      if (context.proxiedSelect) {
        const nextDepth = (proxiedDepthByScope.get(context.proxiedScope) ?? 1) - 1;
        if (nextDepth <= 0) proxiedDepthByScope.delete(context.proxiedScope);
        else proxiedDepthByScope.set(context.proxiedScope, nextDepth);
        if (closeEnd > closeStart && /^<\/select(?=[\s/>])/i.test(html.slice(closeStart, closeEnd))) {
          const closedRaw = html.slice(closeStart, closeEnd);
          pushEdit(closeStart, closeEnd, `</mtext></math${'\n'.repeat(countNewlines(closedRaw))}>`);
        } else {
          pushEdit(closeStart, closeStart, '</mtext></math>');
        }
      } else if (context.proxiedInner && closeEnd === closeStart) {
        pushEdit(closeStart, closeStart, `</${context.tag}>`);
      }
    },
    onIgnore(ignoreStart, ignoreEnd, tag, templateDepth = 0, shadowRoot = null) {
      if (templateDepth > 0) return;
      const inProxiedScope = (proxiedDepthByScope.get(shadowRoot) ?? 0) > 0;
      if ((selectAttr && (tag === 'select' || (inProxiedScope && tag === 'close-mtext-proxy')))
        || (hasFrameset && tag === 'frameset')) {
        const nl = countNewlines(html.slice(ignoreStart, ignoreEnd));
        pushEdit(ignoreStart, ignoreEnd, nl > 0 ? `<!--${'\n'.repeat(nl)}-->` : '');
      }
    },
  });
  if (!edits.length) return { source: html, scriptTexts: null, assetUrls: null, imgAttr: null, srcsetAttr: null, srcsetTokenRe: null, selectAttr: null, detachedSpans: null };
  edits.sort((a, b) => (a.from - b.from) || (a.to - b.to) || (a.seq - b.seq));
  const chunks = [];
  let cursor = 0;
  for (const edit of edits) {
    if (edit.from < cursor) continue;
    if (edit.from > cursor) chunks.push(html.slice(cursor, edit.from));
    chunks.push(edit.text);
    cursor = edit.to;
  }
  if (cursor < html.length) chunks.push(html.slice(cursor));
  return {
    source: chunks.join(''),
    scriptTexts: scriptTexts.size ? scriptTexts : null,
    assetUrls: assetUrls.size ? assetUrls : null,
    imgAttr: assetUrls.size ? imgAttr : null,
    srcsetAttr: assetUrls.size ? srcsetAttr : null,
    srcsetTokenRe: assetUrls.size ? srcsetTokenRe : null,
    selectAttr,
    detachedSpans: detachedSpans.length ? detachedSpans : null,
  };
}

function nsName(namespaceURI) {
  if (namespaceURI === SVG_NS) return 'svg';
  if (namespaceURI === MATHML_NS) return 'math';
  return 'html';
}

function toAttrs(rawAttrs, assetUrls, imgAttr, srcsetAttr, srcsetTokenRe, skipAttr, lowercaseNames = false) {
  const imgKey = imgAttr ? rawAttrs.find(attr => !attr.prefix && attr.name === imgAttr)?.value : undefined;
  const restoredSrc = imgKey !== undefined ? assetUrls?.get(imgKey) : undefined;
  const srcsetKey = srcsetAttr ? rawAttrs.find(attr => !attr.prefix && attr.name === srcsetAttr)?.value : undefined;
  const restoredSrcset = srcsetKey?.startsWith('full:') ? assetUrls?.get(srcsetKey.slice(5)) : undefined;
  const allowedSrcsetTokens = srcsetKey?.startsWith('toks:')
    ? new Set(srcsetKey.slice(5).split(' '))
    : null;
  const attrs = {};
  for (const attr of rawAttrs) {
    const rawName = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name;
    const name = lowercaseNames ? rawName.toLowerCase() : rawName;
    if (name === skipAttr || name === imgAttr || name === srcsetAttr) continue;
    let value = attr.value;
    if (name === 'src' && restoredSrc !== undefined) {
      value = restoredSrc;
    } else if (name === 'srcset' && srcsetKey !== undefined) {
      if (restoredSrcset !== undefined) value = restoredSrcset;
      else if (srcsetTokenRe && assetUrls && allowedSrcsetTokens) {
        value = value.replace(srcsetTokenRe, tok => (allowedSrcsetTokens.has(tok) ? (assetUrls.get(tok) ?? tok) : tok));
      }
    }
    if (name === '__proto__') {
      Object.defineProperty(attrs, name, { value, writable: true, enumerable: true, configurable: true });
    } else {
      attrs[name] = value;
    }
  }
  return attrs;
}

function selectDisplaySize(rawSize) {
  const match = String(rawSize ?? '').match(/^[ \t\n\f\r]*\+?([0-9]+)/);
  if (!match) return 1;
  const parsed = Number(match[1]);
  return parsed > 1 && parsed <= 0xffffffff ? parsed : 1;
}

const MAX_CLONED_DOM_NODES = 100_000;
const MAX_CLONED_DOM_BYTES = 16 * 1024 * 1024;
const MAX_SERIALIZED_SVG_BYTES = 64 * 1024 * 1024;

function cloneSelectedOptionChild(origRoot, targetInLight, targetShadowRoot, anchor, budget) {
  const makeNode = (orig, inLight, shadowRoot) => {
    const tagCost = orig.openTagBytes + orig.closeTagBytes;
    if (budget.remaining <= 0 || budget.bytesRemaining < tagCost) {
      budget.exhausted = true;
      budget.truncatedElement ??= anchor;
      return null;
    }
    budget.remaining -= 1;
    budget.bytesRemaining -= tagCost;
    return {
      nodeType: 'element',
      element: {
        ...orig.element,
        line: anchor.line,
        col: anchor.col,
        index: anchor.index,
        shadowRoot,
      },
      emitElement: orig.emitElement,
      rawOpenTag: orig.rawOpenTag,
      openTagBytes: orig.openTagBytes,
      closeTagBytes: orig.closeTagBytes,
      svgIncomplete: orig.svgIncomplete,
      scriptRecord: orig.scriptRecord
        ? { ...orig.scriptRecord, line: anchor.line, index: anchor.index }
        : null,
      styleCssText: orig.styleCssText,
      inLight,
      shadowRoot,
      attachedShadow: null,
      children: [],
      contentNodes: orig.contentNodes ? [] : null,
      hasTextChild: orig.hasTextChild,
      hasNonWsText: orig.hasNonWsText,
      directTextBytes: orig.directTextBytes,
      nonElementCount: orig.nonElementCount,
      nonElementBytes: orig.nonElementBytes,
    };
  };
  const rootCopy = makeNode(origRoot, targetInLight, targetShadowRoot);
  if (!rootCopy) return null;
  const stack = [[origRoot, rootCopy]];
  while (stack.length > 0) {
    const [orig, copy] = stack.pop();
    if (orig.attachedShadow?.clonable) {
      const origSr = orig.attachedShadow;
      const srCopy = {
        hostNode: copy,
        open: origSr.open,
        manual: origSr.manual,
        clonable: true,
        children: [],
        contentNodes: origSr.contentNodes ? [] : null,
        hasNonWsText: origSr.hasNonWsText,
        nonElementCount: origSr.nonElementCount,
        nonElementBytes: origSr.nonElementBytes,
      };
      copy.attachedShadow = srCopy;
      if (origSr.contentNodes) {
        for (const item of origSr.contentNodes) {
          if (item.nodeType !== 'element') {
            if (budget.remaining <= 0 || budget.bytesRemaining < item.bytes) {
              budget.exhausted = true;
              budget.truncatedElement ??= anchor;
              break;
            }
            budget.remaining -= 1;
            budget.bytesRemaining -= item.bytes;
            srCopy.contentNodes.push({ ...item, index: anchor.index });
            continue;
          }
          const srChildCopy = makeNode(item, false, srCopy);
          if (!srChildCopy) break;
          srCopy.children.push(srChildCopy);
          srCopy.contentNodes.push(srChildCopy);
          stack.push([item, srChildCopy]);
        }
      } else {
        if (origSr.nonElementCount > 0) {
          if (budget.remaining < origSr.nonElementCount || budget.bytesRemaining < origSr.nonElementBytes) {
            budget.exhausted = true;
            budget.truncatedElement ??= anchor;
            break;
          }
          budget.remaining -= origSr.nonElementCount;
          budget.bytesRemaining -= origSr.nonElementBytes;
        }
        for (const srChild of origSr.children) {
          const srChildCopy = makeNode(srChild, false, srCopy);
          if (!srChildCopy) break;
          srCopy.children.push(srChildCopy);
          stack.push([srChild, srChildCopy]);
        }
      }
      if (budget.exhausted) break;
    }
    if (orig.contentNodes) {
      for (const item of orig.contentNodes) {
        if (item.nodeType !== 'element') {
          if (budget.remaining <= 0 || budget.bytesRemaining < item.bytes) {
            budget.exhausted = true;
            budget.truncatedElement ??= anchor;
            break;
          }
          budget.remaining -= 1;
          budget.bytesRemaining -= item.bytes;
          copy.contentNodes.push({ ...item, index: anchor.index });
          continue;
        }
        const childCopy = makeNode(item, copy.inLight, copy.shadowRoot);
        if (!childCopy) break;
        copy.children.push(childCopy);
        copy.contentNodes.push(childCopy);
        stack.push([item, childCopy]);
      }
    } else {
      if (orig.nonElementCount > 0) {
        if (budget.remaining < orig.nonElementCount || budget.bytesRemaining < orig.nonElementBytes) {
          budget.exhausted = true;
          budget.truncatedElement ??= anchor;
          break;
        }
        budget.remaining -= orig.nonElementCount;
        budget.bytesRemaining -= orig.nonElementBytes;
      }
      for (const child of orig.children) {
        const childCopy = makeNode(child, copy.inLight, copy.shadowRoot);
        if (!childCopy) break;
        copy.children.push(childCopy);
        stack.push([child, childCopy]);
      }
    }
    if (budget.exhausted) break;
  }
  return rootCopy;
}

function syncSelectedContent(virtualRoot) {
  const budget = {
    remaining: MAX_CLONED_DOM_NODES,
    bytesRemaining: MAX_CLONED_DOM_BYTES,
    exhausted: false,
    truncatedElement: null,
  };
  const postOrder = [];
  const walk = [[virtualRoot, false, false]];
  while (walk.length > 0) {
    const [node, visited, blockedByAncestor] = walk.pop();
    if (visited) {
      if (!blockedByAncestor && node.element.ns === 'html' && node.element.tag === 'select'
        && !Object.hasOwn(node.element.attrs, 'multiple')) {
        postOrder.push(node);
      }
      continue;
    }
    walk.push([node, true, blockedByAncestor]);
    const nextBlocked = blockedByAncestor
      || (node.element.ns === 'html'
        && (node.element.tag === 'option' || node.element.tag === 'selectedcontent' || node.element.tag === 'select'));
    if (node.attachedShadow) {
      for (let i = node.attachedShadow.children.length - 1; i >= 0; i -= 1) {
        walk.push([node.attachedShadow.children[i], false, false]);
      }
    }
    for (let i = node.children.length - 1; i >= 0; i -= 1) {
      walk.push([node.children[i], false, nextBlocked]);
    }
  }
  for (const selectNode of postOrder) {
    const targets = [];
    const targetStack = [];
    for (let i = selectNode.children.length - 1; i >= 0; i -= 1) targetStack.push(selectNode.children[i]);
    while (targetStack.length > 0) {
      const cur = targetStack.pop();
      if (cur.element.ns === 'html' && (cur.element.tag === 'option' || cur.element.tag === 'select')) continue;
      if (cur.element.ns === 'html' && cur.element.tag === 'selectedcontent') {
        targets.push(cur);
        continue;
      }
      for (let i = cur.children.length - 1; i >= 0; i -= 1) targetStack.push(cur.children[i]);
    }
    if (!targets.length) continue;

    const targetSet = new Set(targets);
    const options = [];
    const optStack = [];
    for (let i = selectNode.children.length - 1; i >= 0; i -= 1) {
      optStack.push([selectNode.children[i], 0, false, null, null]);
    }
    while (optStack.length > 0) {
      const [cur, optgroupDepth, groupDisabled, ownerSc, rootInSc] = optStack.pop();
      if (cur.element.ns === 'html' && (cur.element.tag === 'datalist' || cur.element.tag === 'select')) continue;
      if (cur.element.ns === 'html' && cur.element.tag === 'optgroup') {
        if (optgroupDepth >= 1) continue;
        const nextDisabled = groupDisabled || Object.hasOwn(cur.element.attrs, 'disabled');
        const nextRoot = ownerSc ? (rootInSc ?? cur) : null;
        for (let i = cur.children.length - 1; i >= 0; i -= 1) {
          optStack.push([cur.children[i], 1, nextDisabled, ownerSc, nextRoot]);
        }
        continue;
      }
      if (cur.element.ns === 'html' && cur.element.tag === 'option') {
        options.push({
          node: cur,
          selected: Object.hasOwn(cur.element.attrs, 'selected'),
          disabled: groupDisabled || Object.hasOwn(cur.element.attrs, 'disabled'),
          rootInSc: ownerSc ? (rootInSc ?? cur) : null,
        });
        continue;
      }
      const nextOwner = ownerSc ?? (targetSet.has(cur) ? cur : null);
      const nextRoot = ownerSc ? (rootInSc ?? cur) : null;
      for (let i = cur.children.length - 1; i >= 0; i -= 1) {
        optStack.push([cur.children[i], optgroupDepth, groupDisabled, nextOwner, nextRoot]);
      }
    }
    if (!options.length) continue;

    const displaySize = selectDisplaySize(selectNode.element.attrs.size);
    const stateBySc = new Map(targets.map(t => [t, {
      authoredChildren: [...t.children],
      authoredContent: t.contentNodes ? [...t.contentNodes] : null,
      authoredHasText: t.hasTextChild,
      authoredNonElementCount: t.nonElementCount,
      authoredNonElementBytes: t.nonElementBytes,
      authoredDirectTextBytes: t.directTextBytes,
      dirty: false,
      postChildren: [],
      postContent: t.contentNodes ? [] : null,
      postHasText: false,
      postNonElementCount: 0,
      postNonElementBytes: 0,
      postDirectTextBytes: 0,
    }]));
    let eventSeq = 0;
    const events = [];
    for (const t of targets) {
      events.push({ index: t.element.index, seq: eventSeq++, kind: 'open-sc', sc: t });
      const st = stateBySc.get(t);
      if (st.authoredContent) {
        for (const item of st.authoredContent) {
          events.push({
            index: item.nodeType === 'element' ? item.element.index : item.index,
            seq: eventSeq++,
            kind: 'sc-item',
            sc: t,
            item,
          });
        }
      } else {
        for (const child of st.authoredChildren) {
          events.push({ index: child.element.index, seq: eventSeq++, kind: 'sc-child', sc: t, child });
        }
      }
    }
    for (const opt of options) {
      events.push({ index: opt.node.element.index, seq: eventSeq++, kind: 'opt', opt });
    }
    events.sort((a, b) => (a.index - b.index) || (a.seq - b.seq));

    const openedTargets = [];
    const dirtyTargets = [];
    let activeExplicit = null;
    const enabledQueue = [];
    let enabledHead = 0;
    let selectedOption = null;
    const detachedRoots = new WeakSet();
    const isDetachedOption = opt => opt.rootInSc !== null && detachedRoots.has(opt.rootInSc);
    const markDirty = (sc, st) => {
      if (!st.dirty) {
        st.dirty = true;
        dirtyTargets.push(sc);
      }
    };
    const currentSelection = () => {
      if (activeExplicit && isDetachedOption(activeExplicit)) {
        activeExplicit = null;
      }
      if (activeExplicit) return activeExplicit;
      if (displaySize !== 1) return null;
      while (enabledHead < enabledQueue.length && isDetachedOption(enabledQueue[enabledHead])) {
        enabledHead += 1;
      }
      return enabledQueue[enabledHead] ?? null;
    };
    const replaceOpenedTargets = () => {
      while (true) {
        while (dirtyTargets.length > 0) {
          const t = dirtyTargets.pop();
          const st = stateBySc.get(t);
          st.dirty = false;
          for (const old of st.postChildren) detachedRoots.add(old);
          st.postChildren.length = 0;
          if (st.postContent) st.postContent.length = 0;
          st.postHasText = false;
          st.postNonElementCount = 0;
          st.postNonElementBytes = 0;
          st.postDirectTextBytes = 0;
        }
        const after = currentSelection();
        if (after === selectedOption) break;
        selectedOption = after;
      }
    };

    for (const ev of events) {
      if (ev.kind === 'open-sc') {
        const st = stateBySc.get(ev.sc);
        openedTargets.push(ev.sc);
        st.postChildren.length = 0;
        if (st.postContent) {
          st.postContent.length = 0;
          st.postHasText = false;
          st.postNonElementCount = 0;
          st.postNonElementBytes = 0;
          st.postDirectTextBytes = 0;
        } else if (st.authoredHasText || st.authoredNonElementCount > 0) {
          st.postHasText = st.authoredHasText;
          st.postNonElementCount = st.authoredNonElementCount;
          st.postNonElementBytes = st.authoredNonElementBytes;
          st.postDirectTextBytes = st.authoredDirectTextBytes;
          markDirty(ev.sc, st);
        }
      } else if (ev.kind === 'sc-child') {
        const st = stateBySc.get(ev.sc);
        st.postChildren.push(ev.child);
        markDirty(ev.sc, st);
      } else if (ev.kind === 'sc-item') {
        const st = stateBySc.get(ev.sc);
        st.postContent.push(ev.item);
        if (ev.item.nodeType === 'element') st.postChildren.push(ev.item);
        else if (ev.item.nodeType === 'text') {
          if (ev.item.raw.length > 0) st.postHasText = true;
          st.postDirectTextBytes += xmlSerializedTextBytes(ev.item.value);
        }
        markDirty(ev.sc, st);
      } else if (ev.kind === 'opt') {
        if (isDetachedOption(ev.opt)) continue;
        if (ev.opt.selected) activeExplicit = ev.opt;
        if (!ev.opt.disabled) enabledQueue.push(ev.opt);
        const next = currentSelection();
        if (next !== selectedOption) {
          selectedOption = next;
          if (openedTargets.length > 0) replaceOpenedTargets();
        }
      }
    }

    for (const t of openedTargets) {
      const st = stateBySc.get(t);
      const nextChildren = [];
      const nextContent = t.contentNodes ? [] : null;
      let clonedHasText = false;
      const sel = selectedOption;
      if (sel) {
        if (nextContent && sel.node.contentNodes) {
          for (const item of sel.node.contentNodes) {
            if (item.nodeType !== 'element') {
              if (budget.remaining <= 0 || budget.bytesRemaining < item.bytes) {
                budget.exhausted = true;
                budget.truncatedElement ??= t.element;
                break;
              }
              budget.remaining -= 1;
              budget.bytesRemaining -= item.bytes;
              if (item.nodeType === 'text' && item.raw.length > 0) clonedHasText = true;
              nextContent.push({ ...item, index: t.element.index });
              continue;
            }
            const cloned = cloneSelectedOptionChild(item, t.inLight, t.shadowRoot, t.element, budget);
            if (!cloned) break;
            nextChildren.push(cloned);
            nextContent.push(cloned);
          }
        } else {
          if (sel.node.nonElementCount > 0) {
            if (budget.remaining < sel.node.nonElementCount || budget.bytesRemaining < sel.node.nonElementBytes) {
              budget.exhausted = true;
              budget.truncatedElement ??= t.element;
            } else {
              budget.remaining -= sel.node.nonElementCount;
              budget.bytesRemaining -= sel.node.nonElementBytes;
            }
          }
          if (!budget.exhausted) {
            for (const child of sel.node.children) {
              const cloned = cloneSelectedOptionChild(child, t.inLight, t.shadowRoot, t.element, budget);
              if (!cloned) break;
              nextChildren.push(cloned);
            }
          }
          if (!budget.exhausted && sel.node.hasTextChild) clonedHasText = true;
        }
      }
      for (const child of st.postChildren) nextChildren.push(child);
      if (nextContent && st.postContent) {
        for (const item of st.postContent) nextContent.push(item);
      }
      t.children = nextChildren;
      if (nextContent) t.contentNodes = nextContent;
      t.hasTextChild = clonedHasText || st.postHasText;
      if (nextContent) {
        let tb = 0;
        for (const item of nextContent) {
          if (item.nodeType === 'text') tb += xmlSerializedTextBytes(item.value);
        }
        t.directTextBytes = tb;
      } else {
        t.nonElementCount = (sel && !budget.exhausted ? sel.node.nonElementCount : 0) + st.postNonElementCount;
        t.nonElementBytes = (sel && !budget.exhausted ? sel.node.nonElementBytes : 0) + st.postNonElementBytes;
        t.directTextBytes = (sel && !budget.exhausted ? sel.node.directTextBytes : 0) + st.postDirectTextBytes;
      }
      if (budget.exhausted) break;
    }
    if (budget.exhausted) break;
  }
  return budget;
}

const HTML_RAWTEXT_PARENTS = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);

function xmlSerializedAttrValueBytes(value) {
  const s = String(value ?? '');
  let b = Buffer.byteLength(s, 'utf8');
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c === 38 || c === 10 || c === 13) b += 4;
    else if (c === 34) b += 5;
    else if (c === 60 || c === 62 || c === 9) b += 3;
  }
  return b;
}

function xmlSerializedTextBytes(value) {
  const s = String(value ?? '');
  let b = Buffer.byteLength(s, 'utf8');
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c === 38) b += 4;
    else if (c === 60 || c === 62) b += 3;
  }
  return b;
}

function domTextContent(rootNode) {
  const parts = [];
  const stack = [];
  const initial = rootNode.childNodes || [];
  for (let i = initial.length - 1; i >= 0; i -= 1) stack.push(initial[i]);
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur.nodeName === '#text') {
      if (cur.value) parts.push(cur.value);
      continue;
    }
    const kids = cur.childNodes;
    if (kids) {
      for (let i = kids.length - 1; i >= 0; i -= 1) stack.push(kids[i]);
    }
  }
  return parts.join('');
}

function serializeDomText(value, parentContainer, scriptTexts, scriptingEnabled) {
  const { ns, tag } = parentContainer.element;
  if (ns === 'html') {
    if (tag === 'script' && scriptTexts) {
      const restored = scriptTexts.get(value.replace(/\n+$/, ''));
      if (restored !== undefined) return restored;
    }
    if (HTML_RAWTEXT_PARENTS.has(tag) || (scriptingEnabled && tag === 'noscript')) {
      return value;
    }
  }
  return /[&<]/.test(value)
    ? value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    : value;
}

function docHasDeclarativeShadow(doc) {
  const stack = [doc];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur.tagName === 'template' && cur.namespaceURI === HTML_NS
      && cur.attrs?.some(a => !a.prefix && a.name === 'shadowrootmode' && /^(?:open|closed)$/i.test(a.value))) {
      return true;
    }
    const kids = cur.tagName === 'template' && cur.namespaceURI === HTML_NS && cur.content
      ? cur.content.childNodes
      : cur.childNodes;
    if (kids) {
      for (let i = kids.length - 1; i >= 0; i -= 1) stack.push(kids[i]);
    }
  }
  return false;
}

function parseDomView(html, { scriptingEnabled = true, captureSvgMarkup = false, scanDetached = true } = {}) {
  const { source, scriptTexts, assetUrls, imgAttr, srcsetAttr, srcsetTokenRe, selectAttr, detachedSpans } = compactHtmlForDom(html, scriptingEnabled);
  const hasSelectedContent = Boolean(selectAttr && /<selectedcontent(?=[\s/>])/i.test(source));
  const doc = parseHtmlDocument(source, { scriptingEnabled, sourceCodeLocationInfo: true });
  const trackOrderedContent = captureSvgMarkup || (/shadowrootmode/i.test(source) && docHasDeclarativeShadow(doc));
  const elements = [];
  const shadowElements = [];
  const shadowRoots = [];
  const scripts = [];
  const shadowScripts = [];
  let parsedElements = hasSelectedContent ? [] : null;
  let parsedScripts = hasSelectedContent ? [] : null;
  const styleEntries = [];
  if (scanDetached && detachedSpans) {
    parsedElements ??= [];
    parsedScripts ??= [];
    const detPrefix = '<!doctype html><body>';
    for (const span of detachedSpans) {
      const leadNl = '\n'.repeat(countNewlines(html.slice(0, span.from)));
      const detView = parseDomView(`${detPrefix}${leadNl}${html.slice(span.from, span.to)}`, { scriptingEnabled, scanDetached: false });
      const minIdx = detPrefix.length;
      const detEls = detView.parsedElements
        ? [...detView.parsedElements, ...detView.elements, ...detView.shadowElements]
        : [...detView.elements, ...detView.shadowElements];
      for (const el of detEls) {
        if (el.index >= minIdx) parsedElements.push(el);
      }
      const detScs = detView.parsedScripts
        ? [...detView.parsedScripts, ...detView.scripts, ...(detView.shadowScripts || [])]
        : [...detView.scripts, ...(detView.shadowScripts || [])];
      for (const sc of detScs) {
        if (sc.index >= minIdx) parsedScripts.push(sc);
      }
    }
  }
  const topNodes = [];
  let rootAttrs = {};

  // Iterative tree build over parse5's AST so arbitrary nesting never overflows the JS stack.
  const virtualRoot = {
    nodeType: 'element',
    element: { tag: '#document', ns: 'html', attrs: {} },
    attachedShadow: null,
    children: topNodes,
    contentNodes: trackOrderedContent ? [] : null,
    hasTextChild: false,
    directTextBytes: 0,
    nonElementCount: 0,
    nonElementBytes: 0,
  };
  const work = [];
  for (let i = doc.childNodes.length - 1; i >= 0; i -= 1) {
    work.push([doc.childNodes[i], virtualRoot, true, null]);
  }
  while (work.length > 0) {
    const [rawNode, parentContainer, inLight, shadowRoot] = work.pop();
    if (rawNode.nodeName === '#text') {
      if (rawNode.value.length > 0) {
        parentContainer.hasTextChild = true;
        const textTarget = parentContainer.shadowTarget ?? parentContainer;
        textTarget.directTextBytes = (textTarget.directTextBytes || 0) + xmlSerializedTextBytes(rawNode.value);
        if (/\S/.test(rawNode.value)) {
          parentContainer.hasNonWsText = true;
          if (parentContainer.shadowTarget) parentContainer.shadowTarget.hasNonWsText = true;
        }
      }
      if (parentContainer.contentNodes) {
        const textLoc = rawNode.sourceCodeLocation;
        const raw = serializeDomText(rawNode.value, parentContainer, scriptTexts, scriptingEnabled);
        parentContainer.contentNodes.push({
          nodeType: 'text',
          value: rawNode.value,
          raw,
          bytes: Buffer.byteLength(raw, 'utf8'),
          index: textLoc?.startOffset ?? -1,
        });
      } else if (hasSelectedContent) {
        const raw = serializeDomText(rawNode.value, parentContainer, scriptTexts, scriptingEnabled);
        const target = parentContainer.shadowTarget ?? parentContainer;
        target.nonElementCount += 1;
        target.nonElementBytes += Buffer.byteLength(raw, 'utf8');
      }
      continue;
    }
    if (rawNode.nodeName === '#comment') {
      if (parentContainer.contentNodes) {
        const commentLoc = rawNode.sourceCodeLocation;
        const raw = commentLoc
          ? source.slice(commentLoc.startOffset, commentLoc.endOffset)
          : `<!--${rawNode.data ?? ''}-->`;
        parentContainer.contentNodes.push({
          nodeType: 'comment',
          raw,
          bytes: Buffer.byteLength(raw, 'utf8'),
          index: commentLoc?.startOffset ?? -1,
        });
      } else if (hasSelectedContent) {
        const commentLoc = rawNode.sourceCodeLocation;
        const raw = commentLoc
          ? source.slice(commentLoc.startOffset, commentLoc.endOffset)
          : `<!--${rawNode.data ?? ''}-->`;
        const target = parentContainer.shadowTarget ?? parentContainer;
        target.nonElementCount += 1;
        target.nonElementBytes += Buffer.byteLength(raw, 'utf8');
      }
      continue;
    }
    if (!rawNode.tagName) continue;
    const rawNs = nsName(rawNode.namespaceURI);
    const isProxiedSelect = Boolean(selectAttr && rawNs === 'math' && rawNode.tagName === 'math'
      && rawNode.attrs.some(attr => !attr.prefix && attr.name === selectAttr));
    const ns = isProxiedSelect
      || (parentContainer.isSelectProxy && rawNs === 'math' && (rawNode.tagName === 'mglyph' || rawNode.tagName === 'malignmark'))
      ? 'html'
      : rawNs;
    const tag = isProxiedSelect ? 'select' : rawNode.tagName;

    if (ns === 'html' && tag === 'template' && !parentContainer.attachedShadow
      && parentContainer.element.ns === 'html' && isShadowHostTag(parentContainer.element.tag)) {
      const mode = rawNode.attrs.find(attr => !attr.prefix && attr.name === 'shadowrootmode')?.value.toLowerCase();
      if (mode === 'open' || mode === 'closed') {
        const clonable = rawNode.attrs.some(attr => !attr.prefix && attr.name === 'shadowrootclonable');
        const sr = {
          hostNode: parentContainer,
          open: mode === 'open',
          manual: false,
          clonable,
          children: [],
          contentNodes: trackOrderedContent ? [] : null,
          hasNonWsText: false,
          nonElementCount: 0,
          nonElementBytes: 0,
        };
        parentContainer.attachedShadow = sr;
        if (!hasSelectedContent) shadowRoots.push(sr);
        const srContainer = {
          nodeType: 'element',
          element: { tag: '#shadow-root', ns: 'html', attrs: {} },
          attachedShadow: null,
          children: sr.children,
          contentNodes: sr.contentNodes,
          hasTextChild: false,
          hasNonWsText: false,
          shadowTarget: sr,
          nonElementCount: 0,
          nonElementBytes: 0,
        };
        const contentKids = rawNode.content?.childNodes || [];
        for (let i = contentKids.length - 1; i >= 0; i -= 1) {
          work.push([contentKids[i], srContainer, false, sr]);
        }
        continue;
      }
    }

    const attrs = toAttrs(rawNode.attrs, assetUrls, imgAttr, srcsetAttr, srcsetTokenRe, isProxiedSelect ? selectAttr : null, isProxiedSelect);
    const loc = rawNode.sourceCodeLocation;
    const startTag = loc?.startTag ?? loc;
    const element = {
      tag,
      ns,
      attrs,
      line: startTag?.startLine || 1,
      col: startTag?.startCol || 1,
      index: startTag?.startOffset ?? -1,
      shadowRoot,
    };
    const emitElement = Boolean(loc || rawNode.attrs.length > 0);
    let scriptRecord = null;
    const styleCssText = tag === 'style' && (ns === 'html' || ns === 'svg')
      ? domTextContent(rawNode)
      : null;
    if (!hasSelectedContent && styleCssText !== null) {
      styleEntries.push({ shadowRoot, ns, attrs, cssText: styleCssText });
    }
    if (tag === 'script' && (ns === 'html' || ns === 'svg')) {
      const sliceEnd = loc?.startTag
        ? (loc.endTag
          ? loc.endTag.startOffset
          : (loc.endOffset > loc.startTag.endOffset || !rawNode.childNodes?.length ? loc.endOffset : source.length))
        : 0;
      const rawSlice = loc?.startTag
        ? source.slice(loc.startTag.endOffset, sliceEnd)
        : domTextContent(rawNode);
      const trimmed = scriptTexts && ns === 'html' ? rawSlice.replace(/\n+$/, '') : '';
      const rawText = (ns === 'html' ? scriptTexts?.get(trimmed) : undefined) ?? rawSlice;
      const text = ns === 'svg' ? domTextContent(rawNode) : rawText;
      scriptRecord = { tag, ns, attrs, line: element.line, index: element.index, text, rawText, shadowRoot };
    }
    if (inLight) {
      if (tag === 'html' && ns === 'html' && !shadowRoot) rootAttrs = attrs;
      if (emitElement) {
        if (hasSelectedContent) parsedElements.push(element);
        else elements.push(element);
      }
      if (scriptRecord) {
        if (hasSelectedContent) parsedScripts.push(scriptRecord);
        else scripts.push(scriptRecord);
      }
    } else if (hasSelectedContent) {
      parsedElements.push(element);
      if (scriptRecord) parsedScripts.push(scriptRecord);
    } else {
      shadowElements.push(element);
      if (scriptRecord) shadowScripts.push(scriptRecord);
    }

    const imgTagKey = imgAttr ? rawNode.attrs.find(attr => !attr.prefix && attr.name === imgAttr)?.value : undefined;
    const srcsetTagKey = srcsetAttr ? rawNode.attrs.find(attr => !attr.prefix && attr.name === srcsetAttr)?.value : undefined;
    const isWholeSrcsetKey = Boolean(srcsetTagKey?.startsWith('full:'));
    const rawSrcsetVal = srcsetTagKey !== undefined && !isWholeSrcsetKey && attrs.srcset
      ? rawNode.attrs.find(attr => !attr.prefix && (isProxiedSelect ? attr.name.toLowerCase() : attr.name) === 'srcset')?.value
      : undefined;
    let rawOpenTag = null;
    const rawStartSlice = loc?.startTag ? source.slice(loc.startTag.startOffset, loc.startTag.endOffset) : null;
    if (captureSvgMarkup) {
      rawOpenTag = rawStartSlice !== null
        ? (isProxiedSelect ? rawStartSlice.replace(`<math ${selectAttr}=""`, '<select') : rawStartSlice)
        : `<${tag}>`;
    }
    const baseOpenTagBytes = rawStartSlice !== null
      ? (Buffer.byteLength(rawStartSlice, 'utf8')
        - (isProxiedSelect ? (`<math ${selectAttr}=""`.length - '<select'.length) : 0))
      : (Buffer.byteLength(tag, 'utf8') + 2);
    const compactedImgDelta = imgTagKey !== undefined
      ? Math.max(0, Buffer.byteLength(attrs.src ?? '', 'utf8') - (imgAttr.length + imgTagKey.length + 4))
      : 0;
    const compactedSrcsetDelta = isWholeSrcsetKey
      ? Math.max(0, Buffer.byteLength(attrs.srcset ?? '', 'utf8') - (srcsetAttr.length + srcsetTagKey.length + 4))
      : rawSrcsetVal !== undefined
        ? Math.max(0, Buffer.byteLength(attrs.srcset ?? '', 'utf8') - Buffer.byteLength(rawSrcsetVal, 'utf8') - (srcsetAttr.length + srcsetTagKey.length + 4))
        : 0;
    const openTagBytes = baseOpenTagBytes + compactedImgDelta + compactedSrcsetDelta;
    const closeTagBytes = Buffer.byteLength(tag, 'utf8') + 3;
    const svgIncomplete = Boolean(
      captureSvgMarkup
      && inLight
      && ns === 'svg'
      && tag === 'svg'
      && loc
      && !loc.endTag
      && rawStartSlice !== null
      && !isSelfClosingTag(rawStartSlice),
    );
    const treeNode = {
      nodeType: 'element',
      element,
      emitElement,
      isSelectProxy: isProxiedSelect,
      rawOpenTag,
      openTagBytes,
      closeTagBytes,
      svgIncomplete,
      scriptRecord,
      styleCssText,
      inLight,
      shadowRoot,
      attachedShadow: null,
      children: [],
      contentNodes: trackOrderedContent ? [] : null,
      hasTextChild: false,
      hasNonWsText: false,
      directTextBytes: 0,
      nonElementCount: 0,
      nonElementBytes: 0,
    };
    parentContainer.children.push(treeNode);
    if (parentContainer.contentNodes) parentContainer.contentNodes.push(treeNode);
    if (ns === 'html' && tag === 'template') continue;
    const mtextWrapper = isProxiedSelect ? rawNode.childNodes?.[0] : null;
    const childNodes = (mtextWrapper ? mtextWrapper.childNodes : rawNode.childNodes) || [];
    for (let i = childNodes.length - 1; i >= 0; i -= 1) {
      work.push([childNodes[i], treeNode, inLight, shadowRoot]);
    }
  }

  let cloneBudgetExhausted = false;
  let cloneLimitElement = null;
  if (hasSelectedContent) {
    const cloneBudget = syncSelectedContent(virtualRoot);
    cloneBudgetExhausted = cloneBudget.exhausted;
    cloneLimitElement = cloneBudget.truncatedElement;
    const collect = [];
    for (let i = topNodes.length - 1; i >= 0; i -= 1) collect.push(topNodes[i]);
    while (collect.length > 0) {
      const node = collect.pop();
      if (node.styleCssText !== null && node.styleCssText !== undefined) {
        styleEntries.push({ shadowRoot: node.shadowRoot, ns: node.element.ns, attrs: node.element.attrs, cssText: node.styleCssText });
      }
      if (node.inLight) {
        if (node.emitElement) elements.push(node.element);
        if (node.scriptRecord) scripts.push(node.scriptRecord);
      } else {
        shadowElements.push(node.element);
        if (node.scriptRecord) shadowScripts.push(node.scriptRecord);
      }
      if (node.attachedShadow) {
        shadowRoots.push(node.attachedShadow);
        for (let i = node.attachedShadow.children.length - 1; i >= 0; i -= 1) {
          collect.push(node.attachedShadow.children[i]);
        }
      }
      for (let i = node.children.length - 1; i >= 0; i -= 1) collect.push(node.children[i]);
    }
  }

  const view = {
    rootAttrs,
    quirksMode: doc.mode === 'quirks',
    elements,
    shadowElements,
    shadowRoots,
    scripts,
    shadowScripts,
    parsedElements,
    parsedScripts,
    styleEntries,
    topNodes,
    cloneBudgetExhausted,
    cloneLimitElement,
  };
  parsedDomViews.set(view, html);
  return view;
}

function serializeEffectiveSvg(rootSvgNode, maxBytes) {
  const chunks = [];
  let totalBytes = 0;
  const pushChunk = (part, byteCost = Buffer.byteLength(part, 'utf8')) => {
    totalBytes += byteCost;
    if (totalBytes > maxBytes) return false;
    chunks.push(part);
    return true;
  };
  const stack = [[rootSvgNode, false]];
  while (stack.length > 0) {
    const [item, closing] = stack.pop();
    if (closing) {
      if (!pushChunk(`</${item}>`)) return { svg: '', exceeded: true };
      continue;
    }
    if (item.nodeType !== 'element') {
      const safeRaw = item.nodeType === 'text' && item.raw.includes('<') ? item.raw.replaceAll('<', '&lt;') : item.raw;
      if (!pushChunk(safeRaw, safeRaw === item.raw ? item.bytes : undefined)) return { svg: '', exceeded: true };
      continue;
    }
    const openTag = item.rawOpenTag ?? `<${item.element.tag}>`;
    if (!pushChunk(openTag, item.openTagBytes)) return { svg: '', exceeded: true };
    if ((item.element.ns === 'html' && HTML_IMMEDIATE_CLOSE_TAGS.has(item.element.tag))
      || (item.element.ns !== 'html' && isSelfClosingTag(openTag))) {
      continue;
    }
    const rawTagName = openTag.match(/^<([^\s/>]+)/)?.[1] ?? item.element.tag;
    stack.push([rawTagName, true]);
    const kids = item.contentNodes ?? item.children;
    for (let i = kids.length - 1; i >= 0; i -= 1) stack.push([kids[i], false]);
    if (item.attachedShadow) {
      const sr = item.attachedShadow;
      const srKids = sr.contentNodes ?? sr.children;
      stack.push(['template', true]);
      for (let i = srKids.length - 1; i >= 0; i -= 1) stack.push([srKids[i], false]);
      const srOpen = `<template shadowrootmode="${sr.open ? 'open' : 'closed'}"${sr.clonable ? ' shadowrootclonable' : ''}${sr.manual ? ' shadowrootslotassignment="manual"' : ''}>`;
      stack.push([{ nodeType: 'raw', raw: srOpen, bytes: Buffer.byteLength(srOpen, 'utf8') }, false]);
    }
  }
  return { svg: chunks.join(''), exceeded: false };
}

export function scanDomDiagramMarkup(html, { maxSvgBytes = MAX_SERIALIZED_SVG_BYTES } = {}) {
  const view = parseDomView(html, { scriptingEnabled: true, captureSvgMarkup: true });
  const cloneBudgetExhausted = view.cloneBudgetExhausted;
  const cloneLimitLine = view.cloneLimitElement?.line || 1;
  let svgSerializationExhausted = false;
  let svgSerializationLimitLine = 1;
  const svgBlocks = [];
  let incompleteRoot = false;
  let readerMarkers = 0;
  let readerContract = null;
  const stack = [];
  for (let i = view.topNodes.length - 1; i >= 0; i -= 1) stack.push([view.topNodes[i], false]);
  while (stack.length > 0) {
    const [node, inForeign] = stack.pop();
    const { tag, ns, attrs } = node.element;
    if (tag === 'meta' && ns === 'html' && !inForeign && attrs.name === 'archify-reader-contract') {
      readerMarkers += 1;
      readerContract = attrs.content;
      continue;
    }
    if (tag === 'svg' && ns === 'svg') {
      const { svg, exceeded } = serializeEffectiveSvg(node, maxSvgBytes);
      if (exceeded && !svgSerializationExhausted) {
        svgSerializationExhausted = true;
        svgSerializationLimitLine = node.element.line || 1;
      }
      svgBlocks.push(svg);
      if (node.svgIncomplete) incompleteRoot = true;
      continue;
    }
    const nextForeign = inForeign || ns !== 'html';
    for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push([node.children[i], nextForeign]);
  }
  return {
    svgBlocks,
    incompleteRoot,
    readerMarkers,
    readerContract,
    cloneBudgetExhausted,
    cloneLimitLine,
    svgSerializationExhausted,
    svgSerializationLimitLine,
    svgSerializationLimitBytes: maxSvgBytes,
  };
}

const BLOCK_WS_TRIM_TAGS = new Set([
  'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav',
  'figure', 'figcaption', 'p', 'blockquote', 'li', 'dd', 'dt', 'td',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]);
const PRE_LIKE_TAGS = new Set(['pre', 'code', 'textarea', 'xmp', 'listing', 'plaintext']);
// Match only what the static DOM proves. The middle value also represents a
// reader interaction or browser state; negating an uncertain match stays uncertain.
const SEL_NO = 0, SEL_MAYBE = 1, SEL_YES = 2;

function* splitCssSelectorList(source) {
  let start = 0;
  for (const end of cssTopLevelDelimiters(source, ',')) {
    yield source.slice(start, end);
    start = end + 1;
  }
  yield source.slice(start);
}

function selectorParts(source) {
  const alternatives = [];
  let parts = [], relation = ' ', start = 0;
  for (const end of cssTopLevelDelimiters(source, ',>+~ \t\r\n\f')) {
    if (end > start) {
      parts.push({ relation, compound: source.slice(start, end) });
      relation = ' ';
    }
    const delimiter = source[end];
    if (delimiter === ',') { alternatives.push(parts); parts = []; relation = ' '; }
    else if (!ASCII_WS_RE.test(delimiter)) relation = delimiter;
    start = end + 1;
  }
  if (start < source.length) parts.push({ relation, compound: source.slice(start) });
  alternatives.push(parts);
  return alternatives.every(p => p.length) ? alternatives : null;
}

// An unrecognized token leaves the selector uncertain in both static checks.
function* compoundSelectorTokens(compound) {
  const token = /([.#]|::?)?((?:[-\w\u0080-\uFFFF]|\\(?:[0-9a-f]{1,6}[ \t\r\n\f]?|.))+)|(\[(?:\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\]"'\\])*\])|([*&])/giy;
  while (token.lastIndex < compound.length) {
    const m = token.exec(compound);
    if (!m || compound[token.lastIndex] === '|') { yield null; return; }
    const [, prefix, rawName, attribute, special] = m;
    let argument = null;
    if (prefix?.startsWith(':') && compound[token.lastIndex] === '(') {
      const start = ++token.lastIndex;
      const delimiters = /\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[()]/g;
      delimiters.lastIndex = start;
      let level = 1, end;
      while (level && (end = delimiters.exec(compound))) {
        if (end[0] === '(') level++;
        else if (end[0] === ')') level--;
      }
      if (level) { yield null; return; }
      token.lastIndex = delimiters.lastIndex;
      argument = compound.slice(start, end.index);
    }
    yield { prefix, name: rawName && unescapeCssSimple(rawName), attribute, special, argument };
  }
}

// reader.js changes these on the live page before pageImage samples animations.
function readerSelectorState({ tag, attrs }, hasClass, parent) {
  const classes = [], attributes = [];
  if (!parent && tag === 'html') { classes.push('js'); attributes.push('data-theme', 'data-style'); }
  if (tag === 'body') classes.push('dialog-open');
  if (attrs.id === 'toast') classes.push('visible');
  if (hasClass('board')) classes.push('measuring', 'measured');
  if (hasClass('guided')) { classes.push('beside'); attributes.push('style'); }
  if (hasClass('panel')) attributes.push('style');
  if (hasClass('diagram-preview')) {
    classes.push('focusing');
    attributes.push('style', 'tabindex', 'data-theme', 'data-diagram-fit', 'data-diagram-minimum-text', 'data-diagram-required-width');
  }
  if (parent?.inPreview && tag === 'svg') attributes.push('viewBox', 'data-cropped', 'style');
  if (parent?.inPreview && (tag === 'text' || tag === 'rect')) attributes.push('x');
  if (parent?.inPreview && tag === 'rect') attributes.push('width');
  if (parent?.inPreview && Object.hasOwn(attrs, 'data-node-id')) {
    classes.push('has-source', 'reader-highlight');
    attributes.push('role', 'tabindex', 'aria-label', 'aria-describedby');
  }
  if (parent?.inPreview && Object.hasOwn(attrs, 'data-edge-id')) classes.push('reader-highlight');
  if (tag === 'li' && parent?.classes.has('steps')) classes.push('walk-current');
  if (hasClass('term')) classes.push('term-lit');
  if (Object.hasOwn(attrs, 'data-copy-email')) classes.push('is-copied');
  if (Object.hasOwn(attrs, 'data-theme-choice')) attributes.push('aria-pressed');
  if (Object.hasOwn(attrs, 'data-style-choice')) attributes.push('aria-checked');
  if (hasClass('style-swatch')) attributes.push('data-swatch');
  if (tag === 'details' || tag === 'dialog') attributes.push('open');
  if (classes.length) attributes.push('class');
  return { classes, attributes };
}

function animationAttributeMatch(entry, expression) {
  const parsed = expression.match(/^\s*([\w:-]+)\s*(?:(~=|\|=|\^=|\$=|\*=|=)\s*(?:"([^"]*)"|'([^']*)'|([-\w]+))\s*([is])?)?\s*$/i);
  if (!parsed || expression.includes('\\')) return SEL_MAYBE;
  const [, rawName, op, double, single, ident, flag] = parsed;
  const { ns, attrs } = entry.element;
  const name = ns === 'html' ? toAsciiLower(rawName) : rawName;
  const present = Object.hasOwn(attrs, name);
  if (name === 'class' && op === '~=') {
    const fold = flag?.toLowerCase() === 'i' ? toAsciiLower : s => s;
    const token = fold(double ?? single ?? ident);
    if (entry.state.classes.some(cls => fold(cls) === token)) return SEL_MAYBE;
    return attrs.class?.split(RUN_CSS_WS_RE).some(cls => fold(cls) === token) ? SEL_YES : SEL_NO;
  }
  if (entry.state.attributes.includes(name)) return SEL_MAYBE;
  if (!present) return SEL_NO;
  if (!op) return SEL_YES;
  let value = attrs[name], expected = double ?? single ?? ident;
  const matches = () => {
    switch (op) {
      case '=': return value === expected;
      case '~=': return Boolean(expected) && value.split(RUN_CSS_WS_RE).includes(expected);
      case '|=': return value === expected || value.startsWith(expected + '-');
      case '^=': return Boolean(expected) && value.startsWith(expected);
      case '$=': return Boolean(expected) && value.endsWith(expected);
      case '*=': return Boolean(expected) && value.includes(expected);
    }
  };
  if (flag?.toLowerCase() !== 'i' && matches()) return SEL_YES;
  const htmlEnumerated = ns === 'html' && !flag && !/^(?:data-|aria-|id$|class$)/.test(name);
  if (!htmlEnumerated && flag?.toLowerCase() !== 'i') return SEL_NO;
  value = toAsciiLower(value);
  expected = toAsciiLower(expected);
  return matches() ? (htmlEnumerated ? SEL_MAYBE : SEL_YES) : SEL_NO;
}

function createAnimationTargetMatcher(view, omitPred) {
  // Keep omitted nodes for combinators (e.g. main:has(.tools)); only the
  // subject of the outermost selector has to survive export.
  const entries = [];
  const fold = view.quirksMode ? toAsciiLower : s => s;
  const stack = view.topNodes.map(node => ({ node, parent: -1 })).reverse();
  const lastChild = new Map();
  function add(element, parent, exported, synthetic = false) {
    const index = entries.length;
    const classes = new Set((element.attrs.class || '').split(RUN_CSS_WS_RE).map(fold));
    const hasClass = name => classes.has(fold(name));
    const state = readerSelectorState(element, hasClass, entries[parent]);
    const prev = lastChild.get(parent) ?? -1;
    entries.push({ element, parent, prev, exported, synthetic, classes, state });
    lastChild.set(parent, index);
    return index;
  }
  const termParents = [];
  let hasDiagramTerms = false;
  while (stack.length) {
    const { node, parent } = stack.pop();
    const { element } = node;
    const exported = (parent < 0 || entries[parent].exported) && !omitPred?.(node);
    const i = add(element, parent, exported);
    const e = entries[i], ancestor = entries[parent];
    const hasClass = name => e.classes.has(fold(name));
    e.inPreview = ancestor?.inPreview || hasClass('diagram-preview');
    e.inPanel = ancestor?.inPanel || hasClass('panel');
    e.excludesTerms = ancestor?.excludesTerms || /^(?:pre|code|a|button|svg|figcaption|thead)$/.test(element.tag)
      || ['block-diagram', 'block-chart', 'term', 'diagram-semantics'].some(hasClass);
    if (ancestor?.inPreview && Object.hasOwn(element.attrs, 'data-node-id') && Object.hasOwn(element.attrs, 'data-node-label')) {
      const label = element.attrs['data-node-label'].trim();
      if ((/\p{Script=Han}/u.test(label) ? label.length >= 2 : label.length >= 3) || /^[a-z]{3,}$/.test(element.attrs['data-node-id'])) {
        hasDiagramTerms = true;
      }
    }
    if (e.inPanel && !e.excludesTerms && node.hasNonWsText) termParents.push(i);
    for (let j = node.children.length - 1; j >= 0; j--) stack.push({ node: node.children[j], parent: i });
  }
  if (hasDiagramTerms) {
    for (const parent of termParents) {
      const i = add({ ns: 'html', tag: 'span', attrs: { class: 'term' } }, parent, entries[parent].exported, true);
      entries[i].state.attributes.push('data-diagram', 'data-node');
    }
  }
  const vector = n => new Uint8Array(entries.length).fill(n);
  function combine(left, right, operation) {
    for (let i = 0; i < left.length; i++) left[i] = operation(left[i], right[i]);
    return left;
  }
  // Project a set through one combinator. Reverse projection implements
  // relative selectors in :has() without searching every subtree separately.
  function related(input, relation, reverse) {
    const out = vector(SEL_NO);
    const sibling = relation === '+' || relation === '~';
    const transitive = relation === ' ' || relation === '~';
    for (let j = 0; j < entries.length; j++) {
      const i = reverse ? entries.length - 1 - j : j;
      const e = entries[i], to = sibling ? e.prev : e.parent;
      if (to < 0) continue;
      const from = reverse ? i : to, dest = reverse ? to : i;
      const match = Math.max(input[from], transitive ? out[from] : SEL_NO);
      out[dest] = Math.max(out[dest], entries[from].synthetic ? Math.min(match, SEL_MAYBE) : match);
    }
    // Text replacements can insert a term between any two existing children.
    if (sibling && hasDiagramTerms) {
      for (const i of termParents) {
        const synthetic = lastChild.get(i);
        if (input[synthetic]) {
          for (let j = entries[synthetic].prev; j >= 0; j = entries[j].prev) out[j] = Math.max(out[j], SEL_MAYBE);
        }
        for (let j = entries[synthetic].prev; j >= 0; j = entries[j].prev) {
          if (input[j]) out[synthetic] = SEL_MAYBE;
          if (relation === '+' && out[j]) out[j] = SEL_MAYBE;
        }
      }
    }
    return out;
  }
  function selectorList(source, nesting, relative, depth) {
    if (depth > 32) return vector(SEL_MAYBE);
    const alternatives = selectorParts(source);
    if (!alternatives) return vector(SEL_MAYBE);
    const result = vector(SEL_NO);
    for (const parts of alternatives) {
      let match = null;
      // CSS nesting supplies an implicit ancestor unless an explicit & occurs.
      if (nesting && !relative && depth === 0 && !parts.some(p => p.compound.includes('&'))) match = nesting;
      for (let j = 0; j < parts.length; j++) {
        const k = relative ? parts.length - 1 - j : j;
        const { relation, compound } = parts[k];
        const own = compoundMatch(compound, nesting, depth);
        if (!relative && match) match = related(match, relation, false);
        match = match ? combine(own, match, Math.min) : own;
        if (relative) match = related(match, relation, true);
      }
      combine(result, match, Math.max);
    }
    return result;
  }
  function compoundMatch(compound, nesting, depth) {
    const result = vector(SEL_YES);
    for (const token of compoundSelectorTokens(compound)) {
      if (!token) return vector(SEL_MAYBE);
      const { prefix, name, attribute, special, argument } = token;
      let test;
      if (special === '*') continue;
      if (special === '&') { combine(result, nesting ?? vector(SEL_MAYBE), Math.min); continue; }
      if (attribute) test = e => animationAttributeMatch(e, attribute.slice(1, -1));
      else if (prefix === '.') {
        const key = fold(name);
        test = e => e.state.classes.some(c => fold(c) === key) ? SEL_MAYBE : e.classes.has(key) ? SEL_YES : SEL_NO;
      } else if (prefix === '#') test = e => fold(e.element.attrs.id ?? '') === fold(name) ? SEL_YES : SEL_NO;
      else if (!prefix) test = e => (e.element.ns === 'html' ? toAsciiLower(name) : name) === e.element.tag ? SEL_YES : SEL_NO;
      else if (argument !== null) {
        const pseudo = toAsciiLower(name);
        if (prefix === ':' && ['is', 'where', 'not', 'has', '-webkit-any'].includes(pseudo)) {
          const inner = selectorList(argument, nesting, pseudo === 'has', depth + 1);
          if (pseudo === 'not') for (let i = 0; i < inner.length; i++) inner[i] = SEL_YES - inner[i];
          combine(result, inner, Math.min);
          continue;
        }
        test = () => SEL_MAYBE;
      } else if (prefix === ':' && toAsciiLower(name) === 'root') test = e => e.parent < 0 ? SEL_YES : SEL_NO;
      else test = () => SEL_MAYBE; // Includes transient states and generated pseudo-elements.
      for (let i = 0; i < entries.length; i++) if (result[i]) result[i] = Math.min(result[i], test(entries[i]));
    }
    return result;
  }
  return selectorChain => {
    let match = null;
    for (const selector of selectorChain) match = selectorList(selector, match, false, 0);
    return entries.some((e, i) => e.exported && (!match || match[i] !== SEL_NO));
  };
}

function selectorsCouldMatchHost(selectors, node, parentMap, quirksMode) {
  const { element } = node;
  const fold = quirksMode ? toAsciiLower : s => s;
  const classesOf = el => new Set((el.attrs.class || '').split(RUN_CSS_WS_RE).map(fold));
  const classes = classesOf(element);
  const parentNode = parentMap.get(node);
  let inPreview = false;
  if (Object.hasOwn(element.attrs, 'data-node-id') || Object.hasOwn(element.attrs, 'data-edge-id')) {
    for (let p = parentNode; p; p = parentMap.get(p)) {
      if (classesOf(p.element).has('diagram-preview')) { inPreview = true; break; }
    }
  }
  if (!node.shadowRoot) {
    const parent = parentNode && { classes: classesOf(parentNode.element), inPreview };
    const state = readerSelectorState(element, cls => classes.has(cls), parent);
    for (const cls of state.classes) classes.add(cls);
  }
  function couldMatch(source, depth) {
    if (depth > 32) return true;
    const alternatives = selectorParts(source);
    if (!alternatives) return true;
    return alternatives.some(parts => {
      // Only the final compound constrains the subject. Combinators and
      // narrowing pseudo-classes may exclude more nodes than we can prove.
      const { compound } = parts.at(-1);
      for (const token of compoundSelectorTokens(compound)) {
        if (!token) return true;
        const { prefix, name, argument } = token;
        if (!prefix && name && toAsciiLower(name) !== element.tag) return false;
        if (prefix === '#' && fold(name) !== fold(element.attrs.id || '')) return false;
        if (prefix === '.' && !classes.has(fold(name))) return false;
        if (prefix === ':' && argument !== null && /^(?:is|where|matches|-webkit-any|-moz-any)$/i.test(name)
          && !couldMatch(argument, depth + 1)) return false;
      }
      return true;
    });
  }
  return selectors.some(selector => couldMatch(selector, 0));
}

function analyzeStyleDeclFlags(rawDecls) {
  let hasPreWs = false;
  let hasInlineDisp = false;
  let hasContent = false;
  const text = stripCssComments(String(rawDecls || ''));
  let start = 0;
  let pDepth = 0;
  let quote = '';
  for (let i = 0; i <= text.length; i += 1) {
    const ch = i < text.length ? text[i] : ';';
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '\\') { i += 1; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(') { pDepth += 1; continue; }
    if (ch === ')' && pDepth > 0) { pDepth -= 1; continue; }
    if (ch === ';' && pDepth === 0) {
      const decl = text.slice(start, i);
      start = i + 1;
      const colon = decl.indexOf(':');
      if (colon < 0) continue;
      const prop = decl.slice(0, colon).trim().toLowerCase();
      const val = decl.slice(colon + 1).replace(/!\s*important\s*$/i, '').trim().toLowerCase();
      if (!prop || !val) continue;
      if (prop === 'white-space') {
        if (val !== 'normal' && val !== 'nowrap') hasPreWs = true;
      } else if (prop === 'white-space-collapse') {
        if (val !== 'collapse') hasPreWs = true;
      } else if (prop === 'white-space-trim') {
        if (val !== 'none') hasPreWs = true;
      } else if (prop === 'list-style-position' || prop === 'list-style') {
        if (/\binside\b/.test(val) || /(?:^|[\s,(])(?:var|env)\s*\(/.test(val)) hasPreWs = true;
      } else if (prop === 'display') {
        if (/(?:^|\s)(?:inline|inherit|contents|initial|unset|revert|revert-layer|ruby|ruby-base|ruby-text|run-in)(?=$|\s)/.test(val)
          || /(?:^|[\s,(])(?:var|env)\s*\(/.test(val)) {
          hasInlineDisp = true;
        }
      } else if (prop === 'content') {
        if (val !== 'none' && val !== 'normal') hasContent = true;
      }
    }
  }
  return { hasPreWs, hasInlineDisp, hasContent };
}

function isUnsupportedStyleElementType(rawType) {
  if (rawType === undefined || rawType === null) return false;
  const t = trimCssWs(toAsciiLower(String(rawType)));
  return t !== '' && t !== 'text/css';
}

function isUnsupportedLinkStyleMime(rawType) {
  if (rawType === undefined || rawType === null) return false;
  const raw = trimCssWs(String(rawType));
  if (raw === '') return false;
  const parsed = parseImageMimeType(raw);
  return !parsed || parsed.essence !== 'text/css';
}

function decodeDataTextCssHref(rawHref) {
  const cleaned = String(rawHref ?? '').replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\n\r]/g, '');
  if (!/^data:/i.test(cleaned)) return { kind: 'unknown', cssText: '' };
  const comma = cleaned.indexOf(',');
  if (comma < 5) return { kind: 'inactive', cssText: '' };
  const meta = cleaned.slice(5, comma);
  const payload = cleaned.slice(comma + 1);
  const semi = meta.indexOf(';');
  const rawEssence = trimCssWs(semi === -1 ? meta : meta.slice(0, semi)).toLowerCase();
  if (rawEssence !== '' && rawEssence !== 'text/css') {
    return { kind: 'inactive', cssText: '' };
  }
  if (rawEssence === '') {
    return { kind: 'unknown', cssText: '' };
  }
  const isBase64 = /;\s*base64\s*(?:;|$)/i.test(meta);
  const decodedPayload = decodeURIComponentSafe(payload);
  const cssText = isBase64 ? Buffer.from(decodedPayload, 'base64').toString('utf8') : decodedPayload;
  return { kind: 'css', cssText };
}

function hasRelToken(rawRel, expectedLower) {
  if (!rawRel) return false;
  for (const tok of String(rawRel).split(/[ \t\n\f\r]+/)) {
    if (tok && toAsciiLower(tok) === expectedLower) return true;
  }
  return false;
}

function isExternalScriptAttrs(ns, attrs) {
  if (ns === 'html') return Object.hasOwn(attrs, 'src');
  if (ns === 'svg') return Object.hasOwn(attrs, 'href') || Object.hasOwn(attrs, 'xlink:href');
  return false;
}

function resolveStyleSheetSetState(view) {
  let preferredTitle = null;
  let pendingDataLinkTitle = null;
  let uncertain = false;
  for (const e of view.elements) {
    if (e.ns === 'html' && e.tag === 'meta' && toAsciiLower(e.attrs['http-equiv'] || '') === 'default-style') {
      if (e.attrs.content) {
        preferredTitle = e.attrs.content;
        pendingDataLinkTitle = null;
        uncertain = false;
      }
      continue;
    }
    if (preferredTitle !== null || uncertain || !e.attrs.title) continue;
    if (e.tag === 'style' && (e.ns === 'html' || e.ns === 'svg') && !isUnsupportedStyleElementType(e.attrs.type)) {
      if (pendingDataLinkTitle !== null && pendingDataLinkTitle !== e.attrs.title) {
        uncertain = true;
      } else {
        preferredTitle = e.attrs.title;
        pendingDataLinkTitle = null;
      }
      continue;
    }
    if (e.ns === 'html' && e.tag === 'link' && hasRelToken(e.attrs.rel, 'stylesheet') && !hasRelToken(e.attrs.rel, 'alternate')
      && !isUnsupportedLinkStyleMime(e.attrs.type) && !Object.hasOwn(e.attrs, 'disabled')
      && e.attrs.href && trimCssWs(String(e.attrs.href)).length > 0) {
      const decoded = decodeDataTextCssHref(e.attrs.href);
      if (decoded.kind === 'css') {
        if (pendingDataLinkTitle === null) pendingDataLinkTitle = e.attrs.title;
        else if (pendingDataLinkTitle !== e.attrs.title) uncertain = true;
      } else if (decoded.kind === 'unknown' || view.quirksMode) {
        uncertain = true;
      }
    }
  }
  if (preferredTitle === null && !uncertain && pendingDataLinkTitle !== null) {
    preferredTitle = pendingDataLinkTitle;
  }
  return { preferredTitle, uncertain };
}

function isStylesheetLinkInactive(el, hasExtraScripts = false, styleSet = null, ignorePrintOnly = false) {
  if (!el.attrs.href || trimCssWs(String(el.attrs.href)).length === 0) return true;
  if (Object.hasOwn(el.attrs, 'disabled') && !hasExtraScripts) return true;
  if (isUnsupportedLinkStyleMime(el.attrs.type)) return true;
  const preferredTitle = styleSet?.preferredTitle ?? null;
  const titleUncertain = Boolean(styleSet?.uncertain);
  const isAlt = hasRelToken(el.attrs.rel, 'alternate');
  const title = el.attrs.title || '';
  if (isAlt) {
    if (!title || Boolean(el.shadowRoot)) return true;
    if (!hasExtraScripts && !titleUncertain && preferredTitle !== title) return true;
  } else if (!el.shadowRoot && !hasExtraScripts && !titleUncertain && preferredTitle !== null && title && title !== preferredTitle) {
    return true;
  }
  return isMediaListNeverMatching(el.attrs.media, ignorePrintOnly);
}

function isStyleEntryInactive(entry, hasExtraScripts = false, styleSet = null, ignorePrintOnly = false) {
  const attrs = entry.attrs || {};
  if (isUnsupportedStyleElementType(attrs.type)) return true;
  const preferredTitle = styleSet?.preferredTitle ?? null;
  const titleUncertain = Boolean(styleSet?.uncertain);
  if (!entry.shadowRoot && !hasExtraScripts && !titleUncertain && preferredTitle !== null && attrs.title && attrs.title !== preferredTitle) {
    return true;
  }
  return isMediaListNeverMatching(attrs.media, ignorePrintOnly);
}

function stripInactiveAtMediaBlocks(strippedCss, ignorePrintOnly = false, depth = 0) {
  if (depth > 8 || !/@media\b/i.test(strippedCss)) return strippedCss;
  let out = '';
  let i = 0;
  const n = strippedCss.length;
  let quote = '';
  while (i < n) {
    const ch = strippedCss[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < n) { out += strippedCss[i + 1]; i += 2; }
      else { if (ch === quote) quote = ''; i += 1; }
      continue;
    }
    if (ch === '\\' && i + 1 < n) { out += ch + strippedCss[i + 1]; i += 2; continue; }
    if (ch === '"' || ch === "'") { quote = ch; out += ch; i += 1; continue; }
    if ((ch === '@') && /^@media(?![a-z0-9_-])/i.test(strippedCss.slice(i, i + 7))) {
      let j = i + 6;
      let pDepth = 0;
      let q2 = '';
      while (j < n) {
        const c = strippedCss[j];
        if (q2) {
          if (c === '\\') j += 1;
          else if (c === q2) q2 = '';
        } else if (c === '\\') {
          j += 1;
        } else if (c === '"' || c === "'") {
          q2 = c;
        } else if (c === '(') {
          pDepth += 1;
        } else if (c === ')' && pDepth > 0) {
          pDepth -= 1;
        } else if (pDepth === 0 && (c === '{' || c === ';')) {
          break;
        }
        j += 1;
      }
      if (j < n && strippedCss[j] === '{') {
        const prelude = strippedCss.slice(i + 6, j);
        let k = j + 1;
        let bDepth = 1;
        let q3 = '';
        while (k < n && bDepth > 0) {
          const c = strippedCss[k];
          if (q3) {
            if (c === '\\') k += 1;
            else if (c === q3) q3 = '';
          } else if (c === '\\') {
            k += 1;
          } else if (c === '"' || c === "'") {
            q3 = c;
          } else if (c === '{') {
            bDepth += 1;
          } else if (c === '}') {
            bDepth -= 1;
          }
          k += 1;
        }
        const innerBody = strippedCss.slice(j + 1, bDepth === 0 ? k - 1 : k);
        if (!isMediaListNeverMatching(prelude, ignorePrintOnly)) {
          out += `@media${prelude}{${stripInactiveAtMediaBlocks(innerBody, ignorePrintOnly, depth + 1)}}`;
        }
        i = k;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

function unescapeCssSimple(input) {
  if (!input.includes('\\')) return input;
  return input.replace(/\\(?:([0-9a-fA-F]{1,6})[ \t\n\f\r]?|([^\n\r\f0-9a-fA-F]))/g, (_, hex, ch) => {
    if (ch !== undefined) return ch;
    const cp = Number.parseInt(hex, 16);
    if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '\ufffd';
    return String.fromCodePoint(cp);
  });
}

function stripCssQuotedStrings(input) {
  let out = '';
  let quote = '';
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) { quote = ''; out += '""'; }
      continue;
    }
    if (ch === '\\') {
      out += ch;
      if (i + 1 < input.length) { out += input[i + 1]; i += 1; }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    out += ch;
  }
  if (quote) out += '""';
  return out;
}

const ANIM_CSS_WIDE_KEYWORDS = new Set(['initial', 'inherit', 'unset', 'revert', 'revert-layer']);
const ANIM_EASING_KEYWORDS = new Set(['ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end']);
const ANIM_DIR_KEYWORDS = new Set(['normal', 'reverse', 'alternate', 'alternate-reverse']);
const ANIM_FILL_KEYWORDS = new Set(['none', 'forwards', 'backwards', 'both']);
const ANIM_PLAY_KEYWORDS = new Set(['running', 'paused']);
const ANIM_COMP_KEYWORDS = new Set(['replace', 'add', 'accumulate']);

const CSS_ANIMATION_ESCAPE = String.raw`\\(?:[0-9a-f]{1,6}[ \t\n\f\r]?|[^\n\f\r0-9a-f])`;
const CSS_ANIMATION_ESCAPE_RE = new RegExp(CSS_ANIMATION_ESCAPE, 'iy');
const CSS_ANIMATION_IDENT_START = `(?:[a-z_\\u0080-\\uffff]|${CSS_ANIMATION_ESCAPE})`;
const CSS_ANIMATION_IDENT_CHAR = `(?:[a-z0-9_\\u0080-\\uffff-]|${CSS_ANIMATION_ESCAPE})`;
const CSS_ANIMATION_IDENT_RE = new RegExp(`(?:--|-?${CSS_ANIMATION_IDENT_START})${CSS_ANIMATION_IDENT_CHAR}*`, 'iy');
const CSS_ANIMATION_STRING_RE = /^(?:"(?:\\[\s\S]|[^"\\\n\r\f])*"|'(?:\\[\s\S]|[^'\\\n\r\f])*')$/;

function cssAnimationName(raw) {
  const value = trimCssWs(raw);
  if (CSS_ANIMATION_STRING_RE.test(value)) {
    return unescapeCssSimple(value.slice(1, -1).replace(/\\[\n\r\f]/g, ''));
  }
  CSS_ANIMATION_IDENT_RE.lastIndex = 0;
  if (!CSS_ANIMATION_IDENT_RE.test(value) || CSS_ANIMATION_IDENT_RE.lastIndex !== value.length) return null;
  const name = unescapeCssSimple(value);
  const lower = toAsciiLower(name);
  return lower === 'none' || lower === 'default' || ANIM_CSS_WIDE_KEYWORDS.has(lower) ? null : name;
}

function cssAnimationEscapeEnd(css, offset) {
  CSS_ANIMATION_ESCAPE_RE.lastIndex = offset;
  return CSS_ANIMATION_ESCAPE_RE.test(css) ? CSS_ANIMATION_ESCAPE_RE.lastIndex : offset + 2;
}

function* cssTopLevelDelimiters(css, delimiters) {
  let quote = '';
  let parentheses = 0;
  let brackets = 0;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '\\') { i = cssAnimationEscapeEnd(css, i) - 1; continue; }
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      parentheses += 1;
    } else if (ch === ')' && parentheses > 0) {
      parentheses -= 1;
    } else if (ch === '[') {
      brackets += 1;
    } else if (ch === ']' && brackets > 0) {
      brackets -= 1;
    } else if (parentheses === 0 && brackets === 0 && delimiters.includes(ch)) {
      yield i;
    }
  }
}

function tokenizeSingleAnimation(rawItem) {
  const tokens = [];
  let start = 0;
  for (const end of cssTopLevelDelimiters(rawItem, ' \t\n\f\r')) {
    if (start < end) tokens.push(rawItem.slice(start, end));
    start = end + 1;
  }
  if (start < rawItem.length) tokens.push(rawItem.slice(start));
  return tokens;
}

function singleAnimationName(rawItem) {
  const rawTokens = tokenizeSingleAnimation(rawItem);
  let usedTime = 0;
  let usedEasing = false;
  let usedCount = false;
  let usedDir = false;
  let usedFill = false;
  let usedPlay = false;
  let usedComp = false;
  let usedTimeline = false;
  for (const rawTok of rawTokens) {
    if (CSS_ANIMATION_STRING_RE.test(rawTok)) return cssAnimationName(rawTok);
    const rawStartsNumeric = /^[+-]?(?:\d|\.\d)/.test(rawTok);
    const tok = unescapeCssSimple(rawTok).toLowerCase();
    if (!tok || ANIM_CSS_WIDE_KEYWORDS.has(tok)) continue;
    if ((rawStartsNumeric && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?m?s$/.test(tok))
      || (/^(?:calc|min|max|clamp)\(/.test(tok) && /\d(?:e[+-]?\d+)?m?s(?![a-z0-9_-])/.test(tok))) {
      if (usedTime < 2) { usedTime += 1; continue; }
      continue;
    }
    if (/^(?:cubic-bezier|steps|linear)\(/.test(tok)) {
      usedEasing = true;
      continue;
    }
    if (ANIM_EASING_KEYWORDS.has(tok) && !usedEasing) {
      usedEasing = true;
      continue;
    }
    if ((rawStartsNumeric && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/.test(tok))
      || (/^(?:calc|min|max|clamp)\(/.test(tok) && !/[a-z%]/.test(tok.slice(tok.indexOf('(') + 1)))) {
      usedCount = true;
      continue;
    }
    if (tok === 'infinite' && !usedCount) {
      usedCount = true;
      continue;
    }
    if (ANIM_DIR_KEYWORDS.has(tok) && !usedDir) {
      usedDir = true;
      continue;
    }
    if (ANIM_FILL_KEYWORDS.has(tok) && !usedFill) {
      usedFill = true;
      continue;
    }
    if (tok === 'none') return null;
    if (ANIM_PLAY_KEYWORDS.has(tok) && !usedPlay) {
      usedPlay = true;
      continue;
    }
    if (ANIM_COMP_KEYWORDS.has(tok) && !usedComp) {
      usedComp = true;
      continue;
    }
    if (/^(?:scroll|view)\(/.test(tok)) {
      usedTimeline = true;
      continue;
    }
    if (tok === 'auto') {
      if (usedTime === 0) { usedTime = 1; continue; }
      if (!usedTimeline) { usedTimeline = true; continue; }
    }
    const name = cssAnimationName(rawTok);
    if (name !== null) return name;
  }
  return null;
}

function cssAnimationDeclarationNames(decl) {
  const colon = decl.indexOf(':');
  if (colon < 0) return [];
  const prop = toAsciiLower(unescapeCssSimple(trimCssWs(decl.slice(0, colon))));
  const isNameOnly = prop === 'animation-name' || prop === '-webkit-animation-name';
  if (!isNameOnly && prop !== 'animation' && prop !== '-webkit-animation') return [];
  let value = decl.slice(colon + 1);
  for (const bang of cssTopLevelDelimiters(value, '!')) {
    if (/^\s*important\s*$/i.test(unescapeCssSimple(value.slice(bang + 1)))) {
      value = value.slice(0, bang);
      break;
    }
  }
  if (/\b(?:var|env)\s*\(/i.test(unescapeCssSimple(stripCssQuotedStrings(value)))) return [null];
  return splitMediaQueryList(value).map(isNameOnly ? cssAnimationName : singleAnimationName).filter(name => name !== null);
}

function scanCssStyleBlocksLinear(css, onRule, onLooseDecls) {
  let segStart = 0;
  let quote = '';
  const preludeStack = [];
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '\\') { i += 1; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '{') {
      if (preludeStack.length > 0) {
        const parent = preludeStack[preludeStack.length - 1];
        if (!parent.hasChildBlock) {
          parent.hasChildBlock = true;
          const lead = css.slice(parent.bodyStart, i);
          const lastSemi = lead.lastIndexOf(';');
          if (lastSemi >= 0 && onLooseDecls(lead.slice(0, lastSemi + 1), trimCssWs(parent.prelude)) === false) return false;
        } else if (segStart < i) {
          const mid = css.slice(segStart, i);
          const lastSemi = mid.lastIndexOf(';');
          if (lastSemi >= 0 && onLooseDecls(mid.slice(0, lastSemi + 1), trimCssWs(parent.prelude)) === false) return false;
        }
      }
      preludeStack.push({ prelude: css.slice(segStart, i), bodyStart: i + 1, hasChildBlock: false });
      segStart = i + 1;
    } else if (ch === '}') {
      if (preludeStack.length > 0) {
        const top = preludeStack.pop();
        const trimmedPrelude = trimCssWs(top.prelude);
        if (!top.hasChildBlock && !trimmedPrelude.startsWith('@')) {
          if (onRule(trimmedPrelude, css.slice(top.bodyStart, i)) === false) return false;
        } else {
          const tail = css.slice(top.hasChildBlock ? segStart : top.bodyStart, i);
          if (tail && trimCssWs(tail) && onLooseDecls(tail, trimmedPrelude) === false) return false;
        }
      } else {
        const tail = css.slice(segStart, i);
        if (tail && trimCssWs(tail) && onLooseDecls(tail, '') === false) return false;
      }
      segStart = i + 1;
    } else if (ch === ';' && preludeStack.length > 0 && preludeStack[preludeStack.length - 1].hasChildBlock) {
      const top = preludeStack[preludeStack.length - 1];
      if (onLooseDecls(css.slice(segStart, i), trimCssWs(top.prelude)) === false) return false;
      segStart = i + 1;
    }
  }
  const trailing = css.slice(segStart);
  if (trailing && trimCssWs(trailing)) {
    const outerPrelude = preludeStack.length > 0 ? trimCssWs(preludeStack[preludeStack.length - 1].prelude) : '';
    if (onLooseDecls(trailing, outerPrelude) === false) return false;
  }
  return true;
}

const ANIMATION_GROUP_RULES = new Set(['media', 'supports', 'layer', 'container', 'scope', 'starting-style', 'document', '-moz-document']);
const CSS_ANIMATION_AT_RULE_RE = new RegExp(`^@((?:${CSS_ANIMATION_IDENT_CHAR})+)`, 'i');

function cssAnimationAtRule(prelude) {
  const match = CSS_ANIMATION_AT_RULE_RE.exec(prelude);
  if (!match) return ['', prelude];
  return [toAsciiLower(unescapeCssSimple(match[1])), trimCssWs(prelude.slice(match[0].length))];
}

// Only fold declarations supported by every reader target. Other features can
// vary by browser and must keep their animations eligible for the SVG budget.
function supportsConditionTruth(condition, depth = 0) {
  if (depth > 32 || condition.includes('\\')) return KV_M;
  if (/^not[ \t\n\f\r]/i.test(condition)) {
    const operand = trimCssWs(condition.slice(3));
    if (!operand || readBalancedParenSpan(operand, 0) !== operand.length - 1) return KV_M;
    return kleeneNot(supportsConditionTruth(operand, depth + 1));
  }
  const parts = splitMediaConditionTerms(condition);
  if (!parts) return KV_M;
  const disjunction = parts.opKind === 'or';
  let result = disjunction ? KV_F : KV_T;
  for (const term of parts.terms) {
    const inner = trimCssWs(term);
    const supportedDisplay = /^display[ \t\n\f\r]*:[ \t\n\f\r]*(?:block|inline|inline-block|none|flex|inline-flex|grid|inline-grid|table|list-item)$/i.test(inner);
    const truth = supportedDisplay ? KV_T : supportsConditionTruth(inner, depth + 1);
    result = disjunction ? kleeneOr(result, truth) : kleeneAnd(result, truth);
  }
  return result;
}

function scanCssAnimations(rawCss, { onDeclaration, keyframes }, inline = false) {
  if (!rawCss || (!rawCss.includes('\\') && !/(?:animation|@(?:-webkit-)?keyframes|@import)/i.test(rawCss))) return false;
  // Comments can separate declaration tokens, but do not add a descendant combinator.
  const css = stripCssComments(rawCss.replace(/\r\n?/g, '\n').replaceAll('\x00', '\ufffd'), '\x00');
  const selectors = [];
  const blocks = [];
  let start = 0;
  let skippedBlocks = 0;
  let customDeclaration = false;
  const onStatement = (text, mayImport) => {
    if (customDeclaration) return false;
    text = text.replaceAll('\x00', ' ');
    if (!inline && selectors.length === 0) {
      return mayImport && blocks.length === 0 && cssAnimationAtRule(trimCssWs(text))[0] === 'import';
    }
    const names = cssAnimationDeclarationNames(text);
    return names.length > 0 && onDeclaration(names, selectors);
  };
  for (const end of cssTopLevelDelimiters(css, '{};')) {
    const delimiter = css[end];
    if (skippedBlocks > 0) {
      if (delimiter === '{') skippedBlocks += 1;
      if (delimiter === '}') skippedBlocks -= 1;
    } else if (delimiter === '{') {
      const rawPrelude = css.slice(start, end);
      const prelude = trimCssWs(rawPrelude.replaceAll('\x00', ' '));
      const [atRule, condition] = cssAnimationAtRule(prelude);
      const declarationProp = (inline || selectors.length > 0) ? prelude.slice(0, prelude.indexOf(':') + 1) : '';
      if (customDeclaration || toAsciiLower(unescapeCssSimple(declarationProp)).startsWith('--')) {
        // Custom property values can contain blocks and continue after them.
        customDeclaration = true;
        skippedBlocks = 1;
      } else if (inline) {
        skippedBlocks = 1;
      } else if (atRule === 'keyframes' || atRule === '-webkit-keyframes') {
        const name = cssAnimationName(condition);
        if (selectors.length === 0 && name !== null) keyframes.add(name);
        skippedBlocks = 1;
      } else if (ANIMATION_GROUP_RULES.has(atRule)
        && (atRule !== 'media' || !isMediaListNeverMatching(condition, true))
        && (atRule !== 'supports' || supportsConditionTruth(condition) !== KV_F)) {
        blocks.push(false);
      } else if (!prelude || prelude.startsWith('@')) {
        skippedBlocks = 1;
      } else {
        blocks.push(true);
        selectors.push(trimCssWs(rawPrelude.replaceAll('\x00', '')));
      }
    } else {
      if (onStatement(css.slice(start, end), delimiter === ';')) return true;
      if (delimiter === '}' && blocks.pop()) selectors.pop();
      customDeclaration = false;
    }
    start = end + 1;
  }
  return skippedBlocks === 0 && onStatement(css.slice(start), true);
}

function isKnownPackagedHelperScript(script) {
  const normHash = hash((script.text || '').replace(/\r\n?/g, '\n'));
  return normHash === EXPLAINER_PACKAGED_READER_SHA256 || normHash === UPDATE_NOTICE_SCRIPT_SHA256;
}

function collectUnsafeHostStyleRules(view) {
  const byScope = new Map();
  const viewScripts = [
    ...new Set([
      ...(view.parsedScripts || []),
      ...(view.scripts || []),
      ...(view.shadowScripts || []),
    ]),
  ];
  const allViewElements = view.parsedElements
    ? [...new Set([...view.parsedElements, ...view.elements, ...view.shadowElements])]
    : [...view.elements, ...view.shadowElements];
  const hasExternalScript = allViewElements.some(e => e.tag === 'script' && isExternalScriptAttrs(e.ns, e.attrs));
  const hasExtraScripts = hasExternalScript
    || viewScripts.filter(isExecutableInlineJsScript).some(s => !isKnownPackagedHelperScript(s));
  const styleSet = resolveStyleSheetSetState(view);
  const ensureScope = scope => {
    let bucket = byScope.get(scope);
    if (!bucket) {
      bucket = { quirksMode: view.quirksMode, preRules: [], inlineRules: [], beforeRules: [], afterRules: [] };
      byScope.set(scope, bucket);
    }
    return bucket;
  };
  const pushWildcards = bucket => {
    bucket.preRules.push('*', ':host', '::slotted');
    bucket.inlineRules.push('*', ':host', '::slotted');
    bucket.beforeRules.push('*', ':host', '::slotted');
    bucket.afterRules.push('*', ':host', '::slotted');
  };
  const extraStyleEntries = [];
  for (const e of [...view.elements, ...view.shadowElements]) {
    if (e.ns === 'html' && e.tag === 'link' && hasRelToken(e.attrs.rel, 'stylesheet')) {
      if (isStylesheetLinkInactive(e, hasExtraScripts, styleSet)) continue;
      const decoded = decodeDataTextCssHref(e.attrs.href);
      if (decoded.kind === 'inactive') continue;
      if (decoded.kind === 'css') {
        extraStyleEntries.push({ shadowRoot: e.shadowRoot ?? null, ns: 'html', attrs: {}, cssText: decoded.cssText });
        continue;
      }
      pushWildcards(ensureScope(e.shadowRoot ?? null));
    }
  }
  for (const entry of [...(view.styleEntries || []), ...extraStyleEntries]) {
    if (isStyleEntryInactive(entry, hasExtraScripts, styleSet)) continue;
    const rawCss = entry.cssText;
    if (!rawCss.includes('\\') && !/(?:@import|white-space|display|content|list-style)/i.test(rawCss)) continue;
    const bucket = ensureScope(entry.shadowRoot ?? null);
    const stripped = stripInactiveAtMediaBlocks(stripCssComments(rawCss));
    const checkText = stripped.includes('\\') ? unescapeCssSimple(stripped) : stripped;
    if (/@import(?![a-z0-9_-])/i.test(stripCssQuotedStrings(checkText))) {
      pushWildcards(bucket);
      continue;
    }
    if (!/(?:white-space|display|content|list-style)/i.test(checkText)) continue;
    const pushBoundedSel = (list, sel) => {
      if (list.length < 512) {
        list.push(sel);
      } else {
        if (!list.includes('*')) list.push('*');
        if (/:host\b/i.test(unescapeCssSimple(sel)) && !list.includes(':host')) list.push(':host');
        if (/::slotted\b/i.test(unescapeCssSimple(sel)) && !list.includes('::slotted')) list.push('::slotted');
      }
    };
    scanCssStyleBlocksLinear(
      stripped,
      (selText, bodyText) => {
        const { hasPreWs, hasInlineDisp, hasContent } = analyzeStyleDeclFlags(unescapeCssSimple(bodyText));
        if (!hasPreWs && !hasInlineDisp && !hasContent) return true;
        for (const raw of splitCssSelectorList(selText)) {
          const sel = trimCssWs(raw);
          if (!sel) continue;
          if (hasPreWs) pushBoundedSel(bucket.preRules, sel);
          if (hasInlineDisp) pushBoundedSel(bucket.inlineRules, sel);
          if (hasContent) {
            const decoded = unescapeCssSimple(sel);
            const hasBefore = /::?before(?![a-z0-9_-])/i.test(decoded);
            const hasAfter = /::?after(?![a-z0-9_-])/i.test(decoded);
            if (hasBefore || !hasAfter) pushBoundedSel(bucket.beforeRules, sel);
            if (hasAfter || !hasBefore) pushBoundedSel(bucket.afterRules, sel);
          }
        }
        return true;
      },
      (looseDecls, ctxPrelude) => {
        const looseFlags = analyzeStyleDeclFlags(unescapeCssSimple(looseDecls));
        if (!looseFlags.hasPreWs && !looseFlags.hasInlineDisp && !looseFlags.hasContent) return true;
        const hint = unescapeCssSimple(`${ctxPrelude} ${looseDecls}`);
        const pushLeftover = list => {
          if (!list.includes('*')) list.push('*');
          if (/:host\b/i.test(hint) && !list.includes(':host')) list.push(':host');
          if (/::slotted\b/i.test(hint) && !list.includes('::slotted')) list.push('::slotted');
        };
        if (looseFlags.hasPreWs) pushLeftover(bucket.preRules);
        if (looseFlags.hasInlineDisp) pushLeftover(bucket.inlineRules);
        if (looseFlags.hasContent) {
          const loBefore = /::?before(?![a-z0-9_-])/i.test(hint);
          const loAfter = /::?after(?![a-z0-9_-])/i.test(hint);
          if (loBefore || !loAfter) pushLeftover(bucket.beforeRules);
          if (loAfter || !loBefore) pushLeftover(bucket.afterRules);
        }
        return true;
      },
    );
  }
  return byScope;
}

function nodeMatchesScopedUnsafeRule(node, parentMap, rulesByScope, kind) {
  const ownBucket = rulesByScope.get(node.shadowRoot ?? null);
  if (ownBucket?.[kind].length && selectorsCouldMatchHost(ownBucket[kind], node, parentMap, ownBucket.quirksMode)) return true;
  if (node.attachedShadow) {
    const hostSrBucket = rulesByScope.get(node.attachedShadow);
    if (hostSrBucket?.[kind].some(sel => /:host\b|&/i.test(unescapeCssSimple(sel)))) return true;
  }
  const parentNode = parentMap.get(node) || null;
  if (parentNode?.attachedShadow) {
    const slotSrBucket = rulesByScope.get(parentNode.attachedShadow);
    if (slotSrBucket?.[kind].some(sel => /::slotted\b|&/i.test(unescapeCssSimple(sel)))) return true;
  }
  return false;
}

function buildViewParentMap(view) {
  const parentMap = new WeakMap();
  const stack = [];
  for (let i = view.topNodes.length - 1; i >= 0; i -= 1) stack.push(view.topNodes[i]);
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur.attachedShadow) {
      for (let i = cur.attachedShadow.children.length - 1; i >= 0; i -= 1) {
        stack.push(cur.attachedShadow.children[i]);
      }
    }
    for (let i = cur.children.length - 1; i >= 0; i -= 1) {
      parentMap.set(cur.children[i], cur);
      stack.push(cur.children[i]);
    }
  }
  return parentMap;
}

function getHostBlockWsPolicy(sr, parentMap, rulesByScope) {
  if (sr.hostNode.element.ns !== 'html' || !BLOCK_WS_TRIM_TAGS.has(sr.hostNode.element.tag)) {
    return { collapse: false, trimStart: false, trimEnd: false };
  }
  if (sr.hostNode.element.attrs.style) {
    const ownFlags = analyzeStyleDeclFlags(sr.hostNode.element.attrs.style);
    if (ownFlags.hasInlineDisp || ownFlags.hasContent) {
      return { collapse: false, trimStart: false, trimEnd: false };
    }
  }
  if (nodeMatchesScopedUnsafeRule(sr.hostNode, parentMap, rulesByScope, 'inlineRules')) {
    return { collapse: false, trimStart: false, trimEnd: false };
  }
  for (let cur = sr.hostNode; cur; cur = parentMap.get(cur) || cur.shadowRoot?.hostNode || null) {
    if (cur.element.ns !== 'html' || PRE_LIKE_TAGS.has(cur.element.tag)) {
      return { collapse: false, trimStart: false, trimEnd: false };
    }
    if (cur.element.attrs.style && analyzeStyleDeclFlags(cur.element.attrs.style).hasPreWs) {
      return { collapse: false, trimStart: false, trimEnd: false };
    }
    if (nodeMatchesScopedUnsafeRule(cur, parentMap, rulesByScope, 'preRules')) {
      return { collapse: false, trimStart: false, trimEnd: false };
    }
  }
  const trimStart = !nodeMatchesScopedUnsafeRule(sr.hostNode, parentMap, rulesByScope, 'beforeRules');
  const trimEnd = !nodeMatchesScopedUnsafeRule(sr.hostNode, parentMap, rulesByScope, 'afterRules');
  return { collapse: true, trimStart, trimEnd };
}

function normBlockWs(s, atStart, atEnd) {
  let r = s.replace(/[ \t\n\f\r]+/g, ' ');
  if (atStart) r = r.replace(/^ /, '');
  if (atEnd) r = r.replace(/ $/, '');
  return r;
}

const isNonExportedScriptNode = ({ element: { ns, tag } }) => tag === 'script' || (ns === 'html' && tag === 'noscript');

function analyzeShadowSlots(view, { checkOpenShadowEquivalence = false, skipNodePred = null } = {}) {
  const assignedNodes = new Map();
  const assignedHasText = new Set();
  const unexportableClosedHosts = [];
  const unexportableTextOnlyClosedHosts = [];
  const unexportableOpenHosts = [];
  const needEquiv = view.shadowRoots.some(sr => !sr.open || checkOpenShadowEquivalence);
  const parentMap = needEquiv ? buildViewParentMap(view) : null;
  const unsafeRules = needEquiv ? collectUnsafeHostStyleRules(view) : null;

  for (const sr of view.shadowRoots) {
    const firstSlotByName = new Map();
    const slotStack = [];
    for (let i = sr.children.length - 1; i >= 0; i -= 1) slotStack.push([sr.children[i], null]);
    while (slotStack.length > 0) {
      const [node, parentNode] = slotStack.pop();
      if (skipNodePred?.(node, parentNode)) continue;
      if (node.element.ns === 'html' && node.element.tag === 'slot') {
        assignedNodes.set(node, []);
        const slotName = node.element.attrs.name ?? '';
        if (!firstSlotByName.has(slotName)) firstSlotByName.set(slotName, node);
      }
      for (let i = node.children.length - 1; i >= 0; i -= 1) slotStack.push([node.children[i], node]);
    }
    if (!sr.manual) {
      for (const child of sr.hostNode.children) {
        if (skipNodePred?.(child, sr.hostNode)) continue;
        const targetSlot = firstSlotByName.get(child.element.attrs.slot ?? '');
        if (targetSlot) assignedNodes.get(targetSlot).push(child);
      }
      if (sr.hostNode.hasTextChild) {
        const defaultSlot = firstSlotByName.get('');
        if (defaultSlot) assignedHasText.add(defaultSlot);
      }
    }
    if (!sr.open || checkOpenShadowEquivalence) {
      const hostContent = sr.hostNode.contentNodes ?? sr.hostNode.children;
      const srContent = sr.contentNodes ?? sr.children;
      const shouldIgnoreShadowItem = (n, p) => (n.element.ns === 'html' && n.element.tag === 'template')
        || (sr.open && isNonExportedScriptNode(n))
        || Boolean(skipNodePred?.(n, p));
      const assignedSeq = new Map();
      for (const slotNode of firstSlotByName.values()) assignedSeq.set(slotNode, []);
      if (!sr.manual) {
        for (const item of hostContent) {
          if (item.nodeType === 'comment') continue;
          if (item.nodeType === 'text') {
            const val = item.value ?? item.raw;
            if (!val) continue;
            const defaultSlot = firstSlotByName.get('');
            if (defaultSlot) {
              const seq = assignedSeq.get(defaultSlot);
              const prev = seq.at(-1);
              if (prev?.nodeType === 'text') prev.value += val;
              else seq.push({ nodeType: 'text', value: val });
            }
          } else if (!shouldIgnoreShadowItem(item, sr.hostNode)) {
            const targetSlot = firstSlotByName.get(item.element.attrs.slot ?? '');
            if (targetSlot) assignedSeq.get(targetSlot).push(item);
          }
        }
      }
      const wsPolicy = getHostBlockWsPolicy(sr, parentMap, unsafeRules);
      let exportMatches = true;
      let structuralMismatch = false;
      let textMismatchOnly = false;
      let sawRenderedItem = false;
      let hostIdx = 0;
      let pendingText = '';
      const isIgnoredHostItem = h => h.nodeType === 'comment'
        || (h.nodeType === 'text' && !(h.value ?? h.raw))
        || (h.nodeType === 'element' && shouldIgnoreShadowItem(h, sr.hostNode));
      const readNextHostText = () => {
        let acc = '';
        while (hostIdx < hostContent.length) {
          const h = hostContent[hostIdx];
          if (h.nodeType === 'comment' || (h.nodeType === 'element' && shouldIgnoreShadowItem(h, sr.hostNode))) {
            hostIdx += 1;
            continue;
          }
          if (h.nodeType === 'text') { acc += h.value ?? h.raw; hostIdx += 1; continue; }
          break;
        }
        return acc;
      };
      const readNextHostElement = () => {
        while (hostIdx < hostContent.length && isIgnoredHostItem(hostContent[hostIdx])) {
          hostIdx += 1;
        }
        if (hostIdx >= hostContent.length || hostContent[hostIdx].nodeType !== 'element') return null;
        const el = hostContent[hostIdx];
        hostIdx += 1;
        return el;
      };
      const flushPendingText = isFinal => {
        const hostText = readNextHostText();
        const trimLead = !sawRenderedItem && wsPolicy.trimStart;
        const trimTrail = isFinal && wsPolicy.trimEnd;
        const lhs = wsPolicy.collapse ? normBlockWs(hostText, trimLead, trimTrail) : hostText;
        const rhs = wsPolicy.collapse ? normBlockWs(pendingText, trimLead, trimTrail) : pendingText;
        if (lhs !== rhs) {
          textMismatchOnly = true;
          return false;
        }
        if (rhs.length > 0) sawRenderedItem = true;
        pendingText = '';
        return true;
      };
      const renderStack = [];
      for (let i = srContent.length - 1; i >= 0; i -= 1) renderStack.push([srContent[i], null]);
      while (renderStack.length > 0) {
        const [cur, curParent] = renderStack.pop();
        if (cur.nodeType === 'comment') continue;
        if (cur.nodeType === 'text') {
          pendingText += cur.value ?? cur.raw;
          continue;
        }
        if (shouldIgnoreShadowItem(cur, curParent)) continue;
        if (cur.element.ns !== 'html' || cur.element.tag !== 'slot'
          || !Object.keys(cur.element.attrs).every(key => key === 'name')) {
          structuralMismatch = true;
          exportMatches = false;
          break;
        }
        const seq = assignedSeq.get(cur) ?? [];
        if ((assignedNodes.get(cur)?.length ?? 0) > 0 || assignedHasText.has(cur)) {
          for (let i = 0; i < seq.length; i += 1) {
            const entry = seq[i];
            if (entry.nodeType === 'text') {
              pendingText += entry.value;
            } else if (!flushPendingText(false)) {
              exportMatches = false;
              break;
            } else if (readNextHostElement() !== entry) {
              structuralMismatch = true;
              exportMatches = false;
              break;
            } else {
              sawRenderedItem = true;
            }
          }
          if (!exportMatches) break;
        } else {
          const fallback = cur.contentNodes ?? cur.children;
          for (let i = fallback.length - 1; i >= 0; i -= 1) renderStack.push([fallback[i], cur]);
        }
      }
      if (exportMatches) {
        if (!flushPendingText(true)) {
          exportMatches = false;
        } else if (readNextHostElement() !== null || hostIdx !== hostContent.length) {
          structuralMismatch = true;
          exportMatches = false;
        }
      }
      if (!exportMatches) {
        if (!sr.open) {
          if (!structuralMismatch && textMismatchOnly) unexportableTextOnlyClosedHosts.push(sr);
          else unexportableClosedHosts.push(sr);
        } else {
          unexportableOpenHosts.push(sr);
        }
      }
    }
  }
  return { assignedNodes, assignedHasText, unexportableClosedHosts, unexportableTextOnlyClosedHosts, unexportableOpenHosts };
}

function toAsciiLower(value) {
  return String(value ?? '').replace(/[A-Z]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 32));
}

const EXPORT_OMIT_CONTRACT = {
  tags: new Set(EXPLAINER_EXPORT_OMIT.tags),
  ids: new Set(EXPLAINER_EXPORT_OMIT.ids),
  idsLower: new Set(EXPLAINER_EXPORT_OMIT.ids.map(toAsciiLower)),
  classes: new Set(EXPLAINER_EXPORT_OMIT.classes),
  classesLower: new Set(EXPLAINER_EXPORT_OMIT.classes.map(toAsciiLower)),
  attrs: new Set(EXPLAINER_EXPORT_OMIT.attrs),
};

const JS_MIME_ESSENCES = new Set([
  'application/ecmascript', 'application/javascript', 'application/x-ecmascript', 'application/x-javascript',
  'text/ecmascript', 'text/javascript', 'text/javascript1.0', 'text/javascript1.1', 'text/javascript1.2',
  'text/javascript1.3', 'text/javascript1.4', 'text/javascript1.5', 'text/jscript', 'text/livescript',
  'text/x-ecmascript', 'text/x-javascript',
]);

function isExecutableInlineJsScript(script) {
  if (script.ns !== 'html' && script.ns !== 'svg') return false;
  if (isExternalScriptAttrs(script.ns, script.attrs)) return false;
  let typeBlock;
  if (Object.hasOwn(script.attrs, 'type')) {
    typeBlock = script.attrs.type === '' ? 'text/javascript' : script.attrs.type;
  } else if (Object.hasOwn(script.attrs, 'language') && script.attrs.language !== '') {
    typeBlock = `text/${script.attrs.language}`;
  } else {
    typeBlock = 'text/javascript';
  }
  const lowerRaw = toAsciiLower(typeBlock);
  if (lowerRaw === 'module') return true;
  if (script.ns === 'html' && Object.hasOwn(script.attrs, 'nomodule')) return false;
  return JS_MIME_ESSENCES.has(trimCssWs(lowerRaw));
}

const READER_ASSIGN_RE = /\bArchifyExplainer\s*(?:=(?!=)|\.\s*pageImage\s*=(?!=)|\[\s*['"`]pageImage['"`]\s*\]\s*=(?!=))|\[\s*['"`]ArchifyExplainer['"`]\s*\]\s*=(?!=)|(?:Object\.(?:assign|definePropert(?:y|ies))|Reflect\.(?:set|defineProperty))\s*\([\s\S]{0,160}?ArchifyExplainer/;
const JS_REGEX_PRECEDING_KW_RE = /^(?:return|throw|case|delete|void|typeof|yield|await|in|instanceof|new|else|do)$/;
const JS_COMPOUND_PUNCTUATOR_RE = />>>=|===|!==|>>>|<<=|>>=|\*\*=|&&=|\|\|=|\?\?=|\.\.\.|=>|==|!=|<=|>=|<<|>>|\*\*|&&|\|\||\?\?|\?\.|[-+*/%&|^]=/y;
const JS_LINE_BREAK_RE = /[\n\r\u2028\u2029]/;
const JS_OPTIONAL_LINE_BREAK_AFTER = new Set(['{', '[', '(', ',', ';', '=>']);

function unescapeSimpleJsString(raw) {
  if (!raw.includes('\\')) return raw;
  return raw.replace(/\\(?:x([0-9a-fA-F]{2})|u\{([0-9a-fA-F]{1,6})\}|u([0-9a-fA-F]{4})|([\s\S]))/g, (_, hex, cpHex, uHex, ch) => {
    if (hex) return String.fromCharCode(parseInt(hex, 16));
    if (cpHex) {
      const cp = parseInt(cpHex, 16);
      return cp <= 0x10ffff ? String.fromCodePoint(cp) : '\ufffd';
    }
    if (uHex) return String.fromCharCode(parseInt(uHex, 16));
    if (ch === '\n' || ch === '\r') return '';
    return ch;
  });
}

function scanJsForReaderCheck(src, formattingOnly = false) {
  let out = '';
  let i = 0;
  const n = src.length;
  let canStartRegex = true;
  const tplBraceStack = [];
  const tokens = formattingOnly ? [] : null;
  const recordLineBreak = () => {
    const previous = tokens[tokens.length - 1];
    if (previous && previous !== '\n' && !JS_OPTIONAL_LINE_BREAK_AFTER.has(previous)) tokens.push('\n');
  };
  let braceDepth = 0;
  while (i < n) {
    const start = i;
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v'
      || (formattingOnly && JS_LINE_BREAK_RE.test(ch))) {
      if (formattingOnly && JS_LINE_BREAK_RE.test(ch)) recordLineBreak();
      out += ch === '\r' ? '\n' : ch;
      i += 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < n && src[i] !== '\n' && src[i] !== '\r' && src[i] !== '\u2028' && src[i] !== '\u2029') i += 1;
      out += ' ';
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (formattingOnly && end === -1) return null;
      i = end === -1 ? n : end + 2;
      if (formattingOnly && JS_LINE_BREAK_RE.test(src.slice(start, i))) recordLineBreak();
      out += ' ';
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let lit = '';
      while (i < n) {
        const c = src[i];
        i += 1;
        if (c === quote) break;
        if (c === '\\' && i < n) {
          lit += c + src[i];
          i += 1;
        } else {
          lit += c;
        }
      }
      tokens?.push(src.slice(start, i));
      const unesc = lit.length <= 64 ? unescapeSimpleJsString(lit) : '';
      out += (unesc === 'ArchifyExplainer' || unesc === 'pageImage') ? `"${unesc}"` : '""';
      canStartRegex = false;
      continue;
    }
    if (ch === '`' || (ch === '}' && tplBraceStack.length > 0 && braceDepth === tplBraceStack[tplBraceStack.length - 1])) {
      const isStart = ch === '`';
      if (!isStart) tplBraceStack.pop();
      i += 1;
      let lit = '';
      let closedBacktick = false;
      while (i < n) {
        const c = src[i];
        if (c === '`') { i += 1; closedBacktick = true; break; }
        if (c === '$' && src[i + 1] === '{') {
          i += 2;
          tplBraceStack.push(braceDepth);
          break;
        }
        if (c === '\\' && i + 1 < n) { lit += c + src[i + 1]; i += 2; }
        else { lit += c; i += 1; }
      }
      tokens?.push(src.slice(start, i));
      if (isStart && closedBacktick) {
        const unesc = lit.length <= 64 ? unescapeSimpleJsString(lit) : '';
        out += (unesc === 'ArchifyExplainer' || unesc === 'pageImage') ? `"${unesc}"` : '""';
        canStartRegex = false;
      } else if (closedBacktick) {
        out += ';""';
        canStartRegex = false;
      } else {
        out += ';';
        canStartRegex = true;
      }
      continue;
    }
    if (ch === '/' && canStartRegex) {
      i += 1;
      let inClass = false;
      while (i < n) {
        const c = src[i];
        if (c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029') break;
        i += 1;
        if (c === '\\' && i < n) {
          if (src[i] !== '\n' && src[i] !== '\r' && src[i] !== '\u2028' && src[i] !== '\u2029') i += 1;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) break;
      }
      while (i < n && /[a-z]/i.test(src[i])) i += 1;
      tokens?.push(src.slice(start, i));
      out += ' 0 ';
      canStartRegex = false;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      i += 1;
      while (i < n && /[A-Za-z0-9_$]/.test(src[i])) i += 1;
      const word = src.slice(start, i);
      tokens?.push(word);
      const previous = formattingOnly
        ? (tokens[tokens.length - 2] === '\n' ? tokens[tokens.length - 3] : tokens[tokens.length - 2]) || ''
        : out.slice(Math.max(0, out.length - 8)).trimEnd();
      out += word;
      canStartRegex = !previous.endsWith('.') && JS_REGEX_PRECEDING_KW_RE.test(word);
      continue;
    }
    if (/[0-9]/.test(ch) || (formattingOnly && ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      while (i < n && /[0-9A-Za-z_.]/.test(src[i])) i += 1;
      tokens?.push(src.slice(start, i));
      out += '0';
      canStartRegex = false;
      continue;
    }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}' && braceDepth > 0) braceDepth -= 1;
    out += ch;
    if (ch === ')' || ch === ']') {
      canStartRegex = false;
    } else if ((ch === '+' && src[i + 1] === '+') || (ch === '-' && src[i + 1] === '-')) {
      out += src[i + 1];
      i += 2;
      tokens?.push(src.slice(start, i));
      continue;
    } else {
      canStartRegex = true;
    }
    if (formattingOnly) {
      JS_COMPOUND_PUNCTUATOR_RE.lastIndex = i;
      const compound = JS_COMPOUND_PUNCTUATOR_RE.exec(src)?.[0];
      if (compound) {
        i += compound.length - 1;
        out += compound.slice(1);
      }
      tokens.push(src.slice(start, i + 1));
    }
    i += 1;
  }
  if (!tokens) return out;
  if (tokens[tokens.length - 1] === '\n') tokens.pop();
  return JSON.stringify(tokens);
}

function findFirstLightDescendant(rootNode, pred) {
  const stack = [];
  for (let i = rootNode.children.length - 1; i >= 0; i -= 1) stack.push(rootNode.children[i]);
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur.inLight) continue;
    if (pred(cur)) return cur;
    for (let i = cur.children.length - 1; i >= 0; i -= 1) stack.push(cur.children[i]);
  }
  return null;
}

function parseCspDirectiveMap(rawPolicy) {
  const directives = new Map();
  for (const rawDir of String(rawPolicy ?? '').split(';')) {
    const trimmed = trimCssWs(rawDir);
    if (!trimmed) continue;
    const parts = trimmed.split(/[ \t\n\f\r]+/).filter(Boolean);
    if (parts.length === 0) continue;
    const name = toAsciiLower(parts[0]);
    if (!directives.has(name)) directives.set(name, parts.slice(1));
  }
  return directives;
}

function cspSourceListAllowsUnnoncedInlineStyle(tokens) {
  if (!tokens) return true;
  let hasUnsafeInline = false;
  for (const tok of tokens) {
    const lower = toAsciiLower(tok);
    if (lower === "'unsafe-inline'") hasUnsafeInline = true;
    else if (/^'(?:nonce-|sha(?:256|384|512)-)/.test(lower)) return false;
  }
  return hasUnsafeInline;
}

function cspMetaAllowsPackagedReader(rawContent, readerScript, checkScriptExec) {
  const scriptNormText = (readerScript.text || '').replace(/\r\n?/g, '\n');
  const scriptNonce = readerScript.attrs.nonce || '';
  const digestCache = new Map();
  const getScriptB64 = alg => {
    let val = digestCache.get(alg);
    if (val === undefined) {
      val = createHash(alg).update(scriptNormText, 'utf8').digest('base64').replace(/=+$/, '');
      digestCache.set(alg, val);
    }
    return val;
  };
  for (const rawPolicy of String(rawContent ?? '').split(',')) {
    const directives = parseCspDirectiveMap(rawPolicy);
    if (directives.size === 0) continue;
    const ttTokens = directives.get('require-trusted-types-for');
    if (ttTokens?.some(tok => toAsciiLower(tok) === "'script'")) return false;
    if (checkScriptExec) {
      const scriptTokens = directives.get('script-src-elem') ?? directives.get('script-src') ?? directives.get('default-src') ?? null;
      if (scriptTokens) {
        let hasUnsafeInline = false;
        let hasNeutralizer = false;
        let matchedNonceOrHash = false;
        for (const tok of scriptTokens) {
          const lower = toAsciiLower(tok);
          if (lower === "'unsafe-inline'") {
            hasUnsafeInline = true;
            continue;
          }
          if (lower === "'strict-dynamic'") {
            hasNeutralizer = true;
            continue;
          }
          const nonceMatch = tok.match(/^'nonce-([A-Za-z0-9+/_=-]+)'$/i);
          if (nonceMatch) {
            hasNeutralizer = true;
            if (scriptNonce && nonceMatch[1] === scriptNonce) matchedNonceOrHash = true;
            continue;
          }
          const hashMatch = tok.match(/^'(sha256|sha384|sha512)-([A-Za-z0-9+/_=-]+)'$/i);
          if (hashMatch) {
            hasNeutralizer = true;
            const normTokHash = hashMatch[2].replaceAll('-', '+').replaceAll('_', '/').replace(/=+$/, '');
            if (normTokHash === getScriptB64(toAsciiLower(hashMatch[1]))) matchedNonceOrHash = true;
          }
        }
        if (!matchedNonceOrHash && (!hasUnsafeInline || hasNeutralizer)) return false;
      }
    }
    const imgTokens = directives.get('img-src') ?? directives.get('default-src') ?? null;
    if (imgTokens && !imgTokens.some(tok => toAsciiLower(tok) === 'data:')) return false;
    const styleElemTokens = directives.get('style-src-elem') ?? directives.get('style-src') ?? directives.get('default-src') ?? null;
    if (!cspSourceListAllowsUnnoncedInlineStyle(styleElemTokens)) return false;
    const styleAttrTokens = directives.get('style-src-attr') ?? directives.get('style-src') ?? directives.get('default-src') ?? null;
    if (!cspSourceListAllowsUnnoncedInlineStyle(styleAttrTokens)) return false;
  }
  return true;
}

const REQUIRED_READER_WORD_STRINGS = [
  'answer', 'style', 'copy', 'copied', 'walk', 'walkMessages', 'walkFlow',
  'prev', 'next', 'end', 'ask', 'askQuote', 'askPlaceholder', 'askCopy',
  'askCopied', 'askCancel', 'askPage', 'askFile', 'askWhere', 'askQuoteLabel',
  'askQuestion', 'askNote', 'askPatch',
];

function isPlainReaderWordString(v) {
  return typeof v === 'string' && v.length <= 512 && !/[<>"'&]/.test(v);
}

function deepEqualPlainJson(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, idx) => deepEqualPlainJson(item, b[idx]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && deepEqualPlainJson(a[k], b[k]));
  }
  return false;
}

function matchesKnownReaderWordsLocale(val, langAttr) {
  if (!isPlainObject(val)) return false;
  const { facts, ...rest } = val;
  if (facts !== undefined && (!isPlainObject(facts) || Object.keys(facts).length > 0)) return false;
  const expectedKey = String(langAttr || '').startsWith('zh') ? 'zh' : 'en';
  return deepEqualPlainJson(rest, EXPLAINER_READER_WORDS[expectedKey]);
}

function isSafeReaderWordsObject(val) {
  if (!isPlainObject(val) || !isPlainObject(val.styles)) return false;
  if (!Array.isArray(val.askChips) || val.askChips.length === 0 || !val.askChips.every(isPlainReaderWordString)) {
    return false;
  }
  for (const key of REQUIRED_READER_WORD_STRINGS) {
    if (!isPlainReaderWordString(val[key])) return false;
  }
  for (const v of Object.values(val.styles)) {
    if (!isPlainReaderWordString(v)) return false;
  }
  for (const [k, v] of Object.entries(val)) {
    if (k === 'styles' || k === 'askChips') continue;
    if (Array.isArray(v)) {
      if (!v.every(isPlainReaderWordString)) return false;
    } else if (isPlainObject(v)) {
      if (!Object.values(v).every(isPlainReaderWordString)) return false;
    } else if (!isPlainReaderWordString(v)) {
      return false;
    }
  }
  return true;
}

const parsedScriptJsonCache = new WeakMap();

function parseScriptJsonCached(scriptObj) {
  if (!scriptObj || typeof scriptObj.text !== 'string') return { ok: false, value: null };
  let entry = parsedScriptJsonCache.get(scriptObj);
  if (!entry) {
    try {
      entry = { ok: true, value: JSON.parse(scriptObj.text) };
    } catch {
      entry = { ok: false, value: null };
    }
    parsedScriptJsonCache.set(scriptObj, entry);
  }
  return entry;
}

function canInitializePackagedReader(view, readerScript, liveScripts) {
  if (!view || !liveScripts || !new Set(liveScripts).has(readerScript)) return false;
  const isModule = toAsciiLower(readerScript.attrs.type || '') === 'module';
  const rIdx = readerScript.index;
  if (!isModule && (typeof rIdx !== 'number' || rIdx < 0)) return false;
  const precedes = idx => isModule || (typeof idx === 'number' && idx >= 0 && idx < rIdx);
  const prepEl = view.ids.get('archify-explainer-prepared');
  const wordsEl = view.ids.get('explainer-reader-words');
  const dialogEl = view.ids.get('diagram-dialog');
  const toastEl = view.ids.get('toast');
  if (!prepEl || prepEl.tag !== 'script' || !precedes(prepEl.index)) return false;
  if (!wordsEl || wordsEl.tag !== 'script' || !precedes(wordsEl.index)) return false;
  if (!dialogEl || dialogEl.ns !== 'html' || dialogEl.tag !== 'dialog' || !precedes(dialogEl.index)) return false;
  if (!toastEl || toastEl.ns !== 'html' || !precedes(toastEl.index)) return false;
  const prepScript = liveScripts.find(s => s.index === prepEl.index && s.attrs.id === 'archify-explainer-prepared');
  const wordsScript = liveScripts.find(s => s.index === wordsEl.index && s.attrs.id === 'explainer-reader-words');
  if (!prepScript || !wordsScript) return false;
  const prepParsed = parseScriptJsonCached(prepScript);
  const wordsParsed = parseScriptJsonCached(wordsScript);
  if (!prepParsed.ok || !wordsParsed.ok) return false;
  const prepVal = prepParsed.value;
  const wordsVal = wordsParsed.value;
  if (!isPlainObject(prepVal) || !prepVal.preparedDiagrams || !isSafeReaderWordsObject(wordsVal)
    || !matchesKnownReaderWordsLocale(wordsVal, view.rootAttrs?.lang)) {
    return false;
  }
  const qm = Boolean(view.quirksMode);
  let hasHtmlBody = false;
  let firstShell = null;
  let firstBoard = null;
  let firstStyleMenu = null;
  let firstStyleToggle = null;
  let firstExportMenu = null;
  let firstExportToggle = null;
  let firstCloseDiagram = null;
  const stack = [];
  for (let i = view.topNodes.length - 1; i >= 0; i -= 1) stack.push([view.topNodes[i], null]);
  while (stack.length > 0) {
    const [cur, parentNode] = stack.pop();
    if (!cur.inLight) continue;
    const { ns, tag, attrs, index } = cur.element;
    if (!hasHtmlBody && ns === 'html' && tag === 'body') hasHtmlBody = true;
    if (ns === 'html' && tag === 'meta' && parentNode?.element.ns === 'html' && parentNode?.element.tag === 'head'
      && toAsciiLower(attrs['http-equiv'] || '') === 'content-security-policy' && Object.hasOwn(attrs, 'content')) {
      if (!cspMetaAllowsPackagedReader(attrs.content, readerScript, precedes(index))) return false;
    }
    const cls = attrs.class;
    if (!firstShell && hasClassToken(cls, 'shell', qm)) firstShell = cur;
    if (precedes(index)) {
      if (!firstBoard && hasClassToken(cls, 'board', qm)) firstBoard = cur;
      if (!firstStyleMenu && hasClassToken(cls, 'style-menu', qm)) firstStyleMenu = cur;
      if (!firstStyleToggle && Object.hasOwn(attrs, 'data-style-toggle')) firstStyleToggle = cur;
      if (!firstExportMenu && hasClassToken(cls, 'export-menu', qm)) firstExportMenu = cur;
      if (!firstExportToggle && Object.hasOwn(attrs, 'data-export-toggle')) firstExportToggle = cur;
      if (!firstCloseDiagram && Object.hasOwn(attrs, 'data-close-diagram')) firstCloseDiagram = cur;
    }
    for (let i = cur.children.length - 1; i >= 0; i -= 1) stack.push([cur.children[i], cur]);
  }
  if (!hasHtmlBody || !firstShell || !precedes(firstShell.element.index) || firstShell.element.ns !== 'html'
    || firstBoard?.element.ns !== 'html'
    || firstStyleMenu?.element.ns !== 'html'
    || firstStyleToggle?.element.ns !== 'html'
    || firstExportMenu?.element.ns !== 'html'
    || firstExportToggle?.element.ns !== 'html'
    || firstCloseDiagram?.element.ns !== 'html') {
    return false;
  }
  const styleHasPopup = findFirstLightDescendant(firstStyleMenu, n => Object.hasOwn(n.element.attrs, 'aria-haspopup') && precedes(n.element.index));
  const styleRoleMenu = findFirstLightDescendant(firstStyleMenu, n => n.element.attrs.role === 'menu' && precedes(n.element.index));
  const exportHasPopup = findFirstLightDescendant(firstExportMenu, n => Object.hasOwn(n.element.attrs, 'aria-haspopup') && precedes(n.element.index));
  const exportRoleMenu = findFirstLightDescendant(firstExportMenu, n => n.element.attrs.role === 'menu' && precedes(n.element.index));
  const styleLabel = findFirstLightDescendant(firstStyleToggle, n => Object.hasOwn(n.element.attrs, 'data-style-label') && precedes(n.element.index));
  const styleSwatch = findFirstLightDescendant(firstStyleToggle, n => hasClassToken(n.element.attrs.class, 'style-swatch', qm) && precedes(n.element.index));
  return styleHasPopup?.element.ns === 'html'
    && styleRoleMenu?.element.ns === 'html'
    && exportHasPopup === firstExportToggle
    && exportRoleMenu?.element.ns === 'html'
    && styleLabel?.element.ns === 'html'
    && styleSwatch?.element.ns === 'html';
}

const GLOBAL_OBJ_RE_SRC = '(?:window|self|globalThis|top|parent|frames|(?:document\\s*\\.\\s*)?defaultView)';
const GLOBAL_DYNAMIC_ACCESS_RE = new RegExp(
  `\\b${GLOBAL_OBJ_RE_SRC}\\s*(?:\\?\\.)?\\[|`
  + `(?:(?<![=!<>])=(?!=)|[:,(\\[\\?]|=>|\\breturn)\\s*${GLOBAL_OBJ_RE_SRC}\\b(?!\\s*(?:\\?\\.|\\.))|`
  + `\\bin\\s+${GLOBAL_OBJ_RE_SRC}\\b`,
);

function scriptMayTamperWithReader(code) {
  if (!code) return false;
  if (code.includes('"ArchifyExplainer"') || code.includes('"pageImage"')) return true;
  if (/\.\s*pageImage\s*=(?!=)/.test(code)) return true;
  if (/\bdelete\b[^;{}\n]*\b(?:ArchifyExplainer|pageImage)\b/.test(code)) return true;
  if (/\bfunction\s*\*?\s*pageImage\b|(?:[{,]\s*(?:async\s+)?(?:\*\s*)?|\b(?:get|set)\s+)pageImage\s*[:(]/.test(code)) return true;
  if (/\b(?:eval|Function)\s*\(|\bObject\s*\.\s*prototype\b|\b__proto__\b/.test(code)) return true;
  if (GLOBAL_DYNAMIC_ACCESS_RE.test(code)) return true;
  const withoutDirectRead = code.replace(
    /(?<!\bdelete\s+)(?:\b(?:window|self|globalThis)\s*(?:\?\.)?\.\s*)*\bArchifyExplainer\s*(?:\?\.)?\.\s*pageImage\b(?!\s*=(?!=))/g,
    '0',
  );
  return /\bArchifyExplainer\b/.test(withoutDirectRead) || /\bARCHIFY_EXPORT_CONTRACT\s*=(?!=)/.test(withoutDirectRead);
}

let packagedReaderFormatting;

function matchesPackagedReaderFormatting(text) {
  // Retain literal contents, token boundaries and line breaks that may change ASI.
  packagedReaderFormatting ??= scanJsForReaderCheck(EXPLAINER_PACKAGED_READER_JS, true);
  return scanJsForReaderCheck(text, true) === packagedReaderFormatting;
}

function endOfJsGroup(code, start, open, close) {
  let depth = 1;
  for (let i = start + 1; i < code.length; i += 1) {
    if (code[i] === open) depth += 1;
    if (code[i] === close && --depth === 0) return i + 1;
  }
  return -1;
}

function readerFunctionBody(code, declarationPattern) {
  const declaration = declarationPattern.exec(code);
  if (!declaration) return '';
  const firstParam = declaration.index + declaration[0].length;
  const paramsEnd = code[firstParam] === '(' ? endOfJsGroup(code, firstParam, '(', ')') : firstParam;
  if (paramsEnd < 0) return '';
  const bodyStart = /^(?:\s*(?:=>|[\w$]+\s*=>))?\s*\{/.exec(code.slice(paramsEnd));
  if (!bodyStart) return '';
  const openingBrace = paramsEnd + bodyStart[0].length - 1;
  const bodyEnd = endOfJsGroup(code, openingBrace, '{', '}');
  return bodyEnd < 0 ? '' : code.slice(openingBrace + 1, bodyEnd - 1);
}

function hasPageImageUseBudget(code) {
  const pageImage = readerFunctionBody(code, /\b(?:(?:async|function)\s+pageImage\b|pageImage\s*[:=]\s*(?:async\s*)?(?:function\b)?)\s*/);
  const throwsOnUseLimit = />=?\s*(?:maxUseDepth|maxExpandedUseNodes|maxTotalUseExpandedEls|maxTotalUseExpandedBytes)\b[^;{}]{0,128}\)\s*(?:\{\s*)?throw\s+new\s+Error\s*\(/;
  if (throwsOnUseLimit.test(pageImage)) return true;
  if (!/\bverifyExportUseBudget\s*\(/.test(pageImage)) return false;
  const preflight = readerFunctionBody(code, /\b(?:function\s+verifyExportUseBudget\b|verifyExportUseBudget\s*=\s*(?:function\b)?)\s*/);
  return throwsOnUseLimit.test(preflight);
}

function inspectEmbeddedReaderCapabilities(allScripts, primaryView = null, liveScripts = allScripts, hasExternalRuntime = false) {
  const executable = allScripts.filter(isExecutableInlineJsScript);
  const codeCache = new Map();
  const codeOf = script => {
    let stripped = codeCache.get(script);
    if (stripped === undefined) {
      stripped = scanJsForReaderCheck(script.text || '');
      codeCache.set(script, stripped);
    }
    return stripped;
  };
  const readerAssigners = executable.filter(script => {
    if (script.attrs.id === 'explainer-reader') return true;
    const normHash = hash((script.text || '').replace(/\r\n?/g, '\n'));
    if (normHash === EXPLAINER_PACKAGED_READER_SHA256) return true;
    if (normHash === UPDATE_NOTICE_SCRIPT_SHA256) return false;
    const code = codeOf(script);
    return /\bARCHIFY_EXPORT_CONTRACT\s*=(?!=)/.test(code) || READER_ASSIGN_RE.test(code);
  });
  const candidates = readerAssigners.length > 0
    ? readerAssigners
    : executable.filter(script => !isKnownPackagedHelperScript(script) && /\basync\s+function\s+pageImage\b/.test(codeOf(script)));
  if (candidates.length === 0) {
    return {
      hasEmbeddedPageImage: false,
      supportsShadowExport: false,
      scopesDirectBoardSpacer: false,
      checksSvgUseBudget: false,
      formattedPackagedReader: null,
    };
  }
  const candidateSet = new Set(candidates);
  const hasTamperingScript = executable.some(
    script => !candidateSet.has(script) && !isKnownPackagedHelperScript(script) && scriptMayTamperWithReader(codeOf(script)),
  );
  const normalizedCandidateText = (candidates[0].text || '').replace(/\r\n?/g, '\n');
  const exactPackagedReader = candidates.length === 1
    && hash(normalizedCandidateText) === EXPLAINER_PACKAGED_READER_SHA256;
  // A formatted reader can explain the lack of script-driven SVG expansion.
  // Shadow export still requires the verified packaged reader above.
  const formattedPackagedReader = !exactPackagedReader && candidates.length === 1
    && /^\s*const\s+ARCHIFY_EXPORT_CONTRACT\s*=/.test(codeOf(candidates[0]))
    && matchesPackagedReaderFormatting(normalizedCandidateText) ? candidates[0] : null;
  const isPackagedReader = exactPackagedReader || formattedPackagedReader !== null;
  const canInitialize = isPackagedReader && (!primaryView || canInitializePackagedReader(primaryView, candidates[0], liveScripts));
  const verifiedPackagedReader = exactPackagedReader && canInitialize && !hasExternalRuntime && !hasTamperingScript;
  let allScopeSpacer = verifiedPackagedReader;
  if (!verifiedPackagedReader && !hasExternalRuntime && !hasTamperingScript) {
    allScopeSpacer = candidates.every(script => {
      const text = script.text || '';
      return !text.includes('root.cloneNode(true)') && text.includes(':scope>.board-spacer') && /\bArchifyExplainer\b/.test(codeOf(script));
    });
  }
  return {
    hasEmbeddedPageImage: true,
    supportsShadowExport: verifiedPackagedReader,
    scopesDirectBoardSpacer: allScopeSpacer,
    checksSvgUseBudget: isPackagedReader ? canInitialize : candidates.some(script => hasPageImageUseBudget(codeOf(script))),
    formattedPackagedReader,
  };
}

function hasClassToken(rawClass, expected, quirksMode = false) {
  if (!rawClass) return false;
  for (const tok of rawClass.split(/[ \t\n\f\r]+/)) {
    if (!tok) continue;
    if ((quirksMode ? toAsciiLower(tok) : tok) === expected) return true;
  }
  return false;
}

function isOmittedLightExportControl(node, { quirksMode = false, rootNode = null } = {}) {
  if (!node.inLight || node === rootNode) return false;
  const { tag, attrs } = node.element;
  if (EXPORT_OMIT_CONTRACT.tags.has(tag)) return true;
  if (attrs.id) {
    const idSet = quirksMode ? EXPORT_OMIT_CONTRACT.idsLower : EXPORT_OMIT_CONTRACT.ids;
    if (idSet.has(quirksMode ? toAsciiLower(attrs.id) : attrs.id)) return true;
  }
  for (const attrName of EXPORT_OMIT_CONTRACT.attrs) {
    if (Object.hasOwn(attrs, attrName)) return true;
  }
  const cls = attrs.class;
  if (!cls) return false;
  const classSet = quirksMode ? EXPORT_OMIT_CONTRACT.classesLower : EXPORT_OMIT_CONTRACT.classes;
  for (const tok of cls.split(/[ \t\n\f\r]+/)) {
    if (!tok) continue;
    if (classSet.has(quirksMode ? toAsciiLower(tok) : tok)) return true;
  }
  return false;
}

function findFirstLightClassNode(topNodes, className, quirksMode = false) {
  const stack = [];
  for (let i = topNodes.length - 1; i >= 0; i -= 1) stack.push(topNodes[i]);
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur.inLight && hasClassToken(cur.element.attrs.class, className, quirksMode)) return cur;
    for (let i = cur.children.length - 1; i >= 0; i -= 1) stack.push(cur.children[i]);
  }
  return null;
}

function resolveImgCandidates(picState, ownUrls) {
  const unique = new Set();
  let hasCandidate = false;
  const addCandidate = url => {
    hasCandidate = true;
    if (unique.size < 2) unique.add(url);
  };
  if (picState?.urls) {
    for (const url of picState.urls) addCandidate(url);
  }
  if (!picState?.locked) {
    for (const url of ownUrls) addCandidate(url);
  }
  return { unique, hasCandidate };
}

function computePictureImgStates(pictureNode, skipSourcePred = null) {
  const seenSources = new Set();
  const seenExactByType = new Map();
  const activeClauses = [];
  let locked = false;
  const imgStates = new Map();
  const isClauseShadowed = (typeKey, clause) => {
    const wildcardSet = seenExactByType.get(UNCONDITIONAL_SOURCE_KEY);
    if (wildcardSet?.has(UNCONDITIONAL_SOURCE_KEY) || wildcardSet?.has(clause.key)) return true;
    if (typeKey !== UNCONDITIONAL_SOURCE_KEY) {
      const typedSet = seenExactByType.get(typeKey);
      if (typedSet?.has(UNCONDITIONAL_SOURCE_KEY) || typedSet?.has(clause.key)) return true;
    }
    const eligible = [];
    for (let i = 0; i < activeClauses.length; i += 1) {
      const earlier = activeClauses[i];
      if (earlier.typeKey === UNCONDITIONAL_SOURCE_KEY || earlier.typeKey === typeKey) {
        if (mediaClauseDominates(earlier.clause, clause)) return true;
        if (clause.structured && earlier.clause.structured && (earlier.clause.mediaTypes & clause.mediaTypes) !== 0) {
          eligible.push(earlier.clause);
        }
      }
    }
    if (eligible.length > 0 && mediaClausesCoverClause(eligible, clause)) return true;
    return false;
  };
  const recordClause = (typeKey, clause) => {
    let exactSet = seenExactByType.get(typeKey);
    if (!exactSet) {
      exactSet = new Set();
      seenExactByType.set(typeKey, exactSet);
    }
    if (!exactSet.has(clause.key)) {
      exactSet.add(clause.key);
      if (clause.structured && activeClauses.length < 64) {
        activeClauses.push({ typeKey, clause });
      }
    }
  };
  for (const child of pictureNode.children) {
    if (child.element.ns === 'html' && child.element.tag === 'source') {
      if (skipSourcePred?.(child)) continue;
      if (locked || !Object.hasOwn(child.element.attrs, 'srcset')) continue;
      const cond = describePictureSourceCondition(child.element.attrs);
      if (cond.reachability === 'never') continue;
      const validUrls = buildEffectiveSourceUrls(child.element.attrs.srcset, null);
      if (validUrls.length === 0) continue;
      if (cond.mediaClauses.every(clause => isClauseShadowed(cond.typeKey, clause))) continue;
      if (seenSources.size < 2) {
        for (const url of validUrls) {
          seenSources.add(url);
          if (seenSources.size >= 2) break;
        }
      }
      if (cond.reachability === 'always') {
        locked = true;
      } else {
        for (const clause of cond.mediaClauses) recordClause(cond.typeKey, clause);
        if (cond.typeKey === UNCONDITIONAL_SOURCE_KEY && isClauseShadowed(UNCONDITIONAL_SOURCE_KEY, UNCONDITIONAL_MEDIA_CLAUSE)) {
          locked = true;
        }
      }
    } else if (child.element.ns === 'html' && child.element.tag === 'img' && (seenSources.size > 0 || locked)) {
      imgStates.set(child, { urls: [...seenSources], locked });
    }
  }
  return imgStates;
}

// Bind each rendered image in the flat tree to its nearest active authored block,
// honoring browser DOM ancestry, shadow-root slotting, and fallback content.
function collectViewImages(
  view,
  imageBlocks,
  {
    skipNodePred = null,
    enforceShadowExport = false,
    supportsShadowExport = true,
    hasEmbeddedPageImage = false,
    checkOpenShadowEquivalence = false,
  } = {},
) {
  const slotInfo = analyzeShadowSlots(view, { checkOpenShadowEquivalence, skipNodePred });
  const byBlock = new Map();
  const allSrcs = new Set();
  const {
    assignedNodes,
    assignedHasText,
    unexportableClosedHosts,
    unexportableTextOnlyClosedHosts = [],
    unexportableOpenHosts = [],
  } = slotInfo;
  const unexportableClosedSet = enforceShadowExport ? new Set(unexportableClosedHosts) : null;
  const unexportableTextClosedSet = enforceShadowExport ? new Set(unexportableTextOnlyClosedHosts) : null;
  const unexportableLegacyOpenSet = enforceShadowExport && !supportsShadowExport
    ? new Set(unexportableOpenHosts)
    : null;
  const hostOwnerBySr = new Map();
  const unexportableClosedElements = [];

  const stack = [];
  for (let i = view.topNodes.length - 1; i >= 0; i -= 1) {
    stack.push([view.topNodes[i], null, undefined, null, false]);
  }
  while (stack.length > 0) {
    const [node, parentNode, inherited, picState, inUnexportedShadow] = stack.pop();
    if (skipNodePred?.(node, parentNode)) continue;
    const { tag, ns, attrs } = node.element;
    if (enforceShadowExport && hasEmbeddedPageImage && (tag === 'script' || tag === 'style')) continue;
    if (ns === 'html' && tag === 'img') {
      if (enforceShadowExport && inUnexportedShadow) {
        if (inherited !== undefined) {
          if (!byBlock.has(inherited)) byBlock.set(inherited, []);
          byBlock.get(inherited).push('');
        }
        continue;
      }
      const ownUrls = !picState?.locked
        ? buildEffectiveSourceUrls(Object.hasOwn(attrs, 'srcset') ? attrs.srcset : undefined, attrs.src || null)
        : [];
      const cand = resolveImgCandidates(picState, ownUrls);
      if (cand.hasCandidate && cand.unique.size === 1) {
        const [onlyUrl] = cand.unique;
        allSrcs.add(onlyUrl);
        if (inherited !== undefined) {
          if (!byBlock.has(inherited)) byBlock.set(inherited, []);
          byBlock.get(inherited).push(onlyUrl);
        }
      } else if (inherited !== undefined) {
        if (!byBlock.has(inherited)) byBlock.set(inherited, []);
        byBlock.get(inherited).push(...(cand.unique.size >= 2 ? cand.unique : ['']));
      }
      continue;
    }
    const owner = node.inLight && imageBlocks.has(attrs.id)
      ? attrs.id
      : Object.hasOwn(attrs, 'data-block-type') ? undefined : inherited;
    const sr = node.attachedShadow;
    if (sr) {
      const nextUnexported = inUnexportedShadow || !sr.open || !supportsShadowExport;
      hostOwnerBySr.set(sr, { owner, inUnexportedShadow, hostNode: node });
      if (unexportableTextClosedSet?.has(sr)) {
        unexportableClosedElements.push(sr.hostNode.element);
      } else if (unexportableClosedSet?.has(sr)) {
        if (owner !== undefined) {
          if (!byBlock.has(owner)) byBlock.set(owner, []);
          byBlock.get(owner).push('');
        } else {
          unexportableClosedElements.push(sr.hostNode.element);
        }
      } else if (unexportableLegacyOpenSet?.has(sr)) {
        if (owner !== undefined) {
          if (!byBlock.has(owner)) byBlock.set(owner, []);
          byBlock.get(owner).push('');
        } else if (hasEmbeddedPageImage) {
          unexportableClosedElements.push(sr.hostNode.element);
        }
      }
      for (let i = sr.children.length - 1; i >= 0; i -= 1) {
        stack.push([sr.children[i], null, owner, null, nextUnexported]);
      }
      continue;
    }
    if (node.shadowRoot && ns === 'html' && tag === 'slot') {
      const assigned = assignedNodes.get(node) ?? [];
      if (assigned.length > 0 || assignedHasText.has(node)) {
        const hostState = hostOwnerBySr.get(node.shadowRoot);
        for (let i = assigned.length - 1; i >= 0; i -= 1) {
          const slottable = assigned[i];
          stack.push([
            slottable,
            slottable.inLight ? hostState.hostNode : node,
            slottable.inLight ? hostState.owner : owner,
            null,
            slottable.inLight ? false : hostState.inUnexportedShadow,
          ]);
        }
      } else {
        for (let i = node.children.length - 1; i >= 0; i -= 1) {
          stack.push([node.children[i], node, owner, null, inUnexportedShadow]);
        }
      }
      continue;
    }
    if (ns === 'html' && tag === 'picture') {
      let hasDirectImg = false;
      for (const child of node.children) {
        if (skipNodePred?.(child, node)) continue;
        if (child.element.ns === 'html' && child.element.tag === 'img') {
          hasDirectImg = true;
          break;
        }
      }
      if (!hasDirectImg) {
        for (let i = node.children.length - 1; i >= 0; i -= 1) {
          stack.push([node.children[i], node, owner, null, inUnexportedShadow]);
        }
        continue;
      }
      const imgStates = computePictureImgStates(node, skipNodePred ? child => skipNodePred(child, node) : null);
      for (let i = node.children.length - 1; i >= 0; i -= 1) {
        const child = node.children[i];
        stack.push([child, node, owner, imgStates.get(child) ?? null, inUnexportedShadow]);
      }
      continue;
    }
    for (let i = node.children.length - 1; i >= 0; i -= 1) {
      stack.push([node.children[i], node, owner, null, inUnexportedShadow]);
    }
  }
  return { byBlock, allSrcs, unexportableClosedElements };
}

function defaultPortForScheme(proto) {
  if (proto === 'http:' || proto === 'ws:') return '80';
  if (proto === 'https:' || proto === 'wss:') return '443';
  if (proto === 'ftp:') return '21';
  return '';
}

function cspBaseUriAllows(tokens, candUrl, docUrlObj) {
  if (!tokens || tokens.length === 0) return false;
  for (const rawTok of tokens) {
    const lower = toAsciiLower(rawTok);
    if (lower === "'none'") continue;
    if (rawTok === '*') {
      if (/^(?:https?|wss?|ftp):$/.test(candUrl.protocol)
        || (candUrl.protocol === docUrlObj.protocol && !/^(?:data|blob|filesystem):$/.test(candUrl.protocol))) {
        return true;
      }
      continue;
    }
    if (lower === "'self'") {
      if (docUrlObj.protocol === 'file:') {
        if (candUrl.protocol === 'file:') return true;
        continue;
      }
      const candPort = candUrl.port || defaultPortForScheme(candUrl.protocol);
      const docPort = docUrlObj.port || defaultPortForScheme(docUrlObj.protocol);
      const schemeOk = candUrl.protocol === docUrlObj.protocol
        || (docUrlObj.protocol === 'http:' && candUrl.protocol === 'https:');
      const portOk = candPort === docPort
        || (docUrlObj.protocol === 'http:' && candUrl.protocol === 'https:' && !docUrlObj.port && !candUrl.port);
      if (schemeOk && portOk && candUrl.hostname === docUrlObj.hostname) return true;
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:$/i.test(rawTok)) {
      if (candUrl.protocol === lower || (lower === 'http:' && candUrl.protocol === 'https:')) return true;
      continue;
    }
    const hostMatch = rawTok.match(/^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*|\*\.[a-z0-9.-]+|[a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\*|[0-9]+))?(\/.*)?$/i);
    if (hostMatch) {
      const reqScheme = hostMatch[1] ? `${hostMatch[1].toLowerCase()}:` : docUrlObj.protocol;
      const schemeOk = candUrl.protocol === reqScheme || (reqScheme === 'http:' && candUrl.protocol === 'https:');
      if (!schemeOk) continue;
      const hostPat = hostMatch[2].toLowerCase();
      const hostOk = hostPat === '*'
        ? Boolean(candUrl.hostname)
        : hostPat.startsWith('*.')
          ? (candUrl.hostname.endsWith(hostPat.slice(1)) && candUrl.hostname.length > hostPat.length - 1)
          : candUrl.hostname === hostPat;
      if (!hostOk) continue;
      const portPat = hostMatch[3] || '';
      const candPort = candUrl.port || defaultPortForScheme(candUrl.protocol);
      const portOk = portPat === '*'
        ? true
        : portPat
          ? candPort === portPat
          : (!candUrl.port || candPort === defaultPortForScheme(candUrl.protocol));
      if (!portOk) continue;
      const pathPat = hostMatch[4] || '';
      if (pathPat) {
        const decCand = decodeURIComponentSafe(candUrl.pathname);
        const decPat = decodeURIComponentSafe(pathPat);
        if (!(pathPat.endsWith('/') ? decCand.startsWith(decPat) : decCand === decPat)) continue;
      }
      return true;
    }
  }
  return false;
}

function isSyntheticFilePlaceholder(rawFile) {
  if (typeof rawFile !== 'string') return true;
  const trimmed = rawFile.trim();
  return !trimmed || (trimmed.startsWith('<') && trimmed.endsWith('>'));
}

function resolveViewDocUrls(view, file, outputHint = '') {
  let docUrl = 'https://archify.local/dir/explainer.html';
  let hasExplicitDoc = false;
  if (!isSyntheticFilePlaceholder(file)) {
    try {
      docUrl = pathToFileURL(path.resolve(file)).href;
      hasExplicitDoc = true;
    } catch {}
  } else if (typeof outputHint === 'string' && outputHint.trim()) {
    try {
      const outputUrl = new URL('https://archify.local/dir/');
      // The hint is a filename, so '%' never introduces an existing URL escape.
      outputUrl.pathname += outputHint.replaceAll('\\', '/').replaceAll('%', '%25');
      docUrl = outputUrl.href;
      hasExplicitDoc = true;
    } catch {}
  }
  const docUrlNoHash = docUrl.split('#')[0];
  const docUrlObj = new URL(docUrlNoHash);
  const baseUriPolicies = [];
  let firstBaseHref = null;
  if (Array.isArray(view.topNodes)) {
    const walk = [];
    for (let i = view.topNodes.length - 1; i >= 0; i -= 1) walk.push([view.topNodes[i], null]);
    while (walk.length > 0) {
      const [cur, parentNode] = walk.pop();
      if (!cur.inLight) continue;
      const { ns, tag, attrs } = cur.element;
      if (ns === 'html' && tag === 'meta' && parentNode?.element.ns === 'html' && parentNode?.element.tag === 'head'
        && toAsciiLower(attrs['http-equiv'] || '') === 'content-security-policy' && attrs.content) {
        for (const rawPolicy of String(attrs.content).split(',')) {
          const baseTokens = parseCspDirectiveMap(rawPolicy).get('base-uri');
          if (baseTokens !== undefined) baseUriPolicies.push(baseTokens);
        }
      } else if (firstBaseHref === null && ns === 'html' && tag === 'base' && Object.hasOwn(attrs, 'href')) {
        firstBaseHref = attrs.href;
        break;
      }
      for (let i = cur.children.length - 1; i >= 0; i -= 1) walk.push([cur.children[i], cur]);
    }
  } else {
    const baseEl = view.elements.find(e => e.ns === 'html' && e.tag === 'base' && Object.hasOwn(e.attrs, 'href'));
    if (baseEl) firstBaseHref = baseEl.attrs.href;
  }
  let baseUrl = docUrlNoHash;
  let hasExplicitBase = false;
  if (firstBaseHref !== null) {
    const cleanedBase = String(firstBaseHref ?? '').replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\n\r]/g, '');
    try {
      const candUrl = new URL(cleanedBase, docUrlNoHash);
      if (candUrl.protocol !== 'data:' && candUrl.protocol !== 'javascript:'
        && baseUriPolicies.every(tokens => cspBaseUriAllows(tokens, candUrl, docUrlObj))) {
        baseUrl = candUrl.href;
        hasExplicitBase = true;
      }
    } catch {}
  }
  return { docUrlNoHash, baseUrl, hasExplicitDoc, hasExplicitBase };
}

function extractSameDocSvgFragment(rawHref, docCtx) {
  const cleaned = String(rawHref ?? '').replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\n\r]/g, '');
  if (!cleaned) return null;
  if (cleaned.startsWith('#') && !docCtx.hasExplicitBase) return cleaned.slice(1);
  if (!cleaned.includes('#')) return null;
  try {
    const resolved = new URL(cleaned, docCtx.baseUrl).href;
    const hashIdx = resolved.indexOf('#');
    if (hashIdx >= 0 && resolved.slice(0, hashIdx) === docCtx.docUrlNoHash) {
      return resolved.slice(hashIdx + 1);
    }
  } catch {}
  return null;
}

function checkSvgUseExportBudget(view, { skipNodePred, skipAlways }, docCtx) {
  if (!view.elements.some(e => e.ns === 'svg' && e.tag === 'use')
    && !view.shadowElements.some(e => e.ns === 'svg' && e.tag === 'use')) {
    return null;
  }

  const slotInfo = analyzeShadowSlots(view, { skipNodePred });
  const tin = new WeakMap();
  const tout = new WeakMap();
  let eulerClock = 0;
  const runEulerRoots = roots => {
    const deferredShadows = [];
    const eulerStack = [];
    for (let i = roots.length - 1; i >= 0; i -= 1) eulerStack.push([roots[i], 0]);
    while (eulerStack.length > 0) {
      const top = eulerStack[eulerStack.length - 1];
      const cur = top[0];
      if (top[1] === 0) {
        top[1] = 1;
        tin.set(cur, ++eulerClock);
        if (cur.attachedShadow) deferredShadows.push(cur.attachedShadow.children);
        for (let i = cur.children.length - 1; i >= 0; i -= 1) eulerStack.push([cur.children[i], 0]);
      } else {
        eulerStack.pop();
        tout.set(cur, eulerClock);
      }
    }
    return deferredShadows;
  };
  for (const queue = [view.topNodes]; queue.length > 0;) {
    const nextShadows = runEulerRoots(queue.pop());
    for (let i = 0; i < nextShadows.length; i += 1) queue.push(nextShadows[i]);
  }
  const isAncestorOrSelf = (anc, desc) => {
    const aIn = tin.get(anc);
    const dIn = tin.get(desc);
    return aIn !== undefined && dIn !== undefined && aIn <= dIn && dIn <= tout.get(anc);
  };
  const lightIdMap = new Map();
  const lightScan = [];
  for (let i = view.topNodes.length - 1; i >= 0; i -= 1) lightScan.push(view.topNodes[i]);
  while (lightScan.length > 0) {
    const cur = lightScan.pop();
    if (skipNodePred?.(cur) || cur.element.tag === 'script') continue;
    const id = cur.element.attrs.id;
    if (id && !lightIdMap.has(id)) lightIdMap.set(id, cur);
    for (let i = cur.children.length - 1; i >= 0; i -= 1) lightScan.push(cur.children[i]);
  }
  const recoveredTargets = new Set();
  const omittedScan = [];
  for (let i = view.topNodes.length - 1; i >= 0; i -= 1) omittedScan.push([view.topNodes[i], false]);
  while (omittedScan.length > 0) {
    const [cur, inOm] = omittedScan.pop();
    if (skipAlways(cur)) continue;
    const nextOm = inOm || Boolean(skipNodePred?.(cur));
    if (nextOm && cur.element.ns === 'svg' && cur.element.attrs.id && !lightIdMap.has(cur.element.attrs.id)) {
      lightIdMap.set(cur.element.attrs.id, cur);
      recoveredTargets.add(cur);
    }
    for (let i = cur.children.length - 1; i >= 0; i -= 1) omittedScan.push([cur.children[i], nextOm]);
  }

  const srIdMaps = new Map();
  const getScopeIdMap = sr => {
    if (!sr) return lightIdMap;
    let map = srIdMaps.get(sr);
    if (!map) {
      map = new Map();
      const stack = [];
      for (let i = sr.children.length - 1; i >= 0; i -= 1) stack.push(sr.children[i]);
      while (stack.length > 0) {
        const cur = stack.pop();
        if (skipAlways(cur)) continue;
        const id = cur.element.attrs.id;
        if (id && !map.has(id)) map.set(id, cur);
        for (let i = cur.children.length - 1; i >= 0; i -= 1) stack.push(cur.children[i]);
      }
      srIdMaps.set(sr, map);
    }
    return map;
  };

  const skipInTarget = (cur, isRecovered) => skipAlways(cur) || (!isRecovered && skipNodePred(cur));

  const useTagAttrsBytes = cur => {
    const { tag, attrs } = cur.element;
    let b = Buffer.byteLength(tag, 'utf8') * 2 + 27;
    if (tag === 'style') return b;
    for (const [k, v] of Object.entries(attrs)) {
      b += 4 + Buffer.byteLength(k, 'utf8') + xmlSerializedAttrValueBytes(v);
    }
    return b;
  };

  const subtreeSummaries = new Map();
  const getSubtreeSummary = rootNode => {
    let summary = subtreeSummaries.get(rootNode);
    if (!summary) {
      const isRecovered = recoveredTargets.has(rootNode);
      let elCount = 0;
      let byteCount = 0;
      let hasUse = false;
      const stack = [[rootNode, false]];
      while (stack.length > 0) {
        const [cur, inLocalDefs] = stack.pop();
        if (cur !== rootNode && skipInTarget(cur, isRecovered)) continue;
        elCount += 1;
        byteCount += useTagAttrsBytes(cur);
        const { ns, tag } = cur.element;
        if (tag === 'style') continue;
        const nextDefs = inLocalDefs || (cur !== rootNode && ns === 'svg' && (tag === 'defs' || tag === 'symbol'));
        if (!nextDefs && ns === 'svg' && tag === 'use') { hasUse = true; continue; }
        if (ns === 'html' && tag === 'template') continue;
        byteCount += cur.directTextBytes || 0;
        for (let i = cur.children.length - 1; i >= 0; i -= 1) stack.push([cur.children[i], nextDefs]);
      }
      summary = { elCount, byteCount, hasUse };
      subtreeSummaries.set(rootNode, summary);
    }
    return summary;
  };

  const resolvedDocCtx = docCtx ?? resolveViewDocUrls(view, '<html>');
  const candidateDocContexts = [resolvedDocCtx];
  if (!resolvedDocCtx.hasExplicitDoc) {
    const seenCandDocs = new Set([resolvedDocCtx.docUrlNoHash]);
    for (const e of [...view.elements, ...view.shadowElements]) {
      if (e.ns !== 'svg' || e.tag !== 'use') continue;
      const rawAttrHref = Object.hasOwn(e.attrs, 'href') ? e.attrs.href : (e.attrs['xlink:href'] || '');
      const cleaned = String(rawAttrHref ?? '').replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\n\r]/g, '');
      if (!cleaned || cleaned.startsWith('#') || !cleaned.includes('#') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleaned) || cleaned.startsWith('//')) {
        continue;
      }
      try {
        const resolved = new URL(cleaned, resolvedDocCtx.baseUrl).href;
        const hashIdx = resolved.indexOf('#');
        if (hashIdx > 0) {
          const candNoHash = resolved.slice(0, hashIdx);
          if (!seenCandDocs.has(candNoHash) && seenCandDocs.size < 16) {
            seenCandDocs.add(candNoHash);
            candidateDocContexts.push({
              ...resolvedDocCtx,
              docUrlNoHash: candNoHash,
              baseUrl: resolvedDocCtx.hasExplicitBase ? resolvedDocCtx.baseUrl : candNoHash,
            });
          }
        }
      } catch {}
    }
  }

  const runBudgetForContext = activeDocCtx => {
    let expandedUseNodes = 0;
    let totalUseExpandedEls = 0;
    let totalUseExpandedBytes = 0;

    const simulateExpand = (useNode, scopeMap, seenTargets) => {
      if (totalUseExpandedEls > EXPLAINER_EXPORT_MAX_USE_ELEMENTS) return { exceeded: 'element-count', expanded: false };
      if (totalUseExpandedBytes > EXPLAINER_EXPORT_MAX_USE_BYTES) return { exceeded: 'byte-count', expanded: false };
      const attrs = useNode.element.attrs;
      const rawAttrHref = Object.hasOwn(attrs, 'href') ? attrs.href : (attrs['xlink:href'] || '');
      const rawFrag = extractSameDocSvgFragment(rawAttrHref, activeDocCtx);
      if (rawFrag === null) return { exceeded: null, expanded: false };
      const refId = decodeURIComponentSafe(rawFrag);
      const targetNode = scopeMap.get(refId);
      if (!targetNode || targetNode.element.ns !== 'svg' || seenTargets.has(targetNode) || isAncestorOrSelf(targetNode, useNode)) {
        return { exceeded: null, expanded: false };
      }
      if (seenTargets.size > 0) {
        expandedUseNodes += 1;
        if (expandedUseNodes > EXPLAINER_EXPORT_MAX_USE_EXPANSIONS) return { exceeded: 'use-count', expanded: false };
      }
      if (seenTargets.size >= EXPLAINER_EXPORT_MAX_USE_DEPTH) return { exceeded: 'use-depth', expanded: false };
      const summary = getSubtreeSummary(targetNode);
      if (!summary.hasUse) {
        totalUseExpandedEls += summary.elCount;
        totalUseExpandedBytes += summary.byteCount;
        if (totalUseExpandedEls > EXPLAINER_EXPORT_MAX_USE_ELEMENTS) return { exceeded: 'element-count', expanded: true };
        if (totalUseExpandedBytes > EXPLAINER_EXPORT_MAX_USE_BYTES) return { exceeded: 'byte-count', expanded: true };
        return { exceeded: null, expanded: true };
      }
      const isRecovered = recoveredTargets.has(targetNode);
      const nextSeen = new Set(seenTargets);
      nextSeen.add(targetNode);
      const instStack = [[targetNode, false]];
      while (instStack.length > 0) {
        const [pNode, inLocalDefs] = instStack.pop();
        if (pNode !== targetNode && skipInTarget(pNode, isRecovered)) continue;
        totalUseExpandedEls += 1;
        totalUseExpandedBytes += useTagAttrsBytes(pNode);
        if (totalUseExpandedEls > EXPLAINER_EXPORT_MAX_USE_ELEMENTS) return { exceeded: 'element-count', expanded: true };
        if (totalUseExpandedBytes > EXPLAINER_EXPORT_MAX_USE_BYTES) return { exceeded: 'byte-count', expanded: true };
        const { ns: pNs, tag: pTag } = pNode.element;
        if (pTag === 'style') continue;
        const nextDefs = inLocalDefs || (pNode !== targetNode && pNs === 'svg' && (pTag === 'defs' || pTag === 'symbol'));
        if (!nextDefs && pNs === 'svg' && pTag === 'use') {
          const nested = simulateExpand(pNode, scopeMap, nextSeen);
          if (nested.exceeded) return { exceeded: nested.exceeded, expanded: true };
          if (nested.expanded) continue;
        }
        if (pNs === 'html' && pTag === 'template') continue;
        totalUseExpandedBytes += pNode.directTextBytes || 0;
        if (totalUseExpandedBytes > EXPLAINER_EXPORT_MAX_USE_BYTES) return { exceeded: 'byte-count', expanded: true };
        for (let i = pNode.children.length - 1; i >= 0; i -= 1) instStack.push([pNode.children[i], nextDefs]);
      }
      return { exceeded: null, expanded: true };
    };

    const stack = [];
    for (let i = view.topNodes.length - 1; i >= 0; i -= 1) {
      stack.push([view.topNodes[i], false, null, false]);
    }
    while (stack.length > 0) {
      const [node, inShadow, currentSr, inSvgDefs] = stack.pop();
      if (skipNodePred?.(node)) continue;
      const { tag, ns } = node.element;
      if (tag === 'script' || tag === 'style') continue;
      if (!inSvgDefs && ns === 'svg' && tag === 'use') {
        const scopeMap = getScopeIdMap(inShadow ? currentSr : null);
        const res = simulateExpand(node, scopeMap, new Set());
        if (res.exceeded) return { kind: res.exceeded, element: node.element };
        if (res.expanded) continue;
      }
      if (inShadow && ns === 'html' && tag === 'slot') {
        const assigned = slotInfo.assignedNodes.get(node) ?? [];
        if (assigned.length > 0 || slotInfo.assignedHasText.has(node)) {
          for (let i = assigned.length - 1; i >= 0; i -= 1) {
            const slottable = assigned[i];
            const slotSr = slottable.shadowRoot ?? null;
            stack.push([slottable, Boolean(slotSr), slotSr, inSvgDefs]);
          }
        } else {
          for (let i = node.children.length - 1; i >= 0; i -= 1) {
            stack.push([node.children[i], inShadow, currentSr, inSvgDefs]);
          }
        }
        continue;
      }
      const nextInDefs = inSvgDefs || (ns === 'svg' && (tag === 'defs' || tag === 'symbol'));
      if (node.attachedShadow?.open) {
        for (let i = node.attachedShadow.children.length - 1; i >= 0; i -= 1) {
          stack.push([node.attachedShadow.children[i], true, node.attachedShadow, nextInDefs]);
        }
      } else {
        for (let i = node.children.length - 1; i >= 0; i -= 1) {
          stack.push([node.children[i], inShadow, currentSr, nextInDefs]);
        }
      }
    }
    return null;
  };

  for (const ctx of candidateDocContexts) {
    const over = runBudgetForContext(ctx);
    if (over) return over;
  }
  return null;
}

function pageMayMaterializeUse(view, allParserScripts, omitPred, hasExternalRuntime, formattedPackagedReader) {
  if (hasExternalRuntime || allParserScripts.some(s => s !== formattedPackagedReader
    && isExecutableInlineJsScript(s) && !isKnownPackagedHelperScript(s))) {
    return true;
  }
  const inlineStyles = [];
  const closedRoots = new Set();
  const stack = [];
  for (let i = view.topNodes.length - 1; i >= 0; i -= 1) stack.push(view.topNodes[i]);
  while (stack.length > 0) {
    const cur = stack.pop();
    if (omitPred?.(cur)) continue;
    if (cur.attachedShadow?.open) return true;
    if (cur.attachedShadow) closedRoots.add(cur.attachedShadow);
    if (cur.element.attrs.style) inlineStyles.push(cur);
    for (let i = cur.children.length - 1; i >= 0; i -= 1) stack.push(cur.children[i]);
  }
  const scopes = new Map();
  const collectSheet = (css, scope) => {
    let animations = scopes.get(scope);
    if (!animations) {
      animations = { keyframes: new Set(), rules: [] };
      scopes.set(scope, animations);
    }
    return scanCssAnimations(css, {
      keyframes: animations.keyframes,
      onDeclaration(names, selectors) {
        animations.rules.push({ names, selectors: selectors.slice() });
        return false;
      },
    });
  };
  const styleSet = resolveStyleSheetSetState(view);
  for (const e of [...view.elements, ...view.shadowElements]) {
    if (e.ns === 'html' && e.tag === 'link' && hasRelToken(e.attrs.rel, 'stylesheet')) {
      if (e.shadowRoot && !closedRoots.has(e.shadowRoot)) continue;
      if (isStylesheetLinkInactive(e, false, styleSet, true)) continue;
      const decoded = decodeDataTextCssHref(e.attrs.href);
      if (decoded.kind === 'inactive') continue;
      if (decoded.kind === 'unknown' || collectSheet(decoded.cssText, e.shadowRoot ?? null)) return true;
    }
  }
  for (const entry of view.styleEntries || []) {
    if (entry.shadowRoot && !closedRoots.has(entry.shadowRoot)) continue;
    if (isStyleEntryInactive(entry, false, styleSet, true)) continue;
    if (collectSheet(entry.cssText, entry.shadowRoot ?? null)) return true;
  }
  const hasKeyframes = (names, scope) => names.some(name => name === null
    || scopes.get(scope)?.keyframes.has(name)
    || (scope && scopes.get(null)?.keyframes.has(name)));
  let matchesExportTarget;
  const slotTargets = new Map();
  const hasSlottedTarget = scope => {
    if (!slotTargets.has(scope)) {
      const names = new Set(scope.hostNode.children
        .filter(child => !omitPred?.(child))
        .map(child => child.element.attrs.slot ?? ''));
      slotTargets.set(scope, !scope.manual && view.shadowElements.some(e => e.shadowRoot === scope
        && e.ns === 'html' && e.tag === 'slot' && names.has(e.attrs.name ?? '')));
    }
    return slotTargets.get(scope);
  };
  const mayMatchRule = (selectors, scope) => {
    if (!scope) {
      matchesExportTarget ??= createAnimationTargetMatcher(view, omitPred);
      return matchesExportTarget(selectors);
    }
    const tail = unescapeCssSimple(stripCssQuotedStrings(selectors.at(-1)));
    const subject = tail.includes('&') ? selectors.map(sel => unescapeCssSimple(stripCssQuotedStrings(sel))).join(' ') : tail;
    return /:host(?:-context)?(?![\w-])/i.test(subject)
      || (/::slotted\s*\(/i.test(subject) && hasSlottedTarget(scope));
  };
  for (const [scope, { rules }] of scopes) {
    if (rules.some(({ names, selectors }) => hasKeyframes(names, scope) && mayMatchRule(selectors, scope))) return true;
  }
  return inlineStyles.some(node => scanCssAnimations(node.element.attrs.style, {
    onDeclaration: names => hasKeyframes(names, node.shadowRoot ?? null),
  }, true));
}

function isExportDisabledStyleNode(node, styleSet, assumeUncertainInactive = false) {
  const { ns, tag, attrs } = node.element;
  const isLinkSheet = ns === 'html' && tag === 'link' && hasRelToken(attrs.rel, 'stylesheet');
  const isStyleTag = tag === 'style';
  if (!isStyleTag && !isLinkSheet) return false;
  if (isLinkSheet && Object.hasOwn(attrs, 'disabled')) return true;
  const isAlt = isLinkSheet && hasRelToken(attrs.rel, 'alternate');
  const title = attrs.title || '';
  if (isAlt) {
    if (!title || Boolean(node.shadowRoot)) return true;
    if (!attrs.href || trimCssWs(String(attrs.href)).length === 0 || isUnsupportedLinkStyleMime(attrs.type)) return true;
    if (decodeDataTextCssHref(attrs.href).kind === 'inactive') return true;
    if (styleSet.uncertain) return assumeUncertainInactive;
    return styleSet.preferredTitle !== title;
  }
  if (!node.shadowRoot && title) {
    if (isStyleTag && isUnsupportedStyleElementType(attrs.type)) return false;
    if (isLinkSheet && (!attrs.href || trimCssWs(String(attrs.href)).length === 0 || isUnsupportedLinkStyleMime(attrs.type))) {
      return false;
    }
    if (styleSet.uncertain) return assumeUncertainInactive;
    if (styleSet.preferredTitle !== null && styleSet.preferredTitle !== title) return true;
  }
  return false;
}

const MAX_NATIVE_CHILD_HTML_BYTES = 16 * 1024 * 1024;

export function checkExplainerHtml(html, {
  file = '<html>', checkNative = true, completeNative = false,
  checkNativeChild = checkRenderOutputHtml,
  artifact = { sha256: hash(html), bytes: Buffer.byteLength(html) },
  markup,
} = {}) {
  const primaryBase = parsedDomViews.get(markup) === html ? markup : parseDomView(html, { scriptingEnabled: true });
  const { rootAttrs, scripts } = primaryBase;
  const wrapView = base => ({ ...base, ids: new Map(), shadowIdsByRoot: new Map() });
  const primaryView = wrapView(primaryBase);
  const views = /<noscript(?=[\s/>])/i.test(html)
    ? [primaryView, wrapView(parseDomView(html, { scriptingEnabled: false }))]
    : [primaryView];
  const ids = primaryView.ids;
  const diagnostics = [];
  const seenIssues = new Set();
  const checks = [];
  const issue = (code,reason,example,element,component='document') => {
    const key = `${code}\0${element?.line || 1}\0${element?.col || 1}\0${element?.attrs?.id ?? ''}\0${reason}`;
    if (seenIssues.has(key)) return;
    seenIssues.add(key);
    diagnostics.push({
      code:`explainer/${code}`,severity:'error',message:reason,
      subject:{input:file,line:element?.line || 1,component,...(element?.attrs?.id ? {id:element.attrs.id} : {})},
      evidence:{reason,example},supportedFixes:[example],
    });
  };
  const add = (name, before, details=[]) => checks.push({name,ok:diagnostics.length===before,details});
  let declaredOutputHint = '';
  if (isSyntheticFilePlaceholder(file)) {
    const rawPrepForHint = scripts.filter(s => s.attrs.id === 'archify-explainer-prepared' && s.attrs.type === 'application/json');
    if (rawPrepForHint.length === 1) {
      const parsedPrepHint = parseScriptJsonCached(rawPrepForHint[0]);
      if (parsedPrepHint.ok && typeof parsedPrepHint.value?.document?.meta?.output === 'string') {
        declaredOutputHint = parsedPrepHint.value.document.meta.output;
      }
    }
  }
  let before = diagnostics.length;
  if (rootAttrs['data-archify-artifact']?.toLowerCase() !== 'explainer') issue('artifact-family','The document is missing its explainer family marker.','<html data-archify-artifact="explainer">');
  for (const view of views) {
    if (view.cloneBudgetExhausted) {
      issue(
        'dom-budget',
        'Selected-content cloning exceeded the static DOM inspection budget (100,000 nodes or 16 MiB).',
        'Reduce repeated <selectedcontent> targets or deeply populated <option> subtrees so the full DOM can be verified.',
        view.cloneLimitElement,
      );
    }
    for (const e of view.elements) {
      if (e.attrs.id) {
        if (view.ids.has(e.attrs.id)) issue('duplicate-id',`Duplicate DOM ID: ${e.attrs.id}.`,'Give each panel, block, source and SVG preview a unique stable ID.',e);
        view.ids.set(e.attrs.id,e);
      }
    }
    for (const e of view.shadowElements) {
      if (!e.attrs.id) continue;
      let scoped = view.shadowIdsByRoot.get(e.shadowRoot);
      if (!scoped) {
        scoped = new Set();
        view.shadowIdsByRoot.set(e.shadowRoot, scoped);
      }
      if (scoped.has(e.attrs.id)) issue('duplicate-id',`Duplicate DOM ID: ${e.attrs.id}.`,'Give each panel, block, source and SVG preview a unique stable ID.',e);
      scoped.add(e.attrs.id);
    }
    const viewElements = [...view.elements, ...view.shadowElements];
    const safetyElements = view.parsedElements
      ? [...new Set([...view.parsedElements, ...viewElements])]
      : viewElements;
    const viewDocCtx = resolveViewDocUrls(view, file, declaredOutputHint);
    for (const e of safetyElements) {
      if (Object.keys(e.attrs).some(key=>/^on/.test(key))) issue('inline-handler','Inline event attributes are not permitted.','Use the packaged reader event handlers.',e);
      if (e.tag === 'script' && isExternalScriptAttrs(e.ns, e.attrs)) issue('external-runtime','The explainer runtime must be self-contained.','Embed the packaged reader script.',e);
      if (['iframe','object','embed'].includes(e.tag)) issue('external-frame','Frames must be created from immutable native payloads on demand.','Keep a static native SVG preview and the frozen child HTML payload.',e);
      for (const attr of ['href','src','xlink:href']) {
        const value=e.attrs[attr];
        if (!value) continue;
        const cleanVal = value.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\n\r]/g, '');
        if (/^(?:javascript|vbscript):/i.test(cleanVal)) issue('unsafe-url','An executable URL is not allowed.','Use an https URL or a stable #anchor.',e);
      }
      if (e.tag==='img' && !DATA_IMAGE_URL_RE.test(e.attrs.src || '')) issue('external-image','Images must contain their frozen local bytes.','Use a prepared local image with a data:image URL.',e,'image');
      if (e.ns === 'svg' && (e.tag === 'image' || toAsciiLower(e.tag) === 'feimage')) {
        const rawSvgImgHref = Object.hasOwn(e.attrs, 'href') ? e.attrs.href : e.attrs['xlink:href'];
        const normSvgImgHref = String(rawSvgImgHref ?? '').replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\n\r]/g, '');
        const isSameDocFeRef = e.tag !== 'image' && extractSameDocSvgFragment(normSvgImgHref, viewDocCtx) !== null;
        if (normSvgImgHref && !isSameDocFeRef && !SVG_DATA_IMAGE_URL_RE.test(normSvgImgHref)) {
          issue('external-image','Images must contain their frozen local bytes.','Use a prepared local image with a data:image URL.',e,'image');
        }
      }
      if (e.ns === 'html' && e.tag === 'input' && e.attrs.type?.toLowerCase() === 'image'
        && !DATA_IMAGE_URL_RE.test(e.attrs.src || '')) {
        issue('external-image','Images must contain their frozen local bytes.','Use a prepared local image with a data:image URL.',e,'image');
      }
      if (e.ns === 'html' && (e.tag === 'img' || e.tag === 'source') && Object.hasOwn(e.attrs, 'srcset')) {
        const srcsetUrls = parseSrcsetUrls(e.attrs.srcset);
        if (srcsetUrls.some(url => /^(?:javascript|vbscript):/i.test(url))) {
          issue('unsafe-url','An executable URL is not allowed.','Use an https URL or a stable #anchor.',e);
        }
        if (srcsetUrls.some(url => !DATA_IMAGE_URL_RE.test(url))) {
          issue('external-image','Images must contain their frozen local bytes.','Use a prepared local image with a data:image URL.',e,'image');
        }
      }
    }
    for (const e of viewElements) {
      if (e.ns === 'svg' && e.tag === 'script') continue;
      if (e.ns === 'svg' && e.tag !== 'a' && e.tag !== 'image') {
        const rawSvgHref = Object.hasOwn(e.attrs, 'href') ? e.attrs.href : e.attrs['xlink:href'];
        if (!rawSvgHref) continue;
        const cleanedSvgHref = rawSvgHref.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\n\r]/g, '');
        const frag = (cleanedSvgHref.startsWith('#') || viewDocCtx.hasExplicitDoc)
          ? extractSameDocSvgFragment(cleanedSvgHref, viewDocCtx)
          : null;
        if (!frag) continue;
        const target = decodeURIComponentSafe(frag);
        const scopedIds = e.shadowRoot ? view.shadowIdsByRoot.get(e.shadowRoot) : view.ids;
        if (!scopedIds?.has(target)) issue('unresolved-reference',`Unresolved anchor: ${rawSvgHref}.`,'Link to an existing panel, block or source ID.',e,'reference');
        continue;
      }
      const cleanedAnchorHref = String(e.attrs.href ?? '').replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\n\r]/g, '');
      if (!cleanedAnchorHref.startsWith('#') || cleanedAnchorHref.length <= 1) continue;
      if (viewDocCtx.hasExplicitBase && extractSameDocSvgFragment(cleanedAnchorHref, viewDocCtx) === null) continue;
      const target = decodeURIComponentSafe(cleanedAnchorHref.slice(1));
      if (!view.ids.has(target)) issue('unresolved-reference',`Unresolved anchor: ${e.attrs.href}.`,'Link to an existing panel, block or source ID.',e,'reference');
    }
  }
  add('explainer_structure',before,[`${ids.size} unique DOM IDs`]);
  function payload(id) {
    const found=scripts.filter(s=>s.attrs.id===id);
    if (found.length!==1 || found[0].attrs.type!=='application/json') { issue('payload',`Expected one application/json payload: ${id}.`,`<script type="application/json" id="${id}">…</script>`,found[0]); return null; }
    if (/[<>&\u2028\u2029]/.test(found[0].rawText ?? found[0].text)) issue('payload-escaping',`Unsafe raw characters in ${id}.`,'Escape <, >, &, U+2028 and U+2029 as JSON Unicode escapes.',found[0]);
    const parsedPayload = parseScriptJsonCached(found[0]);
    if (!parsedPayload.ok) { issue('payload-json',`Invalid JSON payload: ${id}.`,'Re-render the validated source instead of editing embedded payloads.',found[0]); return null; }
    const value = parsedPayload.value;
    if (isPlainObject(value)) return value;
    issue('payload-shape', `Expected a JSON object in ${id}.`, 'Re-render the validated source to restore the object.', found[0]);
    return null;
  }
  before=diagnostics.length;
  let bundle=payload('archify-explainer-prepared');
  try { bundle=unpackPageBundle(bundle); } catch { issue('native-hash','A compressed native diagram payload cannot be inflated.','Re-render the native diagram and freeze its original HTML bytes.'); bundle=null; }
  const document=bundle?.document;
  const source=bundle ? {text:bundle.sourceText} : null;
  const manifest=payload('explainer-manifest');
  const readerExecScripts = [
    ...new Set([
      ...(primaryBase.parsedScripts || []),
      ...scripts,
      ...(primaryBase.shadowScripts || []),
    ]),
  ].filter(isExecutableInlineJsScript);
  const needsReaderWords = scripts.some(s => (
    s.attrs.id === 'explainer-reader-words'
    || s.attrs.id === 'explainer-reader'
    || hash((s.text || '').replace(/\r\n?/g, '\n')) === EXPLAINER_PACKAGED_READER_SHA256
  )) || readerExecScripts.some(s => (s.text || '').includes('explainer-reader-words'));
  const hasInterpolatingWordsReader = readerExecScripts.some(
    s => /\binnerHTML\b/.test(s.text || '') && /\bwords\s*\./.test(s.text || ''),
  );
  if (needsReaderWords) {
    const wordsPayload = payload('explainer-reader-words');
    if (wordsPayload && (!isSafeReaderWordsObject(wordsPayload)
      || (hasInterpolatingWordsReader && !matchesKnownReaderWordsLocale(wordsPayload, rootAttrs?.lang)))) {
      issue(
        'reader-words',
        'The embedded reader dictionary contains missing or unsafe entries.',
        'Re-render the validated source with the packaged reader dictionary.',
        scripts.find(s => s.attrs.id === 'explainer-reader-words'),
      );
    }
  }
  const children=bundle?.preparedDiagrams?.diagrams;
  const panels = Array.isArray(document?.panels) ? document.panels : [];
  const sources = Array.isArray(document?.sources) ? document.sources : [];
  if (bundle && (bundle.kind!=='archify-explainer-prepared' || bundle.schemaVersion!==1 || hash(JSON.stringify({...bundle,digest:undefined}))!==bundle.digest)) issue('bundle-hash','The canonical prepared bundle does not match its digest.','Re-prepare and render the original draft with immutable resources.');
  if (bundle && typeof bundle.sourceText==='string') {
    const parsed=parseExplainer(bundle.sourceText,{inputPath:bundle.sourcePath,output:document?.meta?.output});
    if (!parsed.document || parsed.diagnostics.some(d=>d.severity!=='warning') || JSON.stringify(parsed.document)!==JSON.stringify(document)) issue('source-document-binding','The canonical document differs from its embedded authored draft.','Re-parse the embedded draft and render its normalized document.');
    if (bundle.source?.sha256!==hash(bundle.sourceText) || bundle.source?.bytes!==Buffer.byteLength(bundle.sourceText)) issue('bundle-source-hash','The prepared source bytes do not match their identity.','Freeze the exact original UTF-8 draft bytes.');
  }
  if (bundle && manifest) {
    let invalidEnvelope = !isPlainObject(document) || document.diagram_type !== 'explainer' || document.schema_version !== 1
      || !Array.isArray(document.panels) || !Array.isArray(document.sources);
    if (isPlainObject(document)) {
      for (const panel of panels) {
        if (!isPlainObject(panel) || typeof panel.id !== 'string' || !Array.isArray(panel.blocks)
          || panel.blocks.some(block => !isPlainObject(block) || typeof block.id !== 'string')) invalidEnvelope = true;
      }
      for (const src of sources) {
        if (!isPlainObject(src) || typeof src.id !== 'string') invalidEnvelope = true;
      }
    }
    if (invalidEnvelope) issue('canonical-document','The canonical explainer envelope is invalid.','Use schema_version:1, diagram_type:"explainer", panels:[] and sources:[].');
    if (typeof source?.text !== 'string' || typeof manifest.sourceSha256 !== 'string' || hash(source.text) !== manifest.sourceSha256) issue('source-hash','The embedded source does not match its immutable source hash.','Re-render the original draft and retain its exact SHA-256 source hash.');
    try {
      if (manifest.revision!==computeExplainerRevision(bundle)) issue('content-revision','The content revision does not bind the draft and frozen resources.','Recompute the revision from the canonical draft, source locations, child diagrams and contained assets.');
    } catch {issue('content-revision','The content revision cannot be computed from invalid frozen resources.','Re-prepare the original draft and every declared resource.');}
    if (isPlainObject(document)) {
      if (hash(JSON.stringify(document))!==manifest.documentSha256) issue('document-hash','The canonical document does not match its manifest hash.','Re-render after changing the canonical document.');
      if (manifest.artifactId!==document.meta?.id || rootAttrs['data-revision']!==manifest.revision) issue('artifact-identity','Artifact ID or revision disagrees with the manifest.','Use the renderer-generated identity and revision.');
    }
    for (const panel of panels) {
      if (!isPlainObject(panel)) continue;
      for (const item of [panel, ...(Array.isArray(panel.blocks) ? panel.blocks : [])]) {
        if (isPlainObject(item) && typeof item.id === 'string' && views.some(view => !view.ids.has(item.id))) {
          issue('canonical-id',`Canonical ID is absent from the rendered document: ${item.id}.`,'Render every authored panel and block with its stable ID.');
        }
      }
    }
    for (const src of sources) {
      if (isPlainObject(src) && typeof src.id === 'string' && views.some(view => !view.ids.has(`source-${src.id}`))) {
        issue('source-target',`Source target is missing: ${src.id}.`,'Render every declared source in the source list.');
      }
    }
  }
  add('explainer_payload_identity',before);
  before=diagnostics.length;
  const frozenDependencies = bundle?.dependencies;
  const dependencies = [];
  if (!Array.isArray(frozenDependencies)) {
    issue('dependency-manifest', 'The frozen dependency manifest must be an array.', 'Re-prepare the original page to restore its frozen dependencies.');
  } else {
    for (const [index, dependency] of frozenDependencies.entries()) {
      if (isPlainObject(dependency)) dependencies.push(dependency);
      else issue('dependency-shape', `Expected a frozen dependency object at dependencies[${index}].`, 'Re-prepare the original page to restore its frozen dependencies.');
    }
  }
  if (manifest && Object.hasOwn(manifest, 'dependencies') && (!Array.isArray(manifest.dependencies)
    || JSON.stringify(manifest.dependencies) !== JSON.stringify(dependencies.map(({ contentBase64, ...entry }) => entry)))) {
    issue('manifest-dependencies','The compact manifest disagrees with the canonical dependency identities.','Generate dependency metadata from the canonical prepared bundle.');
  }
  const depIds=new Set();
  for (const dep of dependencies) {
    if (typeof dep.kind !== 'string' || typeof dep.id !== 'string') {
      issue('dependency-shape', 'A frozen dependency must have a string kind and ID.', 'Re-prepare the original page to restore its frozen dependencies.');
      continue;
    }
    const key=`${dep.kind}:${dep.id}`;
    if (depIds.has(key)) issue('dependency-duplicate',`Duplicate dependency: ${key}.`,'Freeze each resource once.');
    depIds.add(key);
    const frozen=typeof dep.contentBase64==='string' ? Buffer.from(dep.contentBase64,'base64') : null;
    if (!frozen || frozen.toString('base64')!==dep.contentBase64 || !Number.isSafeInteger(dep.bytes) || dep.bytes!==frozen.length || hash(frozen)!==dep.sha256) issue('dependency-hash',`Frozen dependency identity is corrupt: ${key}.`,'Regenerate the dependency bytes, byte count and SHA-256 from the source.');
  }
  const authoredBlocks = panels.flatMap(panel => Array.isArray(panel?.blocks) ? panel.blocks : []);
  const imageBlocks = new Set(authoredBlocks
    .filter(block => block?.type === 'image' && typeof block.id === 'string').map(block => block.id));
  const hasManifestAssets = isPlainObject(manifest?.assets) && Object.keys(manifest.assets).length > 0;
  const primarySafetyElements = primaryBase.parsedElements
    ? [...new Set([...primaryBase.parsedElements, ...primaryBase.elements, ...primaryBase.shadowElements])]
    : [...primaryBase.elements, ...primaryBase.shadowElements];
  const hasPrimaryExternalRuntime = primarySafetyElements.some(e => e.tag === 'script' && isExternalScriptAttrs(e.ns, e.attrs));
  const allParserScripts = [
    ...new Set([
      ...(primaryBase.parsedScripts || []),
      ...scripts,
      ...(primaryBase.shadowScripts || []),
    ]),
  ];
  const readerCaps = inspectEmbeddedReaderCapabilities(allParserScripts, primaryView, scripts, hasPrimaryExternalRuntime);
  const checkOpenShadowEquivalence = !readerCaps.supportsShadowExport
    && Boolean(imageBlocks.size || hasManifestAssets || readerCaps.hasEmbeddedPageImage);
  const primaryHasShadowToCheck = views[0].shadowRoots.some(
    sr => !sr.open || (readerCaps.hasEmbeddedPageImage && !readerCaps.supportsShadowExport),
  );
  const primaryHasUseBudgetCheck = readerCaps.checksSvgUseBudget
    && (views[0].elements.some(e => e.ns === 'svg' && e.tag === 'use')
      || views[0].shadowElements.some(e => e.ns === 'svg' && e.tag === 'use'));
  let liveByView = null;
  let exportRuns = null;
  if (imageBlocks.size || hasManifestAssets || primaryHasShadowToCheck || primaryHasUseBudgetCheck) {
    liveByView = views.map(view => collectViewImages(view, imageBlocks));
    const quirksMode = Boolean(views[0].quirksMode);
    const rootNode = views[0].topNodes.find(n => n.element.ns === 'html' && n.element.tag === 'html') ?? null;
    const firstBoardNode = findFirstLightClassNode(views[0].topNodes, 'board', quirksMode);
    const omitOpts = { quirksMode, rootNode };
    const exportStyleSet = resolveStyleSheetSetState(views[0]);
    const omittedBoardSpacers = new Set();
    if (firstBoardNode) {
      if (readerCaps.hasEmbeddedPageImage && !readerCaps.scopesDirectBoardSpacer) {
        const spacerStack = [...firstBoardNode.children];
        while (spacerStack.length > 0) {
          const cur = spacerStack.pop();
          if (!cur.inLight) continue;
          if (hasClassToken(cur.element.attrs.class, 'board-spacer', quirksMode)) {
            omittedBoardSpacers.add(cur);
            continue;
          }
          for (let i = cur.children.length - 1; i >= 0; i -= 1) spacerStack.push(cur.children[i]);
        }
      } else {
        for (const c of firstBoardNode.children) {
          if (c.inLight && hasClassToken(c.element.attrs.class, 'board-spacer', quirksMode)) {
            omittedBoardSpacers.add(c);
          }
        }
      }
    }
    const makeExportRun = (assumeUncertainInactive, omitBoardSpacers = false) => {
      const skipAlways = node => isNonExportedScriptNode(node)
        || (readerCaps.supportsShadowExport && isExportDisabledStyleNode(node, exportStyleSet, assumeUncertainInactive));
      const skipNodePred = node => {
        if (node.shadowRoot) {
          return node.shadowRoot.open && readerCaps.supportsShadowExport && skipAlways(node);
        }
        return (omitBoardSpacers && omittedBoardSpacers.has(node))
          || isOmittedLightExportControl(node, omitOpts)
          || skipAlways(node);
      };
      return { skipNodePred, skipAlways };
    };
    const exportScenarios = [makeExportRun(false)];
    if (omittedBoardSpacers.size > 0) {
      exportScenarios.push(makeExportRun(false, true));
    }
    if (readerCaps.supportsShadowExport && exportStyleSet.uncertain) {
      exportScenarios.push(makeExportRun(true));
      if (omittedBoardSpacers.size > 0) {
        exportScenarios.push(makeExportRun(true, true));
      }
    }
    exportRuns = exportScenarios.map(({ skipNodePred }) => collectViewImages(views[0], imageBlocks, {
      skipNodePred,
      enforceShadowExport: true,
      supportsShadowExport: readerCaps.supportsShadowExport,
      hasEmbeddedPageImage: readerCaps.hasEmbeddedPageImage,
      checkOpenShadowEquivalence,
    }));
    for (const hostElement of exportRuns[0].unexportableClosedElements) {
      issue(
        'closed-shadow',
        'Shadow root differs from its light-DOM children and cannot be exported faithfully by this page runtime.',
        'Re-render with the current explainer runtime or keep only assigned light-DOM content.',
        hostElement,
      );
    }
    if (primaryHasUseBudgetCheck) {
      const primaryDocCtx = resolveViewDocUrls(views[0], file, document?.meta?.output);
      let useOverBudget = null;
      for (const scenario of exportScenarios) {
        if (!pageMayMaterializeUse(
          views[0], allParserScripts, scenario.skipNodePred, hasPrimaryExternalRuntime, readerCaps.formattedPackagedReader,
        )) continue;
        useOverBudget = checkSvgUseExportBudget(views[0], scenario, primaryDocCtx);
        if (useOverBudget) break;
      }
      if (useOverBudget) {
        const limitDetail = useOverBudget.kind === 'use-count'
          ? '1,000 nested <use> expansions'
          : useOverBudget.kind === 'use-depth'
            ? `${EXPLAINER_EXPORT_MAX_USE_DEPTH} nested <use> levels`
            : useOverBudget.kind === 'byte-count'
              ? `${EXPLAINER_EXPORT_MAX_USE_BYTES} expanded SVG bytes`
              : '50,000 expanded elements';
        issue(
          'svg-use-budget',
          `SVG <use> expansion exceeds the page image export limit (${limitDetail}).`,
          'Flatten repeated nested <use> chains into direct SVG geometry or reduce instanced subtree size so pageImage() stays within 16 nested <use> levels, 1,000 nested <use> expansions, 50,000 expanded elements, and 16 MiB of expanded SVG markup.',
          useOverBudget.element,
        );
      }
    }
  }
  for (const id of imageBlocks) {
    if (!isPlainObject(manifest?.assets) || !Object.hasOwn(manifest.assets, id)) issue('asset-binding', `Image block is missing its manifest entry: ${id}.`,
      'Render the original page with each image bound to its block.', ids.get(id), 'image');
  }
  if (manifest && Object.hasOwn(manifest, 'assets') && !isPlainObject(manifest.assets)) {
    issue('asset-binding', 'The compact manifest assets table must be an object.', 'Freeze image metadata keyed by block ID.');
  }
  for (const [id, asset] of Object.entries(isPlainObject(manifest?.assets) ? manifest.assets : {})) {
    if (!isPlainObject(asset) || typeof asset.mime !== 'string') {
      issue('asset-binding', `Image asset is not bound to its frozen dependency: ${id}.`, 'Freeze the image before rendering.');
      continue;
    }
    const dep=dependencies.find(d=>d.kind==='image' && d.id===id);
    if (!dep || dep.sha256!==asset.sha256 || dep.bytes!==asset.bytes) issue('asset-binding',`Image asset is not bound to its frozen dependency: ${id}.`,'Freeze the image before rendering.');
    const url = typeof dep?.contentBase64 === 'string' ? `data:${asset.mime};base64,${dep.contentBase64}` : null;
    if (imageBlocks.has(id)) {
      const liveMismatch = liveByView?.some(({ byBlock }) => byBlock.get(id)?.length !== 1 || byBlock.get(id)[0] !== url);
      const exportMismatch = exportRuns?.some(({ byBlock }) => byBlock.get(id)?.length !== 1 || byBlock.get(id)[0] !== url);
      if (liveMismatch || exportMismatch) {
        issue('asset-content',`Expected exactly one rendered image matching the frozen asset: ${id}.`,
          'Render one image with the frozen data URL inside its authored image block.', ids.get(id), 'image');
      }
    } else if (liveByView?.some(({ allSrcs }) => !allSrcs.has(url))
      || exportRuns?.some(({ allSrcs }) => !allSrcs.has(url))) {
      issue('asset-content',`Rendered image bytes differ from the frozen asset: ${id}.`,'Render the frozen data URL without replacing its bytes.');
    }
  }
  const profile=bundle?.quality || document?.meta?.quality_profile || 'standard';
  const preparedSourcesTable = isPlainObject(bundle?.preparedSources?.sources) ? bundle.preparedSources.sources : null;
  if (profile === 'showcase') {
    for (const authored of sources) {
      if (!isPlainObject(authored) || typeof authored.id !== 'string') continue;
      const excerpt = preparedSourcesTable?.[authored.id];
      if (typeof excerpt?.text === 'string' && typeof authored.revision === 'string'
          && (typeof excerpt.revision !== 'string' || authored.revision.toLowerCase() !== excerpt.revision.toLowerCase())) {
        issue('source-revision', `The frozen excerpt for ${authored.id} differs from its authored revision.`,
          'Prepare the draft against the cited commit or retain the original citation without an excerpt.', ids.get(`source-${authored.id}`), 'source');
      }
    }
  }
  if (bundle && Object.hasOwn(bundle, 'preparedSources') && (!isPlainObject(bundle.preparedSources)
    || (Object.hasOwn(bundle.preparedSources, 'sources') && !preparedSourcesTable))) {
    issue('source-binding', 'The prepared sources table must be an object.', 'Resolve repository sources against a full Git commit before rendering.');
  }
  for (const [id, src] of Object.entries(preparedSourcesTable || {})) {
    if (!isPlainObject(src)) {
      issue('source-binding', `Code excerpt is missing pinned frozen bytes: ${id}.`, 'Resolve the repository source against a full Git commit before rendering.');
    } else if (typeof src.text === 'string') {
      const dep=dependencies.find(d=>d.kind==='repository' && d.id===id);
      if (!dep || dep.sha256 !== src.sha256 || dep.bytes !== src.bytes || typeof src.revision !== 'string'
        || !/^[0-9a-f]{40}$/.test(src.revision) || dep.revision !== src.revision) issue('source-binding',`Code excerpt is missing pinned frozen bytes: ${id}.`,'Resolve the repository source against a full Git commit before rendering.');
    }
  }
  add('explainer_dependencies',before,[`${dependencies.length} frozen dependencies`]);
  before=diagnostics.length;
  const childReceipts=[];
  const expected = authoredBlocks.filter(b => b?.type === 'diagram' && typeof b.id === 'string').map(b => b.id);
  if (!isPlainObject(children) || expected.length !== Object.keys(children).length || expected.some(id => !isPlainObject(children[id]))) issue('native-count','Native diagram payloads do not match canonical diagram blocks.','Embed one native payload per diagram block; zero diagrams is valid.');
  if (manifest && Object.hasOwn(manifest, 'children') && !isPlainObject(manifest.children)) {
    issue('native-hash', 'The compact manifest children table must be an object.', 'Re-render the native diagram and freeze its original HTML bytes.');
  }
  for (const [id, child] of Object.entries(isPlainObject(children) ? children : {})) {
    const binding = isPlainObject(manifest?.children) ? manifest.children[id] : null;
    if (!isPlainObject(child) || typeof child.html !== 'string' || hash(child.html) !== child.sha256
      || Buffer.byteLength(child.html) !== child.bytes || !isPlainObject(binding) || binding.sha256 !== child.sha256 || binding.bytes !== child.bytes) {
      issue('native-hash', `Native diagram payload is corrupt: ${id}.`, 'Re-render the native diagram and freeze its original HTML bytes.', ids.get(id), 'diagram');
      continue;
    }
    if (checkNative && child.bytes > MAX_NATIVE_CHILD_HTML_BYTES) {
      childReceipts.push({ id, receipt: null });
      issue(
        'native-check',
        `Native diagram exceeds the ${MAX_NATIVE_CHILD_HTML_BYTES}-byte check limit (${child.bytes} bytes): ${id}.`,
        'Simplify or split the nested native diagram so its rendered HTML stays at or below 16 MiB.',
        ids.get(id),
        'diagram',
      );
      continue;
    }
    if (isExplainerHtml(child.html)) {issue('native-family',`Nested explainers are not native diagrams: ${id}.`,'Use an existing Archify native diagram type.',ids.get(id),'diagram');continue;}
    if (checkNative) {
      let receipt = null;
      try {
        receipt = checkNativeChild(child.html, {
          file: `<explainer:${id}>`, artifact: { sha256: child.sha256, bytes: child.bytes },
        });
      } catch {
        receipt = null;
      }
      childReceipts.push({ id, receipt });
      const { issues, metrics } = receipt?.composition || {};
      const incomplete = completeNative && receipt?.composition?.profile === 'showcase'
        && (issues?.length !== 0 || metrics?.desktopReadabilityIssues !== 0 || metrics?.viewportHeightIssues !== 0);
      if (!receipt?.ok || receipt.artifact?.sha256 !== child.sha256
        || receipt.composition?.profile !== profile || incomplete) {
        issue('native-check', `Native diagram failed its existing composition checks: ${id}.`,
          'Fix the nested diagram using the native checker diagnostics.', ids.get(id), 'diagram');
      }
    }
  }
  add('explainer_native_diagrams',before,childReceipts.map(({id,receipt})=>`${id}: ${receipt?.ok ? 'pass':'fail'}`));
  if (profile === 'showcase') {
    before = diagnostics.length;
    for (const view of views) {
      for (const e of [...view.elements, ...view.shadowElements]) {
        const scopedIds = e.shadowRoot ? view.shadowIdsByRoot.get(e.shadowRoot) : view.ids;
        for (const attr of ['aria-labelledby', 'aria-describedby']) {
          const refs = (e.attrs[attr] || '').trim().split(/\s+/u).filter(Boolean);
          for (const ref of refs) {
            if (!scopedIds?.has(ref)) issue('unresolved-idref', `${attr} has a missing target: ${ref}`, 'Restore the named caption or description.', e);
          }
        }
      }
    }
    add('explainer_caption_targets', before);
  }
  const errors=diagnostics.length;
  return {ok:errors===0,file,family:'explainer',artifact,checks,composition:{schemaVersion:1,profile,status:errors ? 'fail':'pass',summary:{errors,warnings:0},issues:diagnostics,nativeDiagrams:childReceipts},diagnostics};
}
function decodeURIComponentSafe(value) { try {return decodeURIComponent(value);} catch {return value;} }
