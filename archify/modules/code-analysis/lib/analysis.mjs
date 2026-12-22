// Code Analysis as a library: the three data stages (extract → graph →
// evaluate) plus config, baseline and comparison loading. Every stage is a pure
// JSON → JSON step with a schema, so a result can be inspected or diffed. The
// page-building stage that turns these into the analysis view lives in
// overlay/page.mjs: this file must not import overlay/, which builds on it.
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { otherLanguageFiles, selectAdapter } from '../extract/index.mjs';
import { fail } from '../core/index.mjs';
import { schemaErrors } from '../schemas/index.mjs';
import { buildModuleGraph } from '../graphs/module.mjs';
import { evaluate } from '../evaluate/index.mjs';
import { validateBaseline } from './review.mjs';
import { importExternal } from './external.mjs';
import { factsSnapshotId, stableJson } from './snapshot.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export { stableJson };

export function loadConfig(explicit) {
  const defaults = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'config', 'defaults.json'), 'utf8'));
  if (!explicit) return defaults;
  if (!fs.existsSync(explicit)) fail('cli/config-missing', `Config file not found: ${explicit}`, {
    subject: { option: '--config' }, evidence: { path: explicit }, supportedFixes: ['pass an existing JSON file'],
  });
  let custom;
  try { custom = JSON.parse(fs.readFileSync(explicit, 'utf8')); } catch (error) {
    fail('cli/config-invalid', `${explicit} is not valid JSON.`, { subject: { option: '--config' }, evidence: { path: explicit, reason: error.message }, supportedFixes: ['fix the JSON syntax'] });
  }
  if (!isPlainObject(custom)) fail('cli/config-invalid', `${explicit} must contain a JSON object.`, { subject: { option: '--config' }, evidence: { path: explicit }, supportedFixes: ['wrap the settings in { … }'] });
  return mergeConfig(defaults, custom);
}

// Config merge rules, applied at every depth:
//   - objects merge key by key, so `{"rules": {"complexity": {"function": {"warning": {"complexity": 30}}}}}`
//     changes one threshold and keeps every other default;
//   - arrays replace the default array as a whole (`exclude`, `include`, `ignore`, a role's globs):
//     list every pattern you want, defaults included;
//   - scalars and `null` replace the default value.
// Rules are turned off with `ignore: ["rule/code"]`; nothing else disables a rule.
export function mergeConfig(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) return clone(override);
  const out = clone(base);
  for (const [key, value] of Object.entries(override)) {
    out[key] = isPlainObject(value) && isPlainObject(out[key]) ? mergeConfig(out[key], value) : clone(value);
  }
  return out;
}

function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }

// Counts for receipts and the CLI summary; the full lists are in review.json.
export function reviewSummary(review) {
  return {
    baseline: review.baseline ? { entries: review.baseline.entries, accepted: review.baseline.accepted.length, changed: review.baseline.changed.length, due: (review.baseline.due || []).length, ...(review.baseline.asOf ? { asOf: review.baseline.asOf } : {}), stale: review.baseline.stale.length } : null,
    comparison: review.comparison ? { comparable: review.comparison.comparable, new: review.comparison.new.length, notDetected: review.comparison.notDetected.length, fixed: review.comparison.notDetected.length, evidenceChanged: review.comparison.evidenceChanged.length, unchanged: review.comparison.unchanged } : null,
  };
}

export function readJsonInput(file, what) {
  if (!file) fail('cli/input-missing', `${what} requires an input file argument.`, { supportedFixes: ['pass the JSON file path'] });
  if (!fs.existsSync(file)) fail('cli/input-invalid', `Not a file: ${file}`, { subject: { file }, supportedFixes: ['pass an existing JSON file'] });
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) {
    fail('cli/input-not-json', `${file} is not valid JSON.`, { subject: { file }, evidence: { reason: error.message }, supportedFixes: ['regenerate the input'] });
  }
}

// Stage 1: source → raw facts (files, imports, symbols, unresolved counters).
export function extractFacts(root, { language = null, config = null, onCapture, capturedOnly = false } = {}) {
  if (!root) fail('cli/root-missing', 'a <repo-root> is required.', { supportedFixes: ['pass a directory path'] });
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) fail('cli/root-invalid', `Not a directory: ${root}`, {
    subject: { root }, supportedFixes: ['pass an existing directory'],
  });
  const cfg = config && typeof config === 'object' ? config : loadConfig(config);
  const adapter = selectAdapter(root, cfg, language);
  const facts = adapter.extract(root, cfg, { onCapture, capturedOnly });
  facts.repository.snapshotId = factsSnapshotId(facts);
  const errors = schemaErrors('raw-facts', facts);
  if (errors.length) fail('extract/schema-invalid', 'Extractor output violates raw-facts.schema.json.', {
    subject: { adapter: adapter.id }, evidence: { errors: errors.slice(0, 20) }, supportedFixes: ['this is an analyzer bug; report it with the evidence'],
  });
  return { adapter: adapter.id, facts, config: cfg, otherLanguages: otherLanguageFiles(root, cfg, adapter.id) };
}

// Stage 2: raw facts → module graph.
export function buildGraph(facts, config) {
  const factErrors = schemaErrors('raw-facts', facts);
  if (factErrors.length) fail('graphs/input-schema-invalid', 'Input does not conform to raw-facts.schema.json.', {
    evidence: { errors: factErrors.slice(0, 20) }, supportedFixes: ['regenerate the raw facts'],
  });
  const graph = buildModuleGraph(facts, config);
  const errors = schemaErrors('module-graph', graph);
  if (errors.length) fail('graphs/schema-invalid', 'Module graph violates module-graph.schema.json.', {
    subject: {}, evidence: { errors: errors.slice(0, 20) }, supportedFixes: ['this is an analyzer bug; report it with the evidence'],
  });
  return graph;
}

// Stage 3: module graph (+ facts) → findings.
export function evaluateGraph(graph, config, facts = null, { root = null } = {}) {
  const graphErrors = schemaErrors('module-graph', graph);
  if (graphErrors.length) fail('evaluate/input-schema-invalid', 'Input does not conform to module-graph.schema.json.', { evidence: { errors: graphErrors.slice(0, 20) }, supportedFixes: ['regenerate the module graph'] });
  validateFacts(graph, facts);
  const findings = evaluate(graph, config, facts);
  if (config?.external != null) {
    if (!root) fail('external/root-required', 'External diagnostic imports need the analyzed repository root.', { supportedFixes: ['pass { root } to evaluateGraph, or use code-analysis check/serve'] });
    const imported = importExternal({ root, config, facts });
    if (imported.sources.length) {
      findings.analysis.external = imported.sources;
      findings.diagnostics.push(...imported.diagnostics.filter((d) => !(config.ignore || []).includes(d.code)));
      findings.diagnostics.sort((a, b) => a.code.localeCompare(b.code, 'en') || a.id.localeCompare(b.id, 'en'));
      findings.rules = [...new Set([...findings.rules, ...imported.sources.map((s) => s.code)])].sort();
      for (const code of new Set(imported.sources.map((s) => s.code))) {
        if ((config.ignore || []).includes(code)) { findings.summary.suppressed += 1; continue; }
        findings.analysis.ruleVersions[code] = imported.sources.find((s) => s.code === code).adapterRevision;
      }
      for (const key of ['errors', 'warnings', 'info']) findings.summary[key] = 0;
      const severityKey = { error: 'errors', warning: 'warnings', info: 'info' };
      for (const d of findings.diagnostics) findings.summary[severityKey[d.severity]] += 1;
    }
    if (imported.evidenceFiles.length) findings.externalEvidence = imported.evidenceFiles;
  }
  const errors = schemaErrors('findings', findings);
  if (errors.length) fail('evaluate/schema-invalid', 'Findings violate findings.schema.json.', { evidence: { errors: errors.slice(0, 20) }, supportedFixes: ['this is an analyzer bug; report it with the evidence'] });
  return findings;
}

export function validateFacts(graph, facts) {
  if (!facts) return;
  const errors = schemaErrors('raw-facts', facts);
  if (errors.length) fail('input/facts-incompatible', 'Raw facts violate the schema or reference invariants.', { evidence: { errors: errors.slice(0, 20) }, supportedFixes: ['regenerate raw-facts and module-graph together'] });
  for (const key of ['root', 'revision', 'language', 'sourceKind', 'baseRevision', 'snapshotId']) {
    if (graph.repository[key] !== undefined && graph.repository[key] !== facts.repository?.[key]) errors.push({ path: `/repository/${key}`, message: 'must match module-graph input' });
  }
  if (graph.fileModules && Array.isArray(facts.files)) {
    const roles = new Set(graph.excluded.roles);
    const files = new Set();
    const linesByModule = new Map();
    for (const file of facts.files) {
      if (roles.has(file.role)) continue;
      files.add(file.path);
      const id = graph.fileModules[file.path];
      linesByModule.set(id, (linesByModule.get(id) ?? 0) + file.loc);
    }
    if (graph.excluded.files !== facts.files.length - files.size) {
      errors.push({ path: '/excluded/files', message: 'must match excluded raw-facts files' });
    }
    graph.modules.forEach((module, index) => {
      if ((linesByModule.get(module.id) ?? 0) !== module.loc) {
        errors.push({ path: `/modules/${index}/loc`, message: 'must match raw-facts lines in owned files' });
      }
    });
    const ownership = Object.keys(graph.fileModules);
    // Reconcile dependency aggregates using the supplied, validated ownership map.
    // Evidence samples and ordering are deliberately not part of this comparison.
    const aggregates = new Map();
    for (const imp of facts.imports) {
      if (!imp.resolved) continue;
      const from = graph.fileModules[imp.from], to = graph.fileModules[imp.to];
      if (from === undefined || to === undefined || from === to) continue;
      const key = JSON.stringify([from, to]);
      if (!aggregates.has(key)) aggregates.set(key, { weight: 0, kinds: { eager: 0 } });
      const aggregate = aggregates.get(key);
      aggregate.weight += 1;
      for (const kind of [imp.kind, ...['lazy', 'conditional', 'typeOnly', 'implicit'].filter((flag) => imp[flag])]) {
        aggregate.kinds[kind] = (aggregate.kinds[kind] || 0) + 1;
      }
      if (!['java', 'kotlin', 'rust', 'c', 'cpp'].includes(facts.repository.language) && !imp.lazy && !imp.conditional && !imp.typeOnly && !(facts.repository.language === 'ts' && imp.kind === 'dynamic')) aggregate.kinds.eager += 1;
    }
    const mismatch = graph.edges.length !== aggregates.size || graph.edges.some((edge) => {
      const expected = aggregates.get(JSON.stringify([edge.from, edge.to]));
      if (!expected || expected.weight !== edge.weight) return true;
      // Legacy graphs may omit eager; compare every other count and explicit eager counts.
      const keys = new Set([...Object.keys(expected.kinds), ...Object.keys(edge.kinds)]);
      return [...keys].some((key) => !(key === 'eager' && edge.kinds.eager === undefined)
        && (expected.kinds[key] || 0) !== (edge.kinds[key] || 0));
    });
    if (mismatch) errors.push({ path: '/edges', message: 'must match aggregated raw-facts imports' });
    if (ownership.length !== files.size || ownership.some((f) => !files.has(f))) errors.push({ path: '/files', message: 'must match module-graph file ownership' });
  }
  if (errors.length) fail('input/facts-incompatible', 'Raw facts are invalid or do not match the module graph.', { evidence: { errors: errors.slice(0, 20) }, supportedFixes: ['regenerate raw-facts and module-graph together'] });
}

// Baseline file → validated document, or null when none was given.
export function loadBaseline(file) {
  return file ? validateBaseline(readJsonInput(file, 'analysis --baseline'), file) : null;
}

// Publish a complete, validated baseline so a failed write preserves the old one.
export function saveBaseline(file, document) {
  validateBaseline(document, file);
  const target = fs.existsSync(file) ? fs.realpathSync(file) : path.resolve(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.next-${randomBytes(8).toString('hex')}`;
  try {
    fs.writeFileSync(temporary, stableJson(document), { flag: 'wx' });
    fs.renameSync(temporary, target);
  } finally { fs.rmSync(temporary, { force: true }); }
}

// Previous findings.json → document, or null when there is none or it is not
// a readable findings document (a comparison is optional, never a failure).
// With `strict` (an explicitly requested comparison), an unreadable or invalid
// file is an input error instead: silently comparing with nothing would let a
// `--new-only` gate pass on a corrupted artifact.
export function loadPrevious(file, { strict = false } = {}) {
  if (strict) {
    const doc = readJsonInput(file, 'check --compare');
    const errors = schemaErrors('findings', doc);
    if (errors.length) fail('cli/input-invalid', `${file} is not a findings.json document.`, { subject: { option: '--compare', file }, evidence: { errors: errors.slice(0, 20) }, supportedFixes: ['pass the findings.json written by an earlier analysis run'] });
    return doc;
  }
  if (!file || !fs.existsSync(file)) return null;
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    return schemaErrors('findings', doc).length ? null : doc;
  } catch { return null; }
}
