import { NODE_COLLECTIONS } from '../../renderers/shared/node-collections.mjs';
import { rankedWorkflowPlacement } from '../../renderers/workflow/workflow-placement-repair.mjs';
import { validateSchema } from '../../renderers/shared/validator.mjs';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function fields(value, keys, where) {
  check(value && typeof value === 'object' && !Array.isArray(value), `${where} must be an object with named fields.`);
  for (const key of Object.keys(value)) check(keys.includes(key), `Unsupported ${where} field: ${key}.`);
}

function text(value, where) {
  check(typeof value === 'string' && value.trim(), `Provide ${where}.`);
  return value;
}

export function list(value, where) {
  check(Array.isArray(value) && value.length, `Provide a non-empty ${where} list.`);
  return value;
}

function identified(rows, where) {
  const ids = new Set();
  for (const row of list(rows, where)) {
    const id = text(row?.id, where + '.id');
    check(!ids.has(id), `Duplicate ${where} id ${id}.`);
    ids.add(id);
  }
  return ids;
}

export function verifyCoverage(required, coverage, ids) {
  fields(coverage, required.map(q => q.id), 'coverage');
  for (const { id, text, requiredItems = [] } of required) {
    for (const ref of list(coverage[id], `coverage.${id} (${text})`)) {
      check(ids.has(ref), `${id} must reference a delivered fact, unknown id ${ref}.`);
    }
    for (const item of requiredItems) check(coverage[id].includes(item), `${id} requires named item ${item} (${text}).`);
  }
}

// Prefer dependency ranks. For cycles and longer chains fall back to first
// appearance in the ordered facts. Keep the native input free of position pins.
function workflowColumns(workflow) {
  const { nodes, edges } = workflow;
  const { proposed } = rankedWorkflowPlacement({ ...workflow, schema_version: 2 });
  const byId = new Map(nodes.map(node => [node.id, node]));
  const ranks = new Map(proposed?.nodes.map(node => [node.id, node.col]));
  const order = new Set([...edges.flatMap(edge => [edge.from, edge.to]), ...byId.keys()]);
  const occupied = new Map();
  let index = 0;
  for (const id of order) {
    const node = byId.get(id);
    const target = ranks.get(id) ?? Math.floor(index * Math.min(order.size, 6) / order.size);
    const used = occupied.get(node.lane) ?? new Set();
    const available = [0, 1, 2, 3, 4, 5].filter(col => !used.has(col));
    available.sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || b - a);
    node.col = available[0] ?? target;
    used.add(node.col);
    occupied.set(node.lane, used);
    index++;
  }
}

function graph(session, answers, references, evidenceById) {
  const workflow = session.type === 'workflow';
  fields(answers, ['title', 'locale', 'revision', 'roles', 'facts', 'coverage', 'rejected', ...(workflow ? ['mainPath'] : [])], 'answer');
  const roles = identified(answers.roles, 'roles');
  const facts = identified(answers.facts, 'facts');
  const candidates = new Set(session.facts.map(f => f.id));
  const accepted = new Set();
  const edges = answers.facts.map(entry => {
    fields(entry, ['id', 'from', 'to', 'label', 'variant', 'candidate', 'evidence', ...(workflow ? ['role'] : [])], 'fact');
    const { candidate, evidence, ...edge } = entry;
    text(edge.label, 'fact label');
    check(roles.has(edge.from) && roles.has(edge.to), `Unknown endpoint in ${edge.id}. Reference roles by id.`);
    references(evidence);
    if (candidate !== undefined) {
      check(candidates.has(candidate), `Unknown candidate ${candidate}.`);
      accepted.add(candidate);
    }
    return edge;
  });
  const rejected = answers.rejected ?? [];
  check(Array.isArray(rejected), 'rejected must be a list.');
  for (const entry of rejected) {
    fields(entry, ['candidate', 'reason', 'evidence'], 'rejection');
    check(candidates.delete(entry.candidate) && !accepted.has(entry.candidate), `Unknown, repeated or accepted rejection ${entry.candidate}.`);
    text(entry.reason, 'rejection reason');
    references(entry.evidence);
  }
  verifyCoverage(session.coverage, answers.coverage, facts);
  // Backticks mark concrete symbols whose evidence must survive substitutions.
  for (const question of session.coverage) {
    for (const [, symbol] of question.text.matchAll(/`([^`]+)`/g)) {
      const supported = answers.facts.some(fact => answers.coverage[question.id].includes(fact.id)
        && fact.evidence.some(id => {
          const source = evidenceById.get(id);
          // path-contract-allow: git-path -- search the Git path and excerpt for a requested symbol.
          return source.path.includes(symbol) || source.text.includes(symbol);
        }));
      check(supported, `${question.id} needs cited evidence for ${symbol}.`);
    }
  }
  const lanes = new Map();
  const nodes = answers.roles.map(entry => {
    fields(entry, ['id', 'label', 'type', 'sublabel', 'tag', 'evidence', ...(workflow ? ['lane'] : [])], 'role');
    const { lane, evidence, ...role } = entry;
    text(role.label, 'role label');
    const sources = references(evidence);
    check(sources.length <= 3, 'Use 1–3 evidence IDs per role. Attach further evidence to facts.');
    const node = { type: 'backend', ...role, sources };
    if (workflow) {
      text(lane, 'responsibility lane');
      if (!lanes.has(lane)) lanes.set(lane, { id: 'lane' + (lanes.size + 1), label: lane });
      node.lane = lanes.get(lane).id;
    }
    return node;
  });
  if (!workflow) return { layout: { mode: 'auto' }, components: nodes, connections: edges };
  const flow = { lanes: [...lanes.values()], nodes, edges, ...(answers.mainPath !== undefined ? { mainPath: answers.mainPath } : {}) };
  workflowColumns(flow);
  return flow;
}

const itemFields = {
  tree: ['label', 'parent', 'sublabel'],
  erd: ['label', 'attributes', 'sublabel'],
  class: ['label', 'kind', 'attributes', 'methods', 'sublabel'],
  timeline: ['at', 'title', 'detail', 'kind'],
  waterfall: ['name', 'start', 'end', 'duration', 'service', 'parent', 'detail'],
};

function inventoryBody(session, answers, references, meta) {
  const { type, inventory } = session;
  const relations = type === 'erd' || type === 'class';
  const timing = type === 'waterfall' || type === 'timeline';
  const allowed = inventory ? ['select'] : ['items', ...(relations ? ['relationships'] : []),
    ...(timing ? ['evidence'] : []), ...(type === 'waterfall' ? ['unit'] : [])];
  fields(answers, ['revision', 'title', 'locale', 'coverage', ...allowed], 'answer');
  const ids = identified(inventory ? answers.select : answers.items, inventory ? 'select' : 'items');
  let items, links;
  if (inventory) {
    items = answers.select.map(selection => {
      fields(selection, ['id', 'note'], 'selection');
      const item = inventory.items.find(i => i.id === selection.id);
      check(item, 'Unknown inventory id ' + selection.id);
      const copy = { ...item };
      if (selection.note !== undefined) {
        const key = timing ? 'detail' : 'sublabel';
        copy[key] = [copy[key], text(selection.note, 'note')].filter(Boolean).join(' · ');
      }
      return copy;
    });
    links = inventory.links.filter(link => ids.has(link.from));
    for (const item of items) {
      if (item.parent) check(ids.has(item.parent), `Include parent ${item.parent} of ${item.id}.`);
    }
    for (const link of links) check(ids.has(link.to), `Include target ${link.to} of ${link.from}.`);
  } else {
    items = answers.items;
    for (const item of items) fields(item, ['id', 'evidence', ...itemFields[type], ...(session.draft && type === 'waterfall' ? ['status'] : [])], 'item');
    links = answers.relationships ?? [];
    check(Array.isArray(links), 'relationships must be a list.');
    const properties = type === 'erd' ? ['fromCardinality', 'toCardinality', 'fromOptional', 'toOptional'] : ['kind'];
    for (const link of links) {
      fields(link, ['id', 'from', 'to', 'label', 'evidence', ...properties], 'relationship');
      check(ids.has(link.from) && ids.has(link.to), 'Relationship has an unknown endpoint.');
    }
  }
  verifyCoverage(session.coverage, answers.coverage, ids);
  if (type === 'timeline') meta.evidence = inventory ? 'observed' : answers.evidence;
  if (type === 'waterfall') {
    const timingSource = inventory ? inventory.extraction : answers;
    meta.evidence = timingSource.evidence;
    meta.unit = timingSource.unit;
  }
  const body = { [NODE_COLLECTIONS[type]]: items.map(({ evidence, ...item }) => ({ ...item, sources: references(evidence) })) };
  if (relations) body.relationships = links.map(({ evidence, ...link }) => {
    references(evidence);
    return link;
  });
  return body;
}

export function compileAnswers(session, answers) {
  check(answers?.revision === session.revision, 'Missing or stale answers.revision. Use the full inspected revision.');
  check(session.repository, 'Native delivery requires a supported origin for verification.');
  const evidence = new Map(session.evidence.map(e => [e.id, e]));
  const references = ids => list(ids, 'evidence').map(id => {
    const source = evidence.get(id);
    check(source, `Unknown evidence ${id}. Use inspect --session … --resolve to obtain a source range.`);
    const { path, line, end_line } = source;
    return { path, ...(line ? { line, end_line } : {}) };
  });
  const type = session.type;
  const meta = { title: text(answers.title, 'title'), locale: answers.locale ?? 'en', output: type + '.html',
    repository: session.repository, quality_profile: 'showcase' };
  const body = Object.hasOwn(itemFields, type) ? inventoryBody(session, answers, references, meta)
    : graph(session, answers, references, evidence);
  const candidate = { schema_version: type === 'workflow' ? 2 : 1, diagram_type: type, meta, ...body };
  validateSchema(type, candidate);
  return candidate;
}
