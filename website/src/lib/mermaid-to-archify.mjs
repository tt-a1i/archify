// Pure-JS Mermaid subset parser -> Archify typed JSON IR.
// Zero dependencies: runs identically in Node (unit tests) and the browser editor.
// Never falls back to Mermaid.js or Dagre — output is rendered by Archify's native engines.

export const SUPPORTED_MERMAID_TYPES = Object.freeze([
  'flowchart / graph',
  'sequenceDiagram',
  'stateDiagram-v2 / stateDiagram',
]);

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
  const idMatch = clean.match(/^([A-Za-z0-9_\u4e00-\u9fff-]+)\s*([\s\S]*)$/);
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
  return { rawId, label: null, shapeType: null };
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
    } else if (ch === '>' && !inAsym && depthBracket === 0 && depthParen === 0 && depthBrace === 0 && /[A-Za-z0-9_\u4e00-\u9fff]/.test(str[i - 1] || '')) {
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
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' && (i === opPrefix || /[\s]/.test(slice[i - 1]))) {
      quote = '"';
      continue;
    }
    if (ch === "'" && i === opPrefix) {
      // Only treat a leading single quote as a quoted-phrase delimiter when it has a matching
      // unescaped closing quote followed by whitespace (either an arrow close token or more
      // label text), stopping before another whitespace-preceded single quote opener.
      // Pipes stay allowed inside the quoted phrase; unpaired apostrophes like `'24 report` stay literal.
      let end = i + 1;
      let matchedClose = -1;
      while (end < slice.length) {
        const c = slice[end];
        if (c === '\\' && end + 1 < slice.length) { end += 2; continue; }
        if (c === "'") {
          let k = end + 1;
          while (k < slice.length && /\s/.test(slice[k])) k += 1;
          if (closeTokens.some((tok) => slice.startsWith(tok, k))) {
            matchedClose = end;
            break;
          }
          if (/\s/.test(slice[end - 1])) break;
          if (end + 1 < slice.length && /\s/.test(slice[end + 1])) {
            matchedClose = end;
            break;
          }
        }
        end += 1;
      }
      if (matchedClose !== -1) {
        i = matchedClose;
        continue;
      }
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
    // Pipe-labeled arrows: -->|label|, -.->|label|, ==>|label|
    /^(-->|---|-\.->|-\.-|==>|===|<-->|o--o|x--x)\s*\|([^|]*)\|/,
    // Plain arrows
    /^(-->|---|-\.->|-\.-|==>|===|<-->|o--o|x--x)/,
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
    if (ch === '>' && !inAsym && depthBracket === 0 && depthParen === 0 && depthBrace === 0 && /[A-Za-z0-9_\u4e00-\u9fff]/.test(clean[cursor - 1] || '')) {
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
          // Require leading delimiter before plain '---' so hyphenated IDs aren't split.
          const prev = cursor > 0 ? clean[cursor - 1] : ' ';
          if (m[1] === '---' && !/[\s\])}]/.test(prev)) continue;
          matched = { length: m[0].length, op: m[1], label: p === 0 ? unquote(m[2]) : '' };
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
  const withBracket = rest.match(/^([A-Za-z0-9_\u4e00-\u9fff-]+)\s*\[\s*([\s\S]+?)\s*\]$/);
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

function parseFlowchart(lines, headerMatch, { title = 'Mermaid Workflow' } = {}) {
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
      const id = sanitizeId(parsed.rawId, usedNodeIds, 'step');
      const laneId = preferredLane || ensureDefaultLane();
      const label = truncateText(parsed.label || parsed.rawId, 34, warnings);
      const node = {
        id,
        lane: laneId,
        col: 0,
        type: inferNodeType(parsed.rawId, label, parsed.shapeType),
        label,
        _hasExplicitLabel: Boolean(parsed.label),
        _declaredExplicitly: Boolean(explicit || parsed.label),
        _declaredInLane: Boolean(preferredLane && (explicit || parsed.label)),
      };
      rawToNodeId.set(parsed.rawId, id);
      nodeById.set(id, node);
      return node;
    }
    const existing = nodeById.get(rawToNodeId.get(parsed.rawId));
    if (parsed.label && !existing._hasExplicitLabel) {
      const label = truncateText(parsed.label, 34, warnings);
      existing.label = label;
      existing.type = inferNodeType(parsed.rawId, label, parsed.shapeType);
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
  for (let i = 1; i < lines.length; i += 1) {
    for (const part of splitTopLevelSemicolons(lines[i].text)) {
      expandedStatements.push({ text: part, line: lines[i].line });
    }
  }

  for (const { text, line } of expandedStatements) {
    if (/^subgraph\b/i.test(text)) {
      const sg = parseSubgraphHeader(text);
      rawLaneIds.add(sg.rawId);
      const laneId = sanitizeId(sg.rawId, usedLaneIds, 'lane');
      const isException = /(retry|fail|error|exception|fallback|recovery|dead|dlq|alert|reject|异常|重试|失败|兜底)/i.test(sg.label);
      lanes.push({ id: laneId, label: truncateText(sg.label, 28, warnings), ...(isException ? { variant: 'exception' } : {}) });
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
      continue;
    }
    if (!hasArrow && /^(classDef|class|style|linkStyle|click)\s+/i.test(text)) {
      if (/^(classDef|style|linkStyle)\s+/i.test(text)) {
        warnings.push(`Line ${line}: ignored styling directive ("${text.split(/\s+/)[0]}"); Archify applies deterministic presets.`);
      }
      continue;
    }

    if (!segments.length) continue;

    if (segments.length === 1 && segments[0].kind === 'nodes') {
      for (const part of splitTopLevelAmp(segments[0].raw)) {
        ensureNode(parseNodeToken(part), activeLane, { explicit: true });
      }
      continue;
    }

    let prevNodes = null;
    let pendingArrow = null;
    for (const seg of segments) {
      if (seg.kind === 'nodes') {
        const currentNodes = splitTopLevelAmp(seg.raw)
          .map((part) => {
            const parsed = parseNodeToken(part);
            if (parsed && rawLaneIds.has(parsed.rawId) && !parsed.label) {
              warnings.push(`Line ${line}: edge references subgraph "${parsed.rawId}"; Archify workflows connect nodes directly rather than lane containers.`);
            }
            return ensureNode(parsed, activeLane, { explicit: Boolean(parsed?.label) });
          })
          .filter(Boolean);
        if (prevNodes && pendingArrow) {
          for (const fromNode of prevNodes) {
            for (const toNode of currentNodes) {
              const edgeId = sanitizeId(`${fromNode.id}_${toNode.id}`, usedEdgeIds, 'edge');
              const label = truncateText(pendingArrow.label, 28, warnings);
              const isDashed = pendingArrow.op === '-.->' || pendingArrow.op === '-.-';
              const isStrong = pendingArrow.op === '==>' || pendingArrow.op === '===';
              const isError = /(fail|error|deny|denied|reject|timeout|abort|invalid|失败|拒绝|超时|异常)/i.test(label);
              const variant = isError ? 'security' : isDashed ? 'dashed' : isStrong ? 'emphasis' : 'default';
              edges.push({
                id: edgeId,
                from: fromNode.id,
                to: toNode.id,
                ...(label ? { label } : {}),
                variant,
                ...(isError ? { role: 'error' } : {}),
              });
              if (pendingArrow.op === '<-->' && fromNode.id !== toNode.id) {
                const revId = sanitizeId(`${toNode.id}_${fromNode.id}`, usedEdgeIds, 'edge');
                edges.push({
                  id: revId,
                  from: toNode.id,
                  to: fromNode.id,
                  ...(label ? { label } : {}),
                  variant,
                  ...(isError ? { role: 'error' } : {}),
                  _isReverseEdge: true,
                });
              }
            }
          }
        }
        prevNodes = currentNodes;
        pendingArrow = null;
      } else if (seg.kind === 'arrow') {
        pendingArrow = seg;
      }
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

  // Strip internal markers before emitting JSON IR.
  const cleanNodes = nodes.map(({ _hasExplicitLabel, _declaredExplicitly, _declaredInLane, ...rest }) => rest);
  const cleanEdges = edges.map(({ _isReverseEdge, ...rest }) => rest);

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
    warnings.push(`Direction "${direction}" is rendered left-to-right because Archify's native workflow renderer uses horizontal swimlanes.`);
  } else if (wantsReversed && hasReversedInversion) {
    warnings.push(`Direction "${direction}" fell back to automatic left-to-right layout because same-lane slot packing could not preserve reversed column order.`);
  } else if (wantsReversed && !useReversedColumns) {
    warnings.push(`Direction "${direction}" exceeds the 6-column manual layout limit in Archify's native workflow renderer; rendered with automatic left-to-right layout.`);
  } else if (direction === 'BT') {
    warnings.push('Direction "BT" is rendered right-to-left because Archify\'s native workflow renderer uses horizontal swimlanes.');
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

  return {
    ok: true,
    diagramType: 'workflow',
    sourceType: headerMatch[1].toLowerCase(),
    direction,
    diagram: workflow,
    warnings: [...new Set(warnings)],
    stats: { nodes: cleanNodes.length, edges: cleanEdges.length, lanes: workflow.lanes.length },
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

function parseSequence(lines, { title = 'Mermaid Sequence' } = {}) {
  const usedIds = new Set();
  const rawToId = new Map();
  const participants = [];
  const messages = [];
  const warnings = [];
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
      const finalLabel = truncateText(unquote(label || key), 22, warnings);
      const p = { id, type: inferParticipantType(key, finalLabel, isActor), label: finalLabel };
      rawToId.set(key, id);
      participants.push(p);
      return id;
    }
    const id = rawToId.get(key);
    if (label) {
      const p = participants.find((item) => item.id === id);
      if (p) {
        p.label = truncateText(unquote(label), 22, warnings);
        p.type = inferParticipantType(key, p.label, isActor);
      }
    }
    return id;
  }

  let y = 186;
  const STEP_Y = 44;

  for (let i = 1; i < lines.length; i += 1) {
    const { text, line } = lines[i];

    // Check message syntax first so participants named like directives (e.g. titleService, loop-worker, style) still parse.
    const msgMatch = text.match(/^([A-Za-z0-9_\u4e00-\u9fff.-]+?)\s*(-->>|->>|-->|->|-\)|--\)|-x|--x)([+-])?\s*([A-Za-z0-9_\u4e00-\u9fff.-]+)\s*:\s*(.*)$/);
    if (msgMatch) {
      const fromId = ensureParticipant(msgMatch[1]);
      const op = msgMatch[2];
      const actMod = msgMatch[3];
      const toId = ensureParticipant(msgMatch[4]);
      const label = truncateText(msgMatch[5], 38, warnings);
      if (!fromId || !toId) continue;

      const isReturn = op === '-->>' || op === '-->' || op === '--)' || op === '--x';
      const isError = op === '-x' || op === '--x' || /(error|fail|401|403|404|500|denied|timeout)/i.test(label);
      const variant = isError ? 'security' : isReturn ? 'return' : op === '->>' ? 'emphasis' : 'default';

      messages.push({
        from: fromId,
        to: toId,
        y,
        ...(label ? { label } : {}),
        variant,
      });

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
      diagramTitle = truncateText(titleMatch[1], 48, warnings);
      continue;
    }
    if (/^autonumber$/i.test(text)) continue;

    const pMatch = text.match(/^(participant|actor)\s+("[^"]+"|'[^']+'|[A-Za-z0-9_\u4e00-\u9fff.-]+)(?:\s+as\s+(.+))?$/i);
    if (pMatch) {
      ensureParticipant(unquote(pMatch[2]), pMatch[3] ? unquote(pMatch[3]) : null, pMatch[1].toLowerCase() === 'actor');
      continue;
    }

    const blockStart = text.match(/^(alt|opt|loop|par|critical|break|rect)(?:\s+(.*))?$/i);
    if (blockStart) {
      const kind = blockStart[1].toLowerCase();
      const label = truncateText(blockStart[2] || kind.toUpperCase(), 32, warnings);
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
        const sub = truncateText(blockMid[2] || blockMid[1].toUpperCase(), 32, warnings);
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
      warnings.push(`Line ${line}: note annotation skipped in preview; full Archify supports rich cards and annotations.`);
      continue;
    }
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
    messages,
    ...(activations.length ? { activations } : {}),
  };

  return {
    ok: true,
    diagramType: 'sequence',
    sourceType: 'sequenceDiagram',
    diagram: sequence,
    warnings: [...new Set(warnings)],
    stats: { participants: participants.length, messages: messages.length, segments: safeSegments.length },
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
  let startEndpoint = null;
  let endEndpoint = null;

  function ensureState(raw, label = null, flags = {}) {
    const key = raw.trim();
    if (!key) return null;
    if (!rawToId.has(key)) {
      const id = sanitizeId(key, usedIds, 'state');
      const finalLabel = truncateText(unquote(label || key), 26, warnings);
      const state = {
        id,
        type: inferStateType(key, finalLabel, flags),
        label: finalLabel,
      };
      rawToId.set(key, id);
      stateById.set(id, state);
      states.push(state);
      return state;
    }
    const existing = stateById.get(rawToId.get(key));
    if (label) {
      existing.label = truncateText(unquote(label), 26, warnings);
      existing.type = inferStateType(key, existing.label, flags);
    }
    return existing;
  }

  for (let i = 1; i < lines.length; i += 1) {
    const { text, line } = lines[i];

    if (/^(direction|classDef|class|style|accTitle|accDescr)\b/i.test(text)) continue;
    if (/^note\s+(left of|right of)\b/i.test(text)) {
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
      if (s && !s.sublabel) s.sublabel = truncateText(descMatch[2], 24, warnings);
      continue;
    }

    const transMatch = text.match(/^(\[\*\]|[A-Za-z0-9_\u4e00-\u9fff-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_\u4e00-\u9fff-]+)(?:\s*:\s*(.*))?$/);
    if (transMatch) {
      let fromRaw = transMatch[1];
      let toRaw = transMatch[2];
      const label = truncateText(transMatch[3] || '', 26, warnings);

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
      const isError = /(fail|error|cancel|reject|deny|expire|timeout|失败|取消|拒绝|过期|超时)/i.test(`${label} ${toState.label}`);
      const isRetry = /(retry|reopen|reset|backoff|重试|恢复)/i.test(label);
      transitions.push({
        id: tid,
        from: fromState.id,
        to: toState.id,
        ...(label ? { label } : {}),
        ...(isError ? { variant: 'security' } : isRetry ? { variant: 'dashed' } : {}),
      });
    }
  }

  if (states.length < 2 || transitions.length === 0) {
    return fail('EMPTY_STATE_DIAGRAM', 'Add at least two states and one transition (A --> B) to render a lifecycle diagram.', {
      line: lines[0].line,
      detectedType: 'stateDiagram-v2',
      hint: 'Example: "[*] --> Pending : create"',
    });
  }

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

  return {
    ok: true,
    diagramType: 'lifecycle',
    sourceType: 'stateDiagram-v2',
    diagram: lifecycle,
    warnings: [...new Set(warnings)],
    stats: { states: states.length, transitions: transitions.length },
  };
}

// ============================================================================
// PUBLIC ENTRY POINT
// ============================================================================

export function parseMermaidToArchify(source, options = {}) {
  const lines = preprocessLines(source);
  if (!lines.length) {
    return fail('EMPTY_INPUT', 'Paste a Mermaid diagram to render it with Archify.', {
      hint: 'Supported right now in the browser: flowchart / graph, sequenceDiagram, and stateDiagram-v2.',
    });
  }

  const header = lines[0].text;
  const headerFirst = splitTopLevelSemicolons(header)[0] || header;
  const flowMatch = headerFirst.match(/^(flowchart|graph)(?:\s+(LR|RL|TD|TB|BT))?$/i);
  if (flowMatch) {
    return parseFlowchart(lines, flowMatch, options);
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
