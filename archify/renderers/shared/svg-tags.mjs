// Consume comments and CDATA as whole tokens, including any tag-like prose.
// A quote opens a quoted attribute value only right after '='; a quote in
// an unquoted value (for example data-note=it's) is literal text.
export const SVG_TAG_TOKEN = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<(\/?)([A-Za-z][\w:-]*)(?=[\s/>])(?:=\s*"[^"]*"|=\s*'[^']*'|[^>"']|["'])*>/g;

const SVG_ATTRIBUTE = /([^ \t\n\f\r/>][^ \t\n\f\r/=>]*)(?:[ \t\n\f\r]*=[ \t\n\f\r]*(?:"([^"]*)"|'([^']*)'|([^ \t\n\f\r>]*)))?/g;
const SVG_NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/;
const SVG_NUMBER_TOKEN = new RegExp(`^${SVG_NUMBER.source}$`, 'i');
const SVG_LENGTH = new RegExp(`^\\s*(${SVG_NUMBER.source})([a-z%]*)\\s*$`, 'i');
const ABSOLUTE_LENGTH_SCALES = new Map([
  ['', 1], ['px', 1], ['in', 96], ['cm', 96 / 2.54], ['mm', 96 / 25.4],
  ['q', 96 / 101.6], ['pt', 96 / 72], ['pc', 16],
]);

// A '/' that ends an unquoted attribute value (for example data-note=value/>)
// is value text per HTML, not the self-closing flag: parse5 keeps it, and the
// finite_svg tests document x1="NaN/" for <line x1=NaN/>. A quote inside an
// unquoted value is literal text too (data-note=it's/>), so a strip-the-quoted-
// spans shortcut misreads that '/' as the flag. Walk the token with the same
// value tracking as extractSvgBlocks: the flag is only a '/' that sits outside
// every attribute value, immediately before the '>'.
export function isSelfClosingTag(token) {
  let quote = null;
  let value = 'none'; // 'none' | 'aname' (in attribute name) | 'afterName' (whitespace after a name) | 'pending' (just after '=') | 'unquoted'
  let slash = false; // the previous char was a '/' outside any attribute value
  for (let k = 1; k < token.length; k += 1) {
    const ch = token[k];
    if (quote !== null) {
      if (ch === quote) { quote = null; value = 'none'; }
      slash = false;
    } else if (ch === '>') {
      return slash;
    } else if (value === 'aname') {
      if (ch === '=') value = 'pending';
      // Whitespace after a name does not end the attribute: a following '='
      // still belongs to it (data-note = "a/>b"). Resetting to 'none' here
      // made '=' start a new attribute, so the quoted '/>' that followed
      // was read as the self-closing flag and the rest of the root was cut
      // off. A '/' here can be the self-closing flag when it terminates
      // the tag name (<svg/>): only a '/' immediately before '>' sets the
      // flag, so remember it instead of clearing it. A '/' inside an
      // unquoted value never reaches this branch (it stays 'unquoted'),
      // and '<svg / >' clears the flag on the space that follows.
      else if (/[ \t\n\f\r]/.test(ch)) value = 'afterName';
      else if (ch === '/') value = 'none';
      slash = ch === '/';
    } else if (value === 'afterName') {
      if (ch === '=') value = 'pending';
      else if (ch === '/') value = 'none';
      else if (!/[ \t\n\f\r]/.test(ch)) value = 'aname';
      slash = ch === '/';
    } else if (value === 'pending') {
      if (ch === '"' || ch === "'") quote = ch;
      else if (!/[ \t\n\f\r]/.test(ch)) value = 'unquoted';
      slash = false;
    } else if (value === 'unquoted') {
      if (/[ \t\n\f\r]/.test(ch)) value = 'none';
      slash = false;
    } else {
      if (ch === '=') value = 'aname';
      else if (!/[ \t\n\f\r/]/.test(ch)) value = 'aname';
      slash = ch === '/';
    }
  }
  return false;
}

function attrMatches(tag) {
  // Legacy callers also pass the attribute text alone.
  const start = tag.match(/^<\/?[A-Za-z][\w:-]*/)?.[0].length ?? 0;
  return tag.slice(start).matchAll(SVG_ATTRIBUTE);
}

function* attrEntries(tag) {
  for (const [, name, doubleQuoted, singleQuoted, unquoted] of attrMatches(tag)) {
    yield [name, doubleQuoted ?? singleQuoted ?? unquoted];
  }
}

export function parseAttrs(tag) {
  const attrs = {};
  for (const match of attrMatches(tag)) {
    const name = match[1];
    const value = match[2] ?? match[3] ?? match[4];
    if (value === undefined) continue;
    if (name === '__proto__') {
      Object.defineProperty(attrs, name, { value, writable: true, enumerable: true, configurable: true });
    } else {
      attrs[name] = value;
    }
  }
  return attrs;
}

export function* htmlSvgAttrEntries(tag) {
  const seen = new Set();
  for (const [name, value] of attrEntries(tag)) {
    const key = name.replace(/[A-Z]/g, letter => letter.toLowerCase());
    // HTML keeps the first spelling of each name, including valueless attributes.
    if (seen.has(key)) continue;
    seen.add(key);
    yield [key, value ?? '', name];
  }
}

export function parseHtmlSvgAttrs(tag) {
  return Object.fromEntries(htmlSvgAttrEntries(tag));
}

export function decodeNumericReferences(value) {
  // Decode once so callers can retain the raw attribute for diagnostic evidence.
  return value.replace(/&#(?:x([0-9a-f]+)|([0-9]+));?/gi, (_, hex, decimal) => {
    const point = Number.parseInt(hex || decimal, hex ? 16 : 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : '\uFFFD';
  });
}

export function parseSvgNumberList(value) {
  if (value === undefined) return null;
  const tokens = decodeNumericReferences(value).replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '')
    .split(/[ \t\r\n]*,[ \t\r\n]*|[ \t\r\n]+/);
  if (!tokens.every(token => SVG_NUMBER_TOKEN.test(token))) return null;
  const numbers = tokens.map(Number);
  return numbers.every(Number.isFinite) ? numbers : null;
}

export function parseSvgLength(value, percentageBasis = NaN) {
  if (value == null) return NaN;
  const match = decodeNumericReferences(value).match(SVG_LENGTH);
  if (!match) return NaN;
  const [, amount, unit] = match;
  const number = Number(amount);
  const length = unit === '%' ? number / 100 * percentageBasis : number * ABSOLUTE_LENGTH_SCALES.get(unit.toLowerCase());
  return Number.isFinite(length) ? length : NaN;
}

export function* svgTagsWithViewports(fragment) {
  const unknownViewport = [NaN, NaN];
  let parent = null;
  for (const token of fragment.matchAll(SVG_TAG_TOKEN)) {
    const [tag, closing, rawName] = token;
    const name = rawName?.toLowerCase();
    let viewport = parent?.viewport ?? unknownViewport;
    if (name !== 'svg') yield [token, viewport, parent];
    if (!name || (!parent && name !== 'svg')) continue;
    if (closing) {
      let opened = parent;
      while (opened && opened.name !== name) opened = opened.parent;
      if (opened) parent = opened.parent;
      continue;
    }
    if (isSelfClosingTag(tag)) continue;
    if (name === 'svg') {
      const attrs = parseHtmlSvgAttrs(tag);
      const viewBox = parseSvgNumberList(attrs.viewbox);
      const size = viewBox?.length === 4 ? viewBox.slice(2) : [
        parseSvgLength(attrs.width ?? '100%', viewport[0]),
        parseSvgLength(attrs.height ?? '100%', viewport[1]),
      ];
      viewport = size.map(length => length > 0 ? length : NaN);
    }
    parent = { name, tag, viewport, parent };
  }
}
