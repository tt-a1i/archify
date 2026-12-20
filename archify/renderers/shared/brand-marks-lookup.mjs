// Pure offline brand mark lookup and SVG rendering (zero node:* imports, zero process globals).
import { BRAND_MARKS } from './generated-brand-marks.mjs';

export const BRAND_COLLECTIONS = Object.freeze({
  architecture: 'components',
  workflow: 'nodes',
  sequence: 'participants',
  dataflow: 'nodes',
  lifecycle: 'states',
});

export const RESOLVED_MARK = Symbol('archify.brandMark');
const RESOLVED_BY_NODE = new WeakMap();
const MARK_BY_LOOKUP = new Map();
const MARK_BY_DOMAIN = new Map();
const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ESCAPE_MAP[character]);

export function lookupForms(value) {
  const raw = String(value ?? '').trim().toLocaleLowerCase('en-US');
  if (!raw) return [];
  const dashed = raw.replace(/[\s_]+/g, '-');
  const compact = raw.replace(/[\s_.-]+/g, '');
  return [...new Set([raw, dashed, compact])];
}

for (const mark of BRAND_MARKS) {
  for (const value of [mark.id, mark.title, ...mark.aliases]) {
    for (const form of lookupForms(value)) {
      if (!MARK_BY_LOOKUP.has(form)) MARK_BY_LOOKUP.set(form, mark);
    }
  }
  for (const domain of mark.domains) MARK_BY_DOMAIN.set(domain, mark);
}

export function asBrandUrl(value) {
  try {
    const url = new URL(String(value));
    return ['https:', 'http:'].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

// Public provenance is separate from the URL used to reproduce a pinned asset.
export function normalizeBrandSourceUrl(value) {
  const url = asBrandUrl(value);
  if (!url) return null;
  url.username = '';
  url.password = '';
  url.search = '';
  url.hash = '';
  return url.href;
}

function domainMark(hostname) {
  const host = hostname.toLocaleLowerCase('en-US').replace(/\.$/, '');
  const candidates = [...MARK_BY_DOMAIN.entries()]
    .filter(([domain]) => host === domain || host.endsWith(`.${domain}`))
    .sort(([left], [right]) => right.length - left.length);
  return candidates[0]?.[1] || null;
}

export function findBrandMark(value) {
  const url = asBrandUrl(value);
  if (url) return domainMark(url.hostname);
  for (const form of lookupForms(value)) {
    const mark = MARK_BY_LOOKUP.get(form);
    if (mark) return mark;
  }
  return null;
}

export function listBrandMarks(query = '') {
  const needle = String(query).trim().toLocaleLowerCase('en-US');
  return BRAND_MARKS.filter((mark) => {
    if (!needle) return true;
    return [mark.id, mark.title, mark.category, ...mark.aliases, ...mark.domains]
      .some((value) => String(value).toLocaleLowerCase('en-US').includes(needle));
  }).map(({ path, ...mark }) => mark);
}

export function attachBrandMark(node, resolved) {
  if (!node || !resolved) return;
  node[RESOLVED_MARK] = resolved;
  RESOLVED_BY_NODE.set(node, resolved);
}

export function brandMarkFor(node) {
  return node?.[RESOLVED_MARK] || RESOLVED_BY_NODE.get(node) || null;
}

export function cloneDiagramWithBrandMarks(diagram) {
  const clone = structuredClone(diagram);
  const collection = BRAND_COLLECTIONS[diagram.diagram_type];
  diagram[collection]?.forEach((node, index) => {
    const mark = brandMarkFor(node);
    if (mark) clone[collection][index][RESOLVED_MARK] = mark;
  });
  return clone;
}

export function brandMetadataFor(node) {
  const mark = brandMarkFor(node);
  return mark ? {
    brand: mark.title,
    brandId: mark.id,
    brandStatus: mark.status,
    brandSource: mark.sourceUrl,
  } : {};
}

const brandLabelReservePx = 48;

export function brandLabelFitWidth(node, width) {
  return brandMarkFor(node) ? Math.max(1, width - brandLabelReservePx) : width;
}

// Conservative ASCII/code-point estimate for pure browser callers that do not
// supply utils.mjs#textUnits (which includes full East Asian Width ranges).
function basicTextUnits(text) {
  let units = 0;
  for (const ch of String(text ?? '')) {
    const cp = ch.codePointAt(0);
    if (cp >= 0xfe00 && cp <= 0xfe0f) continue;
    units += cp > 0x7ff ? 2 : 1;
  }
  return units;
}

export function measureBrandTopRailProblem(node, width, minimumFontSize, subject = 'Node', textUnitsFn = basicTextUnits) {
  if (!brandMarkFor(node)) return null;
  const available = width - brandLabelReservePx;
  const required = textUnitsFn(node.label) * minimumFontSize * 0.6;
  if (available >= required) return null;
  const message = `${subject} "${node.id}" brand top rail leaves ${Math.max(0, available)}px for its label, but `
    + `"${node.label}" needs ~${Math.ceil(required)}px at the ${minimumFontSize}px legible minimum — widen the node or shorten the label.`;
  return { message, widthPx: width, minimumWidthPx: Math.ceil(required) + brandLabelReservePx };
}

export function brandTopRailProblem(node, width, minimumFontSize, subject, textUnitsFn) {
  return measureBrandTopRailProblem(node, width, minimumFontSize, subject, textUnitsFn)?.message ?? null;
}

function markAttrs(mark) {
  return [
    `data-brand-mark="${esc(mark.id)}"`,
    `data-brand-title="${esc(mark.title)}"`,
    `data-brand-status="${esc(mark.status)}"`,
    mark.sourceUrl ? `data-brand-source="${esc(mark.sourceUrl)}"` : '',
    mark.sha256 ? `data-brand-sha256="${esc(mark.sha256)}"` : '',
  ].filter(Boolean).join(' ');
}

export function renderBrandMark(node, { x, y, size = 16 } = {}) {
  const mark = brandMarkFor(node);
  if (!mark) return '';
  const inset = 3;
  let content;
  if (mark.kind === 'preset') {
    const scale = (size - inset * 2) / mark.viewBox;
    content = `<path d="${esc(mark.path)}" transform="translate(${inset} ${inset}) scale(${scale})" fill="#${esc(mark.hex)}"/>`;
  } else if (mark.kind === 'remote') {
    content = `<image href="${esc(mark.dataUrl)}" x="${inset}" y="${inset}" width="${size - inset * 2}" height="${size - inset * 2}" preserveAspectRatio="xMidYMid meet"/>`;
  } else {
    const scale = size / 20;
    content = `<g transform="scale(${scale})" class="brand-mark-fallback"><circle cx="10" cy="10" r="5.2"/><path d="M4.8 10h10.4M10 4.8c1.6 1.6 2.4 3.3 2.4 5.2s-.8 3.6-2.4 5.2M10 4.8C8.4 6.4 7.6 8.1 7.6 10s.8 3.6 2.4 5.2"/></g>`;
  }
  return `<g aria-hidden="true" ${markAttrs(mark)} class="brand-mark" transform="translate(${x} ${y})">
            <rect width="${size}" height="${size}" rx="4" class="brand-mark-badge"/>
            ${content}
            <rect width="${size}" height="${size}" rx="4" class="brand-mark-frame"/>
          </g>`;
}
