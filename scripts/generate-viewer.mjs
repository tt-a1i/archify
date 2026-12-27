#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { sameEntry } from '../archify/renderers/shared/path-semantics.mjs';

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const viewerCssSources = [
  'css/01-theme.css',
  'css/02-shell.css',
  'css/03-diagram.css',
  'css/04-radar.css',
  'css/05-lens.css',
  'css/06-route.css',
  'css/07-focus.css',
  'css/08-guide.css',
  'css/09-finder.css',
  'css/10-reader.css',
  'css/11-print.css',
  'css/12-toolbar.css',
  'css/13-menus.css',
  'css/14-canvas.css',
  'css/15-motion.css',
  'css/16-explanation.css',
  'css/17-direct-edit.css',
];
// A CSS marker occupies its own line. Fonts are injected verbatim so embedded
// WOFF2 bytes and license headers remain intact. Non-font CSS and classic
// script blocks are compacted deterministically at build time.
const fragments = [
  ['/* ARCHIFY:FONTS */', 'fonts.css', { verbatim: true }],
  ['/* ARCHIFY:VIEWER_CSS */', viewerCssSources, { css: true }],
  ['/* ARCHIFY:ANALYSIS_ENTRY_CSS */', '../archify/modules/code-analysis/overlay/client/entry.css', { css: true }],
  ['/* ARCHIFY:EXPORT */', 'export.js'],
  ['/* ARCHIFY:SKETCH_SURFACE */', 'sketch-surface.js'],
  ['/* ARCHIFY:READER_LAYOUT */', 'reader-layout.js'],
  ['/* ARCHIFY:CHROME_LAYOUT */', 'viewer-chrome-layout.js'],
  ['/* ARCHIFY:CAMERA */', 'viewer-camera.js'],
  ['/* ARCHIFY:RADAR */', 'semantic-radar.js'],
  ['/* ARCHIFY:MOTION_GOVERNOR */', 'motion-governor.js'],
  ['/* ARCHIFY:NODE_FINDER */', 'node-finder.js'],
  ['/* ARCHIFY:NODE_OUTLINE */', 'node-outline.js'],
  ['/* ARCHIFY:TREE_BRANCHES */', 'tree-branches.js'],
  ['/* ARCHIFY:FOCUS */', 'focus.js'],
  ['/* ARCHIFY:INTENT_TRACE */', 'intent-trace.js'],
  ['/* ARCHIFY:SEMANTIC_LENS */', 'semantic-lens.js'],
  ['/* ARCHIFY:ROUTE_PROBE */', 'route-probe.js'],
  ['/* ARCHIFY:DIRECT_EDIT */', 'direct-edit.js'],
  ['/* ARCHIFY:EXPORT_CLEANUP */', 'export-cleanup.js'],
  ['/* ARCHIFY:EXCALIDRAW_SCENE */', '../archify/renderers/shared/excalidraw-export.mjs', { transform: extractExcalidrawScene }],
];
const exportChildMarkers = [
  '/* ARCHIFY:EXPORT_CLEANUP */',
  '/* ARCHIFY:EXCALIDRAW_SCENE */',
];
const childOwner = 'export.js';

const excalidrawStartMarker = '// ARCHIFY:EXCALIDRAW_SCENE_START';
const excalidrawEndMarker = '// ARCHIFY:EXCALIDRAW_SCENE_END';

function extractExcalidrawScene(source) {
  const startMatches = [...source.matchAll(/^\/\/ ARCHIFY:EXCALIDRAW_SCENE_START\r?$/gm)];
  const endMatches = [...source.matchAll(/^\/\/ ARCHIFY:EXCALIDRAW_SCENE_END\r?$/gm)];
  if (startMatches.length !== 1) {
    throw new Error(`excalidraw-export.mjs must contain exactly one ${excalidrawStartMarker} marker (found ${startMatches.length}).`);
  }
  if (endMatches.length !== 1) {
    throw new Error(`excalidraw-export.mjs must contain exactly one ${excalidrawEndMarker} marker (found ${endMatches.length}).`);
  }
  const startAfter = startMatches[0].index + startMatches[0][0].length;
  const endIndex = endMatches[0].index;
  if (endIndex <= startAfter) {
    throw new Error(`excalidraw-export.mjs must place ${excalidrawEndMarker} after ${excalidrawStartMarker}.`);
  }
  const block = source.slice(startAfter, endIndex).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
  if (!/^export function excalidrawScene\(/.test(block)) {
    throw new Error('The marked excalidrawScene block must begin with export function excalidrawScene(.');
  }
  return block.replace(/^export /, '');
}

const classicScriptTypes = new Set([
  '',
  'application/ecmascript',
  'application/javascript',
  'application/x-ecmascript',
  'application/x-javascript',
  'text/ecmascript',
  'text/javascript',
  'text/javascript1.0',
  'text/javascript1.1',
  'text/javascript1.2',
  'text/javascript1.3',
  'text/javascript1.4',
  'text/javascript1.5',
  'text/jscript',
  'text/livescript',
  'text/x-ecmascript',
  'text/x-javascript',
]);

function extractScriptType(attrs) {
  const match = attrs.match(/(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  if (!match) return '';
  return (match[1] ?? match[2] ?? match[3] ?? '').split(';')[0].trim().toLowerCase();
}

function validateClassicScripts(html, filename) {
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const type = extractScriptType(match[1] || '');
    if (!classicScriptTypes.has(type)) continue;
    new vm.Script(match[2], { filename });
  }
}

const cssWordChar = /[A-Za-z0-9_\-]/;

export function compactCss(source) {
  const chunks = [];
  let lastChar = '';
  let i = 0;
  const n = source.length;
  let pendingSpace = false;
  let hadWhitespace = false;
  let hadComment = false;
  const push = (str) => {
    if (!str) return;
    chunks.push(str);
    lastChar = str[str.length - 1];
  };
  while (i < n) {
    const c = source[i];
    if (c === '"' || c === "'") {
      if (pendingSpace && lastChar && !'({};,:>'.includes(lastChar)) push(' ');
      pendingSpace = false;
      hadWhitespace = false;
      hadComment = false;
      const start = i;
      const quote = c;
      i += 1;
      while (i < n) {
        const ch = source[i];
        i += 1;
        if (ch === '\\' && i < n) {
          i += 1;
          continue;
        }
        if (ch === quote) break;
      }
      push(source.slice(start, i));
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      if (lastChar) {
        pendingSpace = true;
        hadComment = true;
      }
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f') {
      while (i < n && (source[i] === ' ' || source[i] === '\t' || source[i] === '\n' || source[i] === '\r' || source[i] === '\f')) i += 1;
      if (lastChar) {
        pendingSpace = true;
        hadWhitespace = true;
      }
      continue;
    }
    // Preserve url(...) contents verbatim (handles unquoted paths and embedded data URIs).
    if ((c === 'u' || c === 'U') && /^url\(/i.test(source.slice(i, i + 4)) && (i === 0 || !/[A-Za-z0-9_-]/.test(source[i - 1]))) {
      if (pendingSpace && lastChar && !'({};,:>'.includes(lastChar)) push(' ');
      pendingSpace = false;
      hadWhitespace = false;
      hadComment = false;
      const start = i;
      i += 4;
      while (i < n) {
        const ch = source[i];
        if (ch === '"' || ch === "'") {
          const quote = ch;
          i += 1;
          while (i < n) {
            const sc = source[i];
            i += 1;
            if (sc === '\\' && i < n) {
              i += 1;
              continue;
            }
            if (sc === quote) break;
          }
          continue;
        }
        if (ch === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        i += 1;
        if (ch === ')') break;
      }
      push(source.slice(start, i));
      continue;
    }
    if (pendingSpace) {
      // Never strip space before '(' (breaks '@media and (' / '@supports not ('),
      // before ':' (breaks descendant pseudo-selectors like '.a :hover'),
      // after ')' before identifiers (breaks ') and'), or around math '+'/'-'.
      const dropBefore = '{};,)>'.includes(c);
      const dropAfter = '{};,:(>'.includes(lastChar);
      const keep = hadWhitespace
        ? !dropBefore && !dropAfter
        : hadComment && cssWordChar.test(lastChar) && cssWordChar.test(c);
      if (keep && lastChar && !' \n'.includes(lastChar)) push(' ');
      pendingSpace = false;
      hadWhitespace = false;
      hadComment = false;
    }
    if (c === '}' && lastChar === ';') {
      const last = chunks[chunks.length - 1];
      if (last.length === 1) chunks.pop();
      else chunks[chunks.length - 1] = last.slice(0, -1);
      const tail = chunks[chunks.length - 1];
      lastChar = tail ? tail[tail.length - 1] : '';
    }
    const start = i;
    i += 1;
    // Batch contiguous plain chars so chunk array stays compact.
    while (i < n) {
      const ch = source[i];
      if (ch === '"' || ch === "'" || ch === '/' || ch === '}' || ch === 'u' || ch === 'U'
        || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') break;
      i += 1;
    }
    push(source.slice(start, i));
  }
  return chunks.join('');
}

const jsLineBreak = /[\r\n\u2028\u2029]/;
const jsIdStart = /[\p{ID_Start}$_\\]/u;
const jsIdContinue = /[\p{ID_Continue}$\u200C\u200D\\]/u;
const jsExprKeywords = new Set([
  'return', 'throw', 'case', 'delete', 'void', 'typeof',
  'yield', 'await', 'in', 'instanceof', 'new', 'do', 'else', 'export', 'default',
]);
const jsCondKeywords = new Set(['if', 'while', 'for', 'with']);
const jsBlockKeywords = new Set(['if', 'else', 'do', 'while', 'for', 'with', 'try', 'catch', 'finally', 'switch']);
const jsStmtStartTokens = new Set(['', ';', '{', '}', 'do', 'else', 'try', 'finally', 'export', 'default']);
const jsPunctuators = [
  '>>>=', '===', '!==', '>>>', '<<=', '>>=', '**=', '&&=', '||=', '??=', '...',
  '<=', '>=', '==', '!=', '<<', '>>', '**', '++', '--', '&&', '||', '??',
  '?.', '=>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
];

function jsIsWordChar(ch) {
  return ch !== undefined && (jsIdContinue.test(ch) || (ch >= '0' && ch <= '9'));
}

function jsNeedsSpace(prev, cur) {
  if (!prev) return false;
  const p = prev[prev.length - 1];
  const c = cur[0];
  if (jsIsWordChar(p) && jsIsWordChar(c)) return true;
  if ((p === '+' && c === '+') || (p === '-' && c === '-')) return true;
  if (p === '/' && (c === '/' || c === '*')) return true;
  // Avoid Annex B HTML comment tokens '<!--' and '-->' inside classic scripts.
  if (p === '<' && c === '!') return true;
  if (p === '-' && c === '>') return true;
  if (p >= '0' && p <= '9' && c === '.') return true;
  return false;
}

// Strict tokenizer-based JS compactor: strips comments, blank lines, and safe
// horizontal whitespace while preserving line breaks (100% ASI-safe) and exact
// identifier/literal/regex/template tokens.
export function compactJs(source) {
  const n = source.length;
  let i = 0;
  let out = '';
  let lineHasToken = false;
  let pendingNewline = false;
  let prevOnLine = '';
  let prevToken = '';
  let prevPrevToken = '';
  let prevIsWord = false;
  let prevWasRegex = false;
  let exprAllowed = true;
  let pendingFnExpr = false;
  let lastParenWasFnExpr = false;
  let stmtStart = true;
  const parenStack = [];
  const braceStack = [];

  function emit(text, isWord = false, isRegex = false) {
    if (pendingNewline && lineHasToken) {
      out += '\n';
      lineHasToken = false;
      prevOnLine = '';
    }
    pendingNewline = false;
    if (lineHasToken && (jsNeedsSpace(prevOnLine, text) || (prevWasRegex && isWord))) out += ' ';
    out += text;
    lineHasToken = true;
    prevOnLine = text;
    prevPrevToken = prevToken;
    prevToken = text;
    prevIsWord = isWord;
    prevWasRegex = isRegex;
  }

  function scanString(quote) {
    const start = i;
    i += 1;
    while (i < n) {
      const ch = source[i];
      if (ch === '\\') {
        i += 2;
        if (i <= n && source[i - 1] === '\r' && source[i] === '\n') i += 1;
        continue;
      }
      i += 1;
      if (ch === quote) break;
    }
    emit(source.slice(start, i));
    exprAllowed = false;
  }

  function scanTemplateContinuation() {
    const start = i;
    i += 1; // skip opening ` or resuming }
    while (i < n) {
      const ch = source[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        i += 1;
        emit(source.slice(start, i));
        exprAllowed = false;
        return;
      }
      if (ch === '$' && source[i + 1] === '{') {
        i += 2;
        emit(source.slice(start, i));
        braceStack.push({ kind: 'template' });
        exprAllowed = true;
        return;
      }
      i += 1;
    }
    throw new SyntaxError('Unterminated template literal in viewer script.');
  }

  function scanRegex() {
    const start = i;
    i += 1;
    let inClass = false;
    while (i < n) {
      const ch = source[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '[') {
        inClass = true;
        i += 1;
        continue;
      }
      if (ch === ']' && inClass) {
        inClass = false;
        i += 1;
        continue;
      }
      if (ch === '/' && !inClass) {
        i += 1;
        while (i < n && /[a-zA-Z]/.test(source[i])) i += 1;
        emit(source.slice(start, i), false, true);
        exprAllowed = false;
        return;
      }
      if (jsLineBreak.test(ch)) {
        throw new SyntaxError('Unterminated regular expression literal in viewer script.');
      }
      i += 1;
    }
    throw new SyntaxError('Unterminated regular expression literal in viewer script.');
  }

  function scanNumber() {
    const start = i;
    if (source[i] === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
      i += 2;
      while (i < n && /[0-9a-fA-F_]/.test(source[i])) i += 1;
    } else if (source[i] === '0' && (source[i + 1] === 'b' || source[i + 1] === 'B')) {
      i += 2;
      while (i < n && /[01_]/.test(source[i])) i += 1;
    } else if (source[i] === '0' && (source[i + 1] === 'o' || source[i + 1] === 'O')) {
      i += 2;
      while (i < n && /[0-7_]/.test(source[i])) i += 1;
    } else {
      while (i < n && /[0-9_]/.test(source[i])) i += 1;
      if (source[i] === '.' && source[i + 1] !== '.') {
        i += 1;
        while (i < n && /[0-9_]/.test(source[i])) i += 1;
      }
      if (source[i] === 'e' || source[i] === 'E') {
        i += 1;
        if (source[i] === '+' || source[i] === '-') i += 1;
        while (i < n && /[0-9_]/.test(source[i])) i += 1;
      }
    }
    if (source[i] === 'n') i += 1;
    emit(source.slice(start, i), true);
    exprAllowed = false;
  }

  function scanIdent() {
    const start = i;
    i += 1;
    while (i < n && jsIdContinue.test(source[i])) i += 1;
    const word = source.slice(start, i);
    const isProperty = prevToken === '.' || prevToken === '?.';
    const inForHeader = parenStack.some((frame) => frame.isFor);
    if (!isProperty && word === 'function') {
      // `function` in non-statement position is a function expression whose `{}` body allows `/` as division.
      pendingFnExpr = !stmtStart && !jsStmtStartTokens.has(prevToken);
    }
    emit(word, true);
    if (!isProperty && (jsExprKeywords.has(word) || (word === 'of' && inForHeader))) {
      exprAllowed = true;
    } else {
      exprAllowed = false;
    }
    stmtStart = !isProperty && (word === 'else' || word === 'do' || word === 'try' || word === 'finally');
    lastParenWasFnExpr = false;
  }

  while (i < n) {
    const c = source[i];
    if (jsLineBreak.test(c)) {
      if (c === '\r' && source[i + 1] === '\n') i += 2;
      else i += 1;
      pendingNewline = true;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\f' || c === '\v' || c === '\u00a0' || c === '\ufeff') {
      i += 1;
      continue;
    }
    if (c === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < n && !jsLineBreak.test(source[i])) i += 1;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      i += 2;
      let sawNewline = false;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (jsLineBreak.test(source[i])) sawNewline = true;
        i += 1;
      }
      if (i >= n) throw new SyntaxError('Unterminated block comment in viewer script.');
      i += 2;
      if (sawNewline) pendingNewline = true;
      continue;
    }
    if (c === '"' || c === "'") {
      scanString(c);
      continue;
    }
    if (c === '`') {
      scanTemplateContinuation();
      continue;
    }
    if (c === '/') {
      if (exprAllowed) {
        scanRegex();
        continue;
      }
      const punc = source[i + 1] === '=' ? '/=' : '/';
      i += punc.length;
      emit(punc);
      exprAllowed = true;
      continue;
    }
    if ((c >= '0' && c <= '9') || (c === '.' && source[i + 1] >= '0' && source[i + 1] <= '9')) {
      scanNumber();
      continue;
    }
    if (jsIdStart.test(c)) {
      scanIdent();
      continue;
    }
    if (c === '(') {
      const isCond = prevIsWord && jsCondKeywords.has(prevToken) && prevPrevToken !== '.' && prevPrevToken !== '?.';
      const isFor = isCond && prevToken === 'for';
      const isFnParen = (prevToken === 'function' || (prevIsWord && prevPrevToken === 'function')) && pendingFnExpr;
      if (isFnParen) pendingFnExpr = false;
      parenStack.push({ isCond, isFor, isFnExpr: isFnParen });
      i += 1;
      emit('(');
      exprAllowed = true;
      stmtStart = false;
      lastParenWasFnExpr = false;
      continue;
    }
    if (c === ')') {
      const frame = parenStack.pop();
      i += 1;
      emit(')');
      lastParenWasFnExpr = Boolean(frame && frame.isFnExpr);
      exprAllowed = Boolean(frame && frame.isCond);
      stmtStart = Boolean(frame && frame.isCond);
      continue;
    }
    if (c === '{') {
      const isBlock = !lastParenWasFnExpr && (
        prevToken === ''
        || prevToken === ';'
        || prevToken === '{'
        || prevToken === '}'
        || prevToken === '=>'
        || (prevToken === ')' && parenStack.length === 0)
        || (prevIsWord && jsBlockKeywords.has(prevToken) && prevPrevToken !== '.' && prevPrevToken !== '?.')
      );
      lastParenWasFnExpr = false;
      pendingFnExpr = false;
      braceStack.push({ kind: isBlock ? 'block' : 'expr' });
      i += 1;
      emit('{');
      exprAllowed = true;
      stmtStart = isBlock;
      continue;
    }
    if (c === '}') {
      const frame = braceStack.pop();
      if (frame && frame.kind === 'template') {
        scanTemplateContinuation();
        continue;
      }
      i += 1;
      emit('}');
      exprAllowed = Boolean(frame && frame.kind === 'block');
      stmtStart = Boolean(frame && frame.kind === 'block');
      lastParenWasFnExpr = false;
      continue;
    }
    let matched = c;
    for (const punc of jsPunctuators) {
      if (source.startsWith(punc, i)) {
        // `?.` followed by a digit is ternary `?` + `.5`, not optional chaining.
        if (punc === '?.' && source[i + 2] >= '0' && source[i + 2] <= '9') continue;
        matched = punc;
        break;
      }
    }
    i += matched.length;
    emit(matched);
    if (matched === ']' || matched === '++' || matched === '--') {
      exprAllowed = false;
    } else {
      exprAllowed = true;
    }
    stmtStart = matched === ';';
    lastParenWasFnExpr = false;
  }
  return out;
}

const rawHtmlTagRe = /<(script|style|pre|textarea|code)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

function compactHtmlChunk(chunk) {
  const parts = [];
  let i = 0;
  const n = chunk.length;
  // Strip non-ARCHIFY HTML comments while keeping sentinel comments verbatim.
  while (i < n) {
    const start = chunk.indexOf('<!--', i);
    if (start === -1) {
      parts.push(chunk.slice(i));
      break;
    }
    const end = chunk.indexOf('-->', start + 4);
    if (end === -1) {
      parts.push(chunk.slice(i));
      break;
    }
    const comment = chunk.slice(start, end + 3);
    if (comment.includes('ARCHIFY:')) {
      parts.push(chunk.slice(i, end + 3));
    } else {
      parts.push(chunk.slice(i, start));
    }
    i = end + 3;
  }
  const stripped = parts.join('');
  const lines = stripped.split(/\r?\n/);
  const kept = [];
  let inTag = false;
  let attrQuote = null;
  for (const line of lines) {
    const startedInQuote = attrQuote !== null;
    // Track quote state across lines inside start tags so multiline attribute
    // values keep exact internal whitespace and blank lines.
    for (let j = 0; j < line.length; j += 1) {
      const ch = line[j];
      if (attrQuote) {
        if (ch === attrQuote) attrQuote = null;
      } else if (inTag) {
        if (ch === '"' || ch === "'") attrQuote = ch;
        else if (ch === '>') inTag = false;
      } else if (ch === '<' && line[j + 1] !== '!' && line[j + 1] !== '/') {
        inTag = true;
      }
    }
    if (startedInQuote) {
      // Continuation of a multiline quoted attribute value: preserve verbatim.
      kept[kept.length - 1] += '\n' + (attrQuote !== null ? line : line.replace(/[ \t]+$/, ''));
      continue;
    }
    if (!line.trim()) continue;
    // Preserve exact leading indentation on ARCHIFY sentinel lines so
    // applyTemplate slot regexes continue to match unchanged.
    if (/^\s*<!-- ARCHIFY:/.test(line)) {
      kept.push(line.replace(/[ \t]+$/, ''));
      continue;
    }
    // Preserve the subtitle placeholder on its own line for SUBTITLE_SLOT_RE.
    if (/^\s*<p class="subtitle">\[Subtitle description\]<\/p>\s*$/.test(line)) {
      kept.push(line.trim());
      continue;
    }
    kept.push(attrQuote !== null ? line.replace(/^[ \t]+/, '') : line.trim());
  }
  return kept.join('\n');
}

export function compactHtml(html) {
  let out = '';
  let lastIndex = 0;
  for (const match of html.matchAll(rawHtmlTagRe)) {
    const rawChunk = html.slice(lastIndex, match.index);
    const chunk = compactHtmlChunk(rawChunk);
    if (rawChunk && !chunk && out && /[\t \r\n]/.test(rawChunk) && match[1].toLowerCase() === 'code') {
      out += rawChunk.includes('\n') ? '\n' : ' ';
    } else if (chunk) {
      const trailingWs = rawChunk.match(/[ \t\r\n]+$/)?.[0] || '';
      const leadingWs = rawChunk.match(/^[ \t\r\n]+/)?.[0] || '';
      const joinBefore = out && leadingWs ? (leadingWs.includes('\n') ? '\n' : ' ') : '';
      const joinAfter = trailingWs ? (trailingWs.includes('\n') ? '\n' : ' ') : '';
      out += joinBefore + chunk + joinAfter;
    }
    out += match[0];
    lastIndex = match.index + match[0].length;
  }
  const rawTail = html.slice(lastIndex);
  const tail = compactHtmlChunk(rawTail);
  if (tail) {
    const leadingWs = rawTail.match(/^[ \t\r\n]+/)?.[0] || '';
    const joinBefore = out && leadingWs ? (leadingWs.includes('\n') ? '\n' : ' ') : '';
    out += joinBefore + tail;
  }
  return out + (/\r?\n\s*$/.test(html) ? '\n' : '');
}

function compactClassicScripts(html) {
  return html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (full, attrs, body) => {
    const type = extractScriptType(attrs || '');
    if (!classicScriptTypes.has(type)) return full;
    return `<script${attrs}>${compactJs(body)}</script>`;
  });
}

export function generateViewer({ root = defaultRoot, check = false } = {}) {
  const output = path.join(root, 'archify/assets/template.html');
  let generated = compactHtml(fs.readFileSync(path.join(root, 'viewer/template.source.html'), 'utf8'));
  for (const [marker, files, options = {}] of fragments) {
    const fileList = Array.isArray(files) ? files : [files];
    const contents = fileList.map((file) => {
      const content = fs.readFileSync(path.join(root, 'viewer', file), 'utf8');
      if (!content.trim()) throw new Error(`${file} source is empty.`);
      return content;
    });
    const rawSource = options.css && fileList.length > 1 ? contents.join('\n') : contents.join('');
    const parts = generated.split(marker);
    if (parts.length !== 2) throw new Error(`Expected exactly one ${marker} marker in Viewer source (found ${parts.length - 1}).`);
    // Export owns the explicit nested fragments; expand it before its children.
    const expectedChildren = files === childOwner ? exportChildMarkers : [];
    for (const childMarker of expectedChildren) {
      if (rawSource.split(childMarker).length !== 2) {
        throw new Error(`${childOwner} must contain exactly one ${childMarker} marker.`);
      }
    }
    const unexpected = fragments.find(([slot]) => !expectedChildren.includes(slot) && rawSource.includes(slot));
    if (unexpected) {
      const [slot] = unexpected;
      const file = fileList[contents.findIndex(content => content.includes(slot))];
      throw new Error(`Unexpected ${slot} marker in ${file ?? `joined ${marker} sources`}.`);
    }
    let source = options.transform ? options.transform(rawSource) : rawSource;
    if (options.css) source = compactCss(source);
    // Strip surrounding marker-line whitespace for compacted CSS while keeping
    // verbatim fonts intact.
    let head = parts[0];
    let tail = parts[1];
    if (options.css) {
      head = head.replace(/[ \t\r\n]+$/, '');
      tail = tail.replace(/^[ \t\r\n]+/, '');
    } else if (options.verbatim && source.endsWith('\n')) {
      tail = tail.replace(/^\r?\n/, '');
    }
    // Preserve classic-script scope, execution position and literal source bytes,
    // including characters with String.replace semantics.
    generated = head + source + tail;
  }
  generated = compactClassicScripts(generated);
  validateClassicScripts(generated, path.relative(root, output));
  const artifacts = [
    [output, generated],
    [path.join(root, 'archify/story/native-motion.js'), fs.readFileSync(path.join(root, 'viewer/motion-governor.js'), 'utf8')],
  ];
  for (const [target, content] of artifacts) {
    if (check) {
      if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== content) {
        throw new Error(`${path.relative(root, target)} is stale — run pnpm run generate:viewer from archify/.`);
      }
    } else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const temporary = `${target}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(temporary, content);
        fs.renameSync(temporary, target);
      } finally {
        fs.rmSync(temporary, { force: true });
      }
    }
  }
}

if (process.argv[1] && sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
      throw new Error('Usage: node scripts/generate-viewer.mjs [--check]');
    }
    generateViewer({ check: args[0] === '--check' });
    if (args.length === 0) console.log('generated archify/assets/template.html');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
