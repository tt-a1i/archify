import {
  endOfTag, firstHtmlAttrSpan, FORMATTING_TAGS, HTML_IMMEDIATE_CLOSE_TAGS,
  isSelfClosingTag, isShadowHostTag, walkHtmlTags,
} from '../renderers/shared/svg-tags.mjs';
import { parse as parseHtmlDocument } from './vendor/html-parser.mjs';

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

export function toAsciiLower(value) {
  return String(value ?? '').replace(/[A-Z]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 32));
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
    || view.scripts.some(script => script.attrs.id === 'archify-explainer-prepared')) {
    parsedDomViews.set(view, html);
    return view;
  }
  return null;
}

export const isExplainerHtml = html => findExplainerMarkup(html) !== null;

// Only reuse the parsed view when it belongs to this exact document.
export function explainerDomView(html, { markup, scriptingEnabled = true } = {}) {
  if (scriptingEnabled && parsedDomViews.get(markup) === html) return markup;
  return parseDomView(html, { scriptingEnabled });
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

export function findShadowTemplateOffsets(html, scriptingEnabled, scanDetached = true) {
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
