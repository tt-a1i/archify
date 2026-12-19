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
  const start = tag.match(/^<\/?[A-Za-z][^ \t\n\f\r/>]*/)?.[0].length ?? 0;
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

export function firstHtmlAttrSpan(tag, targetName) {
  const head = tag.match(/^<\/?[A-Za-z][^ \t\n\f\r/>]*/)?.[0].length ?? 0;
  for (const match of tag.slice(head).matchAll(SVG_ATTRIBUTE)) {
    const key = match[1].replace(/[A-Z]/g, letter => letter.toLowerCase());
    if (key !== targetName) continue;
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    return { from: head + match.index, to: head + match.index + match[0].length, value };
  }
  return null;
}

export function decodeNumericReferences(value) {
  // Decode once so callers can retain the raw attribute for diagnostic evidence.
  return value.replace(/&#(?:x([0-9a-f]+)|([0-9]+));?/gi, (_, hex, decimal) => {
    const point = Number.parseInt(hex || decimal, hex ? 16 : 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : '\uFFFD';
  });
}

export const HTML_VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
export const HTML_IMMEDIATE_CLOSE_TAGS = new Set([...HTML_VOID_ELEMENTS, 'basefont', 'bgsound', 'frame', 'keygen']);
const RAW_OR_RCDATA_TAGS = new Set(['style', 'xmp', 'iframe', 'noembed', 'noframes', 'textarea', 'title']);
const SHADOW_HOST_TAGS = new Set([
  'article', 'aside', 'blockquote', 'body', 'div', 'footer',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'main', 'nav', 'p', 'section', 'span',
]);
const RESERVED_CUSTOM_ELEMENT_NAMES = new Set([
  'annotation-xml', 'color-profile', 'font-face', 'font-face-src',
  'font-face-uri', 'font-face-format', 'font-face-name', 'missing-glyph',
]);
const CUSTOM_ELEMENT_CHARS = /^[a-z][-.0-9_a-z\u00b7\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u037d\u037f-\u1fff\u200c\u200d\u203f\u2040\u2070-\u218f\u2c00-\u2fef\u3001-\ud7ff\uf900-\ufdcf\ufdf0-\ufffd\u{10000}-\u{effff}]+$/u;
const isValidCustomElementName = tag => tag.includes('-') && !RESERVED_CUSTOM_ELEMENT_NAMES.has(tag) && CUSTOM_ELEMENT_CHARS.test(tag);
export const isShadowHostTag = tag => SHADOW_HOST_TAGS.has(tag) || isValidCustomElementName(tag);
const HEAD_ONLY_TAGS = new Set([
  'html', 'head', 'base', 'basefont', 'bgsound', 'link', 'meta', 'noframes', 'noscript', 'script', 'style', 'template', 'title',
]);
const HEAD_NOSCRIPT_TAGS = new Set(['basefont', 'bgsound', 'link', 'meta', 'noframes', 'style']);
const FRAMESET_NOT_OK_TAGS = new Set([
  'applet', 'area', 'body', 'br', 'button', 'dd', 'dt', 'embed', 'hr', 'iframe', 'img',
  'keygen', 'li', 'listing', 'marquee', 'object', 'pre', 'select', 'table', 'template', 'textarea', 'wbr', 'xmp',
]);
const P_CLOSING_START_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'center', 'details', 'dialog', 'dir', 'div', 'dl',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hgroup', 'hr', 'li', 'listing', 'main', 'menu', 'nav', 'ol', 'p', 'plaintext',
  'pre', 'search', 'section', 'summary', 'table', 'ul', 'xmp',
]);
const SCOPE_BARRIERS = new Set(['applet', 'caption', 'html', 'marquee', 'object', 'select', 'table', 'td', 'template', 'th']);
const P_BUTTON_SCOPE_BARRIERS = new Set([...SCOPE_BARRIERS, 'button']);
const TABLE_SCOPE_BARRIERS = new Set(['html', 'table', 'template']);
const SPECIAL_STOP_TAGS = new Set([
  'applet', 'article', 'aside', 'blockquote', 'body', 'button', 'caption', 'center', 'colgroup',
  'details', 'dir', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'frameset',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hgroup', 'html', 'iframe', 'listing',
  'main', 'marquee', 'menu', 'nav', 'noembed', 'noframes', 'noscript', 'object', 'ol', 'plaintext',
  'pre', 'script', 'search', 'section', 'select', 'style', 'summary', 'table', 'tbody', 'td',
  'template', 'textarea', 'tfoot', 'th', 'thead', 'title', 'tr', 'ul', 'xmp',
]);
const TABLE_ONLY_TAGS = new Set(['caption', 'col', 'colgroup', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr']);
const TABLE_SECTION_TAGS = new Set(['caption', 'colgroup', 'tbody', 'tfoot', 'thead']);
const TABLE_INSERTION_PARENTS = new Set(['table', 'tbody', 'thead', 'tfoot', 'tr', 'colgroup', 'template']);
const ALL_HTML_SPECIAL_TAGS = new Set([
  ...SPECIAL_STOP_TAGS, 'address', 'div', 'p', 'li', 'dd', 'dt',
  ...HTML_IMMEDIATE_CLOSE_TAGS,
]);
const IN_BODY_SCOPED_END_TAGS = new Set([
  'address', 'applet', 'article', 'aside', 'blockquote', 'button', 'center', 'dd', 'details',
  'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'header',
  'hgroup', 'listing', 'main', 'marquee', 'menu', 'nav', 'object', 'ol', 'pre', 'search',
  'section', 'summary', 'ul',
]);
export const FORMATTING_TAGS = new Set(['a', 'b', 'big', 'code', 'em', 'font', 'i', 'nobr', 's', 'small', 'strike', 'strong', 'tt', 'u']);
export const IMPLIED_END_TAGS = new Set(['dd', 'dt', 'li', 'optgroup', 'option', 'p', 'rb', 'rp', 'rt', 'rtc']);
const IMPLIED_END_TAGS_EXCEPT_OPTGROUP = new Set(['dd', 'dt', 'li', 'option', 'p', 'rb', 'rp', 'rt', 'rtc']);
export const SVG_HTML_INTEGRATION_POINTS = new Set(['foreignobject', 'desc', 'title']);
const MATHML_TEXT_INTEGRATION_POINTS = new Set(['mi', 'mo', 'mn', 'ms', 'mtext']);
const isForeignScopeBarrier = ({ ns, tag }) => (ns === 'svg' && SVG_HTML_INTEGRATION_POINTS.has(tag))
  || (ns === 'math' && (MATHML_TEXT_INTEGRATION_POINTS.has(tag) || tag === 'annotation-xml'));
const decodeSinglePassRefs = (value, namedMap) => value.replace(
  /&(?:#x([0-9a-f]+);?|#([0-9]+);?|([A-Za-z]+);)/gi,
  (full, hex, decimal, named) => {
    if (named !== undefined) return namedMap.get(named) ?? full;
    const point = Number.parseInt(hex || decimal, hex ? 16 : 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : '\uFFFD';
  },
);
const ANNOTATION_NAMED_REFS = new Map([['sol', '/'], ['plus', '+']]);
const FRAMESET_WS_NAMED_REFS = new Map([['Tab', '\t'], ['NewLine', '\n']]);
const decodeAnnotationEncoding = value => value.includes('&') ? decodeSinglePassRefs(value, ANNOTATION_NAMED_REFS) : value;
function isIgnorableFramesetText(text) {
  if (/^[ \t\n\f\r\0]*$/.test(text)) return true;
  if (!text.includes('&')) return false;
  return /^[ \t\n\f\r\0]*$/.test(decodeSinglePassRefs(text, FRAMESET_WS_NAMED_REFS));
}
const FOREIGN_BREAKOUT_TAGS = new Set([
  'b', 'big', 'blockquote', 'body', 'br', 'center', 'code', 'dd', 'div', 'dl', 'dt', 'em', 'embed',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'hr', 'i', 'img', 'li', 'listing', 'menu', 'meta',
  'nobr', 'ol', 'p', 'pre', 'ruby', 's', 'small', 'span', 'strong', 'strike', 'sub', 'sup', 'table',
  'tt', 'u', 'ul', 'var',
]);

// Consume a tag from `from` (just past its name scan) through its '>',
// honoring quoted attribute values with the same value tracking the block
// scan uses: a quote opens a quoted value only right after '=', inside a
// name or an unquoted value it is literal text. Returns the index of the
// '>', or -1 when the tag never terminates.
export function endOfTag(source, from) {
  let quote = null;
  let value = 'none'; // 'none' | 'aname' (in attribute name) | 'afterName' (whitespace after a name) | 'pending' (just after '=') | 'unquoted'
  let k = from;
  while (k < source.length) {
    const ch = source[k];
    if (quote !== null) {
      if (ch === quote) { quote = null; value = 'none'; }
    } else if (ch === '>') {
      return k;
    } else if (value === 'aname') {
      if (ch === '=') value = 'pending';
      else if (/[ \t\n\f\r]/.test(ch)) value = 'afterName';
      else if (ch === '/') value = 'none';
    } else if (value === 'afterName') {
      // Whitespace after a name does not end the attribute: a following
      // '=' still belongs to it (data-note = "a/>b").
      if (ch === '=') value = 'pending';
      else if (ch === '/') value = 'none';
      else if (!/[ \t\n\f\r]/.test(ch)) value = 'aname';
    } else if (value === 'pending') {
      if (ch === '"' || ch === "'") quote = ch;
      else if (!/[ \t\n\f\r]/.test(ch)) value = 'unquoted';
    } else if (value === 'unquoted') {
      if (/[ \t\n\f\r]/.test(ch)) value = 'none';
    } else if (ch === '=') {
      value = 'aname';
    } else if (!/[ \t\n\f\r/]/.test(ch)) {
      value = 'aname';
    }
    k += 1;
  }
  return -1;
}

function htmlTagNameAt(source, start, tag) {
  const end = start + tag.length;
  return source.slice(start, end).toLowerCase() === tag
    && end < source.length
    && /[ \t\n\f\r/>]/.test(source[end]);
}

function htmlRawTextEnd(source, from, tag) {
  let close = from;
  while ((close = source.indexOf('</', close)) !== -1) {
    const nameStart = close + 2;
    if (htmlTagNameAt(source, nameStart, tag)) return close;
    close = nameStart;
  }
  return source.length;
}

function htmlScriptDataEnd(source, from) {
  let state = 'data';
  let i = from;
  while (i < source.length) {
    if (state === 'data') {
      i = source.indexOf('<', i);
      if (i === -1) break;
      if (source.startsWith('<!--', i)) {
        state = 'escaped';
        // The opening dashes also count for an abrupt exit such as <!-->.
        i += 2;
        continue;
      }
    } else if (source.startsWith('-->', i)) {
      state = 'data';
      i += 3;
      continue;
    }
    if (source.startsWith('</', i) && htmlTagNameAt(source, i + 2, 'script')) {
      if (state !== 'double-escaped') return i;
      state = 'escaped';
      i += '</script'.length;
    } else if (state === 'escaped' && source[i] === '<' && htmlTagNameAt(source, i + 1, 'script')) {
      state = 'double-escaped';
      i += '<script'.length;
    } else {
      i += 1;
    }
  }
  return source.length;
}

// Walk source tags in order with the HTML, foreign-content, and template
// contexts needed by the static checkers. Closing offsets distinguish an
// explicit end tag from elements popped implicitly by that tag.
export function walkHtmlTags(source, { onOpen, onClose, onIgnore, onDetachBody, scriptingEnabled = true }) {
  const contexts = [];
  // Index open tags so repeated unmatched end tags cannot rescan the stack.
  const openTags = new Map();
  const contextKey = ({ tag, ns }) => ns !== 'html' ? `${ns}:${tag}` : (tag === 'template' || tag === 'noscript' ? `#${tag}` : tag);
  let templateDepth = 0;
  let noscriptDepth = 0;
  let inBody = false;
  let bodyStart = -1;
  let seenHead = false;
  let formOpen = false;
  let framesetOk = true;
  let framesetMode = false;
  const startBody = start => {
    inBody = true;
    bodyStart = start;
    // The "after head" insertion mode resets this flag for an implicit body.
    // An explicit <body> start tag sets it to false when processed below.
    framesetOk = true;
  };
  const documentBody = { tag: 'body', ns: 'html', start: -1, hasShadowRoot: false };
  const shadowRoots = [];
  const htmlPositions = [];
  const scopeBarriers = [];
  const buttonScopeBarriers = [];
  const tableScopeBarriers = [];
  const specialStops = [];
  const allSpecials = [];
  const effectiveHost = node => node
    ? (node.tag === 'body' && node.ns === 'html' && !node.inForeign && !shadowRoots.length ? documentBody : node)
    : (inBody && !shadowRoots.length ? documentBody : null);
  const earliestOpenAbove = (names, floor) => {
    let earliest = Infinity;
    for (const name of names) {
      const pos = openTags.get(name)?.at(-1) ?? -1;
      if (pos > floor && pos < earliest) earliest = pos;
    }
    return earliest === Infinity ? -1 : earliest;
  };
  const latestOpenAbove = (names, floor) => {
    let latest = -1;
    for (const name of names) {
      const pos = openTags.get(name)?.at(-1) ?? -1;
      if (pos > floor && pos > latest) latest = pos;
    }
    return latest;
  };
  const shiftBarrierStack = (stack, removedPos) => {
    let m = stack.length - 1;
    while (m >= 0 && stack[m] >= removedPos) {
      if (stack[m] === removedPos) stack.splice(m, 1);
      else stack[m] -= 1;
      m -= 1;
    }
  };
  function spliceContext(index, start, end = start) {
    const removed = contexts[index];
    const removedKey = contextKey(removed);
    const removedBucket = openTags.get(removedKey);
    const slot = removed.tagSlot;
    removedBucket.splice(slot, 1);
    for (let s = slot; s < removedBucket.length; s += 1) contexts[removedBucket[s]].tagSlot = s;
    if (!removedBucket.length) openTags.delete(removedKey);
    for (let k = index + 1; k < contexts.length; k += 1) {
      const item = contexts[k];
      openTags.get(contextKey(item))[item.tagSlot] = k - 1;
    }
    contexts.splice(index, 1);
    shiftBarrierStack(htmlPositions, index);
    shiftBarrierStack(scopeBarriers, index);
    shiftBarrierStack(buttonScopeBarriers, index);
    shiftBarrierStack(tableScopeBarriers, index);
    shiftBarrierStack(specialStops, index);
    shiftBarrierStack(allSpecials, index);
    return onClose?.(removed, start, end) !== false;
  }
  function popThrough(index, start, end = start) {
    while (contexts.length > index) {
      const context = contexts.pop();
      const pos = contexts.length;
      if (htmlPositions.at(-1) === pos) htmlPositions.pop();
      if (scopeBarriers.at(-1) === pos) scopeBarriers.pop();
      if (buttonScopeBarriers.at(-1) === pos) buttonScopeBarriers.pop();
      if (tableScopeBarriers.at(-1) === pos) tableScopeBarriers.pop();
      if (specialStops.at(-1) === pos) specialStops.pop();
      if (allSpecials.at(-1) === pos) allSpecials.pop();
      const key = contextKey(context);
      const positions = openTags.get(key);
      positions.pop();
      if (!positions.length) openTags.delete(key);
      if (key === '#template') {
        if (context.shadowTemplate) shadowRoots.pop();
        else templateDepth -= 1;
      } else if (key === '#noscript') noscriptDepth -= 1;
      if (onClose?.(context, start, contexts.length === index ? end : start) === false) return false;
    }
    return true;
  }

  let i = 0;
  while (i < source.length) {
    const lt = source.indexOf('<', i);
    if (lt === -1) break;
    const current = contexts.at(-1);
    const inHeadNoscript = !scriptingEnabled && contexts.length === 2
      && contexts[0].tag === 'head' && contexts[0].ns === 'html'
      && current.tag === 'noscript' && current.ns === 'html';
    if (!inBody && !framesetMode && (!current || (contexts.length === 1 && current.tag === 'head' && current.ns === 'html') || inHeadNoscript)
      && templateDepth === 0 && !shadowRoots.length && i < lt
      && !isIgnorableFramesetText(source.slice(i, lt))) {
      if (current && !popThrough(0, i)) return;
      startBody(i);
    }
    if (inBody && framesetOk && templateDepth === 0 && !shadowRoots.length && i < lt
      && !isIgnorableFramesetText(source.slice(i, lt))) {
      framesetOk = false;
    }
    if (source.startsWith('<!--', lt)) {
      // HTML also ends a comment on --!> and closes <!--> / <!---> outright.
      let end = -1;
      if (source[lt + 4] === '>') end = lt + 5;
      else if (source.startsWith('->', lt + 4)) end = lt + 6;
      else {
        // Walk each '--' once instead of probing for --!> with a fresh
        // suffix search per comment: with no --!> anywhere, that probe
        // rescans the remaining suffix from every comment (quadratic).
        let p = lt + 4;
        while ((p = source.indexOf('--', p)) !== -1) {
          if (source[p + 2] === '>') { end = p + 3; break; }
          if (source[p + 2] === '!' && source[p + 3] === '>') { end = p + 4; break; }
          p += 1;
        }
      }
      i = end === -1 ? source.length : end;
      continue;
    }
    if (source.startsWith('<![CDATA[', lt)) {
      if (current && current.ns !== 'html') {
        const end = source.indexOf(']]>', lt + 9);
        const cdataText = end === -1 ? source.slice(lt + 9) : source.slice(lt + 9, end);
        if (cdataText.length > 0 && inBody && framesetOk && templateDepth === 0 && !shadowRoots.length && !/^[ \t\n\f\r\0]*$/.test(cdataText)) {
          framesetOk = false;
        }
        i = end === -1 ? source.length : end + 3;
      } else {
        // Outside foreign content, <![CDATA[ is a bogus comment in HTML: it
        // ends at the first '>' and the markup after it is real.
        const end = source.indexOf('>', lt + 9);
        i = end === -1 ? source.length : end + 1;
      }
      continue;
    }
    if (source.startsWith('<?', lt)) {
      // A processing instruction is a bogus comment in HTML too: it ends
      // at the first '>', so an <svg> inside it opens no element and the
      // markup after that '>' stays real.
      const end = source.indexOf('>', lt + 2);
      i = end === -1 ? source.length : end + 1;
      continue;
    }
    if (source.startsWith('<!', lt)) {
      // Any other <!...> (a doctype, or a declaration like <!x) is a bogus
      // comment in HTML: it ends at the first '>', so a <!-- inside it
      // opens no comment and the markup after that '>' stays real.
      const end = source.indexOf('>', lt + 2);
      i = end === -1 ? source.length : end + 1;
      continue;
    }
    let j = lt + 1;
    const closing = source[j] === '/';
    if (closing) {
      j += 1;
      if (j >= source.length) break;
      if (source[j] === '>') { i = j + 1; continue; }
      if (!/[A-Za-z]/.test(source[j])) {
        // Any non-ASCII-alpha after '</' (such as '</!' or '</?') enters the
        // HTML bogus-comment state and runs to its first '>'.
        const end = source.indexOf('>', j);
        i = end === -1 ? source.length : end + 1;
        continue;
      }
    } else if (!/[A-Za-z]/.test(source[j] || '')) {
      if (!inBody && !framesetMode && templateDepth === 0 && !shadowRoots.length) {
        if (current && !popThrough(0, lt)) return;
        startBody(lt);
      }
      if (inBody && templateDepth === 0 && !shadowRoots.length) framesetOk = false;
      i = lt + 1;
      continue;
    }
    const nameStart = j;
    // HTML tag-name state appends every character up to ASCII whitespace, '/'
    // or '>', including '.', quotes, '<', and U+00A0.
    while (j < source.length && !/[ \t\n\f\r/>]/.test(source[j])) j += 1;
    const name = source.slice(nameStart, j);
    // Consume the tag through its '>', honoring quoted attribute values.
    // Per HTML, a quote opens a quoted value only right after '='; inside a
    // name or an unquoted value it is literal text and the tag still ends
    // at its '>'. An '=' in before-attribute-name position starts an
    // attribute whose name is '=' (it does not open a value), so '=' moves
    // to the attribute-name state instead of value-pending.
    const gt = endOfTag(source, j);
    if (gt === -1) break; // unterminated tag: the rest is its text
    i = gt + 1;
    let tag = name.replace(/[A-Z]/g, letter => letter.toLowerCase());
    if (framesetMode) {
      if (closing) {
        if (tag === 'frameset') {
          const opened = openTags.get('frameset')?.at(-1) ?? -1;
          if (opened >= 0 && !popThrough(opened, lt, i)) return;
        }
        continue;
      }
      const inFrameset = (openTags.get('frameset')?.length ?? 0) > 0;
      if (tag !== 'html' && tag !== 'noframes' && (!inFrameset || (tag !== 'frameset' && tag !== 'frame'))) {
        continue;
      }
    }
    if (closing) {
      // Per HTML foreign-content rules, </br> and </p> pop out of foreign
      // elements back to the nearest HTML or integration-point ancestor.
      if (current && current.ns !== 'html' && (tag === 'br' || tag === 'p')) {
        let index = contexts.length;
        while (index > 0 && contexts[index - 1].ns !== 'html' && !contexts[index - 1].htmlIntegration) index -= 1;
        if (!popThrough(index, lt)) return;
        const template = openTags.get('#template')?.at(-1) ?? -1;
        if (tag === 'br') {
          if (template === -1 && !shadowRoots.length) framesetOk = false;
        } else {
          const buttonFloor = Math.max(template, buttonScopeBarriers.at(-1) ?? -1);
          const opened = openTags.get('p')?.at(-1) ?? -1;
          if (opened > buttonFloor && !popThrough(opened, lt, i)) return;
        }
        continue;
      }
      const template = openTags.get('#template')?.at(-1) ?? -1;
      if (tag === 'template') {
        const lastHtmlPos = htmlPositions.at(-1) ?? -1;
        const foreignTpl = current && current.ns !== 'html'
          ? Math.max(openTags.get('svg:template')?.at(-1) ?? -1, openTags.get('math:template')?.at(-1) ?? -1)
          : -1;
        const index = foreignTpl > lastHtmlPos ? foreignTpl : template;
        if (index >= 0 && index >= template && !popThrough(index, lt, i)) return;
        continue;
      }
      if (current && current.ns !== 'html') {
        const lastHtmlPos = htmlPositions.at(-1) ?? -1;
        const opened = Math.max(openTags.get(`svg:${tag}`)?.at(-1) ?? -1, openTags.get(`math:${tag}`)?.at(-1) ?? -1);
        if (opened > lastHtmlPos) {
          if (opened >= template && !popThrough(opened, lt, i)) return;
          continue;
        }
        // Per HTML foreign-content rules, when no foreign element in the
        // current foreign subtree matches `tag`, fall through to HTML rules
        // so enclosing HTML end tags (e.g. <div><svg></div>) close cleanly.
      }
      if (tag === 'head') {
        if (!inBody && contexts.length === 1 && contexts[0].tag === 'head' && contexts[0].ns === 'html' && !popThrough(0, lt, i)) return;
        continue;
      }
      if (tag === 'body' || tag === 'html' || tag === 'br') {
        if (template === -1 && !shadowRoots.length) {
          if (!inBody) {
            if (contexts.length > 0 && !popThrough(0, lt)) return;
            startBody(lt);
          }
          if (tag === 'br') framesetOk = false;
        }
        continue;
      }
      const scopeFloor = Math.max(template, scopeBarriers.at(-1) ?? -1);
      if (tag === 'noscript') {
        const opened = openTags.get('#noscript')?.at(-1) ?? -1;
        if (opened > scopeFloor && !popThrough(opened, lt, i)) return;
        continue;
      }
      if (tag === 'form') {
        if (template === -1) {
          formOpen = false;
          const opened = openTags.get('form')?.at(-1) ?? -1;
          if (opened > scopeFloor && !spliceContext(opened, lt, i)) return;
        } else {
          const opened = openTags.get('form')?.at(-1) ?? -1;
          if (opened > scopeFloor && !popThrough(opened, lt, i)) return;
        }
        continue;
      }
      if (tag === 'p') {
        const opened = openTags.get('p')?.at(-1) ?? -1;
        if (opened > Math.max(template, buttonScopeBarriers.at(-1) ?? -1) && !popThrough(opened, lt, i)) return;
        continue;
      }
      if (tag === 'li') {
        const listFloor = Math.max(scopeFloor, openTags.get('ol')?.at(-1) ?? -1, openTags.get('ul')?.at(-1) ?? -1);
        const opened = openTags.get('li')?.at(-1) ?? -1;
        if (opened > listFloor && !popThrough(opened, lt, i)) return;
        continue;
      }
      if (/^h[1-6]$/.test(tag)) {
        const opened = latestOpenAbove(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'], scopeFloor);
        if (opened >= 0 && !popThrough(opened, lt, i)) return;
        continue;
      }
      if (tag === 'table') {
        const opened = openTags.get('table')?.at(-1) ?? -1;
        if (opened >= 0 && opened >= template && !(tableScopeBarriers.at(-1) > opened) && !popThrough(opened, lt, i)) return;
        continue;
      }
      if (tag === 'select') {
        const opened = openTags.get('select')?.at(-1) ?? -1;
        if (opened >= 0 && opened >= template && !(scopeBarriers.at(-1) > opened) && !popThrough(opened, lt, i)) return;
        continue;
      }
      if (TABLE_ONLY_TAGS.has(tag)) {
        const opened = openTags.get(tag)?.at(-1) ?? -1;
        if (opened > Math.max(template, tableScopeBarriers.at(-1) ?? -1) && !popThrough(opened, lt, i)) return;
        continue;
      }
      if (IN_BODY_SCOPED_END_TAGS.has(tag)) {
        const opened = openTags.get(tag)?.at(-1) ?? -1;
        if (opened >= 0 && opened >= template && !(scopeBarriers.at(-1) > opened)) {
          if (!popThrough(opened, lt, i)) return;
        }
        continue;
      }
      if (FORMATTING_TAGS.has(tag)) {
        const opened = openTags.get(tag)?.at(-1) ?? -1;
        if (opened > scopeFloor) {
          if ((allSpecials.at(-1) ?? -1) > opened) {
            if (contexts.length - opened <= 64 && !spliceContext(opened, lt, i)) return;
          } else if (!popThrough(opened, lt, i)) return;
        }
        continue;
      }
      const topSpecial = allSpecials.at(-1) ?? -1;
      const opened = openTags.get(tag)?.at(-1) ?? -1;
      if (opened > Math.max(template, topSpecial)) {
        if (!popThrough(opened, lt, i)) return;
      } else if (topSpecial > template) {
        const barrier = contexts[topSpecial];
        if (barrier.ns !== 'html' && barrier.tag === tag && !(barrier.ns === 'svg' && barrier.tag === 'foreignobject')) {
          if (!popThrough(topSpecial, lt, i)) return;
        } else if (tag === 'mtext' || tag === 'math') {
          onIgnore?.(lt, i, 'close-mtext-proxy', templateDepth, shadowRoots.at(-1) ?? null);
        }
      } else if (tag === 'mtext' || tag === 'math') {
        onIgnore?.(lt, i, 'close-mtext-proxy', templateDepth, shadowRoots.at(-1) ?? null);
      }
      continue;
    }

    const token = source.slice(lt, i);
    const mathTextException = current?.ns === 'math' && (tag === 'mglyph' || tag === 'malignmark')
      && MATHML_TEXT_INTEGRATION_POINTS.has(current.tag);
    const annotationSvg = current?.ns === 'math' && current.tag === 'annotation-xml' && tag === 'svg';
    let ns = !current || (current.htmlIntegration && !mathTextException) || annotationSvg ? 'html' : current.ns;
    if (ns !== 'html') {
      const fontAttrs = tag === 'font' ? parseHtmlSvgAttrs(token) : null;
      if (FOREIGN_BREAKOUT_TAGS.has(tag) || (fontAttrs && ['color', 'face', 'size'].some(key => Object.hasOwn(fontAttrs, key)))) {
        let index = contexts.length;
        while (index > 0 && contexts[index - 1].ns !== 'html' && !contexts[index - 1].htmlIntegration) index -= 1;
        if (!popThrough(index, lt)) return;
        ns = 'html';
      }
    }
    let textEnd;
    if (ns === 'html') {
      if (tag === 'image') tag = 'img';
      const lastTemplate = openTags.get('#template')?.at(-1) ?? -1;
      const openSelect = openTags.get('select')?.at(-1) ?? -1;
      if (openSelect > lastTemplate && !(scopeBarriers.at(-1) > openSelect)
        && (tag === 'input' || tag === 'select')) {
        const topTableStruct = tag === 'input'
          ? latestOpenAbove(['table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'caption'], lastTemplate)
          : -1;
        const inTableHiddenInput = topTableStruct >= 0
          && !['td', 'th', 'caption'].includes(contexts[topTableStruct].tag)
          && decodeNumericReferences(parseHtmlSvgAttrs(token).type ?? '').toLowerCase() === 'hidden';
        if (!inTableHiddenInput) {
          if (!popThrough(openSelect, lt)) return;
          if (tag === 'select') {
            onIgnore?.(lt, i, tag, templateDepth, shadowRoots.at(-1) ?? null);
            continue;
          }
        }
      }
      if (tag === 'head') {
        if (seenHead || inBody || contexts.length > 0 || lastTemplate >= 0) continue;
        seenHead = true;
      } else if (tag === 'frameset' && !framesetMode) {
        if (lastTemplate >= 0 || shadowRoots.length > 0 || (inBody && !framesetOk)) {
          onIgnore?.(lt, i, 'frameset', templateDepth, shadowRoots.at(-1) ?? null);
          continue;
        }
        if (contexts.length > 0 && !popThrough(0, lt)) return;
        if (inBody) onDetachBody?.(bodyStart, lt);
        inBody = false;
        bodyStart = -1;
        seenHead = true;
        formOpen = false;
        framesetMode = true;
      } else if ((tag === 'html' || tag === 'body') && lastTemplate >= 0) {
        continue;
      }
      if (tag === 'plaintext') {
        textEnd = i = source.length;
      } else if (RAW_OR_RCDATA_TAGS.has(tag) || (scriptingEnabled && tag === 'noscript') || tag === 'script') {
        textEnd = tag === 'script' ? htmlScriptDataEnd(source, i) : htmlRawTextEnd(source, i, tag);
        const closing = textEnd === source.length ? -1 : endOfTag(source, textEnd + 2 + tag.length);
        i = closing === -1 ? source.length : closing + 1;
      } else if (tag === 'svg' || tag === 'math') {
        ns = tag;
      }
    }
    const encoding = ns === 'math' && tag === 'annotation-xml' ? parseHtmlSvgAttrs(token).encoding : undefined;
    const htmlIntegration = ns === 'html'
      || (ns === 'svg' && SVG_HTML_INTEGRATION_POINTS.has(tag))
      || (ns === 'math' && MATHML_TEXT_INTEGRATION_POINTS.has(tag))
      || (encoding !== undefined && /^(?:text\/html|application\/xhtml\+xml)$/i.test(decodeAnnotationEncoding(encoding)));
    const nowInHeadNoscript = !scriptingEnabled && contexts.length === 2
      && contexts[0].tag === 'head' && contexts[0].ns === 'html'
      && contexts[1].tag === 'noscript' && contexts[1].ns === 'html';
    if (!inBody && !framesetMode && templateDepth === 0 && !shadowRoots.length
      && (nowInHeadNoscript ? (ns !== 'html' || !HEAD_NOSCRIPT_TAGS.has(tag)) : (ns !== 'html' || !HEAD_ONLY_TAGS.has(tag)))) {
      if ((nowInHeadNoscript || (contexts.length === 1 && contexts[0].tag === 'head' && contexts[0].ns === 'html'))
        && !popThrough(0, lt)) return;
      if (!contexts.length) {
        startBody(lt);
      }
    }
    if (ns === 'html') {
      const lastTemplate = openTags.get('#template')?.at(-1) ?? -1;
      if (tag === 'frame' && !framesetMode) {
        continue;
      }
      if (TABLE_ONLY_TAGS.has(tag)
        && (openTags.get('table')?.at(-1) ?? -1) <= lastTemplate
        && !TABLE_INSERTION_PARENTS.has(contexts.at(-1)?.tag)) {
        continue;
      }
      if (framesetOk && !framesetMode && lastTemplate === -1 && !shadowRoots.length
        && (tag === 'template'
          || (inBody && (FRAMESET_NOT_OK_TAGS.has(tag)
            || (tag === 'input' && decodeNumericReferences(parseHtmlSvgAttrs(token).type ?? '').toLowerCase() !== 'hidden'))))) {
        framesetOk = false;
      }
      if (tag === 'form') {
        const formBlocked = lastTemplate >= 0 ? (openTags.get('form')?.at(-1) ?? -1) > lastTemplate : formOpen;
        if (formBlocked) continue;
        if (lastTemplate === -1) formOpen = true;
      }
      if (P_CLOSING_START_TAGS.has(tag)) {
        const openP = openTags.get('p')?.at(-1) ?? -1;
        if (openP >= 0 && openP > (buttonScopeBarriers.at(-1) ?? -1) && !popThrough(openP, lt)) return;
      }
      if (tag === 'li') {
        const stop = Math.max(specialStops.at(-1) ?? -1, openTags.get('dd')?.at(-1) ?? -1, openTags.get('dt')?.at(-1) ?? -1);
        const openLi = openTags.get('li')?.at(-1) ?? -1;
        if (openLi > stop && !popThrough(openLi, lt)) return;
      } else if (tag === 'dd' || tag === 'dt') {
        const stop = Math.max(specialStops.at(-1) ?? -1, openTags.get('li')?.at(-1) ?? -1);
        const openItem = Math.max(openTags.get('dd')?.at(-1) ?? -1, openTags.get('dt')?.at(-1) ?? -1);
        if (openItem > stop && !popThrough(openItem, lt)) return;
      } else if (tag === 'td' || tag === 'th') {
        const openCell = earliestOpenAbove(['td', 'th', 'caption', 'colgroup'], tableScopeBarriers.at(-1) ?? -1);
        if (openCell >= 0 && !popThrough(openCell, lt)) return;
      } else if (tag === 'tr') {
        const openRow = earliestOpenAbove(['tr', 'td', 'th', 'caption', 'colgroup'], tableScopeBarriers.at(-1) ?? -1);
        if (openRow >= 0 && !popThrough(openRow, lt)) return;
      } else if (TABLE_SECTION_TAGS.has(tag)) {
        const openSection = earliestOpenAbove(
          ['tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup'],
          tableScopeBarriers.at(-1) ?? -1,
        );
        if (openSection >= 0 && !popThrough(openSection, lt)) return;
      } else if (tag === 'option') {
        const selectPos = openTags.get('select')?.at(-1) ?? -1;
        if (selectPos > lastTemplate && !(scopeBarriers.at(-1) > selectPos)) {
          while (contexts.at(-1)?.ns === 'html' && IMPLIED_END_TAGS_EXCEPT_OPTGROUP.has(contexts.at(-1).tag)) {
            if (!popThrough(contexts.length - 1, lt)) return;
          }
        } else if (contexts.at(-1)?.ns === 'html' && contexts.at(-1).tag === 'option') {
          if (!popThrough(contexts.length - 1, lt)) return;
        }
      } else if (tag === 'optgroup' || tag === 'hr') {
        const selectPos = openTags.get('select')?.at(-1) ?? -1;
        if (selectPos > lastTemplate && !(scopeBarriers.at(-1) > selectPos)) {
          while (contexts.at(-1)?.ns === 'html' && IMPLIED_END_TAGS.has(contexts.at(-1).tag)) {
            if (!popThrough(contexts.length - 1, lt)) return;
          }
        } else if (tag === 'optgroup') {
          if (contexts.at(-1)?.ns === 'html' && contexts.at(-1).tag === 'option' && !popThrough(contexts.length - 1, lt)) return;
          if (contexts.at(-1)?.ns === 'html' && contexts.at(-1).tag === 'optgroup' && !popThrough(contexts.length - 1, lt)) return;
        }
      } else if (tag === 'rt' || tag === 'rp') {
        const floor = Math.max(openTags.get('ruby')?.at(-1) ?? -1, scopeBarriers.at(-1) ?? -1);
        const openRubyText = earliestOpenAbove(['rt', 'rp'], floor);
        if (openRubyText >= 0 && !popThrough(openRubyText, lt)) return;
      } else if (tag === 'button') {
        const openBtn = openTags.get('button')?.at(-1) ?? -1;
        if (openBtn > (scopeBarriers.at(-1) ?? -1) && !popThrough(openBtn, lt)) return;
      }
      const top = contexts.at(-1);
      if (top?.ns === 'html' && /^h[1-6]$/.test(tag) && /^h[1-6]$/.test(top.tag)) {
        if (!popThrough(contexts.length - 1, lt)) return;
      }
    }
    const parent = contexts.at(-1);
    const shadowHost = effectiveHost(parent);
    const selfClosing = ns !== 'html' && source[gt - 1] === '/' && isSelfClosingTag(token);
    let shadowTemplate = false;
    if (templateDepth === 0 && ns === 'html' && tag === 'template' && shadowHost?.ns === 'html'
      && !shadowHost.hasShadowRoot
      && (SHADOW_HOST_TAGS.has(shadowHost.tag) || isValidCustomElementName(shadowHost.tag))
      && /shadowrootmode/i.test(token)) {
      const attrs = parseHtmlSvgAttrs(token);
      const mode = decodeNumericReferences(attrs.shadowrootmode ?? '').toLowerCase();
      shadowTemplate = mode === 'open' || mode === 'closed';
      if (shadowTemplate) shadowHost.hasShadowRoot = true;
    }
    const nestedBody = ns === 'html' && tag === 'body' && contexts.length > 0;
    const context = {
      tag, ns, token, htmlIntegration, selfClosing, shadowTemplate,
      inBody, start: lt, end: gt + 1, textEnd,
      inForeign: Boolean(parent?.inForeign || tag === 'svg' || tag === 'math'),
    };
    if (onOpen(context, parent, templateDepth, noscriptDepth, shadowRoots.at(-1) ?? null) === false) return;
    // HTML <html> and nested <body> tokens supply attributes to their document
    // elements; they do not introduce a new element on the open-element stack.
    if (textEnd !== undefined || selfClosing || nestedBody || (ns === 'html' && (tag === 'html' || HTML_IMMEDIATE_CLOSE_TAGS.has(tag)))) continue;
    if (ns === 'html' && tag === 'template') {
      if (shadowTemplate) shadowRoots.push(context);
      else templateDepth += 1;
    } else if (!scriptingEnabled && ns === 'html' && tag === 'noscript') noscriptDepth += 1;
    const key = contextKey(context);
    const pos = contexts.length;
    let bucket = openTags.get(key);
    if (!bucket) {
      bucket = [];
      openTags.set(key, bucket);
    }
    context.tagSlot = bucket.length;
    bucket.push(pos);
    const foreignBarrier = isForeignScopeBarrier(context);
    if (context.ns === 'html') htmlPositions.push(pos);
    if (foreignBarrier || (context.ns === 'html' && SCOPE_BARRIERS.has(context.tag))) scopeBarriers.push(pos);
    if (foreignBarrier || (context.ns === 'html' && P_BUTTON_SCOPE_BARRIERS.has(context.tag))) buttonScopeBarriers.push(pos);
    if (foreignBarrier || (context.ns === 'html' && TABLE_SCOPE_BARRIERS.has(context.tag))) tableScopeBarriers.push(pos);
    if (foreignBarrier || (context.ns === 'html' && SPECIAL_STOP_TAGS.has(context.tag))) specialStops.push(pos);
    if (foreignBarrier || (context.ns === 'html' && ALL_HTML_SPECIAL_TAGS.has(context.tag))) allSpecials.push(pos);
    contexts.push(context);
  }
}

const NUMERIC_ATTRS = new Set([
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'dx', 'dy', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy',
  'fr', 'width', 'height', 'd', 'points', 'pathlength', 'transform', 'viewbox', 'offset',
  'opacity', 'fill-opacity', 'flood-opacity', 'stop-opacity', 'stroke-opacity', 'font-size',
  'font-size-adjust', 'font-weight', 'letter-spacing', 'word-spacing', 'kerning', 'stroke-width',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit', 'textlength', 'startoffset',
  'rotate', 'markerwidth', 'markerheight', 'refx', 'refy', 'orient', 'patterntransform',
  'gradienttransform', 'filterres', 'stddeviation', 'basefrequency', 'numoctaves', 'seed',
  'surfacescale', 'diffuseconstant', 'specularconstant', 'specularexponent',
  'limitingconeangle', 'azimuth', 'elevation', 'pointsatx', 'pointsaty', 'pointsatz',
  'kernelmatrix', 'order', 'divisor', 'bias', 'targetx', 'targety', 'kernelunitlength',
  'scale', 'radius', 'k1', 'k2', 'k3', 'k4', 'tablevalues', 'slope', 'intercept',
  'amplitude', 'exponent',
]);
const ELEMENT_NUMERIC_ATTRS = new Map([
  ['fecolormatrix', new Set(['values'])],
  ['fepointlight', new Set(['z'])],
  ['fespotlight', new Set(['z'])],
]);

const SVG_NUMBERS = new RegExp(SVG_NUMBER.source, 'gi');
export function hasNonFiniteSvgNumber(value) {
  // A path command can touch its operand (e.g. MNaN). Also reject numeric overflow.
  return /NaN|Infinity|undefined/.test(value)
    || value.match(SVG_NUMBERS)?.some(token => !Number.isFinite(Number(token))) === true;
}

export function isNumericSvgAttribute(element, name) {
  return NUMERIC_ATTRS.has(name) || ELEMENT_NUMERIC_ATTRS.get(element)?.has(name) === true;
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
