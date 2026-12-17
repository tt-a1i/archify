import { cardTextWidth } from './text-fit.mjs';
import { changeEdgeLabelExtraWidth, renderChangeEdgePrefix } from './change-marks.mjs';
import { esc, textUnits } from './utils.mjs';

const glyphs = new Intl.Segmenter('und', { granularity: 'grapheme' });
// Keep identifiers, flags and counts whole. Match the rest at grapheme
// boundaries, including combining marks and joiners adjacent to ASCII.
const atom = /(?:\d+(?:\.\d+)?\s*\p{Script=Han}|[-\w]+(?:[./:][\w-]+)*|\s+)/uy;

function tokens(text, limit, measure, identifiers) {
  const parts = [];
  const segments = glyphs.segment(text);
  for (let i = 0; i < text.length;) {
    atom.lastIndex = i;
    const match = atom.exec(text);
    const last = segments.containing(match ? atom.lastIndex - 1 : i);
    const end = last.index + last.segment.length;
    const token = text.slice(i, end);
    if (measure(token) <= limit) parts.push(token);
    else {
      const components = identifiers ? token.split(/(?<=[/._-])|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/u) : [token];
      for (const part of components) {
        if (measure(part) <= limit) parts.push(part);
        else for (const { segment } of glyphs.segment(part)) parts.push(segment);
      }
    }
    i = end;
  }
  return parts;
}

// Minimize raggedness while preserving every separator for copy and export.
// Bound the search on long prose, using the same atoms for greedy wrapping.
function balance(text, limit, measure, identifiers = false) {
  if (!text) return [];
  if (measure(text) <= limit) return [text];
  const parts = tokens(text, limit, measure, identifiers);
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
  for (let end = 1; end <= parts.length; end++) {
    let line = '';
    costs[end] = Infinity;
    for (let i = end - 1; i >= 0; i--) {
      line = parts[i] + line;
      const width = measure(line);
      if (width > limit && i < end - 1) break;
      const orphan = /^\s*[。，、；：·•,.;:)）\]】*\/]/u.test(line) || /[(（【\[]\s*$/u.test(line);
      const insideHan = i && /\p{Script=Han}$/u.test(parts[i - 1]) && /^\p{Script=Han}/u.test(line);
      const cost = costs[i] + 3 + (orphan ? 8 : /^\s/u.test(line) ? 1 : insideHan ? 0.5 : 0) + (1 - width / limit) ** 2;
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

export function balancedLines(text, width, font) {
  return balance(text, width, line => cardTextWidth(line, font));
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
export function edgeCaptionBox(edge, [lx, ly], { wrap = true } = {}) {
  const units = textUnits(edge.label);
  // Preserve the routing width of a single unbroken identifier.
  const parts = wrap && units > 48 && /[\s\p{Script=Han}]/u.test(edge.label) ? stationLines(edge.label, 20) : null;
  const longest = parts ? Math.max(...parts.map(textUnits)) : units;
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
  const lines = balance(text, units, textUnits, true);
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
