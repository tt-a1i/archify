import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { canInlineStage, checkerPath } from '../renderers/shared/artifact-stages.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { validateSchema } from '../renderers/shared/validator.mjs';
import { malformedTextDiagnostics } from '../renderers/shared/engineering-profiles.mjs';
import { textUnits } from '../renderers/shared/utils.mjs';
import { CARD_TEXT_INSET, minimumNodeTextWidth } from '../renderers/shared/text-fit.mjs';
import { recordDiagnostic, throwDiagnosticError, withIsolatedDiagnosticRecording } from '../renderers/shared/diagnostics.mjs';
import { createOwnedTempDirectory } from '../renderers/shared/owned-temp-directory.mjs';
import { jointEditList } from '../renderers/shared/repair-text.mjs';
import { parseInline } from './inline.mjs';
import { resolveLocale } from '../renderers/shared/i18n.mjs';

const runFile = promisify(execFile);
const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Only shorthand-generated specs may try automatic alternatives. Explicit JSON
// and serialized specs keep their authored geometry. Entries expire with the spec.
const automaticLayouts = new WeakMap();
const shorthandLocations = new WeakMap();
const TYPES = new Set(['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'class', 'tree', 'timeline', 'waterfall']);
const MAX_SPEC_BYTES = 4 * 1024 * 1024;
const MAX_FIRST_PARALLEL_SPEC_BYTES = 1024 * 1024;
const MAX_PARALLEL_SPEC_BYTES = 2 * 1024 * 1024;
const MAX_DIAGRAM_BYTES = 32 * 1024 * 1024;
const ID = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const ROLES = new Set(['frontend', 'backend', 'database', 'cloud', 'security', 'messagebus', 'external']);
const GROUP_LENS = {
  en: { 'viewer.lens.title': 'Compare groups', 'viewer.lens.instruction': 'Choose a group to highlight.' },
  'zh-CN': { 'viewer.lens.title': '比较分组', 'viewer.lens.instruction': '选择一个分组以高亮对应元素。' },
  'zh-TW': { 'viewer.lens.title': '比較分組', 'viewer.lens.instruction': '選擇一個分組以反白對應元素。' },
  es: { 'viewer.lens.title': 'Comparar grupos', 'viewer.lens.instruction': 'Elige un grupo para resaltarlo.' },
  ko: { 'viewer.lens.title': '그룹 비교', 'viewer.lens.instruction': '강조할 그룹을 선택하세요.' },
  ar: { 'viewer.lens.title': 'مقارنة المجموعات', 'viewer.lens.instruction': 'اختر مجموعةً لتمييز عناصرها.' },
  ru: { 'viewer.lens.title': 'Сравнить группы', 'viewer.lens.instruction': 'Выберите группу для подсветки.' },
  th: { 'viewer.lens.title': 'เปรียบเทียบกลุ่ม', 'viewer.lens.instruction': 'เลือกกลุ่มเพื่อเน้นองค์ประกอบ' },
  ja: { 'viewer.lens.title': 'グループを比較', 'viewer.lens.instruction': 'ハイライトするグループを選択してください。' },
  'pt-BR': { 'viewer.lens.title': 'Comparar grupos', 'viewer.lens.instruction': 'Escolha um grupo para destacar.' },
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const freezeBytes = bytes => ({ sha256: hash(bytes), bytes: bytes.length, contentBase64: bytes.toString('base64') });

function sourceLocation(map, pointer) {
  let lookup = pointer, location;
  while (lookup && !location) {
    location = map instanceof Map ? map.get(lookup) : map?.[lookup];
    lookup = lookup.slice(0, lookup.lastIndexOf('/'));
  }
  return location || {};
}

function subject(context, pointer, extra = {}) {
  if (context.frozenPanel) return { component: 'diagram', panelId: context.frozenPanel, input: context.sourcePath, path: pointer };
  const location = sourceLocation(context.sourceMap, pointer);
  return { component: 'diagram', line: location.line || context.line || 1, path: pointer,
    ...(location.column ? { column: location.column } : {}), ...(context.sourcePath ? { input: context.sourcePath } : {}),
    ...(context.panelId ? { panelId: context.panelId } : {}), ...extra };
}

function diagramInputContext(context, origin) {
  if (!origin) return context;
  const assembledLine = sourceLocation(context.sourceMap, context.pointer).line;
  const authoredLine = sourceLocation(origin.sourceMap, origin.pointer).line;
  return { ...context, ...origin,
    ...(origin.pointer !== context.pointer ? { assembledPointer: context.pointer } : {}),
    sourceMap: origin.sourceMap, lineOffset: assembledLine && authoredLine ? authoredLine - assembledLine : 0 };
}

function fail(context, reason, message, example, fixes = [], cause) {
  throwDiagnosticError(message, [{ code: `explainer/${reason}`, severity: 'error', message,
    subject: subject(context, context.pointer || '/', context.subject),
    evidence: { reason, example: example || 'Use a native diagram spec with matching diagram_type.',
      ...(context.assembledPointer ? { assembledPath: context.assembledPointer } : {}), ...(cause ? { native: cause } : {}) },
    supportedFixes: fixes.length ? fixes : [`Use this form: ${example || 'native JSON'}`] }]);
}

function safeId(value, context) {
  if (!ID.test(value || '')) fail(context, 'diagram-id', 'Diagram identities must use the native identifier syntax.', 'api | API | backend');
  return value;
}

function inferredId(label) {
  const slug = label.normalize('NFKC').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return ID.test(slug) ? slug : `actor-${hash(label).slice(0, 12)}`;
}

function rowParts(text) {
  let value = text.trim();
  if (value.startsWith('|') && value.endsWith('|')) value = value.slice(1, -1);
  return value.split('|').map(part => part.trim());
}

function duplicateCheck(items, context, kind) {
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.id)) fail(context, 'diagram-id-duplicate', `Duplicate ${kind} identity ${item.id}.`, 'Use a unique id for every declaration.');
    seen.add(item.id);
  }
}

// Estimated native workflow canvas width for a column assignment: the widest node per column plus the
// column gaps, which widen for edge labels. Measured within about 10% of real canvases. The native gate
// projects 8px edge labels onto a 930px reader, so 1240px is the hard limit; this keeps a margin.
const READABLE_WORKFLOW_WIDTH = 1100;
function workflowWidth(nodes, edges) {
  const columns = Math.max(...nodes.map(node => node.col)) + 1;
  const widest = Array(columns).fill(92), gaps = Array(Math.max(0, columns - 1)).fill(34);
  const colOf = new Map(nodes.map(node => [node.id, node.col]));
  for (const node of nodes) widest[node.col] = Math.max(widest[node.col], node.width || 0);
  for (const edge of edges) {
    const col = colOf.get(edge.from);
    if (colOf.get(edge.to) === col + 1) gaps[col] = Math.max(gaps[col], (edge.label ? textUnits(edge.label) * 5.4 : 0) + 16);
  }
  return widest.reduce((sum, width) => sum + width, 0) + gaps.reduce((sum, gap) => sum + gap, 0) + 80;
}

// Placement supplies native grid/lane hints only. Native renderers own sizing,
// ports, routes, labels, and all quality validation.
function rankedPlacements(nodes, edges, maxColumns = Infinity) {
  const ids = new Set(nodes.map(node => node.id));
  const outgoing = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) if (ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to) outgoing.get(edge.from).push(edge);
  // Only the placement graph omits DFS back edges. The native spec keeps every
  // authored relationship, including returns, parallel edges and self loops.
  const forward = new Map(nodes.map(node => [node.id, []]));
  const state = new Map();
  let feedback = false;
  for (const node of nodes) {
    if (state.has(node.id)) continue;
    const stack = [{ id: node.id, next: 0 }];
    state.set(node.id, 1);
    while (stack.length) {
      const frame = stack.at(-1), edge = outgoing.get(frame.id)[frame.next++];
      if (!edge) { state.set(frame.id, 2); stack.pop(); continue; }
      if (state.get(edge.to) === 1) { feedback = true; continue; }
      forward.get(frame.id).push(edge);
      if (!state.has(edge.to)) { state.set(edge.to, 1); stack.push({ id: edge.to, next: 0 }); }
    }
  }
  let proposed;
  // Keep the original assignment as the stable source model and fallback.
  for (const links of [forward, outgoing]) {
    const incoming = new Map(nodes.map(node => [node.id, 0]));
    for (const edges of links.values()) for (const edge of edges) incoming.set(edge.to, incoming.get(edge.to) + 1);
    const rank = new Map();
    const queue = nodes.filter(node => incoming.get(node.id) === 0).map(node => node.id);
    const visit = id => {
      if (!rank.has(id)) rank.set(id, 0);
      for (const edge of links.get(id)) {
        incoming.set(edge.to, incoming.get(edge.to) - 1);
        rank.set(edge.to, Math.max(rank.get(edge.to) || 0, rank.get(id) + 1));
        if (incoming.get(edge.to) === 0) queue.push(edge.to);
      }
    };
    for (let cursor = 0; cursor < queue.length; cursor++) visit(queue[cursor]);
    const columns = nodes.map(node => incoming.get(node.id) === 0 ? rank.get(node.id) : 0);
    if (links === forward && columns.some(col => col >= maxColumns)) continue;
    const nextRow = new Map();
    const placed = nodes.map((node, index) => {
      const col = columns[index];
      const row = nextRow.get(col) || 0;
      nextRow.set(col, row + 1);
      return { ...node, row, col };
    });
    if (links === forward && feedback) { proposed = placed; continue; }
    return { legacy: placed, proposed };
  }
}

/** Compile a small author shorthand into an existing native Archify model. */
export function compileExplainerDiagram(diagramType, rows, {
  title, id, line, sourcePath, pointer = '/', panelId, quality = 'showcase', locale = 'zh-CN',
} = {}) {
  const directiveLine = line ?? 1;
  const relative = line === undefined && Array.isArray(rows) && !rows.some(row => Number.isInteger(row?.line));
  const context = { line: directiveLine, pointer, sourcePath, panelId, id, diagramType,
    shorthand: { rowMap: {}, directiveLine, relative }, subject: { diagram: id, diagramType } };
  const { rowMap } = context.shorthand;
  if (!TYPES.has(diagramType)) fail(context, 'diagram-type', 'Unknown native diagram type.', 'sequence');
  if (!Array.isArray(rows) || !rows.length) fail(context, 'diagram-rows', 'A shorthand diagram needs at least one row.', 'Client | API | 请求记录');
  const entries = rows.map((row, index) => {
    const ctx = { ...context, line: Number.isInteger(row?.line) ? row.line : directiveLine + index };
    const cells = Array.isArray(row) ? row : row?.cells;
    if (cells !== undefined) {
      if (!Array.isArray(cells) || !cells.length || cells.some(cell => typeof cell !== 'string')) fail(ctx, 'diagram-row', 'Each diagram row needs text cells.', 'Client | API | 请求记录');
      return { parts: cells.map(cell => cell.trim()), context: ctx };
    }
    const text = typeof row === 'string' ? row : row?.text;
    if (typeof text !== 'string' || !text.trim()) fail(ctx, 'diagram-row', 'Each diagram row needs text.', 'Client | API | 请求记录');
    return { parts: rowParts(text), context: ctx };
  });
  const spec = { schema_version: diagramType === 'workflow' ? 2 : 1, diagram_type: diagramType,
    meta: { title: title || id || diagramType, output: `${id && ID.test(id) ? id : 'diagram'}.html`, quality_profile: quality } };
  const expect = (entry, min, max, example) => {
    if (entry.parts.length < min || entry.parts.length > max || entry.parts.slice(0, min).some(part => !part)) {
      fail(entry.context, 'diagram-row', `Expected ${min === max ? min : `${min}–${max}`} pipe-separated fields.`, example);
    }
  };
  const edgeCounts = new Map();
  const edgeId = (from, to) => {
    const base = `${from}-to-${to}`;
    const count = (edgeCounts.get(base) || 0) + 1;
    edgeCounts.set(base, count);
    return `${base}-${count}`;
  };
  const collectRoles = (list, hasLegend) => {
    const roles = new Map(), body = [];
    for (const entry of list) {
      if (!entry.parts[0].startsWith('role ') || entry.parts[0].includes('>')) { body.push(entry); continue; }
      expect(entry, 2, 2, 'role frontend | Draft state');
      const role = safeId(entry.parts[0].slice(5).trim(), entry.context), label = entry.parts[1];
      if (!ROLES.has(role)) fail(entry.context, 'diagram-role', `Unknown node role "${role}".`, 'role frontend | Draft state');
      if (label.length > 80) fail(entry.context, 'diagram-role', 'Role label must be 80 characters or fewer.', 'role frontend | Draft state');
      if (/[{}]/.test(label)) fail(entry.context, 'diagram-role', 'Role label cannot contain "{" or "}" interpolation braces.', 'role frontend | State (id)');
      if (roles.has(role)) fail(entry.context, 'diagram-role-duplicate', `Duplicate role "${role}".`, 'role frontend | Draft state');
      roles.set(role, label);
      (spec.meta.translations ||= {})[`viewer.kind.${role}`] = label;
      if (hasLegend) ((spec.meta.legend ||= {}).entries ||= {})[role] = { label };
    }
    return { roles, body };
  };
  if (diagramType === 'sequence') {
    const { body } = collectRoles(entries, false);
    spec.participants = [];
    spec.messages = [];
    const aliases = new Map();
    const byId = new Map();
    for (const entry of body.filter(entry => entry.parts[0].startsWith('actor '))) {
      expect(entry, 2, 3, 'actor api | API | backend');
      const actor = { id: safeId(entry.parts[0].slice(6).trim(), entry.context), label: entry.parts[1], type: entry.parts[2] || 'backend' };
      rowMap[`/participants/${spec.participants.length}`] = entry.context.line;
      spec.participants.push(actor); byId.set(actor.id, actor); aliases.set(actor.label, actor.id); aliases.set(actor.id, actor.id);
    }
    const actorId = (label, ctx) => {
      if (aliases.has(label)) return aliases.get(label);
      const actor = { id: inferredId(label), label, type: 'external' };
      if (byId.has(actor.id)) fail(ctx, 'diagram-actor-collision', 'Actor labels resolve to the same id; declare explicit actor identities.', 'actor client | Client | frontend');
      spec.participants.push(actor); byId.set(actor.id, actor); aliases.set(label, actor.id);
      return actor.id;
    };
    // "phase | label" rows open a labelled band over the messages that follow, up to the next phase.
    const phases = [];
    for (const entry of body.filter(entry => !entry.parts[0].startsWith('actor '))) {
      if (entry.parts[0] === 'phase') { expect(entry, 2, 2, 'phase | TCP handshake'); phases.push({ label: entry.parts[1], first: spec.messages.length, context: entry.context }); continue; }
      expect(entry, 3, 4, 'Client | API | 请求记录 | return');
      const [fromLabel, toLabel, label, variant] = entry.parts;
      const from = actorId(fromLabel, entry.context), to = actorId(toLabel, entry.context);
      rowMap[`/messages/${spec.messages.length}`] = entry.context.line;
      spec.messages.push({ id: edgeId(from, to), from, to, label, y: 160 + spec.messages.length * 48, ...(variant ? { variant } : {}) });
    }
    phases.forEach((phase, index) => {
      const last = (phases[index + 1]?.first ?? spec.messages.length) - 1;
      if (last < phase.first) fail(phase.context, 'diagram-row', 'A phase needs at least one message after it.', 'phase | TCP handshake\n| browser | server | SYN |');
      rowMap[`/segments/${index}`] = phase.context.line;
      (spec.segments ||= []).push({ from: spec.messages[phase.first].y - 22, to: spec.messages[last].y + 16, label: phase.label });
    });
    duplicateCheck(spec.participants, context, 'actor');
    if (!spec.messages.length) fail(context, 'diagram-rows', 'Sequence shorthand needs a message.', 'client | api | 请求记录');
  } else if (diagramType === 'architecture' || diagramType === 'workflow') {
    const { roles, body } = collectRoles(entries, true);
    const nodes = [], edges = [], lanes = new Map(), nodeLanes = new Map();
    for (const entry of body) {
      const route = entry.parts[0].match(/^([a-zA-Z][a-zA-Z0-9_-]*)\s*>\s*([a-zA-Z][a-zA-Z0-9_-]*)$/);
      if (diagramType === 'workflow' && entry.parts[0].startsWith('lane ')) {
        expect(entry, 2, 2, 'lane locate | Locate the cause');
        const laneId = safeId(entry.parts[0].slice(5).trim(), entry.context);
        if (lanes.has(laneId)) fail(entry.context, 'diagram-id-duplicate', 'Workflow lane ids must be unique.', 'lane locate | Locate the cause');
        lanes.set(laneId, { id: laneId, label: entry.parts[1] });
      } else if (route) {
        if (entry.parts.length > 3) fail(entry.context, 'diagram-row', 'An edge supports a label and optional native variant.', 'api > redis | 查询 | dashed');
        rowMap[`/${diagramType === 'architecture' ? 'connections' : 'edges'}/${edges.length}`] = entry.context.line;
        edges.push({ id: edgeId(route[1], route[2]), from: route[1], to: route[2], ...(entry.parts[1] ? { label: entry.parts[1] } : {}), ...(entry.parts[2] ? { variant: entry.parts[2] } : {}) });
      } else {
        if (diagramType === 'workflow') expect(entry, 2, 4, 'trace | Compare slow traces | backend | locate');
        else expect(entry, 2, 3, 'api | API | backend');
        rowMap[`/${diagramType === 'architecture' ? 'components' : 'nodes'}/${nodes.length}`] = entry.context.line;
        const node = { id: safeId(entry.parts[0], entry.context), label: entry.parts[1], type: entry.parts[2] || 'backend' };
        // Reserve the same leading column as the native workflow card.
        const labelWidth = Math.ceil(Math.max(textUnits(node.label) * 6.8 + 12, minimumNodeTextWidth(node.label, 11) + CARD_TEXT_INSET));
        if (diagramType === 'workflow' && labelWidth > 92) node.width = labelWidth;
        // A question is a decision point: the native decision mark tells it apart from a step.
        if (diagramType === 'workflow' && /[?？]$/u.test(node.label)) node.icon = 'decision';
        else if (roles.has(node.type)) node.icon = 'none';
        if (entry.parts[3]) nodeLanes.set(node.id, { lane: safeId(entry.parts[3], entry.context), context: entry.context });
        nodes.push(node);
      }
    }
    duplicateCheck(nodes, context, 'node');
    if (!nodes.length) fail(context, 'diagram-rows', 'Shorthand diagram needs at least one node.', 'api | API | backend');
    const fitWidth = node => Math.ceil(textUnits(node.label) * 6.6 + 16);
    const architectureLayout = diagramType === 'architecture'
      ? { mode: 'grid', cols: 12, cellW: Math.max(176, ...nodes.map(fitWidth)), cellH: 76, gapX: 100, gapY: 110 } : null;
    const incoming = new Map(nodes.map(node => [node.id, []]));
    for (const edge of edges) incoming.get(edge.to)?.push(edge.from);
    const architectureModel = placed => {
      const cols = Math.max(1, ...placed.map(node => node.col + 1));
      if (cols > 12) fail(context, 'diagram-shorthand-limit', 'This architecture needs more than twelve native grid columns.', 'Use native JSON with explicit component positions.');
      // Order each column by where its upstream nodes sit, then centre it against the tallest column,
      // so a hub sits between the nodes it connects instead of on the first row.
      const height = Math.max(...Array.from({ length: cols }, (_, col) => placed.filter(node => node.col === col).length));
      const rowOf = new Map();
      for (let col = 0; col < cols; col++) {
        const column = placed.filter(node => node.col === col);
        const upstream = new Map(column.map(node => {
          const rows = incoming.get(node.id).filter(id => rowOf.has(id)).map(id => rowOf.get(id));
          return [node.id, rows.length ? rows.reduce((sum, row) => sum + row, 0) / rows.length : node.row];
        }));
        column.sort((a, b) => upstream.get(a.id) - upstream.get(b.id) || a.row - b.row)
          .forEach((node, i) => rowOf.set(node.id, Math.floor((height - column.length) / 2) + i));
      }
      return { layout: { ...architectureLayout, cols },
        components: placed.map(node => ({ ...node, row: rowOf.get(node.id), ...(fitWidth(node) > 120 ? { size: [fitWidth(node), 60] } : {}) })), connections: edges };
    };
    const workflowModel = placed => {
      const model = {};
      if (lanes.size) {
        for (const [id, { lane, context: ctx }] of nodeLanes) if (!lanes.has(lane)) fail(ctx, 'diagram-lane', `Node ${id} names an undeclared lane.`, 'lane locate | Locate the cause');
        const first = lanes.keys().next().value;
        const order = [...lanes.keys()];
        const ranked = [...placed].sort((a, b) => a.col - b.col || a.row - b.row).map(({ row, col, ...node }) => ({ ...node, lane: nodeLanes.get(node.id)?.lane || first }));
        // Prefer, in order: one row with phase labels above it; phase rows that step down so each hand-off
        // edge drops straight; phase rows that each restart at the left. Take the first that stays within
        // the readable width, since a wider canvas shrinks its edge labels below the native text floor.
        const row = [...ranked].sort((a, b) => order.indexOf(a.lane) - order.indexOf(b.lane));
        const used = [...lanes.values()].filter(lane => ranked.some(node => node.lane === lane.id));
        const sizes = used.map(lane => ranked.filter(node => node.lane === lane.id).length);
        const wrapped = stair => {
          const starts = sizes.map((_, i) => stair ? sizes.slice(0, i).reduce((sum, size) => sum + size - 1, 0) : 0);
          const nextCol = new Map(used.map((lane, i) => [lane.id, starts[i]]));
          return ranked.map(node => { const col = nextCol.get(node.lane); nextCol.set(node.lane, col + 1); return { ...node, col }; });
        };
        const single = row.map(({ lane, ...node }, col) => ({ ...node, lane: 'flow', col }));
        // Grouping by phase keeps the flow order only when each phase is one stretch of the flow.
        const inOrder = ranked.every((node, i) => i === 0 || order.indexOf(node.lane) >= order.indexOf(ranked[i - 1].lane));
        const candidates = [
          ...(inOrder && ranked.length <= 6 && placed.every(node => node.row === 0) ? [{ nodes: single, single: true }] : []),
          ...(inOrder && sizes.reduce((sum, size) => sum + size, 0) - (sizes.length - 1) <= 6 ? [{ nodes: wrapped(true) }] : []),
          { nodes: wrapped(false) },
        ];
        const chosen = candidates.find(candidate => workflowWidth(candidate.nodes, edges) <= READABLE_WORKFLOW_WIDTH) || candidates.at(-1);
        model.nodes = chosen.nodes;
        if (chosen.single) {
          model.lanes = [{ id: 'flow', label: spec.meta.title }];
          model.phases = order.map(id => ({ id, label: lanes.get(id).label, cols: row.flatMap((node, col) => node.lane === id ? [col] : []) })).filter(phase => phase.cols.length).map(({ cols, ...phase }) => ({ ...phase, fromCol: cols[0], toCol: cols.at(-1) }));
        } else model.lanes = used;
        if (model.nodes.some(node => node.col > 5)) fail(context, 'diagram-shorthand-limit', 'A workflow lane holds at most six nodes.', 'Split the process into another lane.');
        model.edges = edges;
      } else {
        // A process too wide for one readable row wraps by columns into stacked bands, keeping each
        // band's branch rows, and steps each band down under the end of the previous one where six
        // columns allow, the same way declared phases do.
        const fits = laid => laid.every(node => node.col <= 5) && workflowWidth(laid, edges) <= READABLE_WORKFLOW_WIDTH;
        let wrapped;
        if (!fits(placed)) {
          const branchRows = Math.max(...placed.map(node => node.row)) + 1;
          for (let size = 5; size >= 2 && !wrapped; size--) {
            for (const stair of [true, false]) {
              const laid = placed.map(node => { const band = Math.floor(node.col / size); return { ...node, row: band * branchRows + node.row, col: (stair ? band * (size - 1) : 0) + node.col - band * size }; });
              const used = [...new Set(laid.map(node => node.row))].sort((a, b) => a - b);
              const compact = laid.map(node => ({ ...node, row: used.indexOf(node.row) }));
              if (fits(compact)) { wrapped = compact; break; }
            }
          }
        }
        const rows = wrapped || placed;
        if (rows.some(node => node.col > 5)) fail(context, 'diagram-shorthand-limit', 'Native workflow columns are limited to 0–5.', 'Declare phase lanes with "lane <id> | label" rows and assign nodes to them.');
        model.lanes = Array.from({ length: Math.max(1, ...rows.map(node => node.row + 1)) }, (_, row) => ({ id: `lane-${row}`, label: wrapped ? `${spec.meta.title} · ${row + 1}` : row ? `${locale.startsWith('zh') ? '分支' : 'Branch'} ${row}` : spec.meta.title }));
        model.nodes = rows.map(({ row, ...node }) => ({ ...node, lane: `lane-${row}` }));
        model.edges = edges;
      }
      return model;
    };
    const placements = rankedPlacements(nodes, edges, diagramType === 'architecture' ? 12 : Infinity);
    const model = architectureLayout ? architectureModel : workflowModel;
    Object.assign(spec, model(placements.legacy));
    const workflowLines = new Map(nodes.map((node, index) => [node.id, rowMap[`/nodes/${index}`]]));
    const workflowRowMap = modelNodes => ({ ...rowMap,
      ...Object.fromEntries(modelNodes.map(({ id }, index) => [`/nodes/${index}`, workflowLines.get(id)])) });
    if (diagramType === 'workflow') Object.assign(rowMap, workflowRowMap(spec.nodes));
    if (placements.proposed) {
      try {
        const alternative = withIsolatedDiagnosticRecording(() => ({ ...spec, ...model(placements.proposed) }));
        const alternativeRows = diagramType === 'workflow' ? workflowRowMap(alternative.nodes) : rowMap;
        shorthandLocations.set(alternative, { ...context.shorthand, rowMap: alternativeRows, source: JSON.stringify(alternative) });
        automaticLayouts.set(spec, { source: JSON.stringify(spec), spec: alternative });
      } catch (error) {
        if (!error.archifyDiagnostics?.length || !error.archifyDiagnostics.every(entry => entry.code === 'explainer/diagram-shorthand-limit')) throw error;
      }
    }
  } else if (diagramType === 'tree') {
    spec.nodes = entries.map((entry, index) => {
      expect(entry, 2, 3, 'api | API 服务 | root');
      rowMap[`/nodes/${index}`] = entry.context.line;
      const [nodeId, label, parent] = entry.parts;
      return { id: safeId(nodeId, entry.context), label, ...(parent && parent !== '-' ? { parent: safeId(parent, entry.context) } : {}) };
    });
    duplicateCheck(spec.nodes, context, 'node');
  } else if (diagramType === 'timeline') {
    spec.meta.evidence = 'illustrative';
    const lanes = new Map(); spec.events = [];
    for (const entry of entries) {
      if (entry.parts[0].startsWith('lane ')) {
        expect(entry, 2, 2, 'lane release | 发布');
        const laneId = safeId(entry.parts[0].slice(5).trim(), entry.context);
        if (lanes.has(laneId)) fail(entry.context, 'diagram-id-duplicate', 'Timeline lane ids must be unique.', 'lane release | 发布');
        lanes.set(laneId, { id: laneId, label: entry.parts[1] });
      }
    }
    for (const entry of entries.filter(entry => !entry.parts[0].startsWith('lane '))) {
      expect(entry, 3, 5, 'deploy | 2026-10-01T10:00:00+08:00 | 发布 v2 | release | change');
      const [eventId, at, eventTitle, authoredLane, kind] = entry.parts;
      const lane = authoredLane || 'events'; safeId(lane, entry.context);
      if (!lanes.has(lane)) lanes.set(lane, { id: lane, label: lane });
      rowMap[`/events/${spec.events.length}`] = entry.context.line;
      spec.events.push({ id: safeId(eventId, entry.context), at, title: eventTitle, lane, ...(kind ? { kind } : {}) });
    }
    spec.lanes = [...lanes.values()]; duplicateCheck(spec.events, context, 'event');
  } else if (diagramType === 'erd') {
    const entities = new Map(); spec.relationships = [];
    for (const entry of entries.filter(entry => entry.parts[0].startsWith('entity '))) {
      expect(entry, 2, 2, 'entity user | 用户');
      const entityId = safeId(entry.parts[0].slice(7).trim(), entry.context);
      if (entities.has(entityId)) fail(entry.context, 'diagram-id-duplicate', 'Entity ids must be unique.', 'entity user | 用户');
      rowMap[`/entities/${entities.size}`] = entry.context.line;
      entities.set(entityId, { id: entityId, label: entry.parts[1], row: 0, col: entities.size, attributes: [] });
    }
    for (const entry of entries.filter(entry => !entry.parts[0].startsWith('entity '))) {
      const route = entry.parts[0].match(/^([a-zA-Z][a-zA-Z0-9_-]*)\s*>\s*([a-zA-Z][a-zA-Z0-9_-]*)$/);
      if (route) {
        expect(entry, 2, 3, 'order > user | many:one | 下单者');
        const cardinality = entry.parts[1].match(/^(one|many):(one|many)$/);
        if (!cardinality) fail(entry.context, 'diagram-cardinality', 'Relationship cardinality must be explicit.', 'order > user | many:one | 下单者');
        rowMap[`/relationships/${spec.relationships.length}`] = entry.context.line;
        spec.relationships.push({ id: edgeId(route[1], route[2]), from: route[1], to: route[2], fromCardinality: cardinality[1], toCardinality: cardinality[2], ...(entry.parts[2] ? { label: entry.parts[2] } : {}) });
      } else {
        expect(entry, 2, 4, 'order.user_id | bigint | fk | user.id');
        const field = entry.parts[0].match(/^([a-zA-Z][a-zA-Z0-9_-]*)\.([a-zA-Z][a-zA-Z0-9_]*)$/);
        if (!field || !entities.has(field[1])) fail(entry.context, 'diagram-field', 'A field must name an explicitly declared entity.', 'entity user | 用户\nuser.id | bigint | pk');
        const roles = entry.parts[2]?.split(',').map(value => value.trim()).filter(Boolean);
        const entity = entities.get(field[1]);
        rowMap[`/entities/${entity.col}/attributes/${entity.attributes.length}`] = entry.context.line;
        entity.attributes.push({ name: field[2], type: entry.parts[1], ...(roles?.length ? { key: roles.length === 1 ? roles[0] : roles } : {}), ...(entry.parts[3] ? { references: entry.parts[3] } : {}) });
      }
    }
    spec.layout = { mode: 'grid', gapX: 96, gapY: 64 }; spec.entities = [...entities.values()];
  } else {
    fail(context, 'diagram-shorthand-unsupported', `The ${diagramType} type uses native JSON instead of shorthand rows.`, `Use spec with diagram_type: ${diagramType}, or source: diagram.${diagramType}.json.`);
  }
  try { validateSchema(diagramType, spec); } catch (error) { rethrowNative(error, context, 'diagram-schema'); }
  // Bare rows have relative line numbers until they are placed in a draft.
  shorthandLocations.set(spec, { ...context.shorthand, source: JSON.stringify(spec) });
  return spec;
}

function shorthandFor(spec, serialized = JSON.stringify(spec)) {
  const entry = shorthandLocations.get(spec);
  return entry?.source === serialized ? entry : undefined;
}

function shorthandRowLine(rowMap, nativePath) {
  let rowPath = nativePath;
  while (rowPath && !Object.hasOwn(rowMap, rowPath)) rowPath = rowPath.slice(0, rowPath.lastIndexOf('/'));
  return rowMap[rowPath];
}

export function shorthandLineFor(spec, nativePath) {
  const shorthand = shorthandFor(spec);
  if (shorthand) return shorthandRowLine(shorthand.rowMap, nativePath) ?? shorthand.directiveLine;
}

function inlineSpecPointer(blockPointer, nativePath) {
  return `${blockPointer}/spec${nativePath && nativePath !== '/' ? nativePath : ''}`;
}

function targetsSyntheticField(pointer, original, rendered) {
  const [, collection, field, encodedKey] = pointer.split('/');
  if (collection !== 'meta') return false;
  if (field === 'output' || field === 'quality_profile') {
    return rendered !== original && rendered.meta?.[field] !== original.meta?.[field];
  }
  if (field === 'locale') return original.meta?.locale === undefined && rendered.meta?.locale !== undefined;
  if (field !== 'translations') return false;
  const authored = original.meta?.translations || {};
  const inherited = rendered.meta?.translations || {};
  if (encodedKey === undefined) return Object.keys(inherited).some(key => !Object.hasOwn(authored, key));
  const key = encodedKey.replaceAll('~1', '/').replaceAll('~0', '~');
  return Object.hasOwn(inherited, key) && !Object.hasOwn(authored, key);
}

// Consume quoted values before looking for native edit clauses so label text
// cannot introduce another operand.
const editTokens = /"(?:[^"\\]|\\.)*"|\x60[^\x60]*\x60|(^|, | and | or | to )((?:[Ss]et |[Rr]emove |rename |Shorten |Grow )?)(\/(?:components|connections|boundaries|nodes|edges|flows|stages|participants|messages|segments|activations|notes|states|transitions|entities|relationships|types|lanes|events|spans|phases|mainPath|layout|meta|cards)(?:\/[^\s,;)"']*)?)(?=$|[\s,;).])/gu;

function rebaseEditOperands(fix, rebase, editable) {
  const conditional = /^[Ii]f /u.test(fix);
  const moveToCard = fix.startsWith('If readers may find the complete detail in a card below the diagram, add ');
  const repository = fix.startsWith('add the pinned repository metadata or remove ');
  let rewritten = '', cursor = 0;
  for (const { 1: separator, 2: action, 3: operand, index } of fix.matchAll(editTokens)) {
    if (!operand) continue;
    const edit = action && (separator === '' || (separator === ', ' && conditional)
      || (separator === ' or ' && repository) || (separator === ' and ' && cursor > 0));
    if (!edit && !(moveToCard && separator === ' to ' && operand === '/cards')) continue;
    const pointer = operand.replace(/\.$/u, '');
    if (!editable(pointer)) return null;
    const start = index + separator.length + action.length;
    rewritten += fix.slice(cursor, start) + rebase(pointer);
    cursor = start + pointer.length;
  }
  return rewritten + fix.slice(cursor);
}

const cardBackedLabelCondition = /^(If showing "(?:[^"\\]|\\.)*" on the (?:participant|state|node|component) with the full label )in a detail card( is acceptable, )/u;
const cardBackedSublabelCondition = /^(If readers may find the full (?:participant|node|state|component) detail )in cards below the diagram, /u;

// The authored diagnostic owns the actionable copy of these repairs.
const presentationRepairConditions = {
  'optional-node-width': /^If the authored node widths are flexible, /u,
  'optional-node-and-canvas-width': /^If the authored node and canvas widths are flexible, /u,
  'optional-label-segment': /^If the connection label segment is flexible, /u,
  'optional-route-preset': /^If the authored route preset is flexible, /u,
  'optional-viewbox-width': /^If the authored canvas width is flexible, /u,
  'optional-column-fit': /^If the authored column fit is flexible, /u,
  'optional-card-backed-sublabel': cardBackedSublabelCondition,
  'optional-viewbox-height': /^If the authored canvas height is flexible, /u,
  'optional-y-offset-removal': /^If the authored vertical offsets are flexible, /u,
  'optional-step-edge-dedup': /^To keep each selected edge once in its original order, /u,
  'optional-endpoint-sides': /^If the authored endpoint sides are flexible, /u,
  'optional-viewbox-size': /^If the canvas can grow, /u,
  'optional-position-clamp': /^If the negative positions are flexible, /u,
  'optional-viewbox-removal': /^If the canvas dimensions can change, /u,
  'optional-release-conflicting-label-anchors': /^if those connection label anchors are flexible, /u,
  'optional-component-position': /^If the component positions are flexible, /u,
  'optional-component-size': /^If the authored component sizes are flexible, /u,
  'optional-layout-width': /^If the time axis can grow, /u,
  'optional-hidden-legend': /^If a visible service key is optional, /u,
  'optional-domain-grid-layout': /^If the authored domain grid placement is flexible, /u,
  'optional-entity-width': /^If the authored entity widths are flexible, /u,
  'optional-type-width': /^If the authored type widths are flexible, /u,
  'optional-type-grid-cell': /^If the authored grid cell placement is flexible, /u,
  'source-confirmed-reference': /^If (?:confirmed by the source schema|confirmed by the source model|"(?:[^"\\]|\\.)*" is the intended parent in the source hierarchy|span "(?:[^"\\]|\\.)*" is the recorded parent in the trace|event "(?:[^"\\]|\\.)*" belongs to lane "(?:[^"\\]|\\.)*" in the source timeline), /u,
  'source-confirmed-supertype': /^If the source confirms that (?:this type implements the target interface|these same endpoints express extension), /u,
  'source-confirmed-main-path': /^If first-visit order is the intended happy path in the source, /u,
  'source-confirmed-duplicate-id-rename': /^If the first declaration should keep the ID and its references, /u,
};

function explainerCardCondition(text) {
  return text
    .replace(
      cardBackedSublabelCondition,
      '$1only in the Explore viewer\'s cards (omitted from the static page and print/image exports), ',
    )
    .replace(
      cardBackedLabelCondition,
      '$1only in an Explore viewer detail card (omitted from the static page and print/image exports)$2',
    );
}

function repairInstruction(fix, { kind, changes }, rebased) {
  // Match the entire generated operand list, including values and separators.
  // This preserves the original condition and prose after the list.
  const edit = ({ op, path, value }) => op === 'remove' ? `remove ${path}` : `set ${path} to ${JSON.stringify(value)}`;
  const jointCondition = {
    'optional-reference-bundle': /^If (?:"(?:[^"\\]|\\.)*" is the intended [^,]+ in the source|the source confirms all of these references), /u,
    'optional-card-backed-label': cardBackedLabelCondition,
    'optional-node-placement': /^If the authored row offsets are flexible, /u,
    ...presentationRepairConditions,
  }[kind];
  const condition = jointCondition && fix.match(jointCondition)?.[0];
  if (condition) {
    const list = condition + jointEditList(changes);
    if (fix.startsWith(list)) return rebased ? condition + jointEditList(rebased) + fix.slice(list.length) : null;
  }
  const paths = list => list.map(({ path }) => path).join(', ');
  const formats = [
    [/^If (?:the authored rows|the listed positions, label anchors, and loop sides) are flexible, apply these edits together: /u,
      list => list.map(edit).join(', ')],
    [/^if message and region y coordinates are flexible, set /u,
      list => list.map(({ path, value }) => `${path} to ${JSON.stringify(value)}`).join(', ')],
    [/^if (?:these endpoint sides and route presets are optional, remove |those connection label anchors are flexible, apply evidence\.verifiedRepair together \(remove )/u,
      paths],
  ];
  for (const [prefix, operands] of formats) {
    const start = fix.match(prefix)?.[0];
    if (!start) continue;
    const list = start + operands(changes);
    if (fix.startsWith(list)) return rebased ? start + operands(rebased) + fix.slice(list.length) : null;
  }
  const longRepair = [
    ...(condition ? [[condition, 'apply all changes in evidence.verifiedRepair together.']] : []),
    ['if message and region y coordinates are flexible, ', 'run validate sequence <input> --json and apply all changes in evidence.verifiedRepair together'],
    ['If the listed positions, label anchors, and loop sides are flexible, ', 'run `validate architecture <input> --quality showcase --json` and apply the edits in evidence.verifiedRepair together'],
    ['if node columns and row offsets are flexible, ', 'apply the complete optional-node-placement changes in evidence.verifiedRepair together'],
  ].find(([condition, instruction]) => fix.startsWith(condition + instruction));
  if (longRepair) return rebased
    ? longRepair[0] + 'apply all changes in evidence.verifiedRepair from this Explainer diagnostic receipt together, then rerun Explainer validation or delivery.'
    : null;
  return undefined;
}

export function inlineDiagramDiagnostic(entry, blockPointer, original, rendered = original) {
  const nativePath = entry.subject?.path;
  const rebase = pointer => inlineSpecPointer(blockPointer, pointer);
  const repair = entry.evidence?.verifiedRepair;
  const repairAt = entry.evidence?.verifiedRepairAt;
  const editable = pointer => !targetsSyntheticField(pointer, original, rendered);
  const verifiedRepairAt = typeof repairAt === 'string' && /^\/(?:[^~]|~[01])*$/u.test(repairAt) && editable(repairAt)
    ? rebase(repairAt) : undefined;
  let verifiedRepair;
  if (repair?.changes?.length && repair.changes.every(change =>
    typeof change.path === 'string' && /^\/(?:[^~]|~[01])*$/u.test(change.path) && editable(change.path))) {
    verifiedRepair = structuredClone(repair);
    for (const change of verifiedRepair.changes) change.path = rebase(change.path);
  }
  const siblingSuffix = repairAt ? `, apply the verifiedRepair bundle on ${repairAt} together.` : undefined;
  const supportedFixes = (entry.supportedFixes || []).flatMap(fix => {
    const list = repair?.changes?.length ? repairInstruction(fix, repair, verifiedRepair?.changes) : undefined;
    if (list !== undefined) return list === null ? [] : [explainerCardCondition(list)];
    if (siblingSuffix && fix.endsWith(siblingSuffix)) {
      return verifiedRepairAt ? [explainerCardCondition(fix.slice(0, -siblingSuffix.length) + `, apply the verifiedRepair bundle on ${verifiedRepairAt} together.`)] : [];
    }
    const primaryListMatch = /^See the complete replacement list on (\/(?:[^~.\s]|~[01])+)\.$/u.exec(fix);
    if (primaryListMatch) {
      return editable(primaryListMatch[1]) ? [`See the complete replacement list on ${rebase(primaryListMatch[1])}.`] : [];
    }
    if (Number.isInteger(entry.evidence?.verifiedRepairIndex) && /^If /u.test(fix)) {
      return [explainerCardCondition(fix)];
    }
    if (nativePath && ((entry.code === 'schema/type' && fix === `use ${JSON.stringify(entry.evidence?.type)} at ${nativePath}`)
      || (entry.code === 'schema/false schema' && fix === `remove unsupported value at ${nativePath}`))) {
      return editable(nativePath) ? [fix.slice(0, -nativePath.length) + rebase(nativePath)] : [];
    }
    const instruction = rebaseEditOperands(fix, rebase, editable);
    return instruction === null ? [] : [explainerCardCondition(instruction)];
  });
  return { pointer: rebase(nativePath), verifiedRepair, verifiedRepairAt, supportedFixes };
}

function authoredDiagnostic(context, entry, reason) {
  const blockPointer = context.pointer || '/';
  const identity = { diagramType: context.diagramType, diagram: context.id };
  const nativePath = entry.subject?.path || '/';
  const evidence = { reason, example: `Use a valid native ${context.diagramType || 'diagram'} JSON specification.`, native: entry };
  const repair = entry.evidence?.verifiedRepair;
  const repairKind = repair?.kind;
  const presentationCard = ['dataflow', 'architecture', 'workflow', 'sequence', 'lifecycle'].includes(entry.subject?.diagramType);
  const presentationRepair = Object.hasOwn(presentationRepairConditions, repairKind)
    || (presentationCard && repairKind === 'optional-card-backed-label')
    || ((entry.evidence?.verifiedRepairAt || Number.isInteger(entry.evidence?.verifiedRepairIndex))
      && entry.supportedFixes?.some(fix => (presentationCard && cardBackedLabelCondition.test(fix))
        || Object.values(presentationRepairConditions).some(condition => condition.test(fix))));
  if (presentationRepair || context.frozenPanel || context.external?.editable === false) {
    const { verifiedRepair, verifiedRepairAt, verifiedRepairIndex, ...nativeEvidence } = entry.evidence || {};
    evidence.native = { ...entry, evidence: nativeEvidence, supportedFixes: [] };
  }
  if (context.external?.editable === false) evidence.retainedSource = { path: context.external.path, editable: false };
  let target, supportedFixes;
  if (context.frozenPanel) {
    target = subject(context, context.external ? `${blockPointer}/source` : inlineSpecPointer(blockPointer, nativePath));
    evidence.frozenPanel = { artifact: context.sourcePath, panelId: context.frozenPanel };
    supportedFixes = [`Replace panel "${context.frozenPanel}" using archify patch explainer with the corrected block, or rebuild the Explainer from an updated full draft.`];
  } else if (context.shorthand) {
    const { rowMap, directiveLine, relative } = context.shorthand;
    const directive = subject({ ...context, line: directiveLine }, blockPointer, identity);
    const rowLine = relative && context.sourceMap ? undefined : shorthandRowLine(rowMap, nativePath);
    target = rowLine === undefined ? directive : subject({ ...context, sourceMap: undefined, line: rowLine + (context.lineOffset || 0) }, blockPointer, identity);
    supportedFixes = [`Edit the diagram shorthand on line ${target.line}, then render again.`,
      'Use an explicit source= or spec= native diagram to control coordinates and layout.'];
  } else if (context.external) {
    const sourcePointer = `${blockPointer}/source`;
    const origin = context.blockContext || context;
    const originPointer = `${origin.pointer}/source`;
    const parentLine = sourceLocation(origin.sourceMap, originPointer).line || origin.line;
    const { path, editable } = context.external;
    evidence.origin = { ...(origin.sourcePath ? { input: origin.sourcePath } : {}), path: originPointer,
      ...(parentLine ? { line: parentLine } : {}) };
    if (editable) {
      target = { ...identity, component: 'diagram', ...(context.panelId ? { panelId: context.panelId } : {}), input: path, path: nativePath };
      if (entry.evidence?.verifiedRepair) evidence.verifiedRepair = structuredClone(entry.evidence.verifiedRepair);
      if (entry.evidence?.verifiedRepairAt) evidence.verifiedRepairAt = entry.evidence.verifiedRepairAt;
      if (Number.isInteger(entry.evidence?.verifiedRepairIndex)) evidence.verifiedRepairIndex = entry.evidence.verifiedRepairIndex;
      supportedFixes = entry.supportedFixes?.map(explainerCardCondition);
    } else {
      target = subject(context, sourcePointer, identity);
      supportedFixes = ['Update the diagram source in a replacement panel, or rebuild the Explainer from the corrected source file.'];
    }
  } else {
    const inline = inlineDiagramDiagnostic(entry, blockPointer, context.original || {}, context.rendered);
    target = subject(context, inline.pointer, identity);
    if (inline.verifiedRepair) evidence.verifiedRepair = inline.verifiedRepair;
    if (inline.verifiedRepairAt) evidence.verifiedRepairAt = inline.verifiedRepairAt;
    if (Number.isInteger(entry.evidence?.verifiedRepairIndex)) evidence.verifiedRepairIndex = entry.evidence.verifiedRepairIndex;
    supportedFixes = inline.supportedFixes;
  }
  if (repairKind === 'source-confirmed-duplicate-id-rename'
    && repair.changes.some(({ value }) => context.referencedTargetIds?.().has(value))) {
    delete evidence.verifiedRepair;
    supportedFixes = supportedFixes?.filter(fix => !presentationRepairConditions[repairKind].test(fix));
  }
  const assembledPointer = context.blockContext?.assembledPointer || context.assembledPointer;
  if (assembledPointer) evidence.assembledPath = assembledPointer + (evidence.origin ? '/source' : target.path.slice(blockPointer.length));
  return { code: `explainer/${reason}`, severity: entry.severity || 'error', message: entry.message,
    subject: target, evidence, supportedFixes: supportedFixes?.length ? supportedFixes : ['Repair the native diagnostic and render again.'] };
}

function retainedDiagramTextDiagnostics(block, spec, context) {
  const { diagramType, id } = block;
  return malformedTextDiagnostics(spec, 'source/malformed-text', path => ({ diagramType, path }))
    .map(entry => authoredDiagnostic({ ...context, diagramType, id, original: spec }, entry, 'diagram-render'));
}

export function retainedDiagramShowcaseDiagnostics(block, spec, context) {
  const textDiagnostics = retainedDiagramTextDiagnostics(block, spec, context);
  try {
    validateSchema(block.diagramType, spec);
  } catch (error) {
    const entries = error.archifyDiagnostics || error.diagnostics || [{ message: String(error.message || error) }];
    const nativeContext = { ...context, diagramType: block.diagramType, id: block.id, original: spec };
    return [...entries.map(entry => authoredDiagnostic(nativeContext, entry, 'diagram-schema')), ...textDiagnostics];
  }
  return textDiagnostics;
}

function rethrowNative(error, context, reason) {
  let details = error.archifyDiagnostics || error.diagnostics || [];
  if (!details.length && Array.isArray(error.checks)) {
    details = error.checks.filter(check => !check.ok).flatMap(check => (check.details?.length ? check.details : [`Native check ${check.name} failed.`])
      .map(message => ({ code: `check/${check.name}`, severity: 'error', message, evidence: check })));
    if (!details.length) details = (error.composition?.issues || []).filter(issue => issue.severity === 'error')
      .map(issue => ({ ...issue, message: issue.code === 'composition/desktop-readability' && issue.projectedFontPx
        ? `Text "${issue.text}" on ${issue.owner?.kind || 'element'} ${issue.owner?.id || ''} would show at ${issue.projectedFontPx.toFixed(1)}px, below ${issue.minimumProjectedFontPx}px: the diagram is ${Math.round(issue.viewBoxWidth)}px wide and shrinks to ${Math.round(issue.scale * 100)}% on the page. Make it narrower: at most four or five nodes per row, shorter node labels, or phases.`
        : issue.detail || `Native quality check ${issue.code} failed.` }));
  }
  if (details.length) throwDiagnosticError('Native diagram validation failed.', details.map(entry => authoredDiagnostic(context, entry, reason)));
  const message = 'The native diagram toolchain could not complete this diagram.';
  const diagnostic = authoredDiagnostic(context, { message }, reason);
  diagnostic.evidence.native = { message: String(error.message || error).slice(0, 1000) };
  throwDiagnosticError(message, [diagnostic]);
}

function readSpec(baseDir, relative, context) {
  if (!baseDir || typeof relative !== 'string' || !relative || path.isAbsolute(relative) || /[\\:\u0000-\u001f?#]/.test(relative)
      || relative.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git') || !/\.json$/i.test(relative)) {
    fail(context, 'diagram-source-path', 'Diagram source must be a relative JSON file inside the input directory.', 'diagrams/request.sequence.json');
  }
  let fd;
  try {
    const root = fs.realpathSync(baseDir), ancestors = [[root, fs.lstatSync(root)]];
    let candidate = root;
    for (const part of relative.split('/')) {
      candidate = path.join(candidate, part); const stat = fs.lstatSync(candidate);
      if (stat.isSymbolicLink()) fail(context, 'diagram-source-symlink', 'Diagram sources may not traverse symbolic links.', 'request.sequence.json');
      ancestors.push([candidate, stat]);
    }
    const expected = ancestors.at(-1)[1];
    if (!expected.isFile() || expected.size > MAX_SPEC_BYTES) fail(context, 'diagram-source-size', 'Diagram source must be a regular JSON file smaller than 4 MiB.', 'request.sequence.json');
    fd = fs.openSync(candidate, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const before = fs.fstatSync(fd);
    const same = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
    if (!same(before, expected)) fail(context, 'diagram-source-changed', 'Diagram source changed while being frozen.', 'Finish edits before rendering.');
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) break;
      offset += count;
    }
    if (offset !== bytes.length || !same(before, fs.fstatSync(fd)) || !ancestors.every(([name, stat]) => { const current = fs.lstatSync(name); return !current.isSymbolicLink() && same(current, stat); })) {
      fail(context, 'diagram-source-changed', 'Diagram source changed while being frozen.', 'Finish edits before rendering.');
    }
    return bytes;
  } catch (error) {
    if (error.archifyDiagnostics) throw error;
    fail(context, 'diagram-source-read', 'Diagram source cannot be read safely inside the input directory.', 'request.sequence.json');
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

function decode(value) {
  return value.replace(/&(?:quot|apos|lt|gt|amp|#\d+|#x[\da-f]+);/gi, entity => {
    const named = { '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };
    if (Object.hasOwn(named, entity)) return named[entity];
    const code = entity.startsWith('&#x') ? parseInt(entity.slice(3, -1), 16) : parseInt(entity.slice(2, -1), 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

function attrs(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(match => [match[1], decode(match[2])]));
}

function semanticOf(svg) {
  const nodes = new Map(), edges = new Map();
  for (const match of svg.matchAll(/<[a-zA-Z][^>]*>/g)) {
    const values = attrs(match[0]);
    if (values['data-node-id']) nodes.set(values['data-node-id'], { id: values['data-node-id'], label: values['data-node-label'] || values['data-node-id'], svgId: values.id });
    if (values['data-edge-from'] && values['data-edge-to']) {
      const id = values['data-edge-id'] || values['data-edge-key'] || `${values['data-edge-from']}~${values['data-edge-to']}`;
      edges.set(id, { id, from: values['data-edge-from'], to: values['data-edge-to'], label: values['data-edge-label'] || '',
        ...(values['data-edge-key'] ? { key: values['data-edge-key'] } : {}) });
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

function changesPreview(svg, changes, semantic, context) {
  if (changes !== undefined && !Array.isArray(changes)) fail(context, 'diagram-change', 'Structural changes must be an array of explicit target marks.', '[{target:"api",change:"modified"}]');
  const nodes = new Set(semantic.nodes.map(node => node.id)), edges = new Set(semantic.edges.map(edge => edge.id));
  const byTarget = new Map();
  for (const change of changes || []) {
    if (!change || !['added', 'removed', 'modified'].includes(change.change) || typeof change.target !== 'string') fail(context, 'diagram-change', 'A structural change needs an explicit target and change type.', '{target:"api",change:"modified"}');
    if (!nodes.has(change.target) && !edges.has(change.target)) fail(context, 'diagram-change-target', 'The change target is absent from the authored native topology.', '{target:"api",change:"modified"}');
    if (byTarget.has(change.target)) fail(context, 'diagram-change-duplicate', 'A target may have only one structural change mark.', '{target:"api",change:"modified"}');
    byTarget.set(change.target, change.change);
  }
  return svg.replace(/<[a-zA-Z][^>]*>/g, tag => {
    const values = attrs(tag);
    const edgeId = values['data-edge-from'] && values['data-edge-to']
      ? values['data-edge-id'] || values['data-edge-key'] || `${values['data-edge-from']}~${values['data-edge-to']}`
      : undefined;
    const change = byTarget.get(values['data-node-id']) || (edgeId !== undefined ? byTarget.get(edgeId) : undefined);
    return change ? tag.replace(/(\/?>)$/, ` data-explainer-change="${change}"$1`) : tag;
  });
}

// Synchronous layout and geometry checks must remain interruptible. Share a
// worker across the two stages, renewing the original deadline at the handoff.
const NATIVE_TIMEOUT = 120_000;

async function runDiagramWorker(renderer, input, output, options, checking) {
  const worker = new Worker(new URL('./diagram-worker.mjs', import.meta.url), {
    workerData: { renderer, input, output, cwd: options.cwd, maxBuffer: options.maxBuffer },
    env: options.env, execArgv: [],
  });
  let timer;
  let timedOut = false;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error('Native diagram tool timed out.'));
      }, NATIVE_TIMEOUT);
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error(`Native diagram worker exited without a result (${code}).`)));
      worker.on('message', result => {
        if (result === 'diagram-check') {
          checking();
          timer.refresh();
        } else if (!result || result.status === 0) resolve(result);
        else reject(Object.assign(new Error('Native diagram tool failed.'), result));
      });
    });
  } finally {
    clearTimeout(timer);
    if (timedOut) {
      // A worker blocked inside synchronous git verification cannot settle
      // terminate() until that child returns; unref and terminate in background.
      worker.unref();
      void worker.terminate().catch(() => {});
    } else {
      await worker.terminate();
    }
  }
}

async function nativeDiagram(type, input, output, { repoRoot, quality, cwd }, checking) {
  const renderer = path.join(skillRoot, 'renderers', type, `render-${type}.mjs`);
  const env = { ...process.env, ARCHIFY_DIAGNOSTIC_FORMAT: 'json', ARCHIFY_QUALITY_PROFILE: quality,
    ...(repoRoot ? { ARCHIFY_REPO_ROOT: path.resolve(repoRoot) } : {}) };
  const options = { cwd, maxBuffer: MAX_DIAGRAM_BYTES, timeout: NATIVE_TIMEOUT, env };
  try {
    let rendered = false;
    const markRendered = () => {
      rendered = true;
      checking();
    };
    if (canInlineStage(renderer, env)) {
      const result = await runDiagramWorker(renderer, input, output, options, markRendered);
      if (result) return result;
    }
    if (!rendered) {
      await runFile(process.execPath, [renderer, input, output], options);
      checking();
    }
    return await runFile(process.execPath, [checkerPath, output], options);
  } catch (error) {
    let native;
    for (const output of [error.stdout, error.stderr]) { try { native = JSON.parse(output); if (native.diagnostics) break; } catch {} }
    // Publish only the selected failure, after automatic alternatives are exhausted.
    error.nativeResult = native;
    throw error;
  }
}

function layoutCost(spec) {
  const columns = new Map((spec.components || spec.nodes || []).map(node => [node.id, node.col]));
  return (spec.connections || spec.edges || []).filter(edge => edge.from !== edge.to && columns.get(edge.from) === columns.get(edge.to)).length;
}

function retryableLayoutFailure(result) {
  const diagnostics = (result.diagnostics || result.archifyDiagnostics || []).filter(entry => entry.severity !== 'warning');
  if (diagnostics.length) return diagnostics.every(({ code }) =>
    /^(?:layout|composition|clean-flow|workflow)\//u.test(code) || code === 'architecture/connection-label-overlap');
  return result.composition?.status === 'fail' && result.checks?.every(check => check.ok
    || !['file_readable', 'single_svg', 'finite_svg', 'svg_path_data'].includes(check.name));
}

// Use the same target traversal for validation and for checking repair side effects.
export function visitExplainerDiagramTargets(document, onTarget) {
  function visit(value, pointer, component) {
    if (typeof value === 'string') {
      for (const ref of parseInline(value).references) {
        const target = ref.kind === 'node' ? { diagram: ref.diagram, node: ref.node }
          : ref.kind === 'route' ? { diagram: ref.diagram, route: [ref.from, ref.to] } : null;
        if (target) onTarget(target, pointer, value.slice(0, ref.offset));
      }
    } else if (Array.isArray(value)) {
      value.forEach((entry, index) => visit(entry, `${pointer}/${index}`, component));
    } else if (value && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value)) {
        if (['spec', 'source', 'path', 'language', 'target', 'changes'].includes(key)
          || (['diff', 'snippet'].includes(component) && key === 'text')) continue;
        visit(entry, `${pointer}/${key}`, component);
      }
    }
  }

  function visitBlock(block, pointer) {
    visit(block, pointer, block.type);
    if (block.type === 'diagram') {
      for (const key of ['nodeSources', 'nodeBlocks']) {
        for (const node of Object.keys(block[key] || {})) {
          const nodePointer = `${pointer}/${key}/${node}`;
          onTarget({ diagram: block.id, node }, nodePointer, '', nodePointer, pointer);
        }
      }
    }
    if (block.type === 'steps') {
      (block.items || []).forEach((item, index) => {
        const itemPointer = `${pointer}/items/${index}`;
        if (item.target) onTarget(item.target, `${itemPointer}/target`, '', itemPointer);
      });
    }
  }

  visit(document.meta?.title, '/meta/title', 'title');
  visit(document.answer, '/answer', 'answer');
  (document.panels || []).forEach((panel, index) => {
    const pointer = `/panels/${index}`;
    visit(panel.title, `${pointer}/title`, 'panel');
    panel.blocks.forEach((block, blockIndex) => visitBlock(block, `${pointer}/blocks/${blockIndex}`));
  });
  (document.blocks || []).forEach((block, index) => visitBlock(block, `/blocks/${index}`));
}

/** Freeze native diagrams, validate, render, and check without a per-child browser gate. */
export async function prepareExplainerDiagrams(document, {
  repoRoot, baseDir, quality = 'showcase', sourceMap, sourcePath, blockPointers, diagramOrigins, retainedDiagramSources,
  targetDocument = document,
} = {}) {
  const diagrams = Object.create(null), dependencies = [], blocks = [];
  for (const [panelIndex, panel] of (document.panels || []).entries()) {
    for (const [blockIndex, block] of (panel.blocks || []).entries()) if (block.type === 'diagram') blocks.push({ block, pointer: blockPointers?.get(block.id) || `/panels/${panelIndex}/blocks/${blockIndex}`, panelId: panel.id });
  }
  // Legacy flat draft shapes are accepted only as adapter inputs; canonical
  // explainer validation remains the parent pipeline's responsibility.
  for (const [blockIndex, block] of (document.blocks || []).entries()) if (block.type === 'diagram') blocks.push({ block, pointer: `/blocks/${blockIndex}` });
  const seenIds = new Set();
  let targetIdsByDiagram;
  let deferred;
  for (let index = 0; index < blocks.length;) {
    let first;
    if (deferred) {
      for (const diagnostic of deferred.diagnostics) recordDiagnostic(diagnostic);
      first = deferred.job;
      deferred = undefined;
    } else {
      first = preflight(blocks[index], seenIds);
    }
    seenIds.add(first.id);
    const jobs = [first];
    let preflightFailure;
    if (index + 1 < blocks.length && first.originalBytes.length <= MAX_FIRST_PARALLEL_SPEC_BYTES) {
      const diagnostics = [];
      try {
        const second = withIsolatedDiagnosticRecording(() => preflight(blocks[index + 1], seenIds), { capture: true, diagnostics });
        if (first.originalBytes.length + second.originalBytes.length <= MAX_PARALLEL_SPEC_BYTES) {
          jobs.push(second);
        } else {
          deferred = { job: second, diagnostics };
        }
      } catch (error) {
        // An earlier renderer failure takes precedence over this preflight.
        preflightFailure = { error, diagnostics };
      }
    }
    // Each job waits for its own cleanup, even if another job fails first.
    const outcomes = await Promise.all(jobs.map(runPreparedJob));
    for (const [offset, outcome] of outcomes.entries()) {
      for (const diagnostic of outcome.diagnostics) recordDiagnostic(diagnostic);
      if (!outcome.ok) {
        const cleanupFailures = outcomes.slice(offset + 1)
          .map((sibling, extra) => ({ sibling, job: jobs[offset + 1 + extra] }))
          .filter(({ sibling }) => !sibling.ok && sibling.error?.code === 'ARCHIFY_TEMP_CLEANUP');
        if (cleanupFailures.length) {
          const retainedPaths = cleanupFailures.map(({ sibling }) => sibling.error.directory).filter(Boolean);
          const extraDiagnostics = cleanupFailures.map(({ sibling, job }) => ({
            code: 'ARCHIFY_TEMP_CLEANUP', severity: 'error', message: sibling.error.message,
            subject: { diagramType: job.block.diagramType, diagram: job.id, component: 'diagram', path: job.blockContext.pointer },
            evidence: { retainedPath: sibling.error.directory },
            supportedFixes: ['Remove the retained temporary directory manually after inspecting filesystem permissions.'],
          }));
          for (const diagnostic of extraDiagnostics) recordDiagnostic(diagnostic);
          outcome.error.message += `\n${cleanupFailures.map(({ sibling }) => sibling.error.message).join('\n')}`;
          outcome.error.cleanupErrors = cleanupFailures.map(({ sibling }) => sibling.error);
          outcome.error.retainedPaths = retainedPaths;
          if (Array.isArray(outcome.error.archifyDiagnostics)) {
            outcome.error.archifyDiagnostics.push(...extraDiagnostics);
          }
        }
        throw outcome.error;
      }
      const job = jobs[offset];
      if (offset > 0) seenIds.add(job.id);
      dependencies.push(job.dependency);
      diagrams[job.id] = outcome.diagram;
    }
    if (preflightFailure) {
      for (const diagnostic of preflightFailure.diagnostics) recordDiagnostic(diagnostic);
      throw preflightFailure.error;
    }
    index += jobs.length;
  }
  return { diagrams, dependencies };

  function referencedTargetIds(block) {
    if (!targetIdsByDiagram) {
      targetIdsByDiagram = new Map();
      const reserve = ({ diagram, node, route = [], edges = [] }) => {
        if (!targetIdsByDiagram.has(diagram)) targetIdsByDiagram.set(diagram, new Set());
        const ids = targetIdsByDiagram.get(diagram);
        if (node !== undefined) ids.add(node);
        for (const id of route) ids.add(id);
        for (const id of edges) ids.add(id);
      };
      visitExplainerDiagramTargets(targetDocument, reserve);
      for (const source of targetDocument.sources || []) {
        for (const ref of parseInline(source.title).references) {
          if (ref.kind === 'node') reserve(ref);
          if (ref.kind === 'route') reserve({ diagram: ref.diagram, route: [ref.from, ref.to] });
        }
      }
      const diagrams = [...(targetDocument.blocks || []), ...(targetDocument.panels || []).flatMap(panel => panel.blocks)]
        .filter(candidate => candidate.type === 'diagram');
      const externalIds = new Map();
      for (const { id, source, changes } of diagrams) {
        if (changes) reserve({ diagram: id, edges: changes.map(change => change.target) });
        if (source === undefined) continue;
        if (!externalIds.has(source)) externalIds.set(source, new Set());
        const references = externalIds.get(source);
        for (const value of targetIdsByDiagram.get(id) || []) references.add(value);
      }
      // A JSON file may back more than one diagram block in the page.
      for (const { id, source } of diagrams) {
        if (externalIds.has(source)) targetIdsByDiagram.set(id, externalIds.get(source));
      }
    }
    return targetIdsByDiagram.get(block.id) || new Set();
  }

  function preflight(entry, seenIds) {
    const { block, pointer, panelId } = entry;
    const retained = retainedDiagramSources?.get(block.id);
    const context = { pointer, panelId, sourceMap, sourcePath, id: block.id, diagramType: block.diagramType,
      referencedTargetIds: () => referencedTargetIds(block) };
    const blockContext = diagramInputContext(context, diagramOrigins?.get(pointer) || retained?.origin);
    const specContext = retained?.origin && !retained.origin.frozenPanel ? diagramInputContext(context, retained.origin) : blockContext;
    if (typeof block.id !== 'string' || !block.id || seenIds.has(block.id)) fail(blockContext, 'diagram-id', 'Diagram blocks need unique stable identities.', '{id:"request",type:"diagram",diagramType:"sequence",spec:{...}}');
    if (!TYPES.has(block.diagramType)) fail(blockContext, 'diagram-type', 'Unknown native diagram type.', 'sequence');
    if ((block.spec !== undefined) === (block.source !== undefined)) fail(blockContext, 'diagram-input', 'Provide exactly one inline spec or relative source.', 'source: request.sequence.json');
    const sourceContext = { ...blockContext, pointer: `${blockContext.pointer}/source`,
      ...(blockContext.assembledPointer ? { assembledPointer: `${blockContext.assembledPointer}/source` } : {}) };
    const inputContext = block.source !== undefined ? sourceContext : blockContext;
    let originalBytes;
    if (block.source !== undefined) originalBytes = readSpec(baseDir, block.source, sourceContext);
    else {
      try { originalBytes = Buffer.from(JSON.stringify(block.spec)); } catch { fail(blockContext, 'diagram-spec', 'Inline native JSON must be serializable.', 'spec: {schema_version:1,diagram_type:"tree",meta:{title:"Tree"},nodes:[...]}'); }
      if (originalBytes.length > MAX_SPEC_BYTES) fail(blockContext, 'diagram-source-size', 'Inline diagram JSON exceeds 4 MiB.', 'Use a smaller native JSON specification.');
    }
    const originalText = originalBytes.toString('utf8');
    let original;
    try { original = JSON.parse(originalText); } catch { fail(inputContext, 'diagram-json', 'Diagram source is not valid JSON.', '{"schema_version":1,"diagram_type":"sequence","meta":{"title":"Request"},"participants":[],"messages":[]}'); }
    if (!original || typeof original !== 'object' || Array.isArray(original) || original.diagram_type !== block.diagramType) fail(inputContext, 'diagram-type-mismatch', 'Native specification diagram_type must match its explainer block.', `diagram_type: ${block.diagramType}`);
    const externalPath = block.source ? path.resolve(baseDir, block.source) : undefined;
    const external = externalPath ? { path: externalPath, editable: true } : retained;
    const inline = !external;
    const shorthand = shorthandFor(block.spec, originalText);
    if (inline || quality === 'showcase') {
      // Report authored schema errors before render-time metadata overrides.
      try { validateSchema(block.diagramType, original); } catch (error) {
        rethrowNative(error, { ...specContext, blockContext, original, external, shorthand }, 'diagram-schema');
      }
    }
    const dependency = { kind: 'diagram-spec', id: block.id, ...(externalPath ? { path: externalPath, relativePath: block.source } : { inline: true }), ...freezeBytes(originalBytes) };
    const automatic = automaticLayouts.get(block.spec);
    const candidates = automatic?.source === originalText
      ? [original, automatic.spec].sort((left, right) => layoutCost(left) - layoutCost(right)) : [original];
    return { id: block.id, block, original, originalBytes, dependency, candidates, blockContext, specContext, external, inline, shorthand };
  }

  async function runPreparedJob(job) {
    const diagnostics = [];
    try {
      const diagram = await withIsolatedDiagnosticRecording(() => renderPreparedJob(job), { capture: true, diagnostics });
      return { ok: true, diagram, diagnostics };
    } catch (error) {
      return { ok: false, error, diagnostics };
    }
  }

  async function renderPreparedJob({
    block, original, originalBytes, candidates, blockContext, specContext, external, inline, shorthand,
  }) {
    const temporary = createOwnedTempDirectory('archify-explainer-diagram-');
    try {
      const failures = [];
      for (const [index, candidate] of candidates.entries()) {
        const directory = index ? path.join(temporary.path, String(index)) : temporary.path;
        if (index) fs.mkdirSync(directory);
        const output = path.join(directory, 'diagram.html'), input = path.join(directory, 'diagram.json');
        // Inline diagrams belong to the explainer's reading context. Keep the
        // original author bytes frozen; apply inheritance only to native render
        // input. Referenced standalone specs retain their own locale defaults.
        const translations = candidate.meta?.translations || {};
        const hasTranslations = Object.keys(translations).length > 0;
        const customKinds = Object.keys(translations).some(key => key.startsWith('viewer.kind.'));
        const pageDefaultLocale = document.diagram_type === 'explainer' ? 'zh-CN' : 'en';
        const effectiveLocale = candidate.meta?.locale ?? document.meta?.locale ?? (inline && hasTranslations ? pageDefaultLocale : undefined);
        const inheritedLocale = inline && candidate.meta?.locale === undefined && effectiveLocale !== undefined
          ? { locale: effectiveLocale } : {};
        const resolvedLens = typeof effectiveLocale === 'string' && effectiveLocale ? resolveLocale(effectiveLocale) : 'en';
        const lensLocale = resolvedLens === 'en' && typeof effectiveLocale === 'string' && effectiveLocale.toLowerCase().startsWith('zh') ? 'zh-CN' : resolvedLens;
        const lensDefaults = inline && customKinds
          ? GROUP_LENS[lensLocale] || GROUP_LENS.en
          : null;
        const mergedTranslations = lensDefaults ? { ...lensDefaults, ...translations } : candidate.meta?.translations;
        const spec = { ...candidate, meta: { ...candidate.meta, ...inheritedLocale, ...(mergedTranslations ? { translations: mergedTranslations } : {}), output: 'diagram.html', quality_profile: quality } };
        const nativeContext = { ...specContext, blockContext, original, rendered: spec, external,
          shorthand: candidate === original ? shorthand : shorthandFor(candidate) };
        try { validateSchema(block.diagramType, spec); } catch (error) { rethrowNative(error, nativeContext, 'diagram-schema'); }
        fs.writeFileSync(input, JSON.stringify(spec), { flag: 'wx' });
        let stage = 'diagram-render';
        try {
          const checked = await nativeDiagram(block.diagramType, input, output, { repoRoot, quality, cwd: directory }, () => {
            stage = 'diagram-check';
          });
          let check;
          try { check = JSON.parse(checked.stdout); } catch { fail(blockContext, 'diagram-check-receipt', 'Native checker returned no structured receipt.', 'Rerun the native diagram check.'); }
          if (check.ok === false) throw Object.assign(new Error('Native diagram check failed.'), { nativeResult: check });
          const bytes = fs.readFileSync(output);
          if (bytes.length > MAX_DIAGRAM_BYTES) fail(blockContext, 'diagram-artifact-size', 'The native diagram artifact exceeds 32 MiB.', 'Use a smaller native diagram.');
          const html = bytes.toString('utf8'), svgMatch = html.match(/<svg\b[^>]*\bdata-quality-profile="[^"]*"[^>]*>[\s\S]*?<\/svg>/);
          if (!svgMatch) fail(blockContext, 'diagram-svg', 'The native renderer produced no primary semantic SVG.', 'Use a supported native diagram renderer.');
          const canonicalSvg = svgMatch[0], semantic = semanticOf(canonicalSvg);
          const svg = changesPreview(canonicalSvg, block.changes, semantic, blockContext);
          // Preview styles are derived from html at render time; storing them again would double the page.
          return { diagramType: block.diagramType, spec: original, html, svg, sha256: hash(bytes), bytes: bytes.length,
            ...(spec.lanes ? { previewLanes: spec.lanes } : {}),
            specification: freezeBytes(originalBytes), checks: { validate: { ok: true }, render: { ok: true }, check }, semantic,
            ...(block.changes ? { changes: block.changes.map(change => ({ ...change })) } : {}) };
        } catch (error) {
          if (!Object.hasOwn(error, 'nativeResult')) throw error;
          const result = error.nativeResult || error;
          if (!retryableLayoutFailure(result)) rethrowNative(result, nativeContext, stage);
          failures.push({ candidate, result, stage, nativeContext });
        }
      }
      const failure = failures.find(entry => entry.candidate === original) || failures.at(-1);
      rethrowNative(failure.result, failure.nativeContext, failure.stage);
    } finally { await temporary.cleanup(); }
  }
}

/** Resolve a reference against the actual native SVG graph, including real routes. */
export function validateExplainerDiagramTarget(diagrams, target, { sourceMap, sourcePath, pointer = '/', line = 1 } = {}) {
  const context = { sourceMap, sourcePath, pointer, line };
  const diagram = diagrams?.[target?.diagram];
  if (!diagram) fail(context, 'diagram-reference', 'The reference names an unknown diagram block.', '{diagram:"request",node:"api"}');
  const nodes = new Set(diagram.semantic.nodes.map(node => node.id)), edges = diagram.semantic.edges;
  if (target.node !== undefined && !nodes.has(target.node)) fail(context, 'diagram-node-reference', 'The reference names a node absent from the native diagram.', `{diagram:"${target.diagram}",node:"${diagram.semantic.nodes[0]?.id || 'api'}"}`);
  if (target.edges !== undefined && (!Array.isArray(target.edges) || !target.edges.length || target.edges.some(id => !edges.some(edge => edge.id === id)))) fail(context, 'diagram-edge-reference', 'The reference names an edge absent from the native diagram.', `{diagram:"${target.diagram}",edges:["${edges[0]?.id || 'api-to-db-1'}"]}`);
  if (target.route !== undefined) {
    if (!Array.isArray(target.route) || target.route.length !== 2 || !target.route.every(id => nodes.has(id))) fail(context, 'diagram-route-reference', 'A route needs two real native node identities.', `{diagram:"${target.diagram}",route:["api","db"]}`);
    const [from, to] = target.route, visited = new Set([from]), queue = [from];
    for (let index = 0; index < queue.length; index++) for (const edge of edges.filter(edge => edge.from === queue[index])) if (!visited.has(edge.to)) { visited.add(edge.to); queue.push(edge.to); }
    if (!visited.has(to)) fail(context, 'diagram-route-reference', 'No directed route connects these nodes in the native diagram.', `{diagram:"${target.diagram}",route:["${edges[0]?.from || 'api'}","${edges[0]?.to || 'db'}"]}`);
  }
  return true;
}
