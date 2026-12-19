import { analyzeSvgPath } from '../../archify/renderers/shared/svg-path-analysis.mjs';
import { prepareCrossingPath, visibleCrossings } from '../../archify/renderers/shared/route-crossings.mjs';

const IDENTITY = [1, 0, 0, 1, 0, 0];
const SKIP_CONTAINERS = new Set(['defs', 'style', 'clippath', 'mask', 'marker', 'pattern', 'title', 'desc', 'metadata', 'script']);
const NUMBER_RE = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
const PATH_TOKEN_RE = /[MLHVQCSTAZmlhvqcstaz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;

function decodeEntities(str) {
  return String(str ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

function mulMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function parseTransform(attr) {
  if (!attr) return IDENTITY;
  let result = IDENTITY;
  const fnRe = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match;
  while ((match = fnRe.exec(attr)) !== null) {
    const fn = match[1].toLowerCase();
    const nums = (match[2].match(NUMBER_RE) || []).map(Number);
    let m = IDENTITY;
    if (fn === 'translate' && nums.length >= 1) {
      m = [1, 0, 0, 1, nums[0], nums[1] ?? 0];
    } else if (fn === 'scale' && nums.length >= 1) {
      m = [nums[0], 0, 0, nums[1] ?? nums[0], 0, 0];
    } else if (fn === 'matrix' && nums.length === 6) {
      m = nums;
    } else if (fn === 'rotate' && nums.length >= 1) {
      const rad = (nums[0] * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const r = [c, s, -s, c, 0, 0];
      if (nums.length >= 3) {
        m = mulMatrix(mulMatrix([1, 0, 0, 1, nums[1], nums[2]], r), [1, 0, 0, 1, -nums[1], -nums[2]]);
      } else {
        m = r;
      }
    } else if (fn === 'skewx' && nums.length >= 1) {
      m = [1, 0, Math.tan((nums[0] * Math.PI) / 180), 1, 0, 0];
    } else if (fn === 'skewy' && nums.length >= 1) {
      m = [1, Math.tan((nums[0] * Math.PI) / 180), 0, 1, 0, 0];
    }
    result = mulMatrix(result, m);
  }
  return result;
}

function parseAttributes(raw) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(raw)) !== null) {
    attrs[match[1]] = decodeEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

function parseStyleDecl(styleStr) {
  const decl = {};
  if (!styleStr) return decl;
  for (const part of styleStr.split(';')) {
    const idx = part.indexOf(':');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (key && val) decl[key] = val;
  }
  return decl;
}

function parseFontSizePx(val) {
  if (!val) return null;
  const match = String(val).trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(px|pt|em|rem|%)?$/i);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = (match[2] || 'px').toLowerCase();
  if (unit === 'pt') return num * (96 / 72);
  if (unit === 'em' || unit === 'rem') return num * 16;
  if (unit === '%') return (num / 100) * 16;
  return num;
}

function parseCssFontRules(cssText) {
  const rules = [];
  const cleaned = String(cssText || '').replace(/\/\*[\s\S]*?\*\//g, '');
  const ruleRe = /([^{}]+)\{([^{}]+)\}/g;
  let match;
  while ((match = ruleRe.exec(cleaned)) !== null) {
    const selectorList = match[1].trim();
    if (!selectorList || selectorList.startsWith('@')) continue;
    const decl = parseStyleDecl(match[2]);
    const fontSize = parseFontSizePx(decl['font-size']);
    if (!fontSize) continue;
    for (const rawSel of selectorList.split(',')) {
      const sel = rawSel.trim();
      const classMatch = sel.match(/\.([A-Za-z0-9_-]+)/g);
      const tagMatch = sel.match(/(?:^|[\s>+~])([a-zA-Z][a-zA-Z0-9_-]*)$/);
      if (classMatch) {
        rules.push({ classes: classMatch.map(c => c.slice(1)), tag: tagMatch ? tagMatch[1].toLowerCase() : null, specificity: classMatch.length * 10 + (tagMatch ? 1 : 0), fontSize });
      } else if (tagMatch && (tagMatch[1].toLowerCase() === 'text' || tagMatch[1].toLowerCase() === 'tspan')) {
        rules.push({ classes: [], tag: tagMatch[1].toLowerCase(), specificity: 1, fontSize });
      }
    }
  }
  return rules;
}

function resolveCssFontSize(cssRules, tag, classSet) {
  let best = null;
  for (const rule of cssRules) {
    if (rule.tag && rule.tag !== tag) continue;
    if (!rule.classes.every(c => classSet.has(c))) continue;
    if (!best || rule.specificity >= best.specificity) best = rule;
  }
  return best ? best.fontSize : null;
}

function parseSvgTree(svgSource) {
  const stripped = String(svgSource || '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, body) => body.replace(/</g, '&lt;').replace(/>/g, '&gt;'));

  const cssBlocks = [];
  const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let styleMatch;
  while ((styleMatch = styleRe.exec(String(svgSource || ''))) !== null) {
    cssBlocks.push(styleMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
  }

  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const tagRe = /<\/?([a-zA-Z_:][-a-zA-Z0-9_:.]*)((?:\s+[^"'<>]+="[^"]*"|\s+[^"'<>]+='[^']*'|[^<>/"'])*)\s*(\/?)>/g;
  let lastIndex = 0;
  let match;

  let xmlError = null;
  while ((match = tagRe.exec(stripped)) !== null) {
    const between = stripped.slice(lastIndex, match.index);
    if (between && stack.length > 1) {
      stack[stack.length - 1].text += decodeEntities(between);
    }
    lastIndex = tagRe.lastIndex;
    const rawTag = match[0];
    const tag = match[1];
    const isClose = rawTag.startsWith('</');
    const isSelfClose = match[3] === '/';
    if (isClose) {
      if (stack.length <= 1 || stack[stack.length - 1].tag !== tag) {
        xmlError = `Mismatched closing tag </${tag}>`;
        break;
      }
      stack.pop();
    } else {
      const node = { tag, attrs: parseAttributes(match[2] || ''), children: [], text: '' };
      stack[stack.length - 1].children.push(node);
      if (!isSelfClose) stack.push(node);
    }
  }
  if (!xmlError && stack.length !== 1) {
    xmlError = `Unclosed tag <${stack[stack.length - 1].tag}>`;
  }

  const svgNode = xmlError ? null : (root.children.find(c => c.tag.toLowerCase() === 'svg') || null);
  return { svgNode, xmlError, cssRules: parseCssFontRules(cssBlocks.join('\n')) };
}

function collectText(node) {
  let out = node.text || '';
  for (const child of node.children || []) out += collectText(child);
  return out;
}

function parseViewBox(svgNode) {
  const vb = svgNode.attrs.viewBox;
  if (vb) {
    const nums = (vb.match(NUMBER_RE) || []).map(Number);
    if (nums.length === 4 && nums[2] > 0 && nums[3] > 0) {
      return { x: nums[0], y: nums[1], width: nums[2], height: nums[3], source: 'viewBox' };
    }
  }
  const w = parseFloat(svgNode.attrs.width);
  const h = parseFloat(svgNode.attrs.height);
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    return { x: 0, y: 0, width: w, height: h, source: 'width-height' };
  }
  return null;
}

function cubicPoint(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return [
    u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
    u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
  ];
}

function flattenCubic(p0, p1, p2, p3, steps = 8) {
  const cmds = [];
  let prev = p0;
  for (let i = 1; i <= steps; i += 1) {
    const next = cubicPoint(p0, p1, p2, p3, i / steps);
    cmds.push({ start: prev, end: next });
    prev = next;
  }
  return cmds;
}

function flattenArc(p1, rxRaw, ryRaw, xRotDeg, largeArcFlag, sweepFlag, p2, steps = 12) {
  let rx = Math.abs(rxRaw);
  let ry = Math.abs(ryRaw);
  if (rx === 0 || ry === 0 || (p1[0] === p2[0] && p1[1] === p2[1])) {
    return [{ start: p1, end: p2 }];
  }
  const phi = (xRotDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx = (p1[0] - p2[0]) / 2;
  const dy = (p1[1] - p2[1]) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;

  // Ensure radii are large enough (SVG F.6.6 correction).
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2;
  const coef = (largeArcFlag === sweepFlag ? -1 : 1) * (den > 0 ? Math.sqrt(num / den) : 0);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);
  const cx = cosPhi * cxp - sinPhi * cyp + (p1[0] + p2[0]) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (p1[1] + p2[1]) / 2;

  const angle = (ux, uy, vx, vy) => {
    const dot = ux * vx + uy * vy;
    const mag = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const clamped = mag > 0 ? Math.max(-1, Math.min(1, dot / mag)) : 1;
    return (ux * vy - uy * vx < 0 ? -1 : 1) * Math.acos(clamped);
  };
  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = angle(
    (x1p - cxp) / rx, (y1p - cyp) / ry,
    (-x1p - cxp) / rx, (-y1p - cyp) / ry,
  );
  if (!sweepFlag && dTheta > 0) dTheta -= 2 * Math.PI;
  else if (sweepFlag && dTheta < 0) dTheta += 2 * Math.PI;

  const cmds = [];
  let prev = p1;
  for (let s = 1; s <= steps; s += 1) {
    const t = theta1 + (dTheta * s) / steps;
    const cosT = Math.cos(t);
    const sinT = Math.sin(t);
    const next = s === steps ? p2 : [
      cx + cosPhi * rx * cosT - sinPhi * ry * sinT,
      cy + sinPhi * rx * cosT + cosPhi * ry * sinT,
    ];
    cmds.push({ start: prev, end: next });
    prev = next;
  }
  return cmds;
}

function parseExtendedPathCommands(d) {
  if (!d) return { commands: [], closed: false };
  // Fast path: reuse Archify's strict path analyzer when only M/L/H/V/Q/Z are used.
  const strict = analyzeSvgPath(d);
  if (strict.ok) {
    const commands = strict.subpaths.flatMap(sp => sp.commands.map(c =>
      c.control ? { start: c.start, control: c.control, end: c.end } : { start: c.start, end: c.end }));
    const closed = strict.subpaths.some(sp => sp.closed);
    return { commands, closed };
  }

  // Fallback for C/c/S/s/T/t/A/a emitted by Mermaid, Graphviz, and PlantUML.
  const tokens = String(d).match(PATH_TOKEN_RE) || [];
  const commands = [];
  let i = 0;
  let cmd = null;
  let cur = [0, 0];
  let start = [0, 0];
  let lastCtrl = null;
  let closed = false;
  const readNum = () => Number(tokens[i++]);
  const isCmd = t => t && /^[MLHVQCSTAZmlhvqcstaz]$/.test(t);

  while (i < tokens.length) {
    if (isCmd(tokens[i])) cmd = tokens[i++];
    if (!cmd) break;
    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;
    if (upper === 'Z') {
      if (Math.hypot(start[0] - cur[0], start[1] - cur[1]) > 1e-6) {
        commands.push({ start: cur, end: start });
      }
      cur = start;
      closed = true;
      lastCtrl = null;
      cmd = null;
      continue;
    }
    if (upper === 'M') {
      const x = readNum() + (rel ? cur[0] : 0);
      const y = readNum() + (rel ? cur[1] : 0);
      if (!Number.isFinite(x) || !Number.isFinite(y)) break;
      cur = [x, y];
      start = cur;
      lastCtrl = null;
      cmd = rel ? 'l' : 'L';
      continue;
    }
    if (upper === 'L') {
      const x = readNum() + (rel ? cur[0] : 0);
      const y = readNum() + (rel ? cur[1] : 0);
      if (!Number.isFinite(x) || !Number.isFinite(y)) break;
      const next = [x, y];
      commands.push({ start: cur, end: next });
      cur = next;
      lastCtrl = null;
    } else if (upper === 'H') {
      const x = readNum() + (rel ? cur[0] : 0);
      if (!Number.isFinite(x)) break;
      const next = [x, cur[1]];
      commands.push({ start: cur, end: next });
      cur = next;
      lastCtrl = null;
    } else if (upper === 'V') {
      const y = readNum() + (rel ? cur[1] : 0);
      if (!Number.isFinite(y)) break;
      const next = [cur[0], y];
      commands.push({ start: cur, end: next });
      cur = next;
      lastCtrl = null;
    } else if (upper === 'Q') {
      const cx = readNum() + (rel ? cur[0] : 0);
      const cy = readNum() + (rel ? cur[1] : 0);
      const x = readNum() + (rel ? cur[0] : 0);
      const y = readNum() + (rel ? cur[1] : 0);
      if (![cx, cy, x, y].every(Number.isFinite)) break;
      const next = [x, y];
      commands.push({ start: cur, control: [cx, cy], end: next });
      lastCtrl = [cx, cy];
      cur = next;
    } else if (upper === 'T') {
      const ctrl = lastCtrl ? [2 * cur[0] - lastCtrl[0], 2 * cur[1] - lastCtrl[1]] : cur;
      const x = readNum() + (rel ? cur[0] : 0);
      const y = readNum() + (rel ? cur[1] : 0);
      if (!Number.isFinite(x) || !Number.isFinite(y)) break;
      const next = [x, y];
      commands.push({ start: cur, control: ctrl, end: next });
      lastCtrl = ctrl;
      cur = next;
    } else if (upper === 'C') {
      const c1x = readNum() + (rel ? cur[0] : 0);
      const c1y = readNum() + (rel ? cur[1] : 0);
      const c2x = readNum() + (rel ? cur[0] : 0);
      const c2y = readNum() + (rel ? cur[1] : 0);
      const x = readNum() + (rel ? cur[0] : 0);
      const y = readNum() + (rel ? cur[1] : 0);
      if (![c1x, c1y, c2x, c2y, x, y].every(Number.isFinite)) break;
      const next = [x, y];
      commands.push(...flattenCubic(cur, [c1x, c1y], [c2x, c2y], next));
      lastCtrl = [c2x, c2y];
      cur = next;
    } else if (upper === 'S') {
      const c1 = lastCtrl ? [2 * cur[0] - lastCtrl[0], 2 * cur[1] - lastCtrl[1]] : cur;
      const c2x = readNum() + (rel ? cur[0] : 0);
      const c2y = readNum() + (rel ? cur[1] : 0);
      const x = readNum() + (rel ? cur[0] : 0);
      const y = readNum() + (rel ? cur[1] : 0);
      if (![c2x, c2y, x, y].every(Number.isFinite)) break;
      const next = [x, y];
      commands.push(...flattenCubic(cur, c1, [c2x, c2y], next));
      lastCtrl = [c2x, c2y];
      cur = next;
    } else if (upper === 'A') {
      const rx = readNum();
      const ry = readNum();
      const xRot = readNum();
      const largeArc = readNum() !== 0;
      const sweep = readNum() !== 0;
      const x = readNum() + (rel ? cur[0] : 0);
      const y = readNum() + (rel ? cur[1] : 0);
      if (![rx, ry, xRot, x, y].every(Number.isFinite)) break;
      const next = [x, y];
      commands.push(...flattenArc(cur, rx, ry, xRot, largeArc, sweep, next));
      cur = next;
      lastCtrl = null;
    } else {
      break;
    }
  }
  return { commands, closed };
}

function transformBox(x, y, width, height, m) {
  const corners = [
    applyMatrix(m, x, y),
    applyMatrix(m, x + width, y),
    applyMatrix(m, x + width, y + height),
    applyMatrix(m, x, y + height),
  ];
  const xs = corners.map(p => p[0]);
  const ys = corners.map(p => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function boxesOverlap(a, b, epsilon = 0.5) {
  const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return ox > epsilon && oy > epsilon;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function estimateTextWidth(text, fontSize) {
  let units = 0;
  for (const ch of text) {
    if (/[\u3000-\u9fff\uff00-\uffef]/.test(ch)) units += 1.0;
    else if (/[ilI1.,:;|!'`]/.test(ch)) units += 0.34;
    else if (/[mwMW]/.test(ch)) units += 0.82;
    else if (ch === ' ') units += 0.32;
    else units += 0.58;
  }
  return Math.max(fontSize * 0.5, units * fontSize);
}

function parsePoints(pointsStr) {
  const nums = (String(pointsStr || '').match(NUMBER_RE) || []).map(Number);
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
  return pts;
}

export function evaluateSvg(svgSource) {
  const { svgNode, xmlError, cssRules } = parseSvgTree(svgSource);
  if (xmlError) {
    return { validSvg: false, error: `Malformed SVG XML: ${xmlError}` };
  }
  if (!svgNode) {
    return { validSvg: false, error: 'Missing root <svg> element' };
  }
  const viewBox = parseViewBox(svgNode);
  if (!viewBox) {
    return { validSvg: false, error: 'SVG missing valid viewBox or positive width/height' };
  }

  const elementCounts = { rects: 0, shapes: 0, texts: 0, paths: 0, polylines: 0, lines: 0 };
  const texts = [];
  const edgeRoutes = [];
  const candidateLines = [];
  const arrowheadPolygons = [];
  const contentBoxes = [];
  let unmeasuredForeignObjectTexts = 0;
  const markers = {
    archifyNodes: 0,
    archifyEdges: 0,
    mermaidNodes: 0,
    mermaidEdges: 0,
    d2Nodes: 0,
    graphvizNodes: 0,
    graphvizEdges: 0,
    plantumlNodes: 0,
  };

  function isHidden(node, parentStyle) {
    const inline = parseStyleDecl(node.attrs.style);
    const display = inline.display ?? node.attrs.display ?? parentStyle.display;
    const visibility = inline.visibility ?? node.attrs.visibility ?? parentStyle.visibility;
    const opacity = inline.opacity ?? node.attrs.opacity;
    if (display === 'none' || visibility === 'hidden') return true;
    if (opacity !== undefined && Number(opacity) === 0) return true;
    return false;
  }

  function isStrokeOnlyEdge(node, inline, closed) {
    if (closed) return false;
    if ((node.attrs['data-edge-from'] && node.attrs['data-edge-to'])
      || (node.attrs['data-composition-edge-from'] && node.attrs['data-composition-edge-to'])) return true;
    const fill = (inline.fill ?? node.attrs.fill ?? '').toLowerCase();
    const stroke = (inline.stroke ?? node.attrs.stroke ?? '').toLowerCase();
    const hasMarker = Boolean(inline['marker-end'] || node.attrs['marker-end']);
    const isNoFill = fill === 'none' || fill === 'transparent';
    const hasStroke = Boolean(stroke && stroke !== 'none' && stroke !== 'transparent');
    return hasMarker || (isNoFill && hasStroke);
  }

  function isFullCanvasBackground(box) {
    return box.width >= viewBox.width * 0.98
      && box.height >= viewBox.height * 0.98
      && box.x <= viewBox.x + 2
      && box.y <= viewBox.y + 2;
  }

  function walk(node, matrix, inheritedFontPx, parentStyle, insideEdgeGroup, insideNodeGroup, insideLegend) {
    const tag = node.tag;
    const lower = tag.toLowerCase();
    if (SKIP_CONTAINERS.has(lower)) return;
    if (isHidden(node, parentStyle)) return;

    const inline = parseStyleDecl(node.attrs.style);
    const nextMatrix = lower === 'svg' ? matrix : mulMatrix(matrix, parseTransform(node.attrs.transform));
    const classSet = new Set(String(node.attrs.class || '').split(/\s+/).filter(Boolean));
    const explicitFont = parseFontSizePx(inline['font-size']) ?? parseFontSizePx(node.attrs['font-size']);
    const cssFont = resolveCssFontSize(cssRules, lower, classSet);
    const fontPx = explicitFont ?? cssFont ?? inheritedFontPx;
    const nextStyle = {
      display: inline.display ?? node.attrs.display ?? parentStyle.display,
      visibility: inline.visibility ?? node.attrs.visibility ?? parentStyle.visibility,
      fill: inline.fill ?? node.attrs.fill ?? parentStyle.fill,
      stroke: inline.stroke ?? node.attrs.stroke ?? parentStyle.stroke,
    };

    const isArchifyNode = node.attrs['data-node-id'] !== undefined;
    const hasArchifyEdgeEndpoints = (node.attrs['data-edge-from'] !== undefined && node.attrs['data-edge-to'] !== undefined)
      || (node.attrs['data-composition-edge-from'] !== undefined && node.attrs['data-composition-edge-to'] !== undefined);
    const isArchifyEdge = hasArchifyEdgeEndpoints && lower !== 'g';
    const isMermaidNode = classSet.has('node') || classSet.has('actor') || classSet.has('statediagram-state');
    const isMermaidEdge = classSet.has('edgePath') || classSet.has('flowchart-link') || classSet.has('messageLine0') || classSet.has('messageLine1');
    const isGraphvizNode = lower === 'g' && classSet.has('node');
    const isGraphvizEdge = lower === 'g' && classSet.has('edge');
    const isD2Node = lower === 'g' && classSet.has('shape');
    const isPlantumlNode = lower === 'g' && (classSet.has('entity') || classSet.has('participant'));
    const nowLegend = insideLegend || node.attrs['data-legend'] !== undefined || classSet.has('legend');

    if (isArchifyNode) markers.archifyNodes += 1;
    if (isArchifyEdge && !nowLegend) markers.archifyEdges += 1;
    if (isGraphvizNode) markers.graphvizNodes += 1;
    else if (isMermaidNode && lower === 'g') markers.mermaidNodes += 1;
    if (isGraphvizEdge) markers.graphvizEdges += 1;
    else if (isMermaidEdge) markers.mermaidEdges += 1;
    if (isD2Node) markers.d2Nodes += 1;
    if (isPlantumlNode) markers.plantumlNodes += 1;

    const nowEdgeGroup = insideEdgeGroup || isGraphvizEdge || classSet.has('edgePath');
    const nowNodeGroup = insideNodeGroup || isArchifyNode || isGraphvizNode || (isMermaidNode && lower === 'g') || isD2Node || isPlantumlNode;

    if (lower === 'foreignobject') {
      const foText = collectText(node).replace(/\s+/g, ' ').trim();
      if (foText) unmeasuredForeignObjectTexts += 1;
      return;
    }

    if (lower === 'rect') {
      elementCounts.rects += 1;
      elementCounts.shapes += 1;
      const x = Number(node.attrs.x || 0);
      const y = Number(node.attrs.y || 0);
      const w = Number(node.attrs.width || 0);
      const h = Number(node.attrs.height || 0);
      const box = transformBox(x, y, w, h, nextMatrix);
      const isBg = classSet.has('archify-bake-background') || isFullCanvasBackground(box);
      if (!isBg && w > 0 && h > 0) {
        contentBoxes.push(box);
      }
    } else if (lower === 'circle' || lower === 'ellipse') {
      elementCounts.shapes += 1;
      const cx = Number(node.attrs.cx || 0);
      const cy = Number(node.attrs.cy || 0);
      const rx = lower === 'circle' ? Number(node.attrs.r || 0) : Number(node.attrs.rx || 0);
      const ry = lower === 'circle' ? rx : Number(node.attrs.ry || 0);
      if (rx > 0 && ry > 0) contentBoxes.push(transformBox(cx - rx, cy - ry, rx * 2, ry * 2, nextMatrix));
    } else if (lower === 'polygon') {
      elementCounts.shapes += 1;
      const pts = parsePoints(node.attrs.points).map(([x, y]) => applyMatrix(nextMatrix, x, y));
      if (pts.length) {
        const xs = pts.map(p => p[0]);
        const ys = pts.map(p => p[1]);
        const box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
        if (!isFullCanvasBackground(box)) {
          contentBoxes.push(box);
          // Small triangular/chevron polygons may be standalone PlantUML arrowheads.
          if (pts.length <= 6 && box.width <= 24 && box.height <= 24) {
            arrowheadPolygons.push({ box, pts });
          }
        }
      }
    } else if (lower === 'line') {
      elementCounts.lines += 1;
      const p1 = applyMatrix(nextMatrix, Number(node.attrs.x1 || 0), Number(node.attrs.y1 || 0));
      const p2 = applyMatrix(nextMatrix, Number(node.attrs.x2 || 0), Number(node.attrs.y2 || 0));
      const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      if (len > 2 && !nowNodeGroup && !nowLegend) {
        if (isStrokeOnlyEdge(node, { ...nextStyle, ...inline }, false) || nowEdgeGroup) {
          edgeRoutes.push({ commands: [{ start: p1, end: p2 }], isExplicit: isArchifyEdge || nowEdgeGroup || Boolean(node.attrs['marker-end']) });
        } else {
          // Track horizontal/diagonal stroked lines to pair with standalone PlantUML arrowheads.
          const stroke = (inline.stroke ?? node.attrs.stroke ?? nextStyle.stroke ?? '').toLowerCase();
          if (stroke && stroke !== 'none' && stroke !== 'transparent' && Math.abs(p2[0] - p1[0]) > 4) {
            candidateLines.push({ p1, p2 });
          }
        }
      }
      if (len > 0) {
        contentBoxes.push({ x: Math.min(p1[0], p2[0]), y: Math.min(p1[1], p2[1]), width: Math.abs(p2[0] - p1[0]), height: Math.abs(p2[1] - p1[1]) });
      }
    } else if (lower === 'polyline') {
      elementCounts.polylines += 1;
      const pts = parsePoints(node.attrs.points).map(([x, y]) => applyMatrix(nextMatrix, x, y));
      if (pts.length >= 2) {
        const commands = pts.slice(1).map((end, idx) => ({ start: pts[idx], end }));
        if (!nowNodeGroup && !nowLegend && (isStrokeOnlyEdge(node, { ...nextStyle, ...inline }, false) || nowEdgeGroup)) {
          edgeRoutes.push({ commands, isExplicit: isArchifyEdge || nowEdgeGroup || Boolean(node.attrs['marker-end']) });
        }
        const xs = pts.map(p => p[0]);
        const ys = pts.map(p => p[1]);
        contentBoxes.push({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) });
      }
    } else if (lower === 'path') {
      elementCounts.paths += 1;
      const parsed = parseExtendedPathCommands(node.attrs.d);
      if (parsed.commands.length) {
        const transformed = parsed.commands.map(c => ({
          start: applyMatrix(nextMatrix, c.start[0], c.start[1]),
          end: applyMatrix(nextMatrix, c.end[0], c.end[1]),
          ...(c.control ? { control: applyMatrix(nextMatrix, c.control[0], c.control[1]) } : {}),
        }));
        const xs = [];
        const ys = [];
        for (const c of transformed) {
          xs.push(c.start[0], c.end[0]);
          ys.push(c.start[1], c.end[1]);
          if (c.control) { xs.push(c.control[0]); ys.push(c.control[1]); }
        }
        const box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
        if (box.width > 0 || box.height > 0) contentBoxes.push(box);
        if (!nowNodeGroup && !nowLegend && !parsed.closed && (isArchifyEdge || isStrokeOnlyEdge(node, { ...nextStyle, ...inline }, parsed.closed))) {
          const totalLen = transformed.reduce((sum, c) => sum + Math.hypot(c.end[0] - c.start[0], c.end[1] - c.start[1]), 0);
          if (totalLen > 8) {
            edgeRoutes.push({ commands: transformed, isExplicit: isArchifyEdge || nowEdgeGroup || Boolean(node.attrs['marker-end']) });
          }
        }
      }
    } else if (lower === 'text') {
      const content = collectText(node).replace(/\s+/g, ' ').trim();
      if (content) {
        elementCounts.texts += 1;
        const scale = Math.hypot(nextMatrix[0], nextMatrix[1]) || 1;
        const effectiveFont = (fontPx || 12) * scale;
        const x = Number(node.attrs.x || 0);
        const y = Number(node.attrs.y || 0);
        const [tx, ty] = applyMatrix(nextMatrix, x, y);
        const width = estimateTextWidth(content, effectiveFont);
        const anchor = (inline['text-anchor'] ?? node.attrs['text-anchor'] ?? 'start').toLowerCase();
        const left = anchor === 'middle' ? tx - width / 2 : anchor === 'end' ? tx - width : tx;
        const height = effectiveFont * 1.15;
        const top = ty - effectiveFont * 0.85;
        const rect = { x: left, y: top, width, height };
        texts.push({ text: content, fontSize: effectiveFont, rect });
        contentBoxes.push(rect);
      }
      // Do not recurse into <tspan> children for duplicate text box / font records.
      return;
    }

    for (const child of node.children || []) {
      walk(child, nextMatrix, fontPx, nextStyle, nowEdgeGroup, nowNodeGroup, nowLegend);
    }
  }

  walk(svgNode, IDENTITY, 14, {}, false, false, false);

  // Pair PlantUML-style standalone arrowhead polygons with horizontal/diagonal message lines.
  const pointNearBox = (p, box, pad = 6) => p[0] >= box.x - pad && p[0] <= box.x + box.width + pad
    && p[1] >= box.y - pad && p[1] <= box.y + box.height + pad;
  for (const line of candidateLines) {
    if (arrowheadPolygons.some(a => pointNearBox(line.p2, a.box) || pointNearBox(line.p1, a.box))) {
      edgeRoutes.push({ commands: [{ start: line.p1, end: line.p2 }], isExplicit: true });
    }
  }

  const fontSizes = texts.map(t => t.fontSize).filter(n => Number.isFinite(n) && n > 0);
  const scaleFor = (fitW, fitH) => Math.min(fitW / viewBox.width, fitH / viewBox.height);
  const desktopScale = scaleFor(1280, 720);
  const laptopScale = scaleFor(1152, 592);

  let textBoxOverlaps = 0;
  const overlapSamples = [];
  for (let i = 0; i < texts.length; i += 1) {
    for (let j = i + 1; j < texts.length; j += 1) {
      if (boxesOverlap(texts[i].rect, texts[j].rect, 0.5)) {
        textBoxOverlaps += 1;
        if (overlapSamples.length < 5) {
          overlapSamples.push([texts[i].text.slice(0, 40), texts[j].text.slice(0, 40)]);
        }
      }
    }
  }

  // Prefer explicitly tagged edge routes when present; otherwise use open stroke-only routes.
  const explicitRoutes = edgeRoutes.filter(r => r.isExplicit);
  const selectedRoutes = explicitRoutes.length ? explicitRoutes : edgeRoutes;
  const maxRoutes = 120;
  const cappedRoutes = selectedRoutes.slice(0, maxRoutes);
  const prepared = cappedRoutes.map(r => prepareCrossingPath(r.commands));
  let properCrossings = 0;
  for (let i = 0; i < prepared.length; i += 1) {
    for (let j = i + 1; j < prepared.length; j += 1) {
      properCrossings += visibleCrossings(prepared[i], prepared[j]).length;
    }
  }

  // Content bounding box & canvas utilization & clipping.
  let clippingCount = 0;
  const eps = 1.0;
  for (const t of texts) {
    if (
      t.rect.x < viewBox.x - eps
      || t.rect.y < viewBox.y - eps
      || t.rect.x + t.rect.width > viewBox.x + viewBox.width + eps
      || t.rect.y + t.rect.height > viewBox.y + viewBox.height + eps
    ) {
      clippingCount += 1;
    }
  }
  let canvasUtilization = 0;
  if (contentBoxes.length) {
    const minX = Math.max(viewBox.x, Math.min(...contentBoxes.map(b => b.x)));
    const minY = Math.max(viewBox.y, Math.min(...contentBoxes.map(b => b.y)));
    const maxX = Math.min(viewBox.x + viewBox.width, Math.max(...contentBoxes.map(b => b.x + b.width)));
    const maxY = Math.min(viewBox.y + viewBox.height, Math.max(...contentBoxes.map(b => b.y + b.height)));
    if (maxX > minX && maxY > minY) {
      canvasUtilization = Math.min(1, ((maxX - minX) * (maxY - minY)) / (viewBox.width * viewBox.height));
    }
  }

  let nodeCountDetected = 0;
  let nodeDetectionMethod = 'heuristic-rects';
  if (markers.archifyNodes) {
    nodeCountDetected = markers.archifyNodes;
    nodeDetectionMethod = 'archify:data-node-id';
  } else if (markers.graphvizNodes) {
    nodeCountDetected = markers.graphvizNodes;
    nodeDetectionMethod = 'graphviz:g.node';
  } else if (markers.mermaidNodes) {
    nodeCountDetected = markers.mermaidNodes;
    nodeDetectionMethod = 'mermaid:g.node|actor';
  } else if (markers.d2Nodes) {
    nodeCountDetected = markers.d2Nodes;
    nodeDetectionMethod = 'd2:g.shape';
  } else if (markers.plantumlNodes) {
    nodeCountDetected = markers.plantumlNodes;
    nodeDetectionMethod = 'plantuml:g.entity|participant';
  } else {
    nodeCountDetected = Math.max(0, elementCounts.rects - 1);
  }

  let edgeCountDetected = selectedRoutes.length;
  let edgeDetectionMethod = explicitRoutes.length ? 'native-or-marker-end' : 'stroke-only-open-path';
  if (markers.archifyEdges) {
    edgeCountDetected = markers.archifyEdges;
    edgeDetectionMethod = 'archify:data-edge-from';
  } else if (markers.graphvizEdges) {
    edgeCountDetected = markers.graphvizEdges;
    edgeDetectionMethod = 'graphviz:g.edge';
  }

  return {
    validSvg: true,
    viewBox: {
      x: round(viewBox.x),
      y: round(viewBox.y),
      width: round(viewBox.width),
      height: round(viewBox.height),
      aspectRatio: round(viewBox.width / viewBox.height, 3),
      source: viewBox.source,
    },
    elementCounts,
    nodeCountDetected,
    nodeDetectionMethod,
    edgeCountDetected,
    edgeDetectionMethod,
    rawFontPx: {
      min: fontSizes.length ? round(Math.min(...fontSizes)) : null,
      median: round(median(fontSizes)),
      max: fontSizes.length ? round(Math.max(...fontSizes)) : null,
      count: fontSizes.length,
    },
    projectedFontPx: {
      desktop1440x900: {
        fitScale: round(desktopScale, 3),
        min: fontSizes.length ? round(Math.min(...fontSizes) * desktopScale) : null,
        median: round(median(fontSizes) !== null ? median(fontSizes) * desktopScale : null),
      },
      laptop1280x720: {
        fitScale: round(laptopScale, 3),
        min: fontSizes.length ? round(Math.min(...fontSizes) * laptopScale) : null,
        median: round(median(fontSizes) !== null ? median(fontSizes) * laptopScale : null),
      },
    },
    textBoxOverlaps,
    textOverlapSamples: overlapSamples,
    edgeCrossings: {
      properCrossings,
      comparedEdges: cappedRoutes.length,
      skippedEdges: Math.max(0, selectedRoutes.length - cappedRoutes.length),
      method: 'route-crossings-v1',
    },
    canvasUtilization: round(canvasUtilization, 3),
    clippingCount,
    unmeasuredForeignObjectTexts,
  };
}
