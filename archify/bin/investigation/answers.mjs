import { validateSchema } from '../../renderers/shared/validator.mjs';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function fields(value, keys, where) {
  check(value && typeof value === 'object' && !Array.isArray(value), `${where} must be an object with named fields.`);
  for (const key of Object.keys(value)) check(keys.includes(key), `Unsupported ${where} field: ${key}.`);
}

function text(value, where) {
  check(typeof value === 'string' && value.trim(), `Provide ${where}.`);
  return value;
}

function list(value, where) {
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

function verifyCoverage(required, coverage, ids) {
  fields(coverage, required.map(q => q.id), 'coverage');
  for (const { id, text } of required) {
    for (const ref of list(coverage[id], `coverage.${id} (${text})`)) {
      check(ids.has(ref), `${id} must reference a delivered fact, unknown id ${ref}.`);
    }
  }
}

function graph(session, answers, references) {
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
  const lanes = new Map();
  // First appearance in the ordered facts establishes the step order, including branches.
  const order = [...new Set([...edges.flatMap(edge => [edge.from, edge.to]), ...roles])];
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
      node.col = Math.floor(order.indexOf(role.id) * Math.min(order.length, 6) / order.length);
    }
    return node;
  });
  if (!workflow) return { layout: { mode: 'auto' }, components: nodes, connections: edges };
  return { lanes: [...lanes.values()], nodes, edges, ...(answers.mainPath !== undefined ? { mainPath: answers.mainPath } : {}) };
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
  const body = graph(session, answers, references);
  const candidate = { schema_version: type === 'workflow' ? 2 : 1, diagram_type: type, meta, ...body };
  validateSchema(type, candidate);
  return candidate;
}
