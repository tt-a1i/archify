import fs from 'node:fs';
import path from 'node:path';

export const TOOL_FILES = {
  archify: 'archify.json',
  mermaid: 'mermaid.mmd',
  d2: 'd2.d2',
  graphviz: 'graphviz.dot',
  plantuml: 'plantuml.puml',
};

export const ARCHIFY_COLLECTIONS = {
  architecture: ['components', 'connections'],
  workflow: ['nodes', 'edges'],
  dataflow: ['nodes', 'flows'],
  lifecycle: ['states', 'transitions'],
  sequence: ['participants', 'messages'],
  erd: ['entities', 'relationships'],
};

const norm = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const unquote = value => {
  const trimmed = String(value ?? '').trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\\/g, '\\');
  }
  return trimmed;
};

const edgeKey = e => `${norm(e.from)}->${norm(e.to)}::${norm(e.label)}`;

function stripLineComment(line, marker) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (line.startsWith(marker, i)) return line.slice(0, i);
  }
  return line;
}

export function parseArchifySource(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const kind = data?.diagram_type;
  const spec = ARCHIFY_COLLECTIONS[kind];
  if (!spec) throw new Error(`Unsupported Archify diagram_type: ${kind}`);
  const [nodeKey, edgeKeyName] = spec;
  const nodes = (data[nodeKey] || []).map(n => ({
    id: norm(n.id),
    label: norm(n.label ?? n.name ?? n.id),
    ...(Array.isArray(n.attributes) ? { attributes: n.attributes.map(a => norm(a.name)) } : {}),
  }));
  const edges = (data[edgeKeyName] || []).map(e => ({ from: norm(e.from), to: norm(e.to), label: norm(e.label ?? '') }));
  return { format: 'archify', kind, nodes, edges };
}

export function parseMermaidSource(source) {
  const rawLines = String(source).replace(/\r\n/g, '\n').split('\n');
  const lines = rawLines
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('%%'));
  const header = lines[0] || '';
  const nodes = new Map();
  const edges = [];

  const setNode = (id, label) => {
    const cleanId = norm(id);
    if (!cleanId || cleanId === '[*]') return;
    if (!nodes.has(cleanId) || (label && norm(label) !== cleanId)) {
      nodes.set(cleanId, { id: cleanId, label: norm(label || cleanId) });
    }
  };

  if (/^sequenceDiagram\b/.test(header)) {
    for (const line of lines.slice(1)) {
      const pMatch = line.match(/^(?:participant|actor)\s+([A-Za-z0-9_.-]+)\s+as\s+(.+)$/);
      if (pMatch) {
        setNode(pMatch[1], unquote(pMatch[2]));
        continue;
      }
      if (/^(?:Note|note|activate|deactivate|rect|end|loop|alt|else|opt|par|and|autonumber|title|box)\b/.test(line)) continue;
      const mMatch = line.match(/^([A-Za-z0-9_]+)\s*(?:-->>|->>|-->|->|--\)|-\))\s*([A-Za-z0-9_]+)\s*:\s*(.*)$/);
      if (mMatch) {
        edges.push({ from: norm(mMatch[1]), to: norm(mMatch[2]), label: norm(unquote(mMatch[3])) });
      }
    }
    return { format: 'mermaid', kind: 'sequence', nodes: [...nodes.values()], edges };
  }

  if (/^stateDiagram(?:-v2)?\b/.test(header)) {
    for (const line of lines.slice(1)) {
      if (/^(?:direction|note|end\s+note|classDef|class|style|title)\b/i.test(line)) continue;
      const sAs = line.match(/^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_.-]+)$/);
      if (sAs) {
        setNode(sAs[2], sAs[1]);
        continue;
      }
      const sColon = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.+)$/);
      if (sColon) {
        setNode(sColon[1], unquote(sColon[2]));
        continue;
      }
      const tMatch = line.match(/^(\[\*\]|[A-Za-z0-9_.-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_.-]+)(?:\s*:\s*(.*))?$/);
      if (tMatch) {
        if (tMatch[1] === '[*]' || tMatch[2] === '[*]') continue;
        edges.push({ from: norm(tMatch[1]), to: norm(tMatch[2]), label: norm(unquote(tMatch[3] || '')) });
      }
    }
    return { format: 'mermaid', kind: 'lifecycle', nodes: [...nodes.values()], edges };
  }

  if (/^erDiagram\b/.test(header)) {
    let currentEntity = null;
    for (const line of lines.slice(1)) {
      if (currentEntity) {
        if (line === '}') {
          currentEntity = null;
        } else {
          const parts = line.split(/\s+/).filter(Boolean);
          if (parts.length >= 2) currentEntity.attributes.push(norm(parts[1]));
        }
        continue;
      }
      const entOpen = line.match(/^([A-Za-z0-9_.-]+)\s*\{$/);
      if (entOpen) {
        currentEntity = { id: norm(entOpen[1]), label: norm(entOpen[1]), attributes: [] };
        nodes.set(currentEntity.id, currentEntity);
        continue;
      }
      const relMatch = line.match(/^([A-Za-z0-9_.-]+)\s+[|}o][|}o]--[o|{][o|{]\s+([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
      if (relMatch) {
        setNode(relMatch[1], relMatch[1]);
        setNode(relMatch[2], relMatch[2]);
        edges.push({ from: norm(relMatch[1]), to: norm(relMatch[2]), label: norm(unquote(relMatch[3])) });
        continue;
      }
      const relDots = line.match(/^([A-Za-z0-9_.-]+)\s+[|}o][|}o]\.\.[o|{][o|{]\s+([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
      if (relDots) {
        setNode(relDots[1], relDots[1]);
        setNode(relDots[2], relDots[2]);
        edges.push({ from: norm(relDots[1]), to: norm(relDots[2]), label: norm(unquote(relDots[3])) });
      }
    }
    return { format: 'mermaid', kind: 'erd', nodes: [...nodes.values()], edges };
  }

  if (/^(?:flowchart|graph)\b/.test(header)) {
    for (const line of lines.slice(1)) {
      if (/^(?:subgraph|end|direction|classDef|class|style|linkStyle|click)\b/.test(line)) continue;
      // Edge with pipe label: a -->|label| b, a -.->|label| b, a ==>|label| b
      const pipeEdge = line.match(/^([A-Za-z0-9_.-]+)\s*(?:-->|-\.->|==>)\s*\|([^|]*)\|\s*([A-Za-z0-9_.-]+)$/);
      if (pipeEdge) {
        edges.push({ from: norm(pipeEdge[1]), to: norm(pipeEdge[3]), label: norm(unquote(pipeEdge[2])) });
        continue;
      }
      // Edge without label: a --> b
      const plainEdge = line.match(/^([A-Za-z0-9_.-]+)\s*(?:-->|-\.->|==>)\s*([A-Za-z0-9_.-]+)$/);
      if (plainEdge) {
        edges.push({ from: norm(plainEdge[1]), to: norm(plainEdge[2]), label: '' });
        continue;
      }
      // Node declaration: id["Label"], id("Label"), id{"Label"}, id[("Label")], id[["Label"]]
      const nodeMatch = line.match(/^([A-Za-z0-9_.-]+)\s*(?:\[\(|\[{2}|\(|\[|\{)\s*"?([^"\])}]*?)"?\s*(?:\)\]|\]{2}|\)|\]|\})$/);
      if (nodeMatch) {
        setNode(nodeMatch[1], unquote(nodeMatch[2]));
      }
    }
    return { format: 'mermaid', kind: 'flowchart', nodes: [...nodes.values()], edges };
  }

  throw new Error(`Unsupported Mermaid header: ${header}`);
}

export function parseD2Source(source) {
  const reservedKeys = new Set([
    'direction', 'shape', 'label', 'style', 'constraint', 'tooltip', 'link',
    'width', 'height', 'near', 'grid-rows', 'grid-columns', 'horizontal-gap',
    'vertical-gap', 'classes', 'vars', 'icon', 'fill', 'stroke', 'stroke-dash',
    'font-size', 'font-color', 'border-radius', 'opacity', 'multiple',
  ]);
  const nodes = new Map();
  const edges = [];
  const rawLines = String(source).replace(/\r\n/g, '\n').split('\n');
  let blockDepth = 0;
  let inSequence = false;
  let inSqlTableNode = null;
  let inSqlTableDepth = null;

  for (const raw of rawLines) {
    const line = stripLineComment(raw, '#').trim();
    if (!line) continue;

    if (inSqlTableDepth !== null) {
      const opens = (line.match(/\{/g) || []).length;
      const closes = (line.match(/\}/g) || []).length;
      if (blockDepth === inSqlTableDepth && !line.startsWith('shape:') && line !== '}') {
        const attrMatch = line.match(/^([A-Za-z0-9_]+)\s*:/);
        if (attrMatch) inSqlTableNode.attributes.push(norm(attrMatch[1]));
      }
      blockDepth += opens - closes;
      if (blockDepth < inSqlTableDepth) {
        inSqlTableDepth = null;
        inSqlTableNode = null;
      }
      continue;
    }

    if (line === '}') {
      blockDepth = Math.max(0, blockDepth - 1);
      if (inSequence && blockDepth === 0) inSequence = false;
      continue;
    }

    const seqOpen = line.match(/^shape:\s*sequence_diagram$/);
    if (seqOpen) {
      inSequence = true;
      continue;
    }

    const sqlOpen = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(?:"([^"]*)"|'([^']*)'|([^{]+?))?\s*\{$/);
    if (sqlOpen) {
      const id = norm(sqlOpen[1]);
      const label = norm(sqlOpen[2] ?? sqlOpen[3] ?? sqlOpen[4] ?? id);
      blockDepth += 1;
      if (!reservedKeys.has(id)) {
        // Container-less top-level blocks represent entities (e.g. sql_table) or sequence root.
        if (id !== 'sequence') {
          inSqlTableNode = { id, label, attributes: [] };
          nodes.set(id, inSqlTableNode);
          inSqlTableDepth = blockDepth;
        } else {
          inSequence = true;
        }
      }
      continue;
    }

    const edgeMatch = line.match(/^([A-Za-z0-9_.-]+)\s*->\s*([A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/);
    if (edgeMatch) {
      edges.push({
        from: norm(edgeMatch[1]),
        to: norm(edgeMatch[2]),
        label: norm(unquote(edgeMatch[3] || '')),
      });
      continue;
    }

    const nodeMatch = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.+)$/);
    if (nodeMatch) {
      const id = norm(nodeMatch[1]);
      if (reservedKeys.has(id) || id.includes('.')) continue;
      nodes.set(id, { id, label: norm(unquote(nodeMatch[2])) });
    }
  }

  return { format: 'd2', nodes: [...nodes.values()], edges };
}

function parseDotAttrs(attrStr) {
  const attrs = {};
  if (!attrStr) return attrs;
  const re = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*("(?:\\.|[^"\\])*"|[^\s,\]]+)/g;
  let match;
  while ((match = re.exec(attrStr)) !== null) {
    attrs[match[1]] = unquote(match[2]);
  }
  return attrs;
}

export function parseGraphvizSource(source) {
  const cleaned = String(source)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map(l => stripLineComment(l, '//').trim())
    .filter(Boolean);
  const nodes = new Map();
  const edges = [];

  for (const line of cleaned) {
    if (/^(?:strict\s+)?(?:di)?graph\b/i.test(line)) continue;
    if (/^subgraph\b/i.test(line)) continue;
    if (line === '{' || line === '}') continue;
    if (/^(?:graph|node|edge)\s*\[/i.test(line)) continue;
    if (/^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line)) continue;

    const edgeMatch = line.match(/^([A-Za-z0-9_]+)\s*->\s*([A-Za-z0-9_]+)(?:\s*\[([^\]]*)\])?\s*;?$/);
    if (edgeMatch) {
      const attrs = parseDotAttrs(edgeMatch[3]);
      let label = norm(attrs.label || '');
      let order = null;
      const orderMatch = label.match(/^(\d+)\.\s+(.*)$/);
      if (orderMatch) {
        order = Number(orderMatch[1]) - 1;
        label = norm(orderMatch[2]);
      }
      label = label.replace(/\s*\(1:N\)$/, '');
      edges.push({
        from: norm(edgeMatch[1]),
        to: norm(edgeMatch[2]),
        label,
        ...(order !== null ? { order } : {}),
      });
      continue;
    }

    const nodeMatch = line.match(/^([A-Za-z0-9_]+)\s*\[([^\]]*)\]\s*;?$/);
    if (nodeMatch) {
      const id = norm(nodeMatch[1]);
      const attrs = parseDotAttrs(nodeMatch[2]);
      const rawLabel = attrs.label || id;
      if (attrs.shape === 'record' || /^\{[^|]+\|/.test(rawLabel)) {
        const inner = rawLabel.replace(/^\{|\}$/g, '');
        const [head, body = ''] = inner.split('|');
        const fields = body.split(/\\l|\\n|\\r/).map(s => s.trim()).filter(Boolean);
        const attributes = fields.map(f => norm(f.split(/\s*[:\s]/)[0]));
        nodes.set(id, { id, label: norm(head), attributes });
      } else {
        nodes.set(id, { id, label: norm(rawLabel) });
      }
    }
  }

  return { format: 'graphviz', nodes: [...nodes.values()], edges };
}

export function parsePlantUmlSource(source) {
  const rawLines = String(source).replace(/\r\n/g, '\n').split('\n');
  const nodes = new Map();
  const edges = [];
  let currentEntity = null;

  const setNode = (id, label) => {
    const cleanId = norm(id);
    if (!cleanId || cleanId === '[*]') return;
    nodes.set(cleanId, { id: cleanId, label: norm(label || cleanId) });
  };

  for (const raw of rawLines) {
    const line = raw.trim();
    if (!line || line.startsWith("'")) continue;
    if (currentEntity) {
      if (line === '}') {
        currentEntity = null;
      } else {
        const cleaned = line.replace(/^\*\s*/, '');
        const attrName = cleaned.split(/\s*:/)[0].trim();
        if (attrName) currentEntity.attributes.push(norm(attrName));
      }
      continue;
    }
    if (line.startsWith('@') || /^title\b|^skinparam\b|^hide\b|^left to right\b|^top to bottom\b|^autonumber\b|^package\b|^note\b|^end\s+note\b/i.test(line)) {
      continue;
    }
    if (line === '}') continue;

    const declWithBlock = line.match(/^(?:entity|class)\s+"([^"]+)"\s+as\s+([A-Za-z0-9_.-]+)\s*\{$/);
    if (declWithBlock) {
      currentEntity = { id: norm(declWithBlock[2]), label: norm(declWithBlock[1]), attributes: [] };
      nodes.set(currentEntity.id, currentEntity);
      continue;
    }

    const decl = line.match(/^(?:rectangle|component|database|queue|cloud|actor|participant|state|entity|class|node|agent|card)\s+"([^"]+)"\s+as\s+([A-Za-z0-9_.-]+)(?:\s+#\w+)?$/);
    if (decl) {
      setNode(decl[2], decl[1]);
      continue;
    }

    const relErd = line.match(/^([A-Za-z0-9_.-]+)\s+[|}o][|}o](?:--|\.\.)[o|{][o|{]\s+([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (relErd) {
      edges.push({ from: norm(relErd[1]), to: norm(relErd[2]), label: norm(unquote(relErd[3])) });
      continue;
    }

    const arrow = line.match(/^(\[\*\]|[A-Za-z0-9_.-]+)\s*(?:-->>|->>|-->|->|\.\.>|-\[#[A-Za-z0-9]+\]->)\s*(\[\*\]|[A-Za-z0-9_.-]+)(?:\s*:\s*(.*))?$/);
    if (arrow) {
      if (arrow[1] === '[*]' || arrow[2] === '[*]') continue;
      edges.push({ from: norm(arrow[1]), to: norm(arrow[2]), label: norm(unquote(arrow[3] || '')) });
    }
  }

  return { format: 'plantuml', nodes: [...nodes.values()], edges };
}

const PARSERS = {
  archify: parseArchifySource,
  mermaid: parseMermaidSource,
  d2: parseD2Source,
  graphviz: parseGraphvizSource,
  plantuml: parsePlantUmlSource,
};

function compareMultiset(expectedList, actualList) {
  const counts = new Map();
  for (const item of expectedList) counts.set(item, (counts.get(item) || 0) + 1);
  const extra = [];
  for (const item of actualList) {
    const remaining = counts.get(item) || 0;
    if (remaining > 0) counts.set(item, remaining - 1);
    else extra.push(item);
  }
  const missing = [];
  for (const [item, count] of counts.entries()) {
    for (let i = 0; i < count; i += 1) missing.push(item);
  }
  return { missing, extra };
}

export function compareAgainstManifest(manifest, parsed) {
  const expectedNodes = (manifest.nodes || []).map(n => `${norm(n.id)}::${norm(n.label)}`);
  const actualNodes = (parsed.nodes || []).map(n => `${norm(n.id)}::${norm(n.label)}`);
  const expectedEdges = (manifest.edges || []).map(edgeKey);
  const actualEdges = (parsed.edges || []).map(edgeKey);

  const nodeDiff = compareMultiset(expectedNodes, actualNodes);
  const edgeDiff = compareMultiset(expectedEdges, actualEdges);

  // Verify entity attributes when manifest declares them (e.g. ERD tasks).
  const missingAttributes = [];
  const extraAttributes = [];
  const actualById = new Map((parsed.nodes || []).map(n => [norm(n.id), n]));
  for (const expectedNode of manifest.nodes || []) {
    if (!Array.isArray(expectedNode.attributes)) continue;
    const actualNode = actualById.get(norm(expectedNode.id));
    const attrDiff = compareMultiset(expectedNode.attributes.map(norm), (actualNode?.attributes || []).map(norm));
    for (const m of attrDiff.missing) missingAttributes.push(`${expectedNode.id}.${m}`);
    for (const x of attrDiff.extra) extraAttributes.push(`${expectedNode.id}.${x}`);
  }

  // Verify message sequence order for sequence tasks.
  let sequenceOrderOk = true;
  if (manifest.diagramFamily === 'sequence') {
    if (parsed.format === 'graphviz') {
      const orders = parsed.edges.map(e => e.order);
      const allInteger = orders.every(Number.isInteger);
      const uniqueOrders = new Set(orders);
      const contiguous = allInteger
        && uniqueOrders.size === parsed.edges.length
        && orders.every(o => o >= 0 && o < parsed.edges.length);
      if (!contiguous) {
        sequenceOrderOk = false;
      } else {
        const orderedKeys = [...parsed.edges].sort((a, b) => a.order - b.order).map(edgeKey);
        sequenceOrderOk = expectedEdges.length === orderedKeys.length
          && expectedEdges.every((k, idx) => k === orderedKeys[idx]);
      }
    } else {
      const orderedKeys = parsed.edges.map(edgeKey);
      sequenceOrderOk = expectedEdges.length === orderedKeys.length
        && expectedEdges.every((k, idx) => k === orderedKeys[idx]);
    }
  }

  const workloadParity = parsed.format === 'graphviz' && manifest.diagramFamily === 'sequence'
    ? 'topology-ordered-edges-no-lifelines'
    : 'full';

  const ok = !nodeDiff.missing.length
    && !nodeDiff.extra.length
    && !edgeDiff.missing.length
    && !edgeDiff.extra.length
    && !missingAttributes.length
    && !extraAttributes.length
    && sequenceOrderOk;
  return {
    ok,
    format: parsed.format,
    workloadParity,
    sequenceOrderOk,
    expectedNodeCount: expectedNodes.length,
    actualNodeCount: actualNodes.length,
    expectedEdgeCount: expectedEdges.length,
    actualEdgeCount: actualEdges.length,
    missingNodes: nodeDiff.missing,
    extraNodes: nodeDiff.extra,
    missingEdges: edgeDiff.missing,
    extraEdges: edgeDiff.extra,
    missingAttributes,
    extraAttributes,
  };
}

export function verifyTaskEquivalence(taskDir) {
  const manifestPath = path.join(taskDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const results = {};
  let allOk = true;
  for (const [tool, file] of Object.entries(TOOL_FILES)) {
    const filePath = path.join(taskDir, file);
    if (!fs.existsSync(filePath)) {
      results[tool] = { ok: false, format: tool, error: `Missing file: ${file}` };
      allOk = false;
      continue;
    }
    try {
      const source = fs.readFileSync(filePath, 'utf8');
      const parsed = PARSERS[tool](source);
      const comparison = compareAgainstManifest(manifest, parsed);
      results[tool] = comparison;
      if (!comparison.ok) allOk = false;
    } catch (error) {
      results[tool] = { ok: false, format: tool, error: error.message };
      allOk = false;
    }
  }
  return { id: manifest.id, ok: allOk, manifest, results };
}
