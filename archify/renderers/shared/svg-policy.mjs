import { parse } from '../../shared/vendor/html-parser.mjs';

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const HTML_NS = 'http://www.w3.org/1999/xhtml';
export const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';

export const CANVAS_BUDGETS = Object.freeze({
  maxSvgBytes: 1024 * 1024,
  maxElements: 10_000,
  maxDepth: 32,
  maxSinglePathCommands: 10_000,
  maxTotalPathCommands: 100_000,
  maxTextChars: 50_000,
  maxSemanticNodes: 500,
  maxSemanticEdges: 2_000,
  minViewBoxExtent: 16,
  maxViewBoxExtent: 16_000,
  maxAspectRatio: 20,
});

export function walkDom(root, visitor) {
  const stack = [{ node: root, parent: null, depth: 0 }];
  while (stack.length) {
    const current = stack.pop();
    const visit = visitor(current);
    if (visit === false) continue;
    const children = current.node?.childNodes;
    if (!Array.isArray(children) || children.length === 0) continue;
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push({ node: children[i], parent: current.node, depth: current.depth + 1 });
    }
  }
}

export function getAttr(node, name) {
  const attr = node?.attrs?.find((entry) => entry.name === name);
  return attr ? attr.value : null;
}

export function isEventHandlerAttr(name) {
  return /^on[a-z]+$/i.test(String(name || ''));
}

export function isHrefAttr(name) {
  const lower = String(name || '').toLowerCase();
  return lower === 'href' || lower === 'xlink:href' || lower.endsWith(':href');
}

export function stripCssComments(css) {
  return String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
}

export function extractCssUrls(text) {
  const urls = [];
  const source = stripCssComments(text);
  const lower = source.toLowerCase();
  let i = 0;
  while (i < source.length) {
    const hit = lower.indexOf('url(', i);
    if (hit === -1) break;
    let pos = hit + 4;
    while (pos < source.length && /\s/.test(source[pos])) pos += 1;
    if (pos >= source.length) break;
    const ch = source[pos];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      pos += 1;
      let value = '';
      while (pos < source.length) {
        const cur = source[pos];
        if (cur === '\\' && pos + 1 < source.length) {
          value += source[pos + 1];
          pos += 2;
          continue;
        }
        if (cur === quote) {
          pos += 1;
          break;
        }
        value += cur;
        pos += 1;
      }
      while (pos < source.length && /\s/.test(source[pos])) pos += 1;
      if (source[pos] === ')') pos += 1;
      urls.push(value.trim());
    } else {
      let value = '';
      while (pos < source.length) {
        const cur = source[pos];
        if (cur === '\\' && pos + 1 < source.length) {
          value += source[pos + 1];
          pos += 2;
          continue;
        }
        if (cur === ')') {
          pos += 1;
          break;
        }
        value += cur;
        pos += 1;
      }
      urls.push(value.trim());
    }
    i = pos;
  }
  return urls;
}

export function classifyUrlReference(raw) {
  const value = String(raw || '').trim();
  if (!value) return 'empty';
  if (value.startsWith('#')) return 'local-fragment';
  if (/^javascript\s*:/i.test(value)) return 'javascript';
  if (/^vbscript\s*:/i.test(value)) return 'vbscript';
  if (/^data\s*:/i.test(value)) return 'data';
  return 'external';
}

export function parseFiniteViewBox(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/[\s,]+/);
  if (parts.length !== 4) return null;
  const numbers = parts.map(Number);
  if (numbers.some((n) => !Number.isFinite(n)) || numbers[2] <= 0 || numbers[3] <= 0) {
    return null;
  }
  return { x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3] };
}

export function escapeXmlText(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function escapeXmlAttr(text) {
  return escapeXmlText(text).replaceAll('"', '&quot;');
}

const URL_BEARING_ATTRS = new Set([
  'style', 'fill', 'stroke', 'filter', 'clip-path', 'mask', 'cursor',
  'marker', 'marker-start', 'marker-mid', 'marker-end',
]);

// Shared low-level active-content scanner for trusted export verification (svg-bake).
// Untrusted authored canvas inputs use strict allowlist parsing in canvas/sanitize.mjs.
export function inspectActiveSvgContent(svgString) {
  const tags = new Set();
  const hrefs = [];
  const css = [];
  let eventHandler = false;
  walkDom(parse(svgString), ({ node }) => {
    if (node.tagName) tags.add(node.tagName.toLowerCase());
    for (const attribute of node.attrs || []) {
      if (isEventHandlerAttr(attribute.name)) eventHandler = true;
      // In SVG, the HTML parser exposes xlink:href under its local name href.
      if (isHrefAttr(attribute.name)) hrefs.push(attribute.value.trim());
      if (URL_BEARING_ATTRS.has(attribute.name)) css.push(attribute.value);
    }
    if (node.tagName === 'style') {
      css.push((node.childNodes || []).filter((child) => child.nodeName === '#text').map((child) => child.value).join(''));
    }
  });
  return { tags, hrefs, css: stripCssComments(css.join('\n')), eventHandler };
}
