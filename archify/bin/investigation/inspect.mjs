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

export function excerpt(session, source, start, end) {
  const lines = source.lines ??= source.text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
  if (start < 1 || end < start || end > lines.length || end - start >= 100) {
    throw new Error(`Use 1–100 lines within ${source.path} (1–${lines.length}).`);
  }
  const existing = session.evidence.find(e => e.path === source.path && e.line === start && e.end_line === end);
  if (existing) return existing.id;
  const text = lines.slice(start - 1, end).join('\n');
  if (text.length > 12000) throw new Error('Source excerpt too large. Request a narrower range.');
  const id = 'E' + (session.evidence.length + 1);
  session.evidence.push({ id, path: source.path, line: start, end_line: end, text });
  return id;
}

function addRole(session, label, evidence) {
  const previous = session.roles.find(role => role.label === label && session.evidence.find(e => e.id === role.evidence[0]).path
    === session.evidence.find(e => e.id === evidence).path);
  if (previous) {
    if (!previous.evidence.includes(evidence)) previous.evidence.push(evidence);
    return previous.id;
  }
  const id = 'R' + (session.roles.length + 1);
  session.roles.push({ id, label, evidence: [evidence] });
  return id;
}

function addFact(session, fact) {
  session.facts.push({ id: 'F' + (session.facts.length + 1), ...fact });
}

async function investigate(session, files, query) {
  const range = session.searches.length && /^(.+):(\d+)(?:-(\d+))?$/.exec(query);
  const { ranked, terms, scanned, eligible } = readSources(session, files, query, range?.[1]);
  const scope = { query, scanned, eligible, bindings: 'lexical clues only' };
  session.searches.push(scope);
  if (range) {
    if (!ranked.length) throw new Error('No readable pinned text at that path.');
    excerpt(session, ranked[0], Number(range[2]), Number(range[3] ?? range[2]));
    return;
  }
  const relevant = text => terms.filter(term => text.toLowerCase().includes(term)).length;
  const selected = ranked.slice(0, 10);
  const byPath = new Map(selected.map(source => [source.path, source]));
  const around = (source, line) => {
    const lines = source.lines ??= source.text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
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
    const { boundCalls } = await import('./bindings.mjs');
    const calls = await boundCalls(scripts);
    scope.bindings = { language: 'JS/TS', files: scripts.map(s => s.path), resolved: calls.length };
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
    source.lines ??= source.text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
    let nearby = -100;
    for (const [i, text] of source.lines.entries()) {
      if (!text.trim() || text.length > 400) continue;
      const hits = relevant(text);
      if (hits) nearby = i;
      candidates.push({ source, line: i + 1, text, score: hits * 10 + (i - nearby < 16 ? 4 : 0) - priority });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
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
  for (const source of selected.slice(0, 5)) {
    if (session.evidence.some(e => e.path === source.path)) continue;
    const line = candidates.find(c => c.source === source)?.line || 1;
    const evidence = around(source, line);
    if (evidence) addRole(session, source.path, evidence);
  }
  scope.paths = selected.map(s => s.path);
}

export async function inspect(session, queries) {
  const files = tree(session);
  for (const query of queries) await investigate(session, files, query);
  session.questions = behaviors.map(({ id, ask }) => ({
    behavior: id, ask, facts: session.facts.filter(f => f.behavior === id || (id === 'entry' && f.binding)).map(f => f.id),
  }));
  return session;
}
