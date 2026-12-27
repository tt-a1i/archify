import { cardTextWidth } from './text-fit.mjs';
import { changeEdgeLabelExtraWidth, renderChangeEdgePrefix } from './change-marks.mjs';
import { esc, textUnits } from './utils.mjs';

const hanWords = new Intl.Segmenter('und', { granularity: 'word' });
const glyphs = new Intl.Segmenter('und', { granularity: 'grapheme' });
// Keep words, identifiers, flags and counts whole. \w is ASCII only, so match
// the letters, digits and joiners of other alphabets too. East and Southeast
// Asian scripts may break inside a run: like any other character, they stay at
// grapheme boundaries, including keycaps, combining marks and joiners adjacent
// to ASCII.
// Script_Extensions (scx) also covers marks of decomposed Latin letters, such
// as U+0303, and Script leaves out shared Japanese marks, such as U+30FC: match
// Script and add those by code point.
const breakable = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u30ff\uff70\uff9e\uff9f`;
const word = String.raw`(?:(?![${breakable}\ufe0f\u20e3])[-\w\p{L}\p{M}\p{Nd}\u200c\u200d])+`;
const atom = new RegExp(String.raw`\d+(?:\.\d+)?\s*\p{Script=Han}|${word}(?:[./:'’]${word})*|\s+`, 'uy');
const pathPrefix = /(?:\.{0,2}\/|\.)(?=[-_\p{L}\p{Nd}])/uy;

// When wrapping mixed-script titles, keep /api, ./file and .config
// together and allow their leading punctuation at the start of a line.
function identifierStart(text, index) {
  pathPrefix.lastIndex = index;
  return pathPrefix.test(text) ? pathPrefix.lastIndex : index;
}

function tokens(text, limit, measure, words, hasHan) {
  const parts = [];
  const segments = glyphs.segment(text);
  const boundaries = words?.segment(text);
  for (let i = 0; i < text.length;) {
    atom.lastIndex = words || hasHan ? identifierStart(text, i) : i;
    const match = atom.exec(text);
    // Identifiers and counts take precedence over dictionary boundaries.
    // An oversized word still falls back to complete graphemes below.
    const last = match ? segments.containing(atom.lastIndex - 1) : boundaries?.containing(i) ?? segments.containing(i);
    const end = last.index + last.segment.length;
    const token = text.slice(i, end);
    if (measure(token) <= limit) parts.push(token);
    else {
      const components = [];
      let start = i;
      for (const piece of token.split(/(?=\/)|(?<=[._-])|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/u)) {
        // A mark after a separator stays with it: cut only between graphemes.
        if (segments.containing(start).index === start) components.push(piece);
        else components[components.length - 1] += piece;
        start += piece.length;
      }
      for (const part of components) {
        if (measure(part) <= limit) parts.push(part);
        // A leading slash may be the only thing that does not fit.
        else if (part.startsWith('/') && identifierStart(part, 0) && measure(part.slice(1)) <= limit) parts.push('/', part.slice(1));
        else for (const { segment } of glyphs.segment(part)) parts.push(segment);
      }
    }
    i = end;
  }
  return parts;
}

// Minimize raggedness while preserving every separator for copy and export.
// Bound the search on long prose, using the same atoms for greedy wrapping.
function balance(text, limit, measure, words) {
  if (!text) return [];
  if (measure(text) <= limit) return [text];
  const hasHan = /\p{Script=Han}/u.test(text);
  const parts = tokens(text, limit, measure, words, hasHan);
  if (text.length > 480) {
    const lines = [];
    let line = '';
    for (const part of parts) {
      if (line && measure(line + part) > limit) {
        lines.push(line);
        line = '';
      }
      line += part;
    }
    return [...lines, line];
  }

  const costs = [0], previous = [];
  // Dictionary breaks are preferences here. A tight row can still
  // split a compound without forcing a fitting identifier to break.
  const breaks = hasHan && !words && new Set(Array.from(hanWords.segment(text), word => word.index));
  let offset = 0;
  for (let end = 1; end <= parts.length; end++) {
    offset += parts[end - 1].length;
    let line = '';
    costs[end] = Infinity;
    for (let i = end - 1; i >= 0; i--) {
      line = parts[i] + line;
      const width = measure(line);
      if (width > limit && i < end - 1) break;
      const orphan = (/^\s*[。，、；：·•,.;:)）\]】*\/]/u.test(line) && !identifierStart(line, 0))
        || /[(（【\[]\s*$/u.test(line)
        || (words && (/^\s*[！？!?》」』]/u.test(line) || /[《「『]\s*$/u.test(line)));
      const insideHan = i && /\p{Script=Han}$/u.test(parts[i - 1]) && /^\p{Script=Han}/u.test(line);
      // ICU can return individual characters for unfamiliar compounds.
      // Prefer a known word boundary over splitting two such characters.
      const uncertain = words && insideHan && /^\p{Script=Han}$/u.test(parts[i - 1]) && /^\p{Script=Han}$/u.test(parts[i]);
      const split = insideHan && ((breaks && !breaks.has(offset - line.length))
        || /^\p{Script=Han}(?!\p{Script=Han})/u.test(line));
      const penalty = orphan ? 8 : split ? 2 : /^\s/u.test(line) || uncertain ? 1 : insideHan ? 0.5 : 0;
      const cost = costs[i] + 3 + penalty + (1 - width / limit) ** 2;
      if (cost < costs[end]) {
        costs[end] = cost;
        previous[end] = i;
      }
    }
  }
  const lines = [];
  for (let i = parts.length; i > 0; i = previous[i]) lines.push(parts.slice(previous[i], i).join(''));
  return lines.reverse();
}

export function balancedLines(text, width, font, words) {
  return balance(text, width, line => cardTextWidth(line, font), words);
}

// Widen the station only when four complete lines cannot hold the caption.
export function stationLines(text, preferredUnits = 16) {
  let units = Math.max(preferredUnits, Math.ceil(textUnits(text) / 4));
  for (;;) {
    const lines = balance(text, units, textUnits);
    if (lines.length <= 4) return lines;
    units += Math.max(1, Math.floor(units / 16));
  }
}

// Architecture and workflow share the same single-line station. Keep its
// baseline as the edit anchor and grow long captions equally above and below.
export function edgeCaptionBox(edge, [lx, ly], {
  wrap = true, spacious = false, wrapUnits = 48, preferredUnits = 20,
} = {}) {
  const units = textUnits(edge.label);
  // Preserve the routing width of a single unbroken identifier.
  const parts = wrap && units > wrapUnits && /[\s\p{Script=Han}]/u.test(edge.label)
    ? stationLines(edge.label, preferredUnits) : null;
  const longest = parts ? Math.max(...parts.map(part => textUnits(spacious ? part.trim() : part))) : units;
  if (spacious) {
    const leading = 15;
    const width = Math.max(44, Math.ceil(longest * 5.6 + 18)) + changeEdgeLabelExtraWidth(edge);
    const extra = parts ? (parts.length - 1) * leading : 0;
    const height = 22 + extra;
    return {
      x: lx - width / 2, y: ly - height / 2 - 3, width, height, lx, ly,
      parts, ...(parts ? { leading } : {}),
    };
  }
  const width = Math.max(30, longest * 4.8 + 10) + changeEdgeLabelExtraWidth(edge);
  const extra = parts ? (parts.length - 1) * 11 : 0;
  return { x: lx - width / 2, y: ly - 10 - extra / 2, width, height: 14 + extra, lx, ly, parts };
}

export function edgeCaptionText(edge, box, leading = 11) {
  const prefix = renderChangeEdgePrefix(edge);
  if (!box.parts) return prefix + esc(edge.label);
  return box.parts.map((part, i) =>
    `<tspan x="${box.lx}" dy="${i ? leading : -(box.parts.length - 1) * leading / 2}">${i ? '' : prefix}${esc(part)}</tspan>`).join('');
}

// Keep fixed-width captions within the available rows. If balanced word
// breaks do not fit, try the same text at grapheme boundaries before
// returning the intact line for the caller's overflow check.
export function identifierLines(text, units, maxLines = 3) {
  if (!text) return [];
  if (textUnits(text) > units * maxLines) return [text];
  const lines = balance(text, units, textUnits);
  if (lines.length <= maxLines) return lines;
  const compact = [];
  let line = '';
  for (const { segment } of glyphs.segment(text)) {
    if (line && textUnits(line + segment) > units) {
      compact.push(line);
      line = '';
    }
    line += segment;
  }
  return compact.length < maxLines ? [...compact, line] : [text];
}

// Keep the change prefix in the first positioned span, so centering a
// wrapped caption cannot paint the marker on top of its first line.
export function lineSpans(lines, x, leading, prefix = '') {
  if (lines.length <= 1) return prefix + esc(lines[0] ?? '');
  return lines.map((line, i) =>
    `<tspan x="${x}" dy="${i ? leading : 0}">${i ? '' : prefix}${esc(line)}</tspan>`).join('');
}
