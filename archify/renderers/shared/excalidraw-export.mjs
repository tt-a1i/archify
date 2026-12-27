import fs from 'node:fs';
import path from 'node:path';
import { parse } from '../../shared/vendor/html-parser.mjs';
import { writeStoryOutput } from './svg-output.mjs';
import { withoutCardMessage, withoutCardRepairs } from './diagnostics.mjs';
import { resolveOutputPath } from './output-path.mjs';
import { createOwnedTempDirectory } from './owned-temp-directory.mjs';
import { BAKE_PRESETS, BAKE_THEMES, loadViewerStyles, resolveThemeVariables } from './svg-bake.mjs';
import { NATIVE_DIAGRAM_TYPES } from './diagram-types.mjs';
import { renderDiagramHtml, SvgExportError } from './svg-export.mjs';

// Parse as inert data. In particular, neither the artifact's scripts nor its
// styles are evaluated by the CLI. The Viewer passes its cleaned SVG directly.
function canonicalSvg(source) {
  if (source?.tagName === 'svg') return source;
  if (typeof source !== 'string') throw new TypeError('Expected an Archify HTML artifact or an SVG.');
  const pending = [parse(source, { sourceCodeLocationInfo: true })];
  const diagrams = [];
  const standalone = [];
  while (pending.length) {
    const node = pending.pop();
    if (node.tagName === 'svg') {
      const parent = node.parentNode;
      if (parent.tagName === 'body') standalone.push(node);
      if (parent.attrs?.some(a => a.name === 'class' && a.value.split(/\s+/).includes('diagram-container'))) {
        diagrams.push(node);
      }
    } else if (node.childNodes) {
      for (const child of node.childNodes) pending.push(child);
    }
  }
  const candidates = diagrams.length ? diagrams : standalone;
  if (candidates.length !== 1 || !candidates[0].sourceCodeLocation?.endTag) {
    throw new Error('Expected one complete canonical Archify diagram SVG.');
  }
  return candidates[0];
}

function drawingOptions({ type, theme = 'light', preset = 'sketch', style, styles = loadViewerStyles() } = {}) {
  if (type === 'canvas') {
    throw new SvgExportError('Excalidraw export is not supported for Open Canvas ("canvas") diagrams. Export SVG or PNG instead.', {
      stage: 'arguments',
      code: 'export/excalidraw-unsupported-canvas',
      diagnostics: [{
        code: 'export/excalidraw-unsupported-canvas',
        message: 'Excalidraw export is only supported for the 10 native structured diagram types, not "canvas".',
        subject: { type: 'canvas' },
        supportedFixes: ['use archify export-svg canvas <input.json> <output> for static dual-theme SVG, or export PNG/SVG from the Viewer'],
      }],
    });
  }
  for (const [option, value, allowed] of [
    ['type', type, NATIVE_DIAGRAM_TYPES], ['--theme', theme, BAKE_THEMES], ['--preset', preset, BAKE_PRESETS], ['--style', style, ['sketch']],
  ]) {
    if (value !== undefined && !allowed.includes(value)) {
      throw new SvgExportError('Invalid ' + option + ' "' + value + '". Expected one of: ' + allowed.join(', '), {
        stage: 'arguments', code: option === 'type' ? 'cli/unknown-diagram-type' : 'cli/unsupported-option',
      });
    }
  }
  const variables = resolveThemeVariables(styles.rules, { theme, preset });
  return { theme, preset, style, variable: name => variables.get(name) };
}

// The string reader and the browser share the conversion below. Only the DOM
// and the source of resolved custom properties differ between the two hosts.
export function svgToExcalidraw(source, options) {
  return excalidrawScene(canonicalSvg(source), drawingOptions(options));
}

// Keep this function self-contained for the standalone Viewer. The DOM subset
// used here is also provided by Archify's bundled HTML parser.
// ARCHIFY:EXCALIDRAW_SCENE_START
export function excalidrawScene(svg, { preset, style, variable }) {
  function attr(el, name) {
    return el?.getAttribute ? el.getAttribute(name) : el?.attrs?.find(a => a.name === name)?.value ?? null;
  }
  if (attr(svg, 'data-diagram-type') === 'canvas') {
    throw new Error('Excalidraw export is not supported for Open Canvas diagrams. Export SVG or PNG instead.');
  }
  const sketch = preset === 'sketch' || style === 'sketch';
  const roughness = sketch || ['pastel', 'playbook', 'notebook'].includes(preset) ? 1 : 0;
  const elements = [];
  const ids = new Set();
  const nodes = [];
  const frames = [];
  const edges = new Map();
  const directions = new Set();
  const captions = [];
  const guides = [];
  const accents = [];
  const sequence = attr(svg, 'data-sequence-column-fit') !== null;
  function has(el, cls) {
    return (attr(el, 'class') || '').split(/\s+/).includes(cls);
  }
  function children(el) {
    return Array.from(el.childNodes).filter(child => child.tagName);
  }
  function content(el, nested = false) {
    if (!el) return '';
    if (el.nodeName === '#text') return el.nodeValue ?? el.value;
    const value = Array.from(el.childNodes || [], child => {
      const gap = attr(child, 'dy') || attr(child, 'y') ? '\n' : attr(child, 'dx') ? ' ' : '';
      return gap + content(child, true);
    }).join('');
    return nested ? value : value.trim();
  }
  function finite(value) {
    const number = Number(value);
    if (value == null || value === '' || !Number.isFinite(number)) throw new Error('Invalid SVG geometry.');
    return number;
  }
  function box(rect) {
    const x = finite(attr(rect, 'x') ?? 0);
    const y = finite(attr(rect, 'y') ?? 0);
    const width = finite(attr(rect, 'width'));
    const height = finite(attr(rect, 'height'));
    if (width <= 0 || height <= 0) throw new Error('Invalid diagram rectangle.');
    return { x, y, width, height };
  }

  // Only emit literal colors. Eight-digit hex carries the palette's alpha
  // independently of the outline, including translucent lane backgrounds.
  function color(name, fallback = '#1e1e1e') {
    const paint = variable('--' + name)?.trim();
    if (/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(paint)) return paint;
    const channels = paint?.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
    if (!channels) return fallback;
    const hex = n => Math.round(n).toString(16).padStart(2, '0');
    return '#' + channels.slice(1, 4).map(hex).join('') + (channels[4] ? hex(255 * Number(channels[4])) : '');
  }
  function tone(el, prefix) {
    return (attr(el, 'class') || '').split(/\s+/).find(cls => cls.startsWith(prefix))?.slice(prefix.length);
  }
  function textColor(el) {
    const key = tone(el, 't-');
    if (key === 'muted' || key === 'dim') return color('text-' + key, color('text-muted'));
    if (key?.startsWith('edge-')) return color(key === 'edge-default' ? 'edge-label' : 'arrow-' + key.slice(5));
    return key ? color(key + '-stroke', color('text')) : color('text');
  }
  function hash(id) {
    let value = 2166136261;
    for (let i = 0; i < id.length; i++) value = Math.imul(value ^ id.charCodeAt(i), 16777619);
    return (value & 0x7fffffff) || 1;
  }
  function add(type, id, fields) {
    if (ids.has(id)) throw new Error('Duplicate diagram element: ' + id);
    ids.add(id);
    const element = {
      id, type, angle: 0, strokeColor: color('text'), backgroundColor: 'transparent',
      fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid', roughness,
      opacity: 100, groupIds: [], frameId: null, index: null, roundness: null,
      seed: hash(id), version: 1, versionNonce: hash('version-' + id),
      isDeleted: false, boundElements: [], updated: 1, link: null, locked: false,
      ...fields,
    };
    for (const n of [element.x, element.y, element.width, element.height]) finite(n);
    if (element.width < 0 || element.height < 0 || (!element.width && !element.height)) {
      throw new Error('Empty or invalid diagram element: ' + id);
    }
    elements.push(element);
    return element;
  }

  // Deterministic advances avoid a canvas/font-loading dependency in either
  // host. Leave the editor room to remeasure Excalifont and CJK fallbacks.
  function advance(line) {
    let width = 0;
    for (const ch of line) {
      width += /[^\u0000-\u02ff]/.test(ch) ? 1 : /[ilj.,'! |:]/.test(ch) ? 0.32 : /[MW@%]/.test(ch) ? 0.92 : 0.62;
    }
    return width;
  }
  function wrap(line, limit) {
    const lines = [];
    let part = '';
    let width = 0;
    for (const word of line.split(' ')) {
      const next = advance(word);
      if (part && width + advance(' ') + next > limit) {
        lines.push(part);
        part = '';
        width = 0;
      }
      width += (part ? advance(' ') : 0) + next;
      part += (part ? ' ' : '') + word;
    }
    return [...lines, part];
  }
  function longest(lines) {
    return lines.reduce((width, line) => Math.max(width, advance(line)), 1);
  }
  function text(value, x, y, size, strokeColor, align = 'left', container = null) {
    if (!value) return;
    let lines = value.split('\n');
    let units = longest(lines);
    const lineHeight = 1.25;
    let fontSize = size;
    if (container?.type === 'rectangle') {
      const w = Math.max(1, container.width - 12);
      const h = Math.max(1, container.height - 10);
      fontSize = Math.min(size, w / units, h / (lineHeight * lines.length));
      // Wrap long descriptions when a second line buys a larger readable
      // label. Keep the authored line breaks for subsequent text edits.
      for (let candidate = Math.min(10, size); candidate > fontSize + 0.5; candidate -= 0.5) {
        const wrapped = lines.flatMap(line => wrap(line, w / candidate));
        if (wrapped.length * lineHeight * candidate > h) continue;
        const widest = longest(wrapped);
        if (widest * candidate > w) continue;
        units = widest;
        lines = wrapped;
        fontSize = candidate;
        break;
      }
    }
    const width = units * fontSize;
    const height = fontSize * lineHeight * lines.length;
    const id = container ? 'text-' + container.id : 'caption-' + elements.length;
    if (container) container.boundElements.push({ type: 'text', id });
    return add('text', id, {
      groupIds: container?.groupIds ?? [],
      x: x - (align === 'center' ? width / 2 : align === 'right' ? width : 0),
      y: y - (container ? height / 2 : fontSize), width, height,
      strokeColor, fontFamily: 5, fontSize, lineHeight, text: lines.join('\n'), originalText: value,
      textAlign: align, verticalAlign: container ? 'middle' : 'top',
      containerId: container?.id ?? null, autoResize: true,
    });
  }
  function caption(el) {
    const first = children(el)[0];
    const anchor = attr(el, 'text-anchor');
    return text(content(el), finite(attr(el, 'x') ?? attr(first, 'x') ?? 0), finite(attr(el, 'y') ?? attr(first, 'y') ?? 0),
      finite(attr(el, 'font-size') || 12), textColor(el), anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left');
  }

  function frame(rect, index) {
    const outline = { ...box(rect), strokeStyle: 'dashed', roundness: { type: 3 } };
    if (attr(rect, 'data-lifecycle-frame') !== null) {
      add('rectangle', 'frame-' + index, {
        ...outline, strokeColor: color('arrow'),
        opacity: Math.round(100 * finite(attr(rect, 'stroke-opacity') ?? 1)),
      });
      return;
    }
    const region = has(rect, 'c-region');
    const security = has(rect, 'c-security-group');
    const kind = region ? 'cloud' : security ? 'security' : 'lane';
    const paint = region ? 'sketch-region' : security ? 'sketch-sg' : 'lane';
    const fill = color(paint + '-fill', color(kind + '-fill'));
    const boundary = add('rectangle', 'frame-' + index, {
      ...outline, strokeColor: color(paint + '-stroke', color(kind + '-stroke')),
      backgroundColor: fill.length === 7 ? fill + '30' : fill,
    });
    const title = attr(rect, 'data-composition-frame-label');
    if (title && !captionValues.has(title)) {
      text(title, boundary.x + 10, boundary.y + 16, 11, boundary.strokeColor);
    }
  }

  function paintedRect(rect, id, kind, fillStyle = 'solid') {
    const width = finite(attr(rect, 'stroke-width') || 1);
    return add('rectangle', id, {
      ...box(rect), roundness: { type: 3 }, fillStyle,
      strokeColor: color(kind + '-stroke', color('external-stroke')),
      backgroundColor: color(kind + '-fill', color('external-fill')),
      // Fractional SVG pen widths can leave empty hachures in the editor.
      strokeWidth: fillStyle === 'hachure' ? Math.max(1, Math.round(width)) : width || 1,
    });
  }

  function changeLabel(change, metadata, el) {
    const mark = change === 'added' ? '+' : change === 'modified' ? '~' : change === 'removed' ? '−' : '';
    const value = metadata || content(el);
    // Without metadata the visible SVG label may already include the badge.
    if (!mark || (!metadata && (value === mark || value.startsWith(mark + ' ')))) return value;
    return value ? mark + ' ' + value : mark;
  }

  function node(group) {
    const parts = children(group);
    const rect = parts.find(el => el.tagName === 'rect' && attr(el, 'data-animate') === 'node')
      || parts.find(el => el.tagName === 'rect' && !has(el, 'c-mask') && attr(el, 'data-tree-stack') === null);
    const kind = tone(rect, 'c-') || attr(group, 'data-node-kind') || 'external';
    const id = 'node-' + attr(group, 'data-node-id');
    const card = paintedRect(rect, id, kind, sketch ? 'hachure' : 'solid');
    const detail = attr(group, 'data-node-detail');
    if (detail) card.customData = { detail };
    const labels = parts.filter(el => el.tagName === 'text');
    const heading = labels.find(el => attr(el, 'data-node-label') !== null) || labels[0];
    const label = changeLabel(attr(group, 'data-change'), attr(group, 'data-node-label'), heading);
    const sublabel = attr(group, 'data-node-sublabel') || content(labels.find(el =>
      el !== heading && attr(el, 'data-node-step') === null && (has(el, 't-muted') || !attr(el, 'class'))));
    const size = finite(attr(heading, 'font-size') || 14);
    // A Waterfall bar encodes duration and can be narrower than one glyph.
    // Bind the name in its own column and group it with the unscaled bar
    // and duration. The full timing description stays on the bar.
    if (attr(group, 'data-waterfall-start') !== null && timeAxis && heading) {
      card.groupIds = ['row-' + id];
      card.customData = { ...card.customData, sublabel };
      const row = box(parts.find(el => has(el, 'wf-row')));
      const x = finite(attr(heading, 'x')) - 6;
      const cell = add('rectangle', 'operation-' + id, {
        x, y: row.y, width: finite(attr(timeAxis, 'x1')) - x - 4, height: row.height,
        strokeColor: 'transparent', groupIds: card.groupIds,
      });
      text(label, cell.x + cell.width / 2, cell.y + cell.height / 2, size, color('text'), 'center', cell);
      for (const el of labels) {
        if (el === heading) continue;
        const entry = caption(el);
        if (entry) entry.groupIds = card.groupIds;
      }
      return;
    }
    const time = labels.find(el => has(el, 'tl-time'));
    const tag = attr(group, 'data-node-tag');
    const lines = [time ? content(time) + ' · ' + label : label, sublabel].filter(Boolean);
    if (tag && !lines.includes(tag) && labels.some(el => content(el) === tag)) lines.push(tag);
    // ER fields and Class signatures share a baseline across several text
    // runs. Keep one editable row per baseline inside the bound label.
    for (const section of parts) {
      if (attr(section, 'data-er-row') === null && attr(section, 'data-class-compartment') === null) continue;
      const rows = new Map();
      for (const run of children(section).filter(el => el.tagName === 'text')) {
        const y = attr(run, 'y');
        rows.set(y, [rows.get(y), content(run)].filter(Boolean).join(' '));
      }
      const change = attr(section, 'data-er-row') !== null ? attr(section, 'data-change') : null;
      for (const row of rows.values()) lines.push(changeLabel(change, row));
    }
    // Keep one editable bound label. Decorative SVG badges stay out of the
    // element list, so the label can use the rectangle's whole padded width.
    const left = attr(group, 'data-node-card') !== null && attr(heading, 'text-anchor') === 'start';
    text(lines.join('\n'), card.x + (left ? 6 : card.width / 2), card.y + card.height / 2,
      size, color('text'), left ? 'left' : 'center', card);
  }

  // Archify's composition points are the route before corner rounding and
  // crossover masks. Older paths and Waterfall guides carry only SVG commands.
  function route(path) {
    const encoded = attr(path, 'data-composition-points');
    if (encoded) return encoded.split(';').map(pair => {
      const values = pair.split(',');
      if (values.length !== 2) throw new Error('Invalid SVG route points.');
      return values.map(finite);
    });
    const d = attr(path, 'data-sk-orig-d') || attr(path, 'd') || '';
    const tokens = d.match(/[a-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
    const points = [];
    let command, x = 0, y = 0;
    for (let i = 0; i < tokens.length;) {
      if (/^[a-z]$/i.test(tokens[i])) command = tokens[i++];
      if (!command || !/^[MLHVQ]$/i.test(command)) throw new Error('Unsupported diagram path.');
      const relative = command === command.toLowerCase();
      const originX = relative ? x : 0;
      const originY = relative ? y : 0;
      if (/q/i.test(command)) {
        points.push([originX + finite(tokens[i++]), originY + finite(tokens[i++])]);
      }
      if (!/v/i.test(command)) x = originX + finite(tokens[i++]);
      if (!/h/i.test(command)) y = originY + finite(tokens[i++]);
      points.push([x, y]);
    }
    return points;
  }
  function arrowhead(marker) {
    if (!marker || marker === 'none') return null;
    // A connector departure dot is decoration, not an Excalidraw arrowhead.
    if (marker.includes('#edge-port-')) return null;
    if (marker.includes('#cl-triangle')) return 'triangle_outline';
    if (marker.includes('#cl-diamond')) return marker.includes('hollow') ? 'diamond_outline' : 'diamond';
    if (marker.includes('#er-many')) return marker.includes('optional') ? 'cardinality_zero_or_many' : 'cardinality_many';
    if (marker.includes('#er-one')) return marker.includes('optional') ? 'cardinality_zero_or_one' : 'cardinality_one';
    return 'arrow';
  }
  function linear(type, id, coords, fields) {
    if (coords.length < 2) throw new Error('Incomplete diagram route.');
    const [x, y] = coords[0];
    const points = coords.map(([px, py]) => [finite(px - x), finite(py - y)]);
    const span = axis => points.reduce((max, p) => Math.max(max, p[axis]), 0)
      - points.reduce((min, p) => Math.min(min, p[axis]), 0);
    return add(type, id, {
      x, y, width: span(0), height: span(1), points,
      startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null,
      lastCommittedPoint: null, ...fields,
    });
  }
  function edgePaint(path, group) {
    const key = name => attr(path, name) ?? attr(group, name);
    const variant = tone(path, 'a-') || key('data-edge-variant');
    const dash = key('stroke-dasharray');
    const dashed = (dash && dash !== 'none') || ['security', 'dashed', 'return'].includes(variant)
      || has(path, 'cl-dashed') || key('data-edge-role') === 'return';
    const hue = tone(path, 'tree-hue-');
    const stroke = color('arrow-' + variant, color('arrow'));
    return {
      strokeStyle: dashed ? 'dashed' : 'solid',
      strokeWidth: finite(key('data-sk-orig-sw') || key('stroke-width') || 1.5),
      strokeColor: hue ? color(hue + '-stroke', stroke) : stroke,
    };
  }
  function arrow({ path, group, labels }, index) {
    if (!path) throw new Error('Missing diagram edge path.');
    const key = name => attr(path, name) ?? attr(group, name);
    const id = key('data-edge-id') ? 'edge-' + key('data-edge-id') : 'route-' + (key('data-edge-key') || index);
    const coords = route(path);
    let startArrowhead = arrowhead(key('marker-start'));
    let endArrowhead = arrowhead(key('marker-end'));
    // The Class renderer reverses the painted bus, but leaves the original
    // composition points in logical source-to-target order.
    if (key('data-class-bus') && key('data-composition-points')) [startArrowhead, endArrowhead] = [endArrowhead, startArrowhead];
    if (!startArrowhead && key('marker-end') === null
      && !['cl-relationship', 'wf-guide', 'tree-edge'].some(cls => has(path, cls))) endArrowhead = 'arrow';
    // A smooth spline through right-angle bends can cut through a card.
    // Excalidraw's elbow arrows keep the original orthogonal segments.
    const elbowed = coords.length > 2 && coords.every(([x, y], i) =>
      !i || x === coords[i - 1][0] || y === coords[i - 1][1]);
    const edge = linear('arrow', id, coords, {
      startArrowhead, endArrowhead, roundness: { type: 2 }, elbowed, ...edgePaint(path, group),
    });
    const label = labels[0];
    if (key('data-edge-detail')) edge.customData = { detail: key('data-edge-detail') };
    const lines = [changeLabel(key('data-change'), key('data-edge-label'), label)];
    for (const extra of labels.slice(1)) {
      // The classification moves with the Dataflow label. Use its semantic
      // class because Viewer cleanup removes progressive detail attributes.
      if (!sequence && has(extra, 't-dim')) lines.push(content(extra));
      else captions.push(extra);
    }
    const value = lines.filter(Boolean).join('\n');
    if (value) {
      const size = finite(attr(label, 'font-size') || 11);
      const center = Math.floor(coords.length / 2);
      const mid = axis => (coords[center][axis] + coords[Math.floor((coords.length - 1) / 2)][axis]) / 2;
      const tx = finite(attr(label, 'x') ?? mid(0));
      const ty = attr(label, 'y') === null ? mid(1) : finite(attr(label, 'y')) - size * 0.35;
      const bound = text(value, tx, ty, size, label ? textColor(label) : edge.strokeColor, 'center', edge);
      // Native labels snap to the arrow midpoint. Stagger reciprocal vertical
      // transitions towards their respective sources so the labels stay legible.
      if (!edge.width && edge.height && directions.has(JSON.stringify([key('data-edge-to'), key('data-edge-from')]))) {
        bound.labelPosition = Math.max(0.3, 0.5 - bound.height / edge.height);
        bound.x = edge.x - bound.width / 2;
        bound.y = edge.y + edge.points.at(-1)[1] * bound.labelPosition - bound.height / 2;
      }
    }
  }

  function edgeFor(el) {
    const from = attr(el, 'data-edge-from');
    const to = attr(el, 'data-edge-to');
    if (from && to) directions.add(JSON.stringify([from, to]));
    const index = attr(el, 'data-edge-key');
    const key = index !== null ? 'index-' + index : attr(el, 'data-edge-id') ? 'id-' + attr(el, 'data-edge-id') : el;
    if (!edges.has(key)) edges.set(key, { labels: [] });
    return edges.get(key);
  }
  function accent(el, index) {
    const id = 'accent-' + index;
    if (el.tagName === 'rect') {
      paintedRect(el, id, tone(el, 'c-'));
    } else if (el.tagName === 'path') {
      linear('line', id, route(el), edgePaint(el));
    } else {
      const r = finite(attr(el, 'r'));
      const fill = tone(el, 't-') ? textColor(el) : color('arrow-emphasis');
      add('rectangle', id, {
        x: finite(attr(el, 'cx')) - r, y: finite(attr(el, 'cy')) - r, width: 2 * r, height: 2 * r,
        strokeColor: fill, backgroundColor: fill, roundness: { type: 3 },
      });
    }
  }
  function visit(el, edge) {
    const tag = el.tagName;
    if (['defs', 'style', 'script', 'metadata', 'symbol', 'marker', 'svg'].includes(tag)
      || ['data-sketch-art', 'data-tree-toggle', 'data-tree-expand-all', 'data-ambient-flow-overlay']
        .some(name => attr(el, name) !== null)) return;
    if (tag === 'g' && attr(el, 'data-node-id') !== null) {
      nodes.push(el);
      return;
    }
    if (tag === 'g' && attr(el, 'data-edge-from') !== null) {
      edge = edgeFor(el);
      edge.group = el;
    }
    if (tag === 'g' && attr(el, 'data-legend-semantic-kind') !== null) {
      const swatch = children(el).find(item => item.tagName === 'circle'
        || (item.tagName === 'rect' && tone(item, 'c-')) || (item.tagName === 'path' && tone(item, 'a-')));
      if (swatch) accents.push(swatch);
    }
    if (tag === 'rect' && (attr(el, 'data-lifecycle-frame') !== null
      || ['c-region', 'c-security-group', 'c-lane', 'tl-lane'].some(cls => has(el, cls)))) {
      frames.push(el);
    } else if (sequence && tag === 'rect' && el.parentNode === svg && tone(el, 'c-') && !has(el, 'c-mask')) {
      accents.push(el);
    } else if (tag === 'path' && (edge || attr(el, 'data-edge-from') !== null || attr(el, 'data-composition-edge-from') !== null || has(el, 'tree-edge'))) {
      (edge || edgeFor(el)).path = el;
    } else if (tag === 'text') {
      (edge ? edge.labels : captions).push(el);
    } else if (tag === 'line' && ['tl-lane-line', 'tl-stem', 'tl-axis', 'wf-axis'].some(cls => has(el, cls))) {
      guides.push([[finite(attr(el, 'x1')), finite(attr(el, 'y1'))], [finite(attr(el, 'x2')), finite(attr(el, 'y2'))]]);
    } else if (sequence && tag === 'path' && el.parentNode === svg && has(el, 'a-default') && attr(el, 'stroke-dasharray')) {
      guides.push(route(el));
    }
    if (tag === 'g' || tag === 'a') {
      for (const child of children(el)) visit(child, edge);
    }
  }
  const roots = children(svg);
  const timeAxis = roots.find(el => has(el, 'wf-axis'));
  for (const el of roots) visit(el);
  if (!nodes.length) throw new Error('The diagram SVG contains no Archify nodes.');
  const captionValues = new Set(captions.map(el => content(el)));
  frames.forEach(frame);
  guides.forEach((points, index) => linear('line', 'guide-' + index, points, {
    strokeColor: color('lane-stroke'), strokeStyle: sequence ? 'dashed' : 'solid',
    roughness: 0,
  }));
  accents.forEach(accent);
  Array.from(edges.values()).forEach(arrow);
  nodes.forEach(node);
  const title = content(roots.find(el => el.tagName === 'title'));
  if (title && !captionValues.has(title)) {
    const [x, y] = (attr(svg, 'viewBox') || '0 0').trim().split(/[\s,]+/).map(finite);
    text(title, x + 24, y - 16, 22, color('text'));
  }
  captions.forEach(caption);
  return {
    type: 'excalidraw', version: 2, source: 'https://archify.si', elements,
    appState: { viewBackgroundColor: color('bg', '#ffffff'), gridSize: null }, files: {},
  };
}
// ARCHIFY:EXCALIDRAW_SCENE_END

function diagramType(svg) {
  const attrs = new Map(svg.attrs.map(a => [a.name, a.value]));
  if (attrs.get('data-diagram-type') === 'canvas') return 'canvas';
  const family = NATIVE_DIAGRAM_TYPES.find(type => attrs.has('data-' + type + '-ui'));
  if (family) return family;
  if (attrs.has('data-sequence-column-fit')) return 'sequence';
  if (attrs.has('data-lifecycle-layout')) return 'lifecycle';
  if (attrs.get('data-motion-choreography') === 'stream') return 'dataflow';
  if (attrs.has('data-layout-contract') || svg.childNodes.some(el =>
    el.attrs?.some(a => a.name === 'data-composition-frame-kind' && a.value === 'lane'))) return 'workflow';
  return 'architecture';
}

// Brand captures are the renderer's only network operation. A private copy
// lets the renderer reserve the same fixed-width icon rail using a bundled
// mark. Neither the mark nor its metadata is part of the native drawing.
async function offlineInput(type, input) {
  const source = fs.readFileSync(input, 'utf8');
  let diagram;
  try {
    diagram = JSON.parse(source);
  } catch {
    return source; // Preserve the renderer's structured JSON parse diagnostic.
  }
  const pinned = ['components', 'nodes', 'participants', 'states']
    .flatMap(key => Array.isArray(diagram?.[key]) ? diagram[key] : [])
    .filter(node => node?.brand && typeof node.brand === 'object');
  if (!pinned.length) return source;
  const { validateSchema } = await import('./validator.mjs');
  const { BRAND_MARKS } = await import('./generated-brand-marks.mjs');
  try {
    validateSchema(type, diagram);
  } catch (error) {
    throw new SvgExportError(error.message, { stage: 'render', diagnostics: error.archifyDiagnostics });
  }
  for (const node of pinned) node.brand = BRAND_MARKS[0].id;
  return JSON.stringify(diagram);
}

async function render(type, input, env) {
  const temporary = createOwnedTempDirectory('archify-export-excalidraw-');
  try {
    const snapshot = path.join(temporary.path, 'input.json');
    fs.writeFileSync(snapshot, await offlineInput(type, input));
    return renderDiagramHtml({ type, input: snapshot, out: path.join(temporary.path, 'diagram.html'), env });
  } catch (error) {
    if (error instanceof SvgExportError) {
      error.message = withoutCardMessage(error.message, error.diagnostics);
      error.diagnostics = withoutCardRepairs(error.diagnostics, 'the exported drawing')
        .map(entry => ({ ...entry, subject: { ...entry.subject, input } }));
    }
    throw error;
  } finally {
    await temporary.cleanup();
  }
}

export async function exportExcalidrawArtifact({ type, input, output, env, ...options }) {
  const palette = drawingOptions({ type, ...options });
  const { theme, preset, style } = palette;
  input = path.resolve(input);
  output = path.resolve(output);
  const guard = () => resolveOutputPath({
    requestedOutput: output, requiredExtension: '.excalidraw', inputPaths: [input], inputDescription: 'the diagram input',
  });
  let stage = 'output';
  try {
    guard();
    stage = 'input';
    if (!fs.existsSync(input)) throw new SvgExportError('Input file not found: ' + input, { stage, code: 'input/not-found' });
    const html = type ? await render(type, input, env) : fs.readFileSync(input, 'utf8');
    const svg = canonicalSvg(html);
    if (diagramType(svg) === 'canvas') {
      throw new SvgExportError('Excalidraw export is not supported for Open Canvas ("canvas") artifacts. Export SVG or PNG instead.', {
        stage: 'input',
        code: 'export/excalidraw-unsupported-canvas',
        diagnostics: [{
          code: 'export/excalidraw-unsupported-canvas',
          message: 'Open Canvas HTML artifacts cannot be exported to Excalidraw.',
          subject: { input, type: 'canvas' },
          supportedFixes: ['export SVG or PNG from the Viewer, or run archify export-svg canvas <input.json> <output>'],
        }],
      });
    }
    const scene = excalidrawScene(svg, palette);
    const content = JSON.stringify(scene, null, 2) + '\n';
    stage = 'output';
    const { bytes, sha256 } = writeStoryOutput(output, content, guard, { codePrefix: 'export', outputLabel: 'Excalidraw output' });
    return {
      schemaVersion: 1, ok: true, command: 'export-excalidraw', type: type || diagramType(svg),
      input, theme, preset, ...(style ? { style } : {}),
      outputs: [{ theme, path: output, bytes, sha256, elements: scene.elements.length }],
    };
  } catch (error) {
    if (error instanceof SvgExportError) throw error;
    const diagnostics = error.archifyDiagnostics || [];
    throw new SvgExportError(error.message, {
      stage, diagnostics, code: diagnostics[0]?.code || (stage === 'output' ? 'export/output-publication' : 'input/invalid-artifact'),
    });
  }
}
