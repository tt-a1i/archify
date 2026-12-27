import { inventory } from './inventory.mjs';
import { readSources, tree } from './snapshot.mjs';

const behaviors = [
  { id: 'entry', ask: 'Who starts the operation and what is accepted?', pattern: /\b(?:func|function|def|class|router|handler|export|route|public|fn)\b/i },
  { id: 'condition', ask: 'Which guard, default or setting enables each path?', pattern: /\b(?:if|unless|switch|case|default|config|enabled|env)\b|\?\?/i },
  { id: 'write', ask: 'What is persisted or sent, and when?', pattern: /(?:save|store|update|create|commit|write|publish|insert|enqueue|delete|send|persist)/i },
  { id: 'failure', ask: 'Which failures propagate, retry or leave partial state?', pattern: /\b(?:catch|throw|err|error|except|retry|rollback|panic)\b/i },
  { id: 'return', ask: 'What does the caller see on acceptance and on completion?', pattern: /\b(?:return|yield|respond|reply|response|status)\b/i },
];

export function coverage(question, extra) {
  const clauses = question.split(/[\n,;，；、。！？!?]+/u).map(text => text.trim()).filter(Boolean);
  return [...new Set([...clauses, ...extra])].map((text, i) => ({ id: 'Q' + (i + 1), text }));
}

function sourceLines(source) {
  return source.lines ??= source.text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
}

export function excerpt(session, source, start, end) {
  const lines = sourceLines(source);
  if (start < 1 || end < start || end > lines.length || end - start >= 100) {
    throw new Error(`Use 1–100 lines within ${source.path} (1–${lines.length}).`);
  }
  // path-contract-allow: git-path -- excerpt keys are case-sensitive Git tree paths at one revision.
  const existing = session.evidence.find(e => e.path === source.path && e.line === start && e.end_line === end);
  if (existing) return existing.id;
  const text = lines.slice(start - 1, end).join('\n');
  if (text.length > 12000) throw new Error('Source excerpt too large. Request a narrower range.');
  const id = 'E' + (session.evidence.length + 1);
  session.evidence.push({ id, path: source.path, line: start, end_line: end, text });
  return id;
}

function addRole(session, label, evidence) {
  const { path } = session.evidence.find(e => e.id === evidence);
  // path-contract-allow: git-path -- distinguish declarations in different Git tree entries.
  const previous = session.roles.find(role => role.label === label && role.path === path);
  if (previous) {
    if (!previous.evidence.includes(evidence)) previous.evidence.push(evidence);
    return previous.id;
  }
  const id = 'R' + (session.roles.length + 1);
  session.roles.push({ id, label, path, evidence: [evidence] });
  return id;
}

function addFact(session, fact) {
  session.facts.push({ id: 'F' + (session.facts.length + 1), ...fact });
}

async function investigate(session, files, query) {
  const range = session.searches.length > 0 && /^(.+):(\d+)(?:-(\d+))?$/.exec(query);
  const { ranked, terms, scanned, eligible } = readSources(session, files, query, range?.[1]);
  const scope = { query, scanned, eligible, bindings: 'lexical clues only' };
  session.searches.push(scope);
  if (range) {
    if (!ranked.length) throw new Error('No readable pinned text at that path.');
    excerpt(session, ranked[0], Number(range[2]), Number(range[3] ?? range[2]));
    return;
  }
  const relevant = text => {
    const lower = text.toLowerCase();
    return terms.filter(term => lower.includes(term)).length;
  };
  const selected = ranked.slice(0, 10);
  const byPath = new Map(selected.map(source => [source.path, source]));
  const around = (source, line) => {
    const lines = sourceLines(source);
    const start = Math.max(1, line - 3), end = Math.min(lines.length, line + 4);
    if (lines.slice(start - 1, end).join('\n').length > 1800) return null;
    return excerpt(session, source, start, end);
  };
  let budget = 280000;
  const scripts = selected.filter(source => {
    if (!/\.[cm]?[jt]sx?$/i.test(source.path) || source.text.length > budget) return false;
    budget -= source.text.length;
    return true;
  });
  if (scripts.length) {
    const { analyze } = await import('./bindings.mjs');
    let calls = [];
    try {
      calls = (await analyze(scripts, 'ts')).calls;
      scope.bindings = { language: 'JS/TS', files: scripts.map(s => s.path), resolved: calls.length };
    } catch (error) {
      scope.bindings = { unavailable: error.code || 'capture failed', fallback: 'lexical clues only' };
    }
    calls.sort((a, b) => relevant(b.target.name) - relevant(a.target.name));
    for (const call of calls.slice(0, 4)) {
      const site = around(byPath.get(call.file), call.line);
      const declaration = around(byPath.get(call.target.file), call.target.line);
      if (!site || !declaration) continue;
      const from = addRole(session, call.file, site);
      const to = addRole(session, call.target.name, declaration);
      addFact(session, { from, to, label: call.target.name, binding: call.resolution, evidence: [site, declaration] });
    }
  }
  const candidates = [];
  for (const [priority, source] of selected.entries()) {
    let nearby = -100;
    for (const [i, text] of sourceLines(source).entries()) {
      if (!text.trim() || text.length > 400) continue;
      const hits = relevant(text);
      if (hits) nearby = i;
      candidates.push({ source, line: i + 1, text, score: hits * 10 + (i - nearby < 16 ? 4 : 0) - priority });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  // Preserve the body around the best entry match, even when generic error
  // handling in other files scores higher than a nearby guard or return.
  const entry = candidates.find(c => behaviors[0].pattern.test(c.text) && relevant(c.text));
  if (entry) {
    const { source, line } = entry;
    const lines = sourceLines(source);
    const end = Math.min(line + 31, lines.length);
    if (end > line + 4 && lines.slice(line - 1, end).join('\n').length <= 3500) {
      const evidence = excerpt(session, source, line, end);
      const owner = addRole(session, source.path, evidence);
      addFact(session, { behavior: 'entry', owner, line, clue: entry.text.trim().slice(0, 180), evidence: [evidence] });
    }
  }
  for (const { id, pattern } of behaviors) {
    const matches = candidates.filter(c => pattern.test(c.text));
    for (const candidate of matches.slice(0, 2)) {
      const { source, line, text } = candidate;
      const evidence = around(source, line);
      if (!evidence) continue;
      const owner = addRole(session, source.path, evidence);
      addFact(session, { behavior: id, owner, line, clue: text.trim().slice(0, 180), evidence: [evidence] });
    }
  }
  const excerpted = new Set(session.evidence.map(e => e.path));
  for (const source of selected.slice(0, 5)) {
    if (excerpted.has(source.path)) continue;
    const line = candidates.find(c => c.source === source)?.line || 1;
    const evidence = around(source, line);
    if (evidence) addRole(session, source.path, evidence);
  }
  scope.paths = selected.map(s => s.path);
}

// Pin unique, explicitly named inventory entries. An arbitrary other selected
// item cannot satisfy a request that names a particular table or class.
export function protectNamedItems(session) {
  const byName = new Map();
  for (const item of session.inventory.items) {
    const name = (item.label ?? item.name ?? item.title).toLowerCase();
    byName.set(name, byName.has(name) ? null : item.id);
  }
  for (const requirement of session.coverage) {
    const tokens = requirement.text.toLowerCase().match(/[\w.-]+/g) || [];
    const ids = [...new Set(tokens.map(token => byName.get(token)).filter(Boolean))];
    if (ids.length) requirement.requiredItems = ids;
  }
}

export async function inspect(session, queries) {
  const files = tree(session);
  if (!session.searches.length && ['tree', 'class', 'erd', 'timeline', 'waterfall'].includes(session.type)) {
    session.inventory = await inventory(session, files);
    if (session.inventory) {
      session.searches.push({ query: session.question, source: session.inventory.extraction.source });
      protectNamedItems(session);
      session.questions = session.coverage.map(q => ({ ...q, ask: 'Which extracted items cover this requirement?' }));
      return session;
    }
    session.fallback = 'No supported inventory. Answer with evidence-backed items and relationships.';
  }
  for (const query of queries) {
    const resolved = session.searches.length ? session.coverage.find(q => q.id === query)?.text ?? query
      : session.coverage.map(q => q.text).join(' ');
    await investigate(session, files, resolved);
  }
  if (session.inventory) return session;
  session.questions = behaviors.map(({ id, ask }) => ({
    behavior: id, ask, facts: session.facts.filter(f => f.behavior === id || (id === 'entry' && f.binding)).map(f => f.id),
  }));
  return session;
}
