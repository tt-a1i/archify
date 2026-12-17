import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkRenderOutputHtml } from '../scripts/check-render-output.mjs';
import {
  endOfTag, firstHtmlAttrSpan, FORMATTING_TAGS, HTML_IMMEDIATE_CLOSE_TAGS,
  isSelfClosingTag, isShadowHostTag, parseHtmlSvgAttrs, walkHtmlTags,
} from '../renderers/shared/svg-tags.mjs';
import { parse as parseHtmlDocument } from '../story/vendor/html-parser.mjs';
import { parseExplainer } from './parse.mjs';
import { computeExplainerRevision } from './revision.mjs';
import {
  EXPLAINER_EXPORT_OMIT, EXPLAINER_READER_WORDS, unpackPageBundle,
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

const DATA_IMAGE_URL_RE = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon)(?:;[a-z0-9.+-]+=[^,;]*)*(?:;base64)?,[\s\S]/i;

function trimCssWs(value) {
  return value.replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, '');
}

// srcset URLs end at ASCII whitespace. Only trailing commas separate a URL
// from the next candidate; internal commas belong to the URL (including data:).
function* srcsetUrls(value = '') {
  const token = /[^, \t\n\f\r][^ \t\n\f\r]*/g;
  let match;
  while ((match = token.exec(value))) {
    const url = match[0];
    let end = url.length;
    while (url[end - 1] === ',') end--;
    yield url.slice(0, end);
    if (end < url.length) continue;
    // Descriptors do not affect binding. Ignore commas inside a descriptor's parentheses.
    let inParens = false;
    while (token.lastIndex < value.length) {
      const ch = value[token.lastIndex++];
      if (ch === ',' && !inParens) break;
      if (ch === '(') inParens = true;
      if (ch === ')') inParens = false;
    }
  }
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

function compactHtmlForDom(html, scriptingEnabled, trackOffsets = false, rewriteSelect = true) {
  const hasSelect = rewriteSelect && /<select(?=[\s/>])/i.test(html);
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
  // Locations from parse5 refer to the compacted source. Keep the offset
  // changes only when a template diagnostic could need an authored location.
  const offsetChanges = trackOffsets ? [] : null;
  let delta = 0;
  let cursor = 0;
  for (const edit of edits) {
    if (edit.from < cursor) continue;
    if (edit.from > cursor) chunks.push(html.slice(cursor, edit.from));
    chunks.push(edit.text);
    cursor = edit.to;
    if (offsetChanges && edit.text.length !== edit.to - edit.from) {
      delta += edit.to - edit.from - edit.text.length;
      offsetChanges.push({ compactEnd: edit.to - delta, delta });
    }
  }
  if (cursor < html.length) chunks.push(html.slice(cursor));
  return {
    source: chunks.join(''),
    offsetChanges,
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

function cloneSelectedOptionChild(origRoot, anchor, budget) {
  const makeNode = orig => {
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
      },
      emitElement: orig.emitElement,
      rawOpenTag: orig.rawOpenTag,
      openTagBytes: orig.openTagBytes,
      closeTagBytes: orig.closeTagBytes,
      svgIncomplete: orig.svgIncomplete,
      scriptRecord: orig.scriptRecord
        ? { ...orig.scriptRecord, line: anchor.line, index: anchor.index }
        : null,
      children: [],
      contentNodes: orig.contentNodes ? [] : null,
      nonElementCount: orig.nonElementCount,
      nonElementBytes: orig.nonElementBytes,
    };
  };
  const rootCopy = makeNode(origRoot);
  if (!rootCopy) return null;
  const stack = [[origRoot, rootCopy]];
  while (stack.length > 0) {
    const [orig, copy] = stack.pop();
    if (orig.nativeShadow?.clonable) {
      copy.nativeShadow = { ...orig.nativeShadow, children: [], contentNodes: [] };
      stack.push([orig.nativeShadow, copy.nativeShadow]);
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
        const childCopy = makeNode(item);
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
        const childCopy = makeNode(child);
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
    if (node.nativeShadow) walk.push([node.nativeShadow, false, false]);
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
      authoredNonElementCount: t.nonElementCount,
      authoredNonElementBytes: t.nonElementBytes,
      dirty: false,
      postChildren: [],
      postContent: t.contentNodes ? [] : null,
      postNonElementCount: 0,
      postNonElementBytes: 0,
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
          st.postNonElementCount = 0;
          st.postNonElementBytes = 0;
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
          st.postNonElementCount = 0;
          st.postNonElementBytes = 0;
        } else if (st.authoredNonElementCount > 0) {
          st.postNonElementCount = st.authoredNonElementCount;
          st.postNonElementBytes = st.authoredNonElementBytes;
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
              nextContent.push({ ...item, index: t.element.index });
              continue;
            }
            const cloned = cloneSelectedOptionChild(item, t.element, budget);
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
              const cloned = cloneSelectedOptionChild(child, t.element, budget);
              if (!cloned) break;
              nextChildren.push(cloned);
            }
          }
        }
      }
      for (const child of st.postChildren) nextChildren.push(child);
      if (nextContent && st.postContent) {
        for (const item of st.postContent) nextContent.push(item);
      }
      t.children = nextChildren;
      if (nextContent) {
        t.contentNodes = nextContent;
      } else {
        t.nonElementCount = (sel && !budget.exhausted ? sel.node.nonElementCount : 0) + st.postNonElementCount;
        t.nonElementBytes = (sel && !budget.exhausted ? sel.node.nonElementBytes : 0) + st.postNonElementBytes;
      }
      if (budget.exhausted) break;
    }
    if (budget.exhausted) break;
  }
  return budget;
}

const HTML_RAWTEXT_PARENTS = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);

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

function declarativeShadowMode(node) {
  if (node.namespaceURI !== HTML_NS || node.tagName !== 'template') return null;
  const attribute = node.attrs.find(attr => !attr.prefix && !attr.namespace && attr.name === 'shadowrootmode');
  const mode = toAsciiLower(attribute?.value);
  return mode === 'open' || mode === 'closed' ? mode : null;
}

function findShadowTemplateOffsets(html, scriptingEnabled, scanDetached = true) {
  const { source, offsetChanges, detachedSpans } = compactHtmlForDom(html, scriptingEnabled, true, false);
  const doc = parseHtmlDocument(source, { scriptingEnabled, sourceCodeLocationInfo: true });
  const offsets = [];
  const stack = [doc];
  while (stack.length) {
    const node = stack.pop();
    if (declarativeShadowMode(node)) offsets.push(node.sourceCodeLocation.startOffset);
    const children = node.content?.childNodes ?? node.childNodes;
    if (children) {
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
  }
  if (offsetChanges?.length && offsets.length) {
    offsets.sort((a, b) => a - b);
    let change = 0, delta = 0;
    for (let i = 0; i < offsets.length; i++) {
      while (change < offsetChanges.length && offsetChanges[change].compactEnd <= offsets[i]) {
        delta = offsetChanges[change++].delta;
      }
      offsets[i] += delta;
    }
  }
  if (scanDetached && detachedSpans) {
    const prefix = '<!doctype html><body>';
    for (const { from, to } of detachedSpans) {
      const detached = findShadowTemplateOffsets(prefix + html.slice(from, to), scriptingEnabled, false);
      for (const offset of detached) offsets.push(from + offset - prefix.length);
    }
  }
  return offsets;
}

function parseDomView(html, { scriptingEnabled = true, captureSvgMarkup = false, scanDetached = true } = {}) {
  const { source, scriptTexts, assetUrls, imgAttr, srcsetAttr, srcsetTokenRe, selectAttr, detachedSpans } = compactHtmlForDom(html, scriptingEnabled);
  const hasSelectedContent = Boolean(selectAttr && /<selectedcontent(?=[\s/>])/i.test(source));
  const doc = parseHtmlDocument(source, { scriptingEnabled, sourceCodeLocationInfo: true });
  const elements = [];
  const scripts = [];
  let parsedElements = hasSelectedContent ? [] : null;
  let parsedScripts = hasSelectedContent ? [] : null;
  if (scanDetached && detachedSpans) {
    parsedElements ??= [];
    parsedScripts ??= [];
    const detPrefix = '<!doctype html><body>';
    for (const span of detachedSpans) {
      const leadNl = '\n'.repeat(countNewlines(html.slice(0, span.from)));
      const detView = parseDomView(`${detPrefix}${leadNl}${html.slice(span.from, span.to)}`, { scriptingEnabled, scanDetached: false });
      const minIdx = detPrefix.length;
      const detEls = detView.parsedElements
        ? [...detView.parsedElements, ...detView.elements]
        : detView.elements;
      for (const el of detEls) {
        if (el.index >= minIdx) parsedElements.push(el);
      }
      const detScs = detView.parsedScripts
        ? [...detView.parsedScripts, ...detView.scripts]
        : detView.scripts;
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
    children: topNodes,
    contentNodes: captureSvgMarkup ? [] : null,
    nonElementCount: 0,
    nonElementBytes: 0,
  };
  const work = [];
  for (let i = doc.childNodes.length - 1; i >= 0; i -= 1) {
    work.push([doc.childNodes[i], virtualRoot]);
  }
  while (work.length > 0) {
    const [rawNode, parentContainer] = work.pop();
    if (rawNode.nodeName === '#text') {
      if (parentContainer.contentNodes) {
        const textLoc = rawNode.sourceCodeLocation;
        const raw = serializeDomText(rawNode.value, parentContainer, scriptTexts, scriptingEnabled);
        parentContainer.contentNodes.push({
          nodeType: 'text',
          raw,
          bytes: Buffer.byteLength(raw, 'utf8'),
          index: textLoc?.startOffset ?? -1,
        });
      } else if (hasSelectedContent) {
        const raw = serializeDomText(rawNode.value, parentContainer, scriptTexts, scriptingEnabled);
        parentContainer.nonElementCount += 1;
        parentContainer.nonElementBytes += Buffer.byteLength(raw, 'utf8');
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
        parentContainer.nonElementCount += 1;
        parentContainer.nonElementBytes += Buffer.byteLength(raw, 'utf8');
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

    // Only the native diagram scanner serializes attached templates inside
    // SVG foreignObject and budgets their clonable selected-option content.
    if (captureSvgMarkup && tag === 'template' && !parentContainer.nativeShadow
      && parentContainer.element.ns === 'html' && isShadowHostTag(parentContainer.element.tag)) {
      const mode = declarativeShadowMode(rawNode);
      if (mode) {
        const clonable = rawNode.attrs.some(attr => !attr.prefix && attr.name === 'shadowrootclonable');
        const rawOpenTag = `<template shadowrootmode="${mode}"${clonable ? ' shadowrootclonable' : ''}>`;
        const template = {
          nodeType: 'element', element: { ns: 'html', tag, attrs: {} },
          clonable, rawOpenTag, openTagBytes: rawOpenTag.length,
          children: [], contentNodes: [],
        };
        parentContainer.nativeShadow = template;
        const children = rawNode.content.childNodes;
        for (let i = children.length - 1; i >= 0; i--) work.push([children[i], template]);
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
    };
    if (!captureSvgMarkup && tag === 'style' && (ns === 'html' || ns === 'svg')) {
      element.styleText = domTextContent(rawNode);
    }
    const emitElement = Boolean(loc || rawNode.attrs.length > 0);
    let scriptRecord = null;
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
      scriptRecord = { tag, ns, attrs, line: element.line, index: element.index, text, rawText };
    }
    if (tag === 'html' && ns === 'html') rootAttrs = attrs;
    if (emitElement) {
      if (hasSelectedContent) parsedElements.push(element);
      else elements.push(element);
    }
    if (scriptRecord) {
      if (hasSelectedContent) parsedScripts.push(scriptRecord);
      else scripts.push(scriptRecord);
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
      children: [],
      contentNodes: captureSvgMarkup ? [] : null,
      nonElementCount: 0,
      nonElementBytes: 0,
    };
    parentContainer.children.push(treeNode);
    if (parentContainer.contentNodes) parentContainer.contentNodes.push(treeNode);
    if (ns === 'html' && tag === 'template') continue;
    const mtextWrapper = isProxiedSelect ? rawNode.childNodes?.[0] : null;
    const childNodes = (mtextWrapper ? mtextWrapper.childNodes : rawNode.childNodes) || [];
    for (let i = childNodes.length - 1; i >= 0; i -= 1) {
      work.push([childNodes[i], treeNode]);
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
      if (node.emitElement) elements.push(node.element);
      if (node.scriptRecord) scripts.push(node.scriptRecord);
      for (let i = node.children.length - 1; i >= 0; i -= 1) collect.push(node.children[i]);
    }
  }

  const view = {
    rootAttrs,
    quirksMode: doc.mode === 'quirks',
    elements,
    scripts,
    parsedElements,
    parsedScripts,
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
    if (item.nativeShadow) stack.push([item.nativeShadow, false]);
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

function decodeDataTextCssHref(href) {
  const data = /^data:([^,#]*),([^#]*)/i.exec(href);
  if (!data || toAsciiLower(trimCssWs(data[1].split(';', 1)[0])) !== 'text/css') return null;
  const [, mediaType, payload] = data;
  // Percent escapes represent bytes, including in a base64 payload.
  const binary = Buffer.from(payload).toString('latin1').replace(/%([\da-f]{2})/gi,
    (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
  const bytes = Buffer.from(binary, /; *base64 *$/i.test(mediaType) ? 'base64' : 'latin1');
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) return new TextDecoder().decode(bytes);
  const charset = /;\s*charset\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(mediaType);
  try {
    return new TextDecoder(charset?.[1] ?? charset?.[2]).decode(bytes);
  } catch {
    return null;
  }
}

const CSS_NAME_TOKEN = /(?:[\w\u0080-\uffff-]|\\(?:[a-f\d]{1,6}[ \t\n]?|[^\na-f\d]))+/iy;
const CSS_ESCAPE_TOKEN = /\\(?:([a-f\d]{1,6})[ \t\n]?|([^\n])|\n|$)/iy;
const CSS_URL_CHUNK = /[^ \t\n"'()\\\x00-\x1f\x7f]+/y;
const CSS_DOUBLE_QUOTED_CHUNK = /[^"\\\n]+/y;
const CSS_SINGLE_QUOTED_CHUNK = /[^'\\\n]+/y;
const CSS_WHITESPACE = /[ \t\n]+/y;
const CSS_BLOCK_END = { '(': ')', '[': ']', '{': '}' };

function cssTokenAt(pattern, css, start) {
  pattern.lastIndex = start;
  return pattern.exec(css);
}

function decodeCssEscapes(value) {
  return value.replace(/\\(?:([a-f\d]{1,6})[ \t\n]?|([^\n])|\n|$)/gi, (_, hex, literal) => {
    if (!hex) return literal ?? '';
    const codePoint = Number.parseInt(hex, 16);
    return codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ? '\ufffd'
      : String.fromCodePoint(codePoint);
  });
}

function skipCssWhitespace(css, start) {
  return start + (cssTokenAt(CSS_WHITESPACE, css, start)?.[0].length ?? 0);
}

function skipCssTrivia(css, start) {
  let pos = skipCssWhitespace(css, start);
  while (css.startsWith('/*', pos)) {
    const end = css.indexOf('*/', pos + 2);
    if (end === -1) return css.length;
    pos = skipCssWhitespace(css, end + 2);
  }
  return pos;
}

function readCssReference(css, start, quote = '') {
  const chunk = quote === '"' ? CSS_DOUBLE_QUOTED_CHUNK : quote ? CSS_SINGLE_QUOTED_CHUNK : CSS_URL_CHUNK;
  let pos = start;
  while (pos < css.length) {
    const match = cssTokenAt(chunk, css, pos);
    if (match) {
      pos += match[0].length;
      continue;
    }
    if (!quote && css[pos] === '\\' && css[pos + 1] === '\n') break;
    const escape = cssTokenAt(CSS_ESCAPE_TOKEN, css, pos);
    if (!escape) break;
    pos += escape[0].length;
  }
  return { value: css.slice(start, pos), end: pos };
}

function skipBadCssUrl(css, start) {
  let pos = start;
  while (pos < css.length) {
    if (css[pos] === ')') return pos + 1;
    const escape = css[pos] === '\\' && cssTokenAt(CSS_ESCAPE_TOKEN, css, pos);
    pos += escape ? escape[0].length : 1;
  }
  return pos;
}

// Only a top-level opening brace ends an at-rule prelude. Strings, unquoted
// URL tokens and balanced component values can all contain literal braces.
function readCssSupportsBlock(css, start) {
  const closers = [];
  let pos = skipCssTrivia(css, start);
  const first = pos;
  while (pos < css.length) {
    const ch = css[pos];
    const sigil = ch === '@' || ch === '#' ? ch : '';
    const name = cssTokenAt(CSS_NAME_TOKEN, css, pos + sigil.length)?.[0];
    if (name) {
      pos += sigil.length + name.length;
      if (!sigil && css[pos] === '(' && toAsciiLower(decodeCssEscapes(name)) === 'url') {
        const argument = skipCssWhitespace(css, pos + 1);
        // Quoted url() is an ordinary function in the CSS tokenizer.
        if (css[argument] !== '"' && css[argument] !== "'") {
          const { end } = readCssReference(css, argument);
          pos = skipCssWhitespace(css, end);
          if (css[pos] !== ')') return -1;
          pos += 1;
        }
      }
    } else if (ch === '"' || ch === "'") {
      const { end } = readCssReference(css, pos + 1, ch);
      if (css[end] !== ch) return -1;
      pos = end + 1;
    } else {
      if (ch === '{' && !closers.length) return pos === first ? -1 : pos + 1;
      if (ch === ';' && !closers.length) return -1;
      if (CSS_BLOCK_END[ch]) {
        closers.push(CSS_BLOCK_END[ch]);
      } else if ((ch === ')' || ch === ']' || ch === '}') && closers.pop() !== ch) {
        return -1;
      }
      pos += 1;
    }
    pos = skipCssTrivia(css, pos);
  }
  return -1;
}

function* cssResourceReferences(text, { inline = false } = {}) {
  const css = text.replace(/\r\n?|\f/g, '\n').replaceAll('\0', '\ufffd');
  const components = [];
  let atRuleStart = !inline;
  let declarationBlockValue = false;
  let ruleDepth = 0;
  let pos = 0;
  let importPending = false;
  let namespacePending = false;
  while ((pos = skipCssTrivia(css, pos)) < css.length) {
    if (atRuleStart && ruleDepth === 0 && (css.startsWith('<!--', pos) || css.startsWith('-->', pos))) {
      pos += css[pos] === '<' ? 4 : 3;
      continue;
    }
    const ch = css[pos];
    const wasRuleStart = atRuleStart;
    atRuleStart = false;
    if (ch === '"' || ch === "'") {
      const { value, end } = readCssReference(css, pos + 1, ch);
      if (!namespacePending && (importPending || components.at(-1) === 'image-set') && (css[end] === ch || end === css.length)) {
        yield { url: decodeCssEscapes(value), isImport: importPending };
      }
      importPending = false;
      namespacePending = false;
      pos = end + (css[end] === ch ? 1 : 0);
      continue;
    }
    if (ch === '(' || ch === '[' || (ch === '{' && (components.length || declarationBlockValue))) {
      components.push(CSS_BLOCK_END[ch]);
      importPending = false;
      namespacePending = false;
      pos += 1;
      continue;
    }
    if (ch === ')' || ch === ']' || (ch === '}' && components.length)) {
      const top = components.at(-1);
      if (ch === top || (ch === ')' && top === 'image-set')) components.pop();
      importPending = false;
      namespacePending = false;
      pos += 1;
      continue;
    }
    const sigil = ch === '@' || ch === '#' ? ch : '';
    const name = cssTokenAt(CSS_NAME_TOKEN, css, pos + sigil.length)?.[0];
    if (!name) {
      importPending = false;
      if (ch === ';' || ch === '{' || ch === '}') {
        namespacePending = false;
        if (!components.length) {
          atRuleStart = !inline;
          declarationBlockValue = false;
          if (ch === '{') ruleDepth += 1;
          if (ch === '}') ruleDepth = Math.max(0, ruleDepth - 1);
        }
      }
      pos += 1;
      continue;
    }
    pos += sigil.length + name.length;
    const isImport = importPending;
    const isNamespace = namespacePending;
    const normalized = toAsciiLower(decodeCssEscapes(name));
    if (wasRuleStart && sigil === '@' && normalized === 'supports') {
      const end = readCssSupportsBlock(css, pos);
      if (end === -1) {
        yield { malformedSupports: true };
        return;
      }
      pos = end;
      atRuleStart = true;
      ruleDepth += 1;
      importPending = false;
      namespacePending = false;
      continue;
    }
    // A brace in a declaration value opens a component, not a list of rules.
    if (wasRuleStart && !sigil) {
      const colon = skipCssTrivia(css, pos);
      declarationBlockValue = css[colon] === ':' &&
        (normalized.startsWith('--') || css[skipCssTrivia(css, colon + 1)] === '{');
    }
    importPending = sigil === '@' && normalized === 'import';
    namespacePending = (sigil === '@' && normalized === 'namespace') || (isNamespace && !sigil && css[pos] !== '(');
    if (!sigil && normalized !== 'url' && css[pos] === '(') {
      components.push(normalized === 'image-set' || normalized === '-webkit-image-set' ? 'image-set' : ')');
      namespacePending = false;
      pos += 1;
      continue;
    }
    if (sigil || normalized !== 'url' || css[pos] !== '(') continue;
    importPending = false;
    namespacePending = false;
    const start = skipCssWhitespace(css, pos + 1);
    if (css[start] === '"' || css[start] === "'") {
      const { value, end } = readCssReference(css, start + 1, css[start]);
      pos = skipCssTrivia(css, end + (css[end] === css[start] ? 1 : 0));
      if (css[pos] === ')') pos += 1;
      else components.push(')');
      if (!isNamespace && (css[end] === css[start] || end === css.length)) yield { url: decodeCssEscapes(value), isImport };
      continue;
    }
    const { value, end } = readCssReference(css, start);
    const url = decodeCssEscapes(value);
    pos = skipCssWhitespace(css, end);
    if (css[pos] !== ')' && pos !== css.length) {
      pos = skipBadCssUrl(css, pos);
      if (isNamespace || !/^(?:javascript|vbscript):/i.test(url)) continue;
    } else if (css[pos] === ')') {
      pos++;
    }
    if (!isNamespace) yield { url, isImport };
  }
}

function hasExternalCssResource(element, docCtx) {
  const { tag, ns, attrs, styleText } = element;
  const styles = [];
  if (styleText) styles.push(cssResourceReferences(styleText));
  if (attrs.style) styles.push(cssResourceReferences(attrs.style, { inline: true }));
  if (ns === 'html' && tag === 'link' && hasRelToken(attrs.rel, 'stylesheet') && attrs.href !== undefined) {
    const href = cleanResourceUrl(attrs.href);
    const css = decodeDataTextCssHref(href);
    if (css === null) return true;
    styles.push(cssResourceReferences(css));
  }
  while (styles.length > 0) {
    for (const { url, isImport, malformedSupports } of styles.pop()) {
      if (malformedSupports) return true;
      const cleaned = cleanResourceUrl(url);
      if (!cleaned) continue;
      if (/^data:/i.test(cleaned)) {
        if (isImport) {
          const css = decodeDataTextCssHref(cleaned);
          if (css === null) return true;
          styles.push(cssResourceReferences(css));
        }
        continue;
      }
      // Fragment-only CSS references are local, even with a document base URL.
      if (!isImport && cleaned.startsWith('#')) continue;
      if (extractSameDocSvgFragment(cleaned, docCtx) !== null) continue;
      return true;
    }
  }
  return false;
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

const isNonExportedScriptNode = ({ element: { ns, tag } }) => tag === 'script' || (ns === 'html' && tag === 'noscript');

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

function matchesKnownReaderWordsLocale(val, langAttr, requiresMessages) {
  if (!isPlainObject(val)) return false;
  const { facts, messages, ...rest } = val;
  if (facts !== undefined && (!isPlainObject(facts) || Object.keys(facts).length > 0)) return false;
  const expectedKey = String(langAttr || '').startsWith('zh') ? 'zh' : 'en';
  const { messages: expected, ...legacy } = EXPLAINER_READER_WORDS[expectedKey];
  return deepEqualPlainJson(rest, legacy)
    && (messages === undefined ? !requiresMessages : deepEqualPlainJson(messages, expected));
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

function hasClassToken(rawClass, expected, quirksMode = false) {
  if (!rawClass) return false;
  for (const tok of rawClass.split(/[ \t\n\f\r]+/)) {
    if (!tok) continue;
    if ((quirksMode ? toAsciiLower(tok) : tok) === expected) return true;
  }
  return false;
}

function isOmittedLightExportControl(node, { quirksMode = false, rootNode = null } = {}) {
  if (node === rootNode) return false;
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
    if (hasClassToken(cur.element.attrs.class, className, quirksMode)) return cur;
    for (let i = cur.children.length - 1; i >= 0; i -= 1) stack.push(cur.children[i]);
  }
  return null;
}

// Group every declared candidate by its authored block. A standalone picture
// or img is also a group for older manifest assets without an authored block.
function collectViewImages(view, imageBlocks, omit = () => false) {
  const groups = new Map();
  const stack = view.topNodes.map(node => [node, undefined, undefined]);
  while (stack.length) {
    const [node, block, picture] = stack.pop();
    if (omit(node)) continue;
    const { ns, tag, attrs } = node.element;
    if (ns === 'html' && (tag === 'img' || (tag === 'source' && attrs.srcset))) {
      const owner = block ?? picture ?? node;
      if (!groups.has(owner)) groups.set(owner, { images: 0, urls: new Set() });
      const group = groups.get(owner);
      if (tag === 'img') {
        group.images++;
        group.urls.add(attrs.src ?? '');
      }
      for (const url of srcsetUrls(attrs.srcset)) group.urls.add(url);
    }
    const nextBlock = imageBlocks.has(attrs.id) ? attrs.id
      : Object.hasOwn(attrs, 'data-block-type') ? undefined : block;
    const nextPicture = ns === 'html' && tag === 'picture' ? node : undefined;
    for (const child of node.children) stack.push([child, nextBlock, nextPicture]);
  }
  const allSrcs = new Set();
  for (const { images, urls } of groups.values()) {
    if (images && urls.size === 1) allSrcs.add(urls.values().next().value);
  }
  return { groups, allSrcs };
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
    const cleanedBase = cleanResourceUrl(firstBaseHref);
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

function cleanResourceUrl(value) {
  return value.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\n\r]/g, '');
}

function extractSameDocSvgFragment(cleaned, docCtx) {
  if (cleaned.startsWith('#') && !docCtx.hasExplicitBase) return cleaned.slice(1);
  if (!cleaned.includes('#')) return null;
  // A synthetic document URL can resolve relative filenames but cannot establish
  // that a remote URL or an unknown filename refers to the delivered page.
  if (/^(?:https?:|file:|[/\\]{2})/i.test(cleaned) || (!docCtx.hasExplicitDoc && !cleaned.startsWith('#'))) return null;
  try {
    const resolved = new URL(cleaned, docCtx.baseUrl).href;
    const hashIdx = resolved.indexOf('#');
    if (hashIdx >= 0 && resolved.slice(0, hashIdx) === docCtx.docUrlNoHash) {
      return resolved.slice(hashIdx + 1);
    }
  } catch {}
  return null;
}

const MAX_NATIVE_CHILD_HTML_BYTES = 16 * 1024 * 1024;

export function checkExplainerHtml(html, {
  file = '<html>', checkNative = true, completeNative = false,
  checkNativeChild = checkRenderOutputHtml,
  artifact = { sha256: hash(html), bytes: Buffer.byteLength(html) },
  markup,
} = {}) {
  const diagnostics = [];
  const seenIssues = new Set();
  const checks = [];
  const issue = (code,reason,example,element,component='document') => {
    const column = element?.column;
    const key = `${code}\0${element?.line || 1}\0${column ?? 1}\0${element?.attrs?.id ?? ''}\0${reason}`;
    if (seenIssues.has(key)) return;
    seenIssues.add(key);
    diagnostics.push({
      code:`explainer/${code}`,severity:'error',message:reason,
      subject:{input:file,line:element?.line || 1,...(column && {column}),component,...(element?.attrs?.id ? {id:element.attrs.id} : {})},
      evidence:{reason,example},supportedFixes:[example],
    });
  };
  const add = (name, before, details=[]) => checks.push({name,ok:diagnostics.length===before,details});
  const result = (profile, nativeDiagrams = []) => {
    const errors = diagnostics.length;
    return {
      ok: errors === 0, file, family: 'explainer', artifact, checks, diagnostics,
      composition: {
        schemaVersion: 1, profile, status: errors ? 'fail' : 'pass',
        summary: { errors, warnings: 0 }, issues: diagnostics, nativeDiagrams,
      },
    };
  };
  const hasNoscript = /<noscript(?=[\s/>])/i.test(html);
  if (/<template(?=[ \t\n\f\r/>])/i.test(html) && /shadowrootmode/i.test(html)) {
    const offsets = new Set(findShadowTemplateOffsets(html, true));
    if (hasNoscript) {
      for (const offset of findShadowTemplateOffsets(html, false)) offsets.add(offset);
    }
    const newline = /\r\n?|\n/g;
    let nextBreak = newline.exec(html);
    let line = 1;
    let lineStart = 0;
    for (const offset of [...offsets].sort((a, b) => a - b)) {
      while (nextBreak && nextBreak.index < offset) {
        line += 1;
        lineStart = newline.lastIndex;
        nextBreak = newline.exec(html);
      }
      issue(
        'unsupported-shadow-dom',
        'Declarative Shadow DOM is unsupported in explainers.',
        'Move the template contents into the host element’s light DOM and remove the template.',
        { line, column: offset - lineStart + 1 },
      );
    }
    if (offsets.size) {
      add('explainer_structure', 0);
      return result('standard');
    }
  }
  const primaryBase = parsedDomViews.get(markup) === html ? markup : parseDomView(html, { scriptingEnabled: true });
  const { rootAttrs, scripts } = primaryBase;
  const wrapView = base => ({ ...base, ids: new Map() });
  const primaryView = wrapView(primaryBase);
  const views = hasNoscript
    ? [primaryView, wrapView(parseDomView(html, { scriptingEnabled: false }))]
    : [primaryView];
  const ids = primaryView.ids;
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
    const safetyElements = view.parsedElements
      ? [...new Set([...view.parsedElements, ...view.elements])]
      : view.elements;
    const viewDocCtx = resolveViewDocUrls(view, file, declaredOutputHint);
    for (const e of safetyElements) {
      if (Object.keys(e.attrs).some(key=>/^on/.test(key))) issue('inline-handler','Inline event attributes are not permitted.','Use the packaged reader event handlers.',e);
      if (e.tag === 'script' && isExternalScriptAttrs(e.ns, e.attrs)) issue('external-runtime','The explainer runtime must be self-contained.','Embed the packaged reader script.',e);
      if (['iframe','object','embed'].includes(e.tag)) issue('external-frame','Frames must be created from immutable native payloads on demand.','Keep a static native SVG preview and the frozen child HTML payload.',e);
      const isImage = (e.ns === 'html' && (e.tag === 'img'
        || (e.tag === 'input' && e.attrs.type?.toLowerCase() === 'image')
        || (e.tag === 'source' && Object.hasOwn(e.attrs, 'srcset'))))
        || (e.ns === 'svg' && (e.tag === 'image' || e.tag.toLowerCase() === 'feimage'));
      const checkUrl = raw => {
        const url = cleanResourceUrl(raw);
        if (/^(?:javascript|vbscript):/i.test(url)) {
          issue('unsafe-url','An executable URL is not allowed.','Use an https URL or a stable #anchor.',e);
        }
        if (!isImage || DATA_IMAGE_URL_RE.test(url)) return;
        const frag = extractSameDocSvgFragment(url, viewDocCtx);
        if (!frag) {
          issue('external-image','Images must use embedded image data or a same-document fragment.',
            'Use a prepared local image or a reference to an image in this document.',e,'image');
        } else if (!view.ids.has(decodeURIComponentSafe(frag))) {
          issue('unresolved-reference',`Unresolved anchor: ${raw}.`,'Link to an existing panel, block or source ID.',e,'reference');
        }
      };
      for (const attr of ['href', 'src', 'xlink:href']) {
        if (Object.hasOwn(e.attrs, attr)) checkUrl(e.attrs[attr]);
      }
      if (isImage) {
        let hasCandidate = false;
        for (const url of srcsetUrls(e.attrs.srcset)) {
          hasCandidate = true;
          checkUrl(url);
        }
        if (e.ns === 'html' && (e.tag === 'input' || (e.tag === 'img' && !hasCandidate))
          && !Object.hasOwn(e.attrs, 'src')) checkUrl('');
      }
      if (hasExternalCssResource(e, viewDocCtx)) {
        issue('external-style', 'Styles must use embedded resources or same-document fragments.',
          'Inline the stylesheet and embed its resources as data URLs.', e, 'style');
      }
    }
    for (const e of view.elements) {
      if (e.ns === 'svg' && e.tag === 'script') continue;
      if (e.ns === 'svg' && e.tag !== 'a' && e.tag !== 'image' && e.tag.toLowerCase() !== 'feimage') {
        for (const attr of ['href', 'xlink:href']) {
          if (!Object.hasOwn(e.attrs, attr)) continue;
          const rawSvgHref = e.attrs[attr];
          const cleanedSvgHref = cleanResourceUrl(rawSvgHref);
          if (!cleanedSvgHref || /^(?:javascript|vbscript):/i.test(cleanedSvgHref)) continue;
          const frag = (cleanedSvgHref.startsWith('#') || viewDocCtx.hasExplicitDoc)
            ? extractSameDocSvgFragment(cleanedSvgHref, viewDocCtx)
            : null;
          const target = frag ? decodeURIComponentSafe(frag) : null;
          if (!target || !view.ids.has(target)) {
            issue('unresolved-reference',`Unresolved anchor: ${rawSvgHref}.`,'Link to an existing panel, block or source ID.',e,'reference');
          }
        }
        continue;
      }
      const cleanedAnchorHref = cleanResourceUrl(e.attrs.href ?? '');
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
  const readerWordsId = 'explainer-reader-words';
  const readerScripts = [...new Set([...(primaryBase.parsedScripts || []), ...scripts])]
    .filter(s => isExecutableInlineJsScript(s) && (s.attrs.id === 'explainer-reader' || s.text.includes(readerWordsId)));
  const needsReaderWords = scripts.some(s => s.attrs.id === readerWordsId || s.attrs.id === 'explainer-reader')
    || readerScripts.length > 0;
  if (needsReaderWords) {
    const wordsPayload = payload(readerWordsId);
    // Historical readers interpolated the packaged dictionary into HTML.
    const hasInterpolatingWordsReader = readerScripts.some(
      s => /\binnerHTML\b/.test(s.text || '') && /\bwords\s*\./.test(s.text || ''),
    );
    const requiresMessages = readerScripts.some(s => /\bmessages\.diagramScroll\b/.test(s.text || ''));
    if (wordsPayload && (!isSafeReaderWordsObject(wordsPayload)
      || ((hasInterpolatingWordsReader || requiresMessages)
        && !matchesKnownReaderWordsLocale(wordsPayload, rootAttrs?.lang, requiresMessages)))) {
      issue(
        'reader-words',
        'The embedded reader dictionary contains missing or unsafe entries.',
        'Re-render the validated source with the packaged reader dictionary.',
        scripts.find(s => s.attrs.id === readerWordsId),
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
    if (bundle?.draftOmitted === true) {
      // A trimmed page carries no draft text; the manifest hash must match the
      // retained draft identity instead (the draft file is re-read on patch).
      if (typeof manifest.sourceSha256 !== 'string' || typeof bundle.source?.sha256 !== 'string' || manifest.sourceSha256 !== bundle.source.sha256) issue('source-hash', 'The embedded source does not match its immutable source hash.','Re-render the original draft and retain its exact SHA-256 source hash.');
    } else if (typeof source?.text !== 'string' || typeof manifest.sourceSha256 !== 'string' || hash(source.text) !== manifest.sourceSha256) issue('source-hash', 'The embedded source does not match its immutable source hash.','Re-render the original draft and retain its exact SHA-256 source hash.');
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
  const imageViews = [];
  if (imageBlocks.size || hasManifestAssets) {
    for (const view of views) imageViews.push(collectViewImages(view, imageBlocks));
    const quirksMode = Boolean(primaryView.quirksMode);
    const rootNode = primaryView.topNodes.find(n => n.element.ns === 'html' && n.element.tag === 'html') ?? null;
    const firstBoard = findFirstLightClassNode(primaryView.topNodes, 'board', quirksMode);
    const boardSpacers = new Set(firstBoard?.children.filter(
      ({ element }) => hasClassToken(element.attrs.class, 'board-spacer', quirksMode),
    ));
    const omitOpts = { quirksMode, rootNode };
    // Check retained image bindings using the packaged export's structural exclusions.
    imageViews.push(collectViewImages(primaryView, imageBlocks, node =>
      isOmittedLightExportControl(node, omitOpts) || isNonExportedScriptNode(node)
      || node.element.tag === 'style' || boardSpacers.has(node),
    ));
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
      if (imageViews.some(({ groups }) => {
        const group = groups.get(id);
        return group?.images !== 1 || group.urls.size !== 1 || !group.urls.has(url);
      })) {
        issue('asset-content',`Expected exactly one rendered image matching the frozen asset: ${id}.`,
          'Use the block’s frozen data URL for its single img src and every srcset candidate.', ids.get(id), 'image');
      }
    } else if (imageViews.some(({ allSrcs }) => !allSrcs.has(url))) {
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
      for (const e of view.elements) {
        for (const attr of ['aria-labelledby', 'aria-describedby']) {
          const refs = (e.attrs[attr] || '').trim().split(/\s+/u).filter(Boolean);
          for (const ref of refs) {
            if (!view.ids.has(ref)) issue('unresolved-idref', `${attr} has a missing target: ${ref}`, 'Restore the named caption or description.', e);
          }
        }
      }
    }
    add('explainer_caption_targets', before);
  }
  return result(profile, childReceipts);
}
function decodeURIComponentSafe(value) { try {return decodeURIComponent(value);} catch {return value;} }
