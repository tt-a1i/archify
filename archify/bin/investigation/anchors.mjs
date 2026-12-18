import { tokens } from './repository-index.mjs';
import { inSubtree } from './snapshot.mjs';

// Hints influence retrieval only. They never change the brief, required
// coverage, inventory scope or symbol verification.
export function hints(terms, coverage) {
  const global = [], byClause = {};
  for (const group of terms.flatMap(value => value.split(';'))) {
    const match = /^\s*(Q\d+)\s*:(.*)$/i.exec(group);
    const id = match?.[1].toUpperCase();
    if (id && !coverage.some(q => q.id === id)) throw new Error('Unknown --terms clause ' + id);
    const values = (match?.[2] ?? group).split(',').map(value => value.trim()).filter(Boolean);
    if (!values.length) throw new Error('Supply nonempty search terms.');
    if (id) (byClause[id] ??= []).push(...values);
    else global.push(...values);
  }
  return { global, byClause, all: [...new Set([...global, ...Object.values(byClause).flat()])] };
}

export function entrySeeds(index, session, allowed, scores) {
  const seeds = new Set();
  for (const name of new Set(session.entry)) {
    const key = name.replace(/^\.\//, '').replace(/\/$/, '');
    const files = new Set();
    for (const [id, file] of index.paths.entries()) {
      // path-contract-allow: git-path -- Entries are case-sensitive keys in the pinned Git tree.
      if (allowed[id] && (file.path === key || inSubtree(file, key))) files.add(id);
    }
    const matches = [];
    for (const [id, doc] of index.docs.entries()) {
      if (!allowed[doc.file]) continue;
      if (files.size ? files.has(doc.file) : doc.name === name || doc.qualified === name) matches.push(id);
    }
    if (!matches.length) throw new Error('Unknown in-scope --entry ' + name);
    matches.sort((a, b) => scores[b] - scores[a] || Number(!!index.docs[b].name) - Number(!!index.docs[a].name));
    seeds.add(matches[0]);
    for (const id of matches.slice(0, 8)) scores[id] += id === matches[0] ? 250 : 60;
  }
  return [...seeds];
}

// Collect whole identifier and phrase matches separately from BM25. Each
// part must occur in the same declaration. Common fragment matches alone
// should not displace a rare compound identifier.
export function anchorScores(index, groups, allowed, parts, coverage) {
  const boosts = new Float32Array(index.docs.length);
  const matches = new Map();
  for (const phrase of groups.all) {
    const words = [...new Set(tokens(phrase))];
    const exact = phrase.toLowerCase();
    const pieces = words.filter(t => t !== exact);
    const required = pieces.length ? pieces : words;
    if (!required.length) continue;
    const clauses = coverage.flatMap((q, i) => groups.byClause[q.id]?.includes(phrase)
      || (coverage.length === 1 && groups.global.includes(phrase)) ? [parts[i]] : []);
    // Mask out path-only postings when matching behavior in bodies.
    const counts = new Map();
    for (const term of required) {
      if (!Object.hasOwn(index.postings, term)) continue;
      for (const code of index.postings[term].split(',')) {
        const id = code >>> 8;
        if (code & 0xbf) counts.set(id, (counts.get(id) || 0) + 1);
      }
    }
    const pool = new Map();
    for (const [id, count] of counts) if (count === required.length) pool.set(id, 1);
    if (Object.hasOwn(index.postings, exact)) {
      for (const code of index.postings[exact].split(',')) {
        if (code & 0xbf) pool.set(code >>> 8, code & 128 ? 5 : 3);
      }
    }
    const idf = Math.min(6, Math.log(1 + index.docs.length / (1 + pool.size)));
    for (const [id, strength] of pool) {
      if (!allowed[index.docs[id].file]) continue;
      const score = idf * strength * (pieces.length ? 4 : 2);
      boosts[id] += score;
      for (const clause of clauses) clause[id] += score;
    }
    matches.set(phrase, pool);
  }
  return { boosts, matches };
}
