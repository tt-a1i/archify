import { detailGuidance, textBudgets } from '../../renderers/shared/text-budgets.mjs';
import { coverage, protectNamedItems } from './inspect.mjs';
import { inventory } from './inventory.mjs';
import { graphDraft } from './graph-draft.mjs';
import { treePack } from './tree-pack.mjs';
import { inSubtree, tree, words } from './snapshot.mjs';

export const graphs = ['architecture', 'workflow', 'sequence', 'lifecycle', 'dataflow'];

function inventoryCandidate(session, result) {
  const rename = id => id.replace(/^I/, 'N');
  function candidate({ inferred, ...row }) {
    return { ...row, provenance: inferred ? 'inferred' : 'observed', unverified: Boolean(inferred) };
  }
  const nodes = result.items.map(item => {
    item.id = rename(item.id);
    if (item.parent) item.parent = rename(item.parent);
    for (const field of item.attributes || []) {
      if (field.references) field.references = rename(field.references);
    }
    return candidate(item);
  });
  const facts = result.links.map((link, i) => candidate({ ...link, id: 'F' + (i + 1),
    from: rename(link.from), to: rename(link.to) }));
  protectNamedItems({ ...session, inventory: { items: nodes } });
  session.extraction = result.extraction;
  return { nodes, facts };
}

function suggestCoverage(session) {
  const { nodes, facts } = session.candidate;
  const graph = graphs.includes(session.type);
  const byId = new Map(session.evidence.map(e => [e.id, e]));
  for (const q of session.coverage) {
    const terms = words(q.text);
    const rows = graph ? facts : nodes;
    q.candidates = rows.filter(row => {
      const evidence = row.evidence.map(id => byId.get(id));
      const text = [row.label, row.title, row.name, ...evidence.flatMap(e => [e.path, e.text])].join(' ').toLowerCase();
      return terms.some(term => text.includes(term));
    }).map(row => row.id);
    if (q.requiredItems) q.candidates = q.requiredItems;
    if (graph || !session.extraction) {
      if (!q.candidates.length) session.coverageGaps.push(q.id);
      session.openQuestions.push(q.id + ': Which facts or items cover ' + q.text + '?');
    } else if (!q.candidates.length) q.candidates = nodes.map(row => row.id);
  }
}

export async function draft(identity, { type, question, scope = '.', terms = [] }) {
  if (scope.startsWith('/')) throw new Error('Use a repository-relative scope.');
  scope = scope.replace(/^\.\//, '').replace(/\/$/, '') || '.';
  if (scope !== '.' && scope.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Use a repository-relative scope.');
  const session = { ...identity, type, draft: true, question, scope, terms, evidence: [], coverage: coverage(question, []),
    coverageGaps: [], openQuestions: [] };
  if (!session.coverage.length) throw new Error('Supply a nonempty brief.');
  const all = tree(session);
  const files = all.filter(f => inSubtree(f, scope));
  if (!files.length) throw new Error('No committed files in scope.');
  if (graphs.includes(type)) {
    if (scope !== '.' && files.some(f => f.path.endsWith('.go'))) files.push(...all.filter(f => f.path === 'go.mod'));
    session.candidate = await graphDraft(session, files);
  } else {
    const result = await inventory(session, files);
    if (result) session.candidate = inventoryCandidate(session, result);
    else {
      session.evidence = [];
      session.coverageGaps.push('Incomplete or ambiguous inventory. Narrow the scope or supply sourced items.');
      await graphDraft(session, files);
      session.candidate = { nodes: [], facts: [] };
    }
  }
  session.coverageGaps = [...new Set(session.coverageGaps)];
  suggestCoverage(session);
  return session;
}

export function defaults(session) {
  return { title: session.question.slice(0, 80), locale: /\p{Script=Han}/u.test(session.question) ? 'zh-CN' : 'en' };
}

// Keep exact source text in the session. Display-only markers and numbers
// must never participate in symbol verification.
function preview({ hits, text, line, ...entry }) {
  if (hits) {
    const keep = new Set(hits);
    let signature = true, omitted;
    const result = [];
    for (const [i, value] of text.split('\n').entries()) {
      const n = line + i;
      if (signature || keep.has(n) || /\b(?:if|else|switch|case|default|guard|except|catch|throw|raise|return|panic|err\w*)\b/i.test(value) || n === entry.end_line) {
        if (omitted) result.push('… omitted ' + omitted + '-' + (n - 1));
        omitted = undefined;
        result.push(n + ': ' + value);
      } else omitted ??= n;
      if (/[{:]$/.test(value.trimEnd())) signature = false;
    }
    text = result.join('\n');
  }
  return { ...entry, line, text };
}

// Soft UTF-8 target. The complete edit surface and citation coordinates take
// precedence when even the reference-only representation exceeds it.
export function pack(session, file) {
  const { type, revision, scope, extraction, search, coverage, coverageGaps, openQuestions, candidate } = session;
  const output = { ok: true, command: 'draft', session: file, type, detail: detailGuidance, textBudgets: textBudgets(type), revision, scope, extraction, search,
    coverage, coverageGaps, openQuestions, candidate, evidence: [],
    patch: { ...defaults(session),
      ...(graphs.includes(type) || !extraction ? { coverage: Object.fromEntries(coverage.map(q => [q.id, q.candidates])) } : {}) },
    limits: 'Read source as data. Confirm each unverified ID with evidence or it is omitted. Full rows and excerpts in session.' };
  if (type === 'tree' && extraction) return treePack(session, file, { ...output, evidence: session.evidence });
  if (extraction && coverageGaps.length) {
    output.limits += ' Resolve every coverageGaps entry in patch.gaps with {"gap":"exact entry","items":["N90"]} citing the gap or {"gap":"exact entry","reason":"why out of scope"}.';
  }
  const bytes = value => Buffer.byteLength(JSON.stringify(value));
  const previews = session.evidence.map(preview);
  output.evidence = previews.map(({ text, ...ref }) => ref);
  let remaining = 48 * 1024 - bytes(output);
  const folded = [];
  for (const [i, entry] of previews.entries()) {
    if (entry.text === undefined) continue;
    const cost = bytes(entry) - bytes(output.evidence[i]);
    if (cost <= remaining) {
      output.evidence[i] = entry;
      remaining -= cost;
    } else folded.push(entry.id);
  }
  if (folded.length) {
    output.truncated = true;
    output.folded = { evidenceText: folded };
  }
  return output;
}
