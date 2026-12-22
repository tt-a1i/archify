// Pure-JS Mermaid subset parser -> Archify typed JSON IR.
// Zero dependencies: runs identically in Node (unit tests) and the browser editor.
// Never falls back to Mermaid.js or Dagre — output is rendered by Archify's native engines.

export const SUPPORTED_MERMAID_TYPES = Object.freeze([
  'flowchart / graph',
  'sequenceDiagram',
  'stateDiagram-v2 / stateDiagram',
]);

export const PARSER_LIMITS = Object.freeze({
  maxSourceChars: 100_000,
  maxNodes: 200,
  maxEdges: 500,
  maxFanoutProduct: 200,
  maxSequenceMessages: 300,
  maxStateTransitions: 300,
});

const UNSUPPORTED_HEADER_PATTERNS = [
  { re: /^erDiagram\b/i, name: 'erDiagram' },
  { re: /^classDiagram\b/i, name: 'classDiagram' },
  { re: /^gantt\b/i, name: 'gantt' },
  { re: /^pie\b/i, name: 'pie' },
  { re: /^mindmap\b/i, name: 'mindmap' },
  { re: /^gitGraph\b/i, name: 'gitGraph' },
  { re: /^journey\b/i, name: 'journey' },
  { re: /^timeline\b/i, name: 'timeline' },
  { re: /^quadrantChart\b/i, name: 'quadrantChart' },
  { re: /^requirementDiagram\b/i, name: 'requirementDiagram' },
  { re: /^C4(?:Context|Container|Component|Dynamic|Deployment)\b/i, name: 'C4' },
  { re: /^sankey-beta\b/i, name: 'sankey-beta' },
  { re: /^xychart-beta\b/i, name: 'xychart-beta' },
  { re: /^block-beta\b/i, name: 'block-beta' },
  { re: /^kanban\b/i, name: 'kanban' },
];

function isQuoteOpener(line, index) {
  const ch = line[index];
  if (ch !== '"' && ch !== "'") return false;
  if (index === 0) return true;
  return /[\s\[({>|,;=]/.test(line[index - 1]);
}

function stripInlineComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (isQuoteOpener(line, i)) {
      quote = ch;
    } else if (ch === '%' && line[i + 1] === '%') {
      return line.slice(0, i);
    }
  }
  return line;
}

function splitTopLevelSemicolons(line) {
  const parts = [];
  let current = '';
  let depthBracket = 0;
  let depthParen = 0;
  let depthBrace = 0;
  let inPipe = false;
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < line.length) {
        i += 1;
        current += line[i];
      } else if (ch === quote) quote = null;
      continue;
    }
    if (isQuoteOpener(line, i)) {
      quote = ch;
      current += ch;
    } else if (ch === '[') { depthBracket += 1; current += ch; }
    else if (ch === ']') { depthBracket = Math.max(0, depthBracket - 1); current += ch; }
    else if (ch === '(') { depthParen += 1; current += ch; }
    else if (ch === ')') { depthParen = Math.max(0, depthParen - 1); current += ch; }
    else if (ch === '{') { depthBrace += 1; current += ch; }
    else if (ch === '}') { depthBrace = Math.max(0, depthBrace - 1); current += ch; }
    else if (ch === '|' && depthBracket === 0 && depthParen === 0 && depthBrace === 0) {
      inPipe = !inPipe;
      current += ch;
    } else if (ch === ';' && depthBracket === 0 && depthParen === 0 && depthBrace === 0 && !inPipe) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function unquote(value) {
  const trimmed = String(value ?? '').trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'").trim();
  }
  return trimmed;
}

function sanitizeId(raw, used, fallbackPrefix = 'node') {
  const base = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, `${fallbackPrefix}_$1`) || `${fallbackPrefix}_${used.size + 1}`;
  let id = base;
  let counter = 2;
  while (used.has(id)) {
    id = `${base}_${counter}`;
    counter += 1;
  }
  used.add(id);
  return id;
}

function shortLabel(text, fallback = 'Node') {
  const clean = String(text ?? '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean || fallback;
}

function truncateText(text, max = 38, warnings = null) {
  const clean = shortLabel(text, '');
  if (clean.length <= max) return clean;
  if (warnings) {
    warnings.push(`Label "${clean.slice(0, 24)}…" (${clean.length} chars) was shortened to ${max} chars to fit native diagram geometry.`);
  }
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function createReportTracker() {
  return {
    transformedDirections: [],
    undirectedEdges: 0,
    shortenedLabels: [],
    omittedAnnotations: [],
    unsupportedSyntax: [],
    finalize(preserved) {
      const isLossy = this.shortenedLabels.length > 0
        || this.omittedAnnotations.length > 0
        || this.unsupportedSyntax.length > 0
        || this.undirectedEdges > 0;
      return {
        preserved: { ...preserved },
        transformedDirections: this.transformedDirections,
        undirectedEdges: this.undirectedEdges,
        shortenedLabels: this.shortenedLabels,
        omittedAnnotations: this.omittedAnnotations,
        unsupportedSyntax: this.unsupportedSyntax,
        isLossy,
      };
    },
  };
}

function longestCommonPrefixLength(strings) {
  if (!strings.length) return 0;
  let len = strings[0].length;
  for (let i = 1; i < strings.length; i += 1) {
    const s = strings[i];
    len = Math.min(len, s.length);
    for (let j = 0; j < len; j += 1) {
      if (s[j] !== strings[0][j]) {
        len = j;
        break;
      }
    }
  }
  return len;
}

function pickDisambiguatedLabel(original, commonPrefixLen, max) {
  // Prefer preserving the divergent tail (e.g. "...authorized" vs "...rejected").
  let tailStart = commonPrefixLen;
  while (tailStart > 0 && /[\p{L}\p{N}]/u.test(original[tailStart - 1])) {
    tailStart -= 1;
  }
  // If backing up to a word boundary makes the tail too long, fall back to exact divergence.
  let tail = original.slice(tailStart).trim();
  const maxTail = Math.max(6, max - 8);
  if (tail.length > maxTail) {
    tail = original.slice(commonPrefixLen).trim();
  }
  if (tail.length > maxTail) {
    tail = tail.slice(0, maxTail).trimEnd();
  }
  const availPrefix = max - 1 - tail.length;
  if (availPrefix >= 4 && tail.length > 0) {
    let prefix = original.slice(0, availPrefix).trimEnd();
    if (!prefix) prefix = original.slice(0, availPrefix);
    const candidate = `${prefix}…${tail}`;
    if (candidate.length <= max) return candidate;
  }
  // Fallback: keep end of string if prefix space is tight.
  const endSlice = original.slice(-(max - 1)).trimStart();
  return `…${endSlice}`;
}

function syncItemDetail(target, detailField = 'detail') {
  if (!detailField) return;
  const parts = [];
  if (target._origLabels?.label) parts.push(target._origLabels.label);
  if (target._origLabels?.sublabel && target._origLabels.sublabel !== target._origLabels.label) {
    parts.push(target._origLabels.sublabel);
  }
  if (parts.length) target[detailField] = parts.join(' — ');
  else delete target[detailField];
}

function applyTruncateWithDetail(target, field, rawText, max, { kind, id, warnings, report, detailField = 'detail' }) {
  const clean = shortLabel(rawText, '');
  if (target._origLabels && field in target._origLabels) {
    delete target._origLabels[field];
  }
  if (!clean) {
    target[field] = '';
    syncItemDetail(target, detailField);
    return '';
  }
  if (clean.length <= max) {
    target[field] = clean;
    syncItemDetail(target, detailField);
    return clean;
  }
  const displayed = truncateText(clean, max, null);
  target[field] = displayed;
  if (!target._origLabels) target._origLabels = {};
  target._origLabels[field] = clean;
  syncItemDetail(target, detailField);
  if (report) {
    report.shortenedLabels.push({ kind, id, original: clean, displayed, disambiguated: false });
  }
  if (warnings) {
    warnings.push(`Label "${clean.slice(0, 24)}…" (${clean.length} chars) was shortened to ${max} chars to fit native diagram geometry.`);
  }
  return displayed;
}

function disambiguateCollidingLabels(items, { field = 'label', max, kind, report, warnings, idField = 'id', detailField = 'detail' }) {
  const groups = new Map();
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const displayed = item[field];
    if (!displayed) continue;
    const list = groups.get(displayed) || [];
    list.push(item);
    groups.set(displayed, list);
  }

  // Reserve all non-colliding display labels globally so rewriting one group
  // never creates a new collision with another group or an untouched label.
  const globalOwners = new Map(); // displayed -> original string that owns it
  const collidingGroups = [];
  for (const [displayed, group] of groups.entries()) {
    const anyShortened = group.some((item) => item._origLabels?.[field]);
    const originals = [...new Set(group.map((item) => item._origLabels?.[field] || item[field]))];
    if (group.length >= 2 && anyShortened && originals.length >= 2) {
      collidingGroups.push({ group, originals });
    } else if (originals.length === 1) {
      globalOwners.set(displayed, originals[0]);
    }
  }

  for (const { group, originals } of collidingGroups) {
    const lcp = longestCommonPrefixLength(originals);
    const assigned = new Map();

    for (const orig of originals) {
      let candidate = orig.length <= max ? orig : pickDisambiguatedLabel(orig, lcp, max);
      const owner = globalOwners.get(candidate);
      if (owner && owner !== orig) {
        let idx = 2;
        while (idx < 999) {
          const suffix = ` (${idx})`;
          const base = candidate.slice(0, Math.max(1, max - suffix.length)).trimEnd();
          const alt = `${base}${suffix}`;
          const altOwner = globalOwners.get(alt);
          if (!altOwner || altOwner === orig) {
            candidate = alt;
            break;
          }
          idx += 1;
        }
      }
      globalOwners.set(candidate, orig);
      assigned.set(orig, candidate);
    }

    const previewPairs = [];
    for (const item of group) {
      const orig = item._origLabels?.[field] || item[field];
      const next = assigned.get(orig);
      if (!next || next === item[field]) continue;
      item[field] = next;
      if (detailField && !item[detailField] && orig !== next) item[detailField] = orig;
      const itemId = item[idField] || `${item.from || ''}-${item.to || ''}`;
      if (report) {
        const entry = report.shortenedLabels.find((r) => r.kind === kind && r.id === itemId && r.original === orig);
        if (entry) {
          entry.displayed = next;
          entry.disambiguated = true;
        } else {
          report.shortenedLabels.push({ kind, id: itemId, original: orig, displayed: next, disambiguated: true });
        }
      }
      previewPairs.push(`"${next}"`);
    }
    if (warnings && previewPairs.length) {
      warnings.push(`Shortened ${kind} labels would have collided and were disambiguated as ${[...new Set(previewPairs)].join(', ')} (full text preserved in details & Conversion Report).`);
    }
  }

  for (const item of items) {
    if (item._origLabels) delete item._origLabels;
  }
}

function fail(code, error, { line = null, detectedType = null, hint = null } = {}) {
  return {
    ok: false,
    code,
    error,
    line,
    detectedType,
    hint,
    supportedTypes: [...SUPPORTED_MERMAID_TYPES],
  };
}

function preprocessLines(source) {
  const lines = String(source ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const result = [];
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;
    const stripped = stripInlineComment(raw).trim();
    if (!stripped) continue;
    result.push({ text: stripped, line: i + 1 });
  }
  return result;
}

// ============================================================================
// FLOWCHART / GRAPH -> ARCHIFY WORKFLOW IR
// ============================================================================

const SHAPE_MATCHERS = [
  // Ordered longest delimiter first to avoid partial matches.
  { open: '([', close: '])', type: 'external' },
  { open: '[[', close: ']]', type: 'backend' },
  { open: '[(', close: ')]', type: 'database' },
  { open: '((', close: '))', type: 'external' },
  { open: '{{', close: '}}', type: 'security' },
  { open: '>', close: ']', type: 'messagebus' },
  { open: '[', close: ']', type: 'backend' },
  { open: '(', close: ')', type: 'frontend' },
  { open: '{', close: '}', type: 'security' },
];

function inferNodeType(id, label, shapeType) {
  if (shapeType === 'database' || shapeType === 'security') return shapeType;
  const hay = `${id} ${label}`.toLowerCase();
  if (/(db|database|postgres|mysql|sqlite|mongo|redis|ledger|store|storage|cache|s3)/.test(hay)) return 'database';
  if (/(queue|kafka|sqs|rabbit|bus|broker|topic|event|stream|worker|retry|dlq)/.test(hay)) return 'messagebus';
  if (/(auth|guard|policy|gate|fraud|risk|security|token|check|verify|approve|validate|blocked|deny|reject)/.test(hay)) return 'security';
  if (/(client|user|browser|mobile|web|ui|frontend|checkout|app|customer)/.test(hay)) return shapeType === 'external' ? 'external' : 'frontend';
  if (/(external|stripe|paypal|provider|webhook|vendor|partner|cloud|cdn|gateway|email|sms|slack)/.test(hay)) return 'cloud';
  return shapeType || 'backend';
}

function parseNodeToken(rawToken) {
  const token = rawToken.trim().replace(/;$/, '').trim();
  if (!token) return null;
  // Strip trailing Mermaid class shorthand (:::className)
  const clean = token.replace(/:::[A-Za-z0-9_-]+$/, '').trim();
  const idMatch = clean.match(/^([\p{L}\p{N}_.-]+)\s*([\s\S]*)$/u);
  if (!idMatch) return null;
  const rawId = idMatch[1];
  const rest = idMatch[2].trim();
  if (!rest) return { rawId, label: null, shapeType: null };
  for (const { open, close, type } of SHAPE_MATCHERS) {
    if (rest.startsWith(open) && rest.endsWith(close) && rest.length >= open.length + close.length) {
      const inner = rest.slice(open.length, rest.length - close.length);
      return { rawId, label: unquote(shortLabel(inner, rawId)), shapeType: type };
    }
  }
  return null;
}

function splitTopLevelAmp(str) {
  const parts = [];
  let current = '';
  let depthBracket = 0;
  let depthParen = 0;
  let depthBrace = 0;
  let inAsym = false;
  let quote = null;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < str.length) {
        i += 1;
        current += str[i];
      } else if (ch === quote) quote = null;
      continue;
    }
    if (isQuoteOpener(str, i)) {
      quote = ch;
      current += ch;
    } else if (ch === '[') { depthBracket += 1; current += ch; }
    else if (ch === ']') {
      if (inAsym) inAsym = false;
      else depthBracket = Math.max(0, depthBracket - 1);
      current += ch;
    } else if (ch === '>' && !inAsym && depthBracket === 0 && depthParen === 0 && depthBrace === 0 && /[\p{L}\p{N}_.]/u.test(str[i - 1] || '')) {
      inAsym = true;
      current += ch;
    } else if (ch === '(') { depthParen += 1; current += ch; }
    else if (ch === ')') { depthParen = Math.max(0, depthParen - 1); current += ch; }
    else if (ch === '{') { depthBrace += 1; current += ch; }
    else if (ch === '}') { depthBrace = Math.max(0, depthBrace - 1); current += ch; }
    else if (ch === '&' && !inAsym && depthBracket === 0 && depthParen === 0 && depthBrace === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

// Linear-time scanner for inline labeled arrows: -- label -->, -. label .->, == label ==>
// Avoids regex backtracking on quoted chains and ignores apostrophes inside contractions (don't/can't).
function hasClosingInlineSingleQuote(slice, openIdx, closeTokens) {
  const isYearShorthand = /^'\d{2}s?(?=\s|$)/.test(slice.slice(openIdx));
  let sawArrowClose = false;
  let sawChainedOpener = false;
  for (let k = openIdx + 1; k < slice.length; k += 1) {
    const c = slice[k];
    if (c === '\\' && k + 1 < slice.length) { k += 1; continue; }
    if (!sawArrowClose && closeTokens.some((tok) => slice.startsWith(tok, k))) {
      sawArrowClose = true;
    } else if (sawArrowClose && /\s(?:--|-\.|==)\s/.test(slice.slice(k, k + 5))) {
      sawChainedOpener = true;
    }
    if (c === "'") {
      const prev = slice[k - 1] || '';
      const next = slice[k + 1] || '';
      // Skip word-internal contractions like `it's` or `don't`.
      if (/[\p{L}\p{N}]/u.test(prev) && /[\p{L}\p{N}]/u.test(next)) continue;
      let p = k + 1;
      while (p < slice.length && /\s/.test(slice[p])) p += 1;
      if (p > k + 1 && closeTokens.some((tok) => slice.startsWith(tok, p))) {
        // Year shorthand crossing a closing arrow into another inline opener
        // (`'24 --> B -- match peers' --> C`) is literal text, not a quoted label.
        if (isYearShorthand && sawChainedOpener) return false;
        return true;
      }
      return false;
    }
  }
  return false;
}

function scanInlineArrow(slice) {
  let opPrefix = null;
  let closeTokens = null;
  let outOp = null;
  if (/^--\s+/.test(slice)) { opPrefix = slice.match(/^--\s+/)[0].length; closeTokens = ['-->', '---']; outOp = '-->'; }
  else if (/^-\.\s+/.test(slice)) { opPrefix = slice.match(/^-\.\s+/)[0].length; closeTokens = ['.->', '.-']; outOp = '-.->'; }
  else if (/^==\s+/.test(slice)) { opPrefix = slice.match(/^==\s+/)[0].length; closeTokens = ['==>']; outOp = '==>'; }
  else return null;

  let quote = null;
  for (let i = opPrefix; i < slice.length; i += 1) {
    const ch = slice[i];
    if (quote) {
      if (ch === '\\' && i + 1 < slice.length) { i += 1; continue; }
      if (ch === quote) {
        if (quote === "'" && /[\p{L}\p{N}]/u.test(slice[i - 1] || '') && /[\p{L}\p{N}]/u.test(slice[i + 1] || '')) {
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (ch === '"' && (i === opPrefix || /[\s]/.test(slice[i - 1]))) {
      quote = '"';
      continue;
    }
    if (ch === "'" && (i === opPrefix || /[\s]/.test(slice[i - 1])) && hasClosingInlineSingleQuote(slice, i, closeTokens)) {
      quote = "'";
      continue;
    }
    if (ch === '|') return null;
    if (/\s/.test(ch)) {
      let j = i;
      while (j < slice.length && /\s/.test(slice[j])) j += 1;
      for (const tok of closeTokens) {
        if (slice.startsWith(tok, j)) {
          const label = unquote(slice.slice(opPrefix, i).trim());
          const op = tok === '---' ? '---' : tok === '.-' ? '-.-' : outOp;
          return { length: j + tok.length, op, label };
        }
      }
      i = j - 1;
    }
  }
  return null;
}

// Tokenize a flowchart statement into alternating node-group expressions and arrow tokens.
function tokenizeFlowStatement(statement) {
  const clean = statement.replace(/;+$/, '').trim();
  const segments = [];
  let cursor = 0;
  let depthBracket = 0;
  let depthParen = 0;
  let depthBrace = 0;
  let inAsym = false;
  let quote = null;
  let start = 0;

  const arrowPatterns = [
    // Pipe-labeled arrows: -->|label|, --->|label|, -.->|label|, ==>|label|
    /^(-{2,}>|---|-\.->|-\.-|==>|===|<-->|o--o|x--x)\s*\|([^|]*)\|/,
    // Plain arrows (including extended solid arrows like ---> and ---->)
    /^(-{2,}>|---|-\.->|-\.-|==>|===|<-->|o--o|x--x)/,
  ];

  while (cursor < clean.length) {
    const ch = clean[cursor];
    if (quote) {
      if (ch === '\\') cursor += 2;
      else {
        if (ch === quote) quote = null;
        cursor += 1;
      }
      continue;
    }
    if (isQuoteOpener(clean, cursor)) { quote = ch; cursor += 1; continue; }
    if (ch === '[') { depthBracket += 1; cursor += 1; continue; }
    if (ch === ']') {
      if (inAsym) inAsym = false;
      else depthBracket = Math.max(0, depthBracket - 1);
      cursor += 1;
      continue;
    }
    if (ch === '>' && !inAsym && depthBracket === 0 && depthParen === 0 && depthBrace === 0 && /[\p{L}\p{N}_.]/u.test(clean[cursor - 1] || '')) {
      inAsym = true;
      cursor += 1;
      continue;
    }
    if (ch === '(') { depthParen += 1; cursor += 1; continue; }
    if (ch === ')') { depthParen = Math.max(0, depthParen - 1); cursor += 1; continue; }
    if (ch === '{') { depthBrace += 1; cursor += 1; continue; }
    if (ch === '}') { depthBrace = Math.max(0, depthBrace - 1); cursor += 1; continue; }

    if (!inAsym && depthBracket === 0 && depthParen === 0 && depthBrace === 0) {
      const slice = clean.slice(cursor);
      let matched = scanInlineArrow(slice);
      if (!matched) {
        for (let p = 0; p < arrowPatterns.length; p += 1) {
          const m = slice.match(arrowPatterns[p]);
          if (!m) continue;
          const rawOp = m[1];
          // Allow compact undirected links like C---D while avoiding longer dash runs (----) or arrows (--->).
          if (rawOp === '---') {
            const prev = cursor > 0 ? clean[cursor - 1] : '';
            const next = clean[cursor + 3] || '';
            if (prev === '-' || next === '-' || next === '>') continue;
          }
          const op = /^-{2,}>$/.test(rawOp) ? '-->' : rawOp;
          matched = { length: m[0].length, op, label: p === 0 ? unquote(m[2]) : '' };
          break;
        }
      }
      if (matched) {
        const nodeText = clean.slice(start, cursor).trim();
        if (nodeText) segments.push({ kind: 'nodes', raw: nodeText });
        segments.push({ kind: 'arrow', op: matched.op, label: matched.label });
        cursor += matched.length;
        start = cursor;
        continue;
      }
    }
    cursor += 1;
  }
  const tail = clean.slice(start).trim();
  if (tail) segments.push({ kind: 'nodes', raw: tail });
  return segments;
}

function parseSubgraphHeader(text) {
  const rest = text.replace(/^subgraph\s+/i, '').trim();
  const withBracket = rest.match(/^([\p{L}\p{N}_.-]+)\s*\[\s*([\s\S]+?)\s*\]$/u);
  if (withBracket) return { rawId: withBracket[1], label: unquote(withBracket[2]) };
  const quotedOnly = rest.match(/^"([^"]+)"$/) || rest.match(/^'([^']+)'$/);
  if (quotedOnly) return { rawId: quotedOnly[1], label: quotedOnly[1] };
  const tokens = rest.split(/\s+/);
  if (tokens.length === 1) return { rawId: tokens[0], label: tokens[0] };
  return { rawId: tokens[0], label: unquote(rest) };
}

function assignWorkflowColumns(nodes, edges, direction) {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const adj = new Map(nodes.map((n) => [n.id, []]));
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  // Exclude synthetic reverse edges emitted for `<-->` from cycle DFS, root selection,
  // and forward rank propagation so bidirectional links don't invert authored flow.
  const validEdges = edges.filter((e) => !e._isReverseEdge && nodeIds.has(e.from) && nodeIds.has(e.to) && e.from !== e.to);

  // Detect back-edges via DFS so retry loops don't break topological rank assignment.
  const color = new Map(); // 0=unvisited, 1=visiting, 2=done
  const backEdges = new Set();
  for (const e of validEdges) adj.get(e.from).push(e);

  function dfs(startNode) {
    const stack = [{ u: startNode, idx: 0 }];
    color.set(startNode, 1);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const list = adj.get(frame.u) || [];
      if (frame.idx >= list.length) {
        color.set(frame.u, 2);
        stack.pop();
        continue;
      }
      const e = list[frame.idx];
      frame.idx += 1;
      const c = color.get(e.to) || 0;
      if (c === 1) backEdges.add(e);
      else if (c === 0) {
        color.set(e.to, 1);
        stack.push({ u: e.to, idx: 0 });
      }
    }
  }
  // Start cycle-detection DFS from true in-degree-0 roots first so bidirectional edges
  // reachable from an entry node never turn the forward link into a back-edge.
  const rawIndeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of validEdges) rawIndeg.set(e.to, (rawIndeg.get(e.to) || 0) + 1);
  for (const n of nodes) {
    if ((rawIndeg.get(n.id) || 0) === 0 && !color.get(n.id)) dfs(n.id);
  }
  for (const n of nodes) {
    if (!color.get(n.id)) dfs(n.id);
  }

  const dagAdj = new Map(nodes.map((n) => [n.id, []]));
  for (const e of validEdges) {
    if (backEdges.has(e)) continue;
    dagAdj.get(e.from).push(e.to);
    indeg.set(e.to, (indeg.get(e.to) || 0) + 1);
  }

  const col = new Map(nodes.map((n) => [n.id, 0]));
  const queue = nodes.filter((n) => (indeg.get(n.id) || 0) === 0).map((n) => n.id);
  const visited = new Set();
  while (queue.length) {
    const u = queue.shift();
    visited.add(u);
    const base = col.get(u) || 0;
    for (const v of dagAdj.get(u)) {
      if (base + 1 > (col.get(v) || 0)) col.set(v, base + 1);
      indeg.set(v, (indeg.get(v) || 0) - 1);
      if (indeg.get(v) === 0) queue.push(v);
    }
  }

  // Assign slots in ascending topological rank order and propagate bumped ranks
  // to downstream targets so no forward edge ever shares or reverses a column.
  const remainingIndeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of validEdges) {
    if (!backEdges.has(e)) remainingIndeg.set(e.to, (remainingIndeg.get(e.to) || 0) + 1);
  }
  const slotReady = nodes.filter((n) => (remainingIndeg.get(n.id) || 0) === 0).map((n) => n.id);
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const usedSlots = new Set();
  const placed = new Set();
  while (slotReady.length) {
    slotReady.sort((a, b) => (col.get(a) || 0) - (col.get(b) || 0));
    const id = slotReady.shift();
    if (placed.has(id)) continue;
    placed.add(id);
    const n = nodeMap.get(id);
    let c = col.get(id) || 0;
    while (usedSlots.has(`${n.lane}:${c}`)) c += 1;
    usedSlots.add(`${n.lane}:${c}`);
    col.set(id, c);
    for (const v of dagAdj.get(id) || []) {
      if (c + 1 > (col.get(v) || 0)) col.set(v, c + 1);
      const nextDeg = (remainingIndeg.get(v) || 0) - 1;
      remainingIndeg.set(v, nextDeg);
      if (nextDeg === 0) slotReady.push(v);
    }
  }
  for (const n of nodes) {
    if (placed.has(n.id)) continue;
    let c = col.get(n.id) || 0;
    while (usedSlots.has(`${n.lane}:${c}`)) c += 1;
    usedSlots.add(`${n.lane}:${c}`);
    col.set(n.id, c);
  }

  if (direction === 'RL' || direction === 'BT') {
    const maxC = Math.max(0, ...col.values());
    for (const n of nodes) col.set(n.id, maxC - (col.get(n.id) || 0));
  }

  // Compress empty column gaps.
  const distinct = [...new Set(col.values())].sort((a, b) => a - b);
  const remap = new Map(distinct.map((val, idx) => [val, idx]));
  for (const n of nodes) {
    n.col = remap.get(col.get(n.id) || 0);
  }

  return backEdges;
}

function parseFlowchart(lines, headerMatch, { title = 'Mermaid Workflow', rawSource = null } = {}) {
  const direction = (headerMatch[2] || 'LR').toUpperCase();
  const usedNodeIds = new Set();
  const usedLaneIds = new Set();
  const usedEdgeIds = new Set();
  const rawToNodeId = new Map();
  const nodeById = new Map();
  const lanes = [];
  const laneStack = [];
  const rawLaneIds = new Set();
  const edges = [];
  const warnings = [];
  const report = createReportTracker();
  let defaultLaneId = null;

  function ensureDefaultLane() {
    if (!defaultLaneId) {
      defaultLaneId = sanitizeId('flow', usedLaneIds, 'lane');
      lanes.push({ id: defaultLaneId, label: 'Flow' });
    }
    return defaultLaneId;
  }

  function ensureNode(parsed, preferredLane, { explicit = false } = {}) {
    if (!parsed) return null;
    if (!rawToNodeId.has(parsed.rawId)) {
      if (nodeById.size >= PARSER_LIMITS.maxNodes) {
        return { _budgetExceeded: true, kind: 'nodes', limit: PARSER_LIMITS.maxNodes };
      }
      const id = sanitizeId(parsed.rawId, usedNodeIds, 'step');
      const laneId = preferredLane || ensureDefaultLane();
      const rawLabel = parsed.label || parsed.rawId;
      const node = {
        id,
        lane: laneId,
        col: 0,
        type: inferNodeType(parsed.rawId, rawLabel, parsed.shapeType),
        label: '',
        _hasExplicitLabel: Boolean(parsed.label),
        _declaredExplicitly: Boolean(explicit || parsed.label),
        _declaredInLane: Boolean(preferredLane && (explicit || parsed.label)),
      };
      applyTruncateWithDetail(node, 'label', rawLabel, 34, { kind: 'node', id, warnings, report });
      rawToNodeId.set(parsed.rawId, id);
      nodeById.set(id, node);
      return node;
    }
    const existing = nodeById.get(rawToNodeId.get(parsed.rawId));
    if (parsed.label && !existing._hasExplicitLabel) {
      report.shortenedLabels = report.shortenedLabels.filter((r) => !(r.kind === 'node' && r.id === existing.id));
      applyTruncateWithDetail(existing, 'label', parsed.label, 34, { kind: 'node', id: existing.id, warnings, report });
      existing.type = inferNodeType(parsed.rawId, parsed.label, parsed.shapeType);
      existing._hasExplicitLabel = true;
    }
    if (preferredLane) {
      if (existing.lane === defaultLaneId && preferredLane !== defaultLaneId && !existing._declaredExplicitly) {
        existing.lane = preferredLane;
        existing._declaredInLane = true;
      } else if (explicit && !existing._declaredInLane && existing.lane === defaultLaneId && preferredLane !== defaultLaneId) {
        existing.lane = preferredLane;
        existing._declaredInLane = true;
      }
    } else if (explicit && existing.lane === defaultLaneId) {
      existing._declaredExplicitly = true;
    }
    return existing;
  }

  // Split top-level semicolons inside flowchart header and body while preserving line numbers.
  const expandedStatements = [];
  const headerTrailing = splitTopLevelSemicolons(lines[0].text).slice(1);
  for (const part of headerTrailing) expandedStatements.push({ text: part, line: lines[0].line });

  // Scan flowchart body from raw lines so:
  // 1. accTitle:/accDescr: and accDescr { ... } are consumed as opaque text up to the first '}'
  //    (never scanning lone quotes or balancing inner '{').
  // 2. Multiline double-quoted labels preserve literal '%%' inside quotes while stripping real comments outside quotes.
  // 3. Unclosed multiline quoted labels fail explicitly at the opening line even if input ends with ']'.
  const bodyLines = rawSource != null
    ? rawSource.replace(/^\uFEFF/, '').split(/\r?\n/).slice(lines[0].line).map((raw, idx) => ({
      text: raw,
      line: lines[0].line + idx + 1,
    }))
    : lines.slice(1);

  for (let i = 0; i < bodyLines.length; i += 1) {
    const startLine = bodyLines[i].line;
    let raw = bodyLines[i].text;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;

    // Handle accessibility annotations before any quote scanning or comment stripping.
    if (/^accTitle\s*:/i.test(trimmed)) {
      report.omittedAnnotations.push({ line: startLine, kind: 'accessibility', text: trimmed.slice(0, 80) });
      continue;
    }
    if (/^accDescr\s*:/i.test(trimmed)) {
      report.omittedAnnotations.push({ line: startLine, kind: 'accessibility', text: trimmed.slice(0, 80) });
      continue;
    }
    const descrBlockMatch = trimmed.match(/^accDescr\s*\{([\s\S]*)$/i);
    if (descrBlockMatch) {
      let rest = descrBlockMatch[1];
      let closeIdx = rest.indexOf('}');
      while (closeIdx === -1 && i + 1 < bodyLines.length) {
        i += 1;
        rest = bodyLines[i].text;
        closeIdx = rest.indexOf('}');
      }
      if (closeIdx === -1) {
        return fail('UNSUPPORTED_SYNTAX', `Line ${startLine}: unterminated accDescr block.`, {
          line: startLine,
          detectedType: 'flowchart',
          hint: 'Close the accDescr { ... } block with `}` before continuing the diagram.',
        });
      }
      report.omittedAnnotations.push({ line: startLine, kind: 'accessibility', text: trimmed.slice(0, 80) });
      const trailing = stripInlineComment(rest.slice(closeIdx + 1)).trim();
      if (trailing) {
        for (const part of splitTopLevelSemicolons(trailing)) {
          expandedStatements.push({ text: part, line: bodyLines[i].line });
        }
      }
      continue;
    }

    // Quote-aware comment stripping & multiline double-quoted label assembly.
    // Track paired single-quoted labels on a single line (preserving literal '%%' and '"')
    // without misclassifying leading apostrophes (e.g. `'24 report`) as quote openers.
    // Only unclosed double quotes continue across physical lines.
    const hasSingleQuoteClose = (s, openIdx) => {
      const prev = openIdx > 0 ? s[openIdx - 1] : '';
      const inDelimitedLabel = /[\[\({|>]/.test(prev);
      for (let k = openIdx + 1; k < s.length; k += 1) {
        const c = s[k];
        if (c === '\\' && k + 1 < s.length) {
          k += 1;
          continue;
        }
        if (c === "'") {
          const next = s[k + 1] || '';
          return !next || /[\s\])}|;]/.test(next) || s.startsWith('%%', k + 1);
        }
        // Only reject crossing arrows/shape openers when the apostrophe is NOT inside
        // a delimited label (e.g. inline edge label `-- '24 report --> B[Customers' reports]`).
        if (!inDelimitedLabel && (c === '[' || c === '(' || c === '{' || s.startsWith('-->', k) || s.startsWith('---', k) || s.startsWith('-.->', k) || s.startsWith('==>', k))) {
          return false;
        }
      }
      return false;
    };
    let assembled = '';
    let quote = null;
    let chunk = raw;
    while (true) {
      let out = '';
      for (let j = 0; j < chunk.length; j += 1) {
        const ch = chunk[j];
        if (quote) {
          out += ch;
          if (ch === '\\' && j + 1 < chunk.length) {
            j += 1;
            out += chunk[j];
          } else if (ch === quote) {
            quote = null;
          }
        } else {
          if (ch === '%' && chunk[j + 1] === '%') break;
          if (isQuoteOpener(chunk, j) && (ch === '"' || hasSingleQuoteClose(chunk, j))) {
            quote = ch;
          }
          out += ch;
        }
      }
      const cleaned = out.trim();
      if (cleaned) assembled = assembled ? `${assembled} ${cleaned}` : cleaned;
      if (quote !== '"') break;
      if (i + 1 >= bodyLines.length) {
        return fail('UNSUPPORTED_SYNTAX', `Line ${startLine}: unterminated quoted label.`, {
          line: startLine,
          detectedType: 'flowchart',
          hint: 'Close the double-quoted label with `"` before ending the diagram.',
        });
      }
      i += 1;
      chunk = bodyLines[i].text;
    }

    if (assembled) {
      for (const part of splitTopLevelSemicolons(assembled)) {
        expandedStatements.push({ text: part, line: startLine });
      }
    }
  }

  for (const { text, line } of expandedStatements) {
    if (/^subgraph\b/i.test(text)) {
      const sg = parseSubgraphHeader(text);
      rawLaneIds.add(sg.rawId);
      const laneId = sanitizeId(sg.rawId, usedLaneIds, 'lane');
      const isException = /(retry|fail|error|exception|fallback|recovery|dead|dlq|alert|reject|异常|重试|失败|兜底)/i.test(sg.label);
      const laneObj = { id: laneId, label: '', ...(isException ? { variant: 'exception' } : {}) };
      applyTruncateWithDetail(laneObj, 'label', sg.label, 28, { kind: 'lane', id: laneId, warnings, report, detailField: null });
      lanes.push(laneObj);
      laneStack.push(laneId);
      continue;
    }
    if (/^end$/i.test(text)) {
      if (laneStack.length) laneStack.pop();
      continue;
    }
    const activeLane = laneStack.length ? laneStack[laneStack.length - 1] : null;
    const segments = tokenizeFlowStatement(text);
    const hasArrow = segments.some((seg) => seg.kind === 'arrow');

    if (/^direction\s+(?:LR|RL|TD|TB|BT)$/i.test(text)) {
      continue;
    }
    if (!hasArrow && /^(accTitle\s*:|accDescr\s*[:{])/i.test(text)) {
      report.omittedAnnotations.push({ line, kind: 'accessibility', text: text.slice(0, 80) });
      continue;
    }
    if (!hasArrow && /^(classDef|class|style|linkStyle|click)\s+/i.test(text)) {
      const directive = text.split(/\s+/)[0];
      if (/^(classDef|style|linkStyle)\s+/i.test(text)) {
        report.omittedAnnotations.push({ line, kind: 'style', text: text.slice(0, 80) });
        warnings.push(`Line ${line}: ignored styling directive ("${directive}"); Archify applies deterministic presets.`);
      } else {
        report.omittedAnnotations.push({ line, kind: 'interaction', text: text.slice(0, 80) });
        warnings.push(`Line ${line}: ignored "${directive}" directive; browser preview does not execute Mermaid callbacks or classes.`);
      }
      continue;
    }

    if (!segments.length) continue;

    if (segments.length === 1 && segments[0].kind === 'nodes') {
      for (const part of splitTopLevelAmp(segments[0].raw)) {
        const parsed = parseNodeToken(part);
        if (!parsed) {
          return fail('UNSUPPORTED_SYNTAX', `Line ${line}: unsupported or malformed node declaration "${part.slice(0, 40)}".`, {
            line,
            detectedType: 'flowchart',
            hint: 'Use standard Mermaid node shapes like A[Label], A(Label), A{Decision}, or A[(DB)].',
          });
        }
        const node = ensureNode(parsed, activeLane, { explicit: true });
        if (node?._budgetExceeded) {
          return fail('TOPOLOGY_BUDGET_EXCEEDED', `Diagram exceeds the browser editor limit of ${node.limit} nodes.`, {
            line,
            detectedType: 'flowchart',
            hint: 'Split the workflow into smaller focused diagrams or use the full Archify CLI.',
          });
        }
      }
      continue;
    }

    if (segments[0].kind === 'arrow') {
      return fail('INCOMPLETE_EDGE', `Line ${line}: arrow "${segments[0].op}" is missing a source node.`, {
        line,
        detectedType: 'flowchart',
        hint: 'Add a node before the arrow, e.g. "A --> B".',
      });
    }

    let prevNodes = null;
    let pendingArrow = null;
    for (const seg of segments) {
      if (seg.kind === 'nodes') {
        const currentNodes = [];
        for (const part of splitTopLevelAmp(seg.raw)) {
          const parsed = parseNodeToken(part);
          if (!parsed) {
            return fail('INCOMPLETE_EDGE', `Line ${line}: unsupported or malformed node token "${part.slice(0, 40)}" in edge statement.`, {
              line,
              detectedType: 'flowchart',
              hint: 'Use standard Mermaid node IDs and shapes like A[Label] --> B[Label].',
            });
          }
          if (rawLaneIds.has(parsed.rawId) && !parsed.label) {
            const msg = `Line ${line}: edge references subgraph "${parsed.rawId}"; Archify workflows connect nodes directly rather than lane containers.`;
            report.omittedAnnotations.push({ line, kind: 'subgraph-edge', text: parsed.rawId });
            warnings.push(msg);
          }
          const node = ensureNode(parsed, activeLane, { explicit: Boolean(parsed?.label) });
          if (node?._budgetExceeded) {
            return fail('TOPOLOGY_BUDGET_EXCEEDED', `Diagram exceeds the browser editor limit of ${node.limit} nodes.`, {
              line,
              detectedType: 'flowchart',
              hint: 'Split the workflow into smaller focused diagrams or use the full Archify CLI.',
            });
          }
          if (node) currentNodes.push(node);
        }
        if (seg.raw.trim() && !currentNodes.length) {
          return fail(
            'INCOMPLETE_EDGE',
            pendingArrow
              ? `Line ${line}: arrow "${pendingArrow.op}" is missing a valid target node.`
              : `Line ${line}: could not parse source node "${seg.raw.trim().slice(0, 32)}" before arrow.`,
            {
              line,
              detectedType: 'flowchart',
              hint: pendingArrow
                ? 'Remove the trailing arrow or specify a target node like "A --> B".'
                : 'Use valid node identifiers before the arrow, e.g. "A --> B".',
            },
          );
        }
        if (prevNodes && pendingArrow) {
          if (prevNodes.length * currentNodes.length > PARSER_LIMITS.maxFanoutProduct) {
            return fail('TOPOLOGY_BUDGET_EXCEEDED', `Line ${line}: fan-out edge expands to ${prevNodes.length * currentNodes.length} edges (limit: ${PARSER_LIMITS.maxFanoutProduct} per statement).`, {
              line,
              detectedType: 'flowchart',
              hint: 'Reduce the number of "&"-chained nodes on a single edge statement.',
            });
          }
          const isUndirected = pendingArrow.op === '---' || pendingArrow.op === '-.-' || pendingArrow.op === '===';
          for (const fromNode of prevNodes) {
            for (const toNode of currentNodes) {
              if (edges.length >= PARSER_LIMITS.maxEdges) {
                return fail('TOPOLOGY_BUDGET_EXCEEDED', `Diagram exceeds the browser editor limit of ${PARSER_LIMITS.maxEdges} edges.`, {
                  line,
                  detectedType: 'flowchart',
                  hint: 'Split the workflow into smaller focused diagrams or use the full Archify CLI.',
                });
              }
              const edgeId = sanitizeId(`${fromNode.id}_${toNode.id}`, usedEdgeIds, 'edge');
              const isDashed = pendingArrow.op === '-.->' || pendingArrow.op === '-.-';
              const isStrong = pendingArrow.op === '==>' || pendingArrow.op === '===';
              const isError = /(fail|error|deny|denied|reject|timeout|abort|invalid|失败|拒绝|超时|异常)/i.test(pendingArrow.label || '');
              const variant = isError ? 'security' : isDashed ? 'dashed' : isStrong ? 'emphasis' : 'default';
              const edgeObj = {
                id: edgeId,
                from: fromNode.id,
                to: toNode.id,
                variant,
                ...(isError ? { role: 'error' } : {}),
              };
              const label = applyTruncateWithDetail(edgeObj, 'label', pendingArrow.label, 28, { kind: 'edge', id: edgeId, warnings, report });
              if (!label) delete edgeObj.label;
              edges.push(edgeObj);
              if (isUndirected) report.undirectedEdges += 1;
              if (pendingArrow.op === '<-->' && fromNode.id !== toNode.id) {
                if (edges.length >= PARSER_LIMITS.maxEdges) {
                  return fail('TOPOLOGY_BUDGET_EXCEEDED', `Diagram exceeds the browser editor limit of ${PARSER_LIMITS.maxEdges} edges.`, {
                    line,
                    detectedType: 'flowchart',
                    hint: 'Split the workflow into smaller focused diagrams or use the full Archify CLI.',
                  });
                }
                const revId = sanitizeId(`${toNode.id}_${fromNode.id}`, usedEdgeIds, 'edge');
                const revEdge = {
                  id: revId,
                  from: toNode.id,
                  to: fromNode.id,
                  ...(label ? { label } : {}),
                  ...(edgeObj.detail ? { detail: edgeObj.detail } : {}),
                  variant,
                  ...(isError ? { role: 'error' } : {}),
                  _isReverseEdge: true,
                };
                if (edgeObj._origLabels?.label) {
                  revEdge._origLabels = { label: edgeObj._origLabels.label };
                }
                edges.push(revEdge);
              }
            }
          }
        }
        prevNodes = currentNodes;
        pendingArrow = null;
      } else if (seg.kind === 'arrow') {
        if (pendingArrow) {
          return fail('INCOMPLETE_EDGE', `Line ${line}: consecutive arrows "${pendingArrow.op}" and "${seg.op}" have no node between them.`, {
            line,
            detectedType: 'flowchart',
            hint: 'Place a node between chained arrows, e.g. "A --> B --> C".',
          });
        }
        pendingArrow = seg;
      }
    }
    if (pendingArrow) {
      return fail('INCOMPLETE_EDGE', `Line ${line}: trailing arrow "${pendingArrow.op}" is missing a target node.`, {
        line,
        detectedType: 'flowchart',
        hint: 'Add a target node after the arrow or remove the trailing arrow.',
      });
    }
  }

  const nodes = [...nodeById.values()];
  if (!nodes.length) {
    return fail('EMPTY_FLOWCHART', 'No nodes or connections were found in this flowchart.', {
      line: lines[0].line,
      detectedType: 'flowchart',
      hint: 'Add at least one edge like "A[Start] --> B[End]".',
    });
  }

  // Drop empty default lane if every node moved into named subgraphs.
  const usedLaneSet = new Set(nodes.map((n) => n.lane));
  const activeLanes = lanes.filter((l) => usedLaneSet.has(l.id));
  const backEdges = assignWorkflowColumns(nodes, edges, direction);

  // Mark retry/return back-edges so Archify's deterministic router gives them clean outer channels.
  for (const edge of edges) {
    if (backEdges.has(edge)) {
      edge.role = 'return';
      if (edge.variant === 'default') edge.variant = 'dashed';
    }
  }

  // Disambiguate distinct shortened labels so reviewers never see identical conditions/nodes.
  disambiguateCollidingLabels(nodes, { field: 'label', max: 34, kind: 'node', report, warnings });
  disambiguateCollidingLabels(edges, { field: 'label', max: 28, kind: 'edge', report, warnings });
  // Workflow lanes forbid `detail` in schema (additionalProperties: false).
  disambiguateCollidingLabels(lanes, { field: 'label', max: 28, kind: 'lane', report, warnings, detailField: null });

  if (report.undirectedEdges > 0) {
    warnings.push(`${report.undirectedEdges} undirected link${report.undirectedEdges === 1 ? '' : 's'} (--- / -.- / ===) rendered with directional workflow flow arrows.`);
  }

  // Strip internal markers before emitting JSON IR.
  const cleanNodes = nodes.map(({ _hasExplicitLabel, _declaredExplicitly, _declaredInLane, _origLabels, ...rest }) => rest);
  const cleanEdges = edges.map(({ _isReverseEdge, _origLabels, ...rest }) => rest);

  // Build deterministic mainPath strictly along real directed forward edges using O(V + E) DAG DP
  // so dense layered graphs never trigger exponential DFS blowup.
  const laneVariantById = new Map(activeLanes.map((l) => [l.id, l.variant]));
  const forwardAdjSet = new Map(cleanNodes.map((n) => [n.id, new Set()]));
  const forwardIndeg = new Map(cleanNodes.map((n) => [n.id, 0]));
  for (const edge of edges) {
    if (edge._isReverseEdge || backEdges.has(edge) || edge.from === edge.to) continue;
    const neighbors = forwardAdjSet.get(edge.from);
    if (neighbors && forwardAdjSet.has(edge.to) && !neighbors.has(edge.to)) {
      neighbors.add(edge.to);
      forwardIndeg.set(edge.to, (forwardIndeg.get(edge.to) || 0) + 1);
    }
  }
  const topoQueue = cleanNodes.filter((n) => (forwardIndeg.get(n.id) || 0) === 0).map((n) => n.id);
  const topoOrder = [];
  for (let i = 0; i < topoQueue.length; i += 1) {
    const u = topoQueue[i];
    topoOrder.push(u);
    for (const v of forwardAdjSet.get(u) || []) {
      const nextDeg = (forwardIndeg.get(v) || 0) - 1;
      forwardIndeg.set(v, nextDeg);
      if (nextDeg === 0) topoQueue.push(v);
    }
  }
  // Length-bounded (<= 10) O(10 * (V + E)) DAG DP so exception detours past the cutoff
  // never displace normal steps on the direct main path.
  const MAX_MAIN_PATH = 10;
  const nodeWeight = (id) => (laneVariantById.get(nodeById.get(id)?.lane) !== 'exception' ? 11 : 1);
  const dp = new Map(); // id -> Array<{ score: number, next: string | null }> indexed by max length 1..MAX_MAIN_PATH
  for (let i = topoOrder.length - 1; i >= 0; i -= 1) {
    const u = topoOrder[i];
    const w = nodeWeight(u);
    const table = Array.from({ length: MAX_MAIN_PATH + 1 }, () => ({ score: w, next: null }));
    for (let k = 2; k <= MAX_MAIN_PATH; k += 1) {
      let best = w;
      let bestV = null;
      for (const v of forwardAdjSet.get(u) || []) {
        const tail = dp.get(v)?.[k - 1]?.score ?? 0;
        if (w + tail > best) {
          best = w + tail;
          bestV = v;
        }
      }
      table[k] = { score: best, next: bestV };
    }
    dp.set(u, table);
  }
  let bestStart = null;
  let bestScore = -1;
  for (const n of cleanNodes) {
    const s = dp.get(n.id)?.[MAX_MAIN_PATH]?.score ?? -1;
    if (s > bestScore) {
      bestScore = s;
      bestStart = n.id;
    }
  }
  const mainPath = [];
  let rem = MAX_MAIN_PATH;
  for (let curr = bestStart; curr && rem > 0; rem -= 1) {
    mainPath.push(curr);
    curr = dp.get(curr)?.[rem]?.next ?? null;
  }

  const hasReversedInversion = (direction === 'RL' || direction === 'BT')
    && edges.some((e) => !e._isReverseEdge && !backEdges.has(e) && e.from !== e.to && (nodeById.get(e.from)?.col || 0) <= (nodeById.get(e.to)?.col || 0));
  const maxCol = Math.max(0, ...cleanNodes.map((n) => n.col || 0));
  const wantsReversed = direction === 'RL' || direction === 'BT';
  const useReversedColumns = wantsReversed && maxCol <= 5 && !hasReversedInversion;
  if (direction === 'TD' || direction === 'TB') {
    const reason = `Direction "${direction}" is rendered left-to-right because Archify's native workflow renderer uses horizontal swimlanes.`;
    report.transformedDirections.push({ from: direction, to: 'LR', reason });
    warnings.push(reason);
  } else if (wantsReversed && hasReversedInversion) {
    const reason = `Direction "${direction}" fell back to automatic left-to-right layout because same-lane slot packing could not preserve reversed column order.`;
    report.transformedDirections.push({ from: direction, to: 'LR', reason });
    warnings.push(reason);
  } else if (wantsReversed && !useReversedColumns) {
    const reason = `Direction "${direction}" exceeds the 6-column manual layout limit in Archify's native workflow renderer; rendered with automatic left-to-right layout.`;
    report.transformedDirections.push({ from: direction, to: 'LR', reason });
    warnings.push(reason);
  } else if (direction === 'BT') {
    const reason = 'Direction "BT" is rendered right-to-left because Archify\'s native workflow renderer uses horizontal swimlanes.';
    report.transformedDirections.push({ from: direction, to: 'RL', reason });
    warnings.push(reason);
  }

  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    ...(useReversedColumns ? {} : { layout: { mode: 'auto' } }),
    meta: {
      title,
      output: 'mermaid-preview.html',
      animation: 'trace',
      visual_preset: 'signal-flow',
      quality_profile: 'standard',
    },
    lanes: activeLanes.length ? activeLanes : [{ id: 'flow', label: 'Flow' }],
    ...(!useReversedColumns && mainPath.length >= 2 ? { mainPath } : {}),
    nodes: cleanNodes,
    edges: cleanEdges,
  };

  const stats = { nodes: cleanNodes.length, edges: cleanEdges.length, lanes: workflow.lanes.length };
  return {
    ok: true,
    diagramType: 'workflow',
    sourceType: headerMatch[1].toLowerCase(),
    direction,
    diagram: workflow,
    warnings: [...new Set(warnings)],
    stats,
    report: report.finalize(stats),
  };
}

// ============================================================================
// SEQUENCE DIAGRAM -> ARCHIFY SEQUENCE IR
// ============================================================================

function inferParticipantType(id, label, isActor) {
  if (isActor) return 'external';
  const hay = `${id} ${label}`.toLowerCase();
  if (/(db|database|postgres|mysql|redis|store|cache|ledger|vault)/.test(hay)) return 'database';
  if (/(queue|kafka|broker|bus|event|worker|notify|webhook)/.test(hay)) return 'messagebus';
  if (/(auth|idp|oauth|sso|security|guard|policy)/.test(hay)) return 'security';
  if (/(user|client|browser|mobile|app|customer)/.test(hay)) return 'external';
  if (/(ui|web|frontend|spa|portal)/.test(hay)) return 'frontend';
  if (/(provider|stripe|external|cdn|cloud|third)/.test(hay)) return 'cloud';
  return 'backend';
}

function parseSequence(lines, { title = 'Mermaid Sequence', titleOverride = false } = {}) {
  const usedIds = new Set();
  const rawToId = new Map();
  const participants = [];
  const messages = [];
  const warnings = [];
  const report = createReportTracker();
  const segments = [];
  const segmentStack = [];
  const activeStarts = new Map();
  const activations = [];
  let diagramTitle = title;

  function pushActivation(pid, fromY) {
    const stack = activeStarts.get(pid) || [];
    stack.push(fromY);
    activeStarts.set(pid, stack);
  }

  function popActivation(pid, toY) {
    const stack = activeStarts.get(pid);
    if (!stack || !stack.length) return;
    const fromY = stack.pop();
    if (!stack.length) activeStarts.delete(pid);
    activations.push({
      participant: pid,
      from: fromY,
      to: toY,
      type: participants.find((p) => p.id === pid)?.type || 'backend',
    });
  }

  function ensureParticipant(rawId, label = null, isActor = false) {
    const key = rawId.trim();
    if (!key) return null;
    if (!rawToId.has(key)) {
      const id = sanitizeId(key, usedIds, 'p');
      const rawLabel = unquote(label || key);
      const p = { id, type: inferParticipantType(key, rawLabel, isActor), label: '' };
      applyTruncateWithDetail(p, 'label', rawLabel, 22, { kind: 'participant', id, warnings, report });
      rawToId.set(key, id);
      participants.push(p);
      return id;
    }
    const id = rawToId.get(key);
    if (label) {
      const p = participants.find((item) => item.id === id);
      if (p) {
        const rawLabel = unquote(label);
        report.shortenedLabels = report.shortenedLabels.filter((r) => !(r.kind === 'participant' && r.id === id));
        applyTruncateWithDetail(p, 'label', rawLabel, 22, { kind: 'participant', id, warnings, report });
        p.type = inferParticipantType(key, rawLabel, isActor);
      }
    }
    return id;
  }

  let y = 186;
  const STEP_Y = 44;
  let autonumber = null;
  // The Sequence renderer supports only messages between distinct participants,
  // so a self-message is kept as a note on the next real message (or the last one).
  const pendingSelfNotes = [];

  for (let i = 1; i < lines.length; i += 1) {
    const { text, line } = lines[i];

    // Check message syntax first so participants named like directives (e.g. titleService, loop-worker, style) still parse.
    const msgMatch = text.match(/^([A-Za-z0-9_\u4e00-\u9fff.-]+?)\s*(-->>|->>|-->|->|-\)|--\)|-x|--x)([+-])?\s*([A-Za-z0-9_\u4e00-\u9fff.-]+)\s*:\s*(.*)$/);
    if (msgMatch) {
      if (messages.length >= PARSER_LIMITS.maxSequenceMessages) {
        return fail('TOPOLOGY_BUDGET_EXCEEDED', `Sequence diagram exceeds the browser editor limit of ${PARSER_LIMITS.maxSequenceMessages} messages.`, {
          line,
          detectedType: 'sequenceDiagram',
          hint: 'Split the sequence into smaller focused interactions or use the full Archify CLI.',
        });
      }
      const fromId = ensureParticipant(msgMatch[1]);
      const op = msgMatch[2];
      const actMod = msgMatch[3];
      const toId = ensureParticipant(msgMatch[4]);
      if (!fromId || !toId) continue;

      const sequenceNumber = autonumber ? autonumber.next : null;
      if (autonumber) autonumber.next += autonumber.step;
      const rawLabel = sequenceNumber === null ? msgMatch[5] : `${sequenceNumber}. ${msgMatch[5]}`;

      if (fromId === toId) {
        pendingSelfNotes.push(rawLabel);
        if (actMod === '+') pushActivation(toId, y - 6);
        else if (actMod === '-') popActivation(fromId, y + 6);
        continue;
      }

      const isReturn = op === '-->>' || op === '-->' || op === '--)' || op === '--x';
      const isError = op === '-x' || op === '--x' || /(error|fail|401|403|404|500|denied|timeout)/i.test(msgMatch[5] || '');
      const variant = isError ? 'security' : isReturn ? 'return' : op === '->>' ? 'emphasis' : 'default';

      const reportId = `${fromId}-${toId}-${messages.length + 1}`;
      const msgObj = {
        from: fromId,
        to: toId,
        y,
        variant,
        _reportId: reportId,
      };
      const label = applyTruncateWithDetail(msgObj, 'label', rawLabel, 38, {
        kind: 'message',
        id: reportId,
        warnings,
        report,
      });
      if (!label) delete msgObj.label;
      if (pendingSelfNotes.length) msgObj.note = pendingSelfNotes.splice(0).join(' / ');
      messages.push(msgObj);

      if (actMod === '+') pushActivation(toId, y - 6);
      else if (actMod === '-') popActivation(fromId, y + 6);

      if (segmentStack.length) {
        for (const seg of segmentStack) seg.count += 1;
      }
      y += STEP_Y;
      continue;
    }

    const titleMatch = text.match(/^title(?:\s*:\s*|\s+)(.+)$/i);
    if (titleMatch) {
      if (!titleOverride) {
        const titleHolder = { label: '' };
        diagramTitle = applyTruncateWithDetail(titleHolder, 'label', titleMatch[1], 48, {
          kind: 'title',
          id: 'title',
          warnings,
          report,
          detailField: null,
        });
      }
      continue;
    }
    const autoMatch = text.match(/^autonumber(?:\s+(\d+))?(?:\s+(\d+))?$/i);
    if (autoMatch) {
      autonumber = {
        next: autoMatch[1] === undefined ? 1 : Number(autoMatch[1]),
        step: autoMatch[2] === undefined ? 1 : Number(autoMatch[2]),
      };
      continue;
    }

    const pMatch = text.match(/^(participant|actor)\s+("[^"]+"|'[^']+'|[A-Za-z0-9_\u4e00-\u9fff.-]+)(?:\s+as\s+(.+))?$/i);
    if (pMatch) {
      ensureParticipant(unquote(pMatch[2]), pMatch[3] ? unquote(pMatch[3]) : null, pMatch[1].toLowerCase() === 'actor');
      continue;
    }

    const blockStart = text.match(/^(alt|opt|loop|par|critical|break|rect)(?:\s+(.*))?$/i);
    if (blockStart) {
      const kind = blockStart[1].toLowerCase();
      const labelHolder = { label: '' };
      const label = applyTruncateWithDetail(labelHolder, 'label', blockStart[2] || kind.toUpperCase(), 32, {
        kind: 'block',
        id: `${kind}-${line}`,
        warnings,
        report,
        detailField: null,
      });
      // Stagger nested block headers so inner and outer segment labels never collide.
      if (segmentStack.length && segmentStack[segmentStack.length - 1].count === 0) {
        y += 28;
      }
      segmentStack.push({ kind, label, startY: y - 22, count: 0 });
      continue;
    }
    const blockMid = text.match(/^(else|and|option)(?:\s+(.*))?$/i);
    if (blockMid) {
      const current = segmentStack[segmentStack.length - 1];
      if (current && current.count > 0) {
        segments.push({ from: current.startY, to: y - 16, label: current.label });
        current.startY = y - 10;
      }
      if (current) {
        const labelHolder = { label: '' };
        const sub = applyTruncateWithDetail(labelHolder, 'label', blockMid[2] || blockMid[1].toUpperCase(), 32, {
          kind: 'block',
          id: `${blockMid[1].toLowerCase()}-${line}`,
          warnings,
          report,
          detailField: null,
        });
        current.label = sub;
        current.count = 0;
      }
      y += 12;
      continue;
    }
    if (/^end$/i.test(text)) {
      const done = segmentStack.pop();
      if (done && done.count > 0) {
        segments.push({ from: done.startY, to: y - 14, label: done.label });
        y += 14;
      }
      continue;
    }

    const actMatch = text.match(/^(activate|deactivate)\s+(.+)$/i);
    if (actMatch) {
      const pid = ensureParticipant(actMatch[2].trim());
      if (pid) {
        if (actMatch[1].toLowerCase() === 'activate') {
          pushActivation(pid, y - 6);
        } else {
          popActivation(pid, y + 6);
        }
      }
      continue;
    }

    if (/^note\s+(left of|right of|over)\b/i.test(text)) {
      report.omittedAnnotations.push({ line, kind: 'note', text: text.slice(0, 80) });
      warnings.push(`Line ${line}: note annotation skipped in preview; full Archify supports rich cards and annotations.`);
      continue;
    }

    report.unsupportedSyntax.push({ line, text: text.slice(0, 80), reason: 'Skipped unrecognized sequenceDiagram statement.' });
    warnings.push(`Line ${line}: skipped unrecognized sequence statement "${text.slice(0, 36)}".`);
  }

  // A trailing self-message has no later message to annotate, so keep it on the last one.
  if (pendingSelfNotes.length && messages.length) {
    const last = messages[messages.length - 1];
    last.note = [last.note, ...pendingSelfNotes.splice(0)].filter(Boolean).join(' / ');
  }

  // Close all open stacked activations cleanly (LIFO order).
  for (const [pid, stack] of [...activeStarts.entries()]) {
    while (stack.length) {
      const fromY = stack[stack.length - 1];
      popActivation(pid, Math.max(fromY + 24, y - 16));
    }
  }

  if (participants.length < 2 || messages.length === 0) {
    return fail('EMPTY_SEQUENCE', 'Add at least two participants and one message to render a sequence diagram.', {
      line: lines[0].line,
      detectedType: 'sequenceDiagram',
      hint: 'Example: "Client->>API: POST /login"',
    });
  }

  disambiguateCollidingLabels(participants, { field: 'label', max: 22, kind: 'participant', report, warnings });
  disambiguateCollidingLabels(messages, { field: 'label', max: 38, kind: 'message', report, warnings, idField: '_reportId' });
  const cleanMessages = messages.map(({ _reportId, ...rest }) => rest);

  // Guard against segment labels overlapping participant headers (y >= 164).
  const safeSegments = segments
    .filter((s) => s.to > s.from)
    .map((s) => ({ ...s, from: Math.max(166, s.from) }))
    .filter((s) => s.to > s.from + 12);

  const width = Math.max(760, Math.min(1320, participants.length * 145 + 120));
  const height = Math.max(480, y + 68);

  const sequence = {
    schema_version: 1,
    diagram_type: 'sequence',
    meta: {
      title: diagramTitle,
      output: 'mermaid-preview.html',
      viewBox: [width, height],
      animation: 'trace',
      visual_preset: 'signal-flow',
      quality_profile: 'standard',
    },
    participants,
    ...(safeSegments.length ? { segments: safeSegments } : {}),
    messages: cleanMessages,
    ...(activations.length ? { activations } : {}),
  };

  const stats = { participants: participants.length, messages: messages.length, segments: safeSegments.length };
  return {
    ok: true,
    diagramType: 'sequence',
    sourceType: 'sequenceDiagram',
    diagram: sequence,
    warnings: [...new Set(warnings)],
    stats,
    report: report.finalize(stats),
  };
}

// ============================================================================
// STATE DIAGRAM -> ARCHIFY LIFECYCLE IR
// ============================================================================

function inferStateType(id, label, { isStart, isEnd }) {
  if (isStart) return 'start';
  if (isEnd) return 'success';
  const hay = `${id} ${label}`.toLowerCase();
  if (/(fail|error|cancel|abort|reject|expired|dead|void|refund|失败|取消|异常|过期|退款)/.test(hay)) return 'failure';
  if (/(wait|pause|hold|pending|queued|approval|blocked|review|等待|挂起|待|审核|阻塞)/.test(hay)) return 'waiting';
  if (/(check|decide|verify|gate|inspect|判断|校验|决策)/.test(hay)) return 'decision';
  if (/(complete|done|success|delivered|paid|settled|closed|released|完成|成功|已送达|已支付)/.test(hay)) return 'success';
  return 'active';
}

function parseStateDiagram(lines, { title = 'Mermaid State Machine' } = {}) {
  const usedIds = new Set();
  const usedTransIds = new Set();
  const rawToId = new Map();
  const states = [];
  const stateById = new Map();
  const transitions = [];
  const warnings = [];
  const report = createReportTracker();
  let startEndpoint = null;
  let endEndpoint = null;

  function ensureState(raw, label = null, flags = {}) {
    const key = raw.trim();
    if (!key) return null;
    if (!rawToId.has(key)) {
      const id = sanitizeId(key, usedIds, 'state');
      const rawLabel = unquote(label || key);
      const state = {
        id,
        type: inferStateType(key, rawLabel, flags),
        label: '',
      };
      applyTruncateWithDetail(state, 'label', rawLabel, 26, { kind: 'state', id, warnings, report });
      rawToId.set(key, id);
      stateById.set(id, state);
      states.push(state);
      return state;
    }
    const existing = stateById.get(rawToId.get(key));
    if (label) {
      const rawLabel = unquote(label);
      report.shortenedLabels = report.shortenedLabels.filter((r) => !(r.kind === 'state' && r.id === existing.id));
      applyTruncateWithDetail(existing, 'label', rawLabel, 26, { kind: 'state', id: existing.id, warnings, report });
      existing.type = inferStateType(key, rawLabel, flags);
    }
    return existing;
  }

  for (let i = 1; i < lines.length; i += 1) {
    const { text, line } = lines[i];

    if (/^(direction|classDef|class|style|accTitle|accDescr)\b/i.test(text)) {
      const directive = text.split(/\s+/)[0];
      if (/^(classDef|style)\b/i.test(text)) {
        report.omittedAnnotations.push({ line, kind: 'style', text: text.slice(0, 80) });
        warnings.push(`Line ${line}: ignored styling directive ("${directive}"); Archify applies deterministic presets.`);
      } else if (/^(accTitle|accDescr)\b/i.test(text)) {
        report.omittedAnnotations.push({ line, kind: 'accessibility', text: text.slice(0, 80) });
      }
      continue;
    }
    if (/^note\s+(left of|right of)\b/i.test(text)) {
      report.omittedAnnotations.push({ line, kind: 'note', text: text.slice(0, 80) });
      warnings.push(`Line ${line}: note annotation skipped in preview.`);
      continue;
    }
    if (/^state\s+[^{]+\{\s*$/i.test(text) || /^\}$/.test(text)) {
      continue;
    }

    const aliasMatch = text.match(/^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_\u4e00-\u9fff-]+)$/i);
    if (aliasMatch) {
      ensureState(aliasMatch[2], aliasMatch[1]);
      continue;
    }

    const descMatch = text.match(/^([A-Za-z0-9_\u4e00-\u9fff-]+)\s*:\s*(.+)$/);
    if (descMatch) {
      const s = ensureState(descMatch[1]);
      if (s && !s.sublabel) {
        applyTruncateWithDetail(s, 'sublabel', descMatch[2], 24, { kind: 'sublabel', id: s.id, warnings, report });
      }
      continue;
    }

    const transMatch = text.match(/^(\[\*\]|[A-Za-z0-9_\u4e00-\u9fff-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_\u4e00-\u9fff-]+)(?:\s*:\s*(.*))?$/);
    if (transMatch) {
      if (transitions.length >= PARSER_LIMITS.maxStateTransitions) {
        return fail('TOPOLOGY_BUDGET_EXCEEDED', `State diagram exceeds the browser editor limit of ${PARSER_LIMITS.maxStateTransitions} transitions.`, {
          line,
          detectedType: 'stateDiagram-v2',
          hint: 'Split the state machine into smaller focused diagrams or use the full Archify CLI.',
        });
      }
      let fromRaw = transMatch[1];
      let toRaw = transMatch[2];

      let fromState;
      if (fromRaw === '[*]') {
        if (!startEndpoint) {
          const id = sanitizeId('start', usedIds, 'state');
          startEndpoint = { id, type: 'start', label: 'Start' };
          stateById.set(id, startEndpoint);
          states.push(startEndpoint);
        }
        fromState = startEndpoint;
      } else {
        fromState = ensureState(fromRaw);
      }

      let toState;
      if (toRaw === '[*]') {
        if (!endEndpoint) {
          const id = sanitizeId('end', usedIds, 'state');
          endEndpoint = { id, type: 'success', label: 'End' };
          stateById.set(id, endEndpoint);
          states.push(endEndpoint);
        }
        toState = endEndpoint;
      } else {
        toState = ensureState(toRaw);
      }

      if (!fromState || !toState) continue;
      const tid = sanitizeId(`${fromState.id}_${toState.id}`, usedTransIds, 'tr');
      const rawTransLabel = transMatch[3] || '';
      const isError = /(fail|error|cancel|reject|deny|expire|timeout|失败|取消|拒绝|过期|超时)/i.test(`${rawTransLabel} ${toState.label}`);
      const isRetry = /(retry|reopen|reset|backoff|重试|恢复)/i.test(rawTransLabel);
      const trObj = {
        id: tid,
        from: fromState.id,
        to: toState.id,
        ...(isError ? { variant: 'security' } : isRetry ? { variant: 'dashed' } : {}),
      };
      const label = applyTruncateWithDetail(trObj, 'label', rawTransLabel, 26, { kind: 'transition', id: tid, warnings, report });
      if (!label) delete trObj.label;
      transitions.push(trObj);
      continue;
    }

    report.unsupportedSyntax.push({ line, text: text.slice(0, 80), reason: 'Skipped unrecognized stateDiagram statement.' });
    warnings.push(`Line ${line}: skipped unrecognized state statement "${text.slice(0, 36)}".`);
  }

  if (states.length < 2 || transitions.length === 0) {
    return fail('EMPTY_STATE_DIAGRAM', 'Add at least two states and one transition (A --> B) to render a lifecycle diagram.', {
      line: lines[0].line,
      detectedType: 'stateDiagram-v2',
      hint: 'Example: "[*] --> Pending : create"',
    });
  }

  disambiguateCollidingLabels(states, { field: 'label', max: 26, kind: 'state', report, warnings });
  disambiguateCollidingLabels(transitions, { field: 'label', max: 26, kind: 'transition', report, warnings });

  // Ensure a clean start state exists if none was explicitly provided with [*].
  const incoming = new Set(transitions.map((t) => t.to));
  let startState = states.find((s) => s.type === 'start')
    || states.find((s) => !incoming.has(s.id))
    || states[0];
  startState.type = 'start';

  // Compute longest simple forward path from startState with deduplicated edges and a hard visit budget
  // so multi-edge or dense state machines never freeze the browser editor.
  const out = new Map(states.map((s) => [s.id, new Set()]));
  for (const t of transitions) {
    if (t.from !== t.to) out.get(t.from)?.add(t.to);
  }
  let bestPath = [startState.id];
  let visits = 0;
  const MAX_VISITS = 2000;
  function walkPath(curr, path, seen) {
    if (visits >= MAX_VISITS) return;
    visits += 1;
    if (path.length > bestPath.length) bestPath = [...path];
    if (path.length >= 7) return;
    const neighbors = [...(out.get(curr) || [])].filter((id) => !seen.has(id));
    // Prefer non-failure states along main happy path.
    neighbors.sort((a, b) => {
      const sa = stateById.get(a)?.type === 'failure' ? 1 : 0;
      const sb = stateById.get(b)?.type === 'failure' ? 1 : 0;
      return sa - sb;
    });
    for (const next of neighbors) {
      if (visits >= MAX_VISITS) break;
      seen.add(next);
      path.push(next);
      walkPath(next, path, seen);
      path.pop();
      seen.delete(next);
    }
  }
  walkPath(startState.id, [startState.id], new Set([startState.id]));

  // Add step numbers for the main path states.
  bestPath.forEach((id, idx) => {
    const s = stateById.get(id);
    if (s) s.step = String(idx + 1).padStart(2, '0');
  });

  const lifecycle = {
    schema_version: 3,
    diagram_type: 'lifecycle',
    meta: {
      title,
      output: 'mermaid-preview.html',
      animation: 'trace',
      quality_profile: 'standard',
    },
    ...(bestPath.length >= 2 ? { mainPath: bestPath } : {}),
    states,
    transitions,
  };

  const stats = { states: states.length, transitions: transitions.length };
  return {
    ok: true,
    diagramType: 'lifecycle',
    sourceType: 'stateDiagram-v2',
    diagram: lifecycle,
    warnings: [...new Set(warnings)],
    stats,
    report: report.finalize(stats),
  };
}

// ============================================================================
// PUBLIC ENTRY POINT
// ============================================================================

export function parseMermaidToArchify(source, options = {}) {
  const raw = String(source ?? '');
  if (raw.length > PARSER_LIMITS.maxSourceChars) {
    return fail('INPUT_TOO_LARGE', `Input exceeds the browser editor limit of ${PARSER_LIMITS.maxSourceChars.toLocaleString()} characters.`, {
      hint: 'Split the diagram into smaller modules or use the full Archify CLI locally.',
    });
  }
  const lines = preprocessLines(raw);
  if (!lines.length) {
    return fail('EMPTY_INPUT', 'Paste a Mermaid diagram to render it with Archify.', {
      hint: 'Supported right now in the browser: flowchart / graph, sequenceDiagram, and stateDiagram-v2.',
    });
  }

  const header = lines[0].text;
  const headerFirst = splitTopLevelSemicolons(header)[0] || header;
  const flowMatch = headerFirst.match(/^(flowchart|graph)(?:\s+(LR|RL|TD|TB|BT))?$/i);
  if (flowMatch) {
    return parseFlowchart(lines, flowMatch, { ...options, rawSource: raw });
  }
  if (/^sequenceDiagram\s*;?$/i.test(header)) {
    return parseSequence(lines, options);
  }
  if (/^stateDiagram(?:-v2)?\s*;?$/i.test(header)) {
    return parseStateDiagram(lines, options);
  }

  const unsupported = UNSUPPORTED_HEADER_PATTERNS.find((entry) => entry.re.test(header));
  if (unsupported) {
    return fail(
      'UNSUPPORTED_DIAGRAM_TYPE',
      `"${unsupported.name}" is not supported in the browser Mermaid editor yet.`,
      {
        line: lines[0].line,
        detectedType: unsupported.name,
        hint: 'Use flowchart / graph, sequenceDiagram, or stateDiagram-v2 in the browser — or install the full Archify Agent Skill for all 10 native diagram types (architecture, workflow, sequence, dataflow, lifecycle, erd, class, tree, timeline, waterfall).',
      },
    );
  }

  return fail(
    'UNRECOGNIZED_HEADER',
    `Could not recognize Mermaid diagram header "${truncateText(header, 48)}".`,
    {
      line: lines[0].line,
      hint: 'Start your input with "flowchart LR", "graph TD", "sequenceDiagram", or "stateDiagram-v2".',
    },
  );
}
