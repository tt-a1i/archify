// Rule engine: every rule is a module exporting { code, dimension, severity,
// confidence, run({ graph, config, facts }) -> Finding[] } and optionally
// enabled(config, facts): a rule that is not configured, or whose input the
// extractor did not produce, does not run and is
// left out of `rules`, so "not checked" is never reported as "clean". Rules are independent —
// none reads another's output — and every threshold they use is echoed in
// the finding's evidence so a reader can re-check the call.
import { RULES, analyzeDuplicates, duplicateBlock as duplicate } from './rules/index.mjs';
import { createRangeDigest, fail } from '../core/index.mjs';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const PACKAGE = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export { RULES };
export { analyzeDuplicates, layerCounts, duplicateOptions, DUPLICATE_RULE, JSCPD_VERSION } from './rules/index.mjs';

export function evaluate(graph, config = {}, facts = null) {
  const suppressed = new Set(config.ignore || []);
  const diagnostics = [];
  let suppressedCount = 0;
  const active = RULES.filter((rule) => !rule.enabled || rule.enabled(config, facts));
  const duplicates = active.includes(duplicate) && !suppressed.has(duplicate.code) ? analyzeDuplicates(graph, config, facts) : null;
  for (const rule of active) {
    if (suppressed.has(rule.code)) { suppressedCount += 1; continue; }
    for (const finding of rule.run({ graph, config, facts, duplicates })) diagnostics.push({ id: '', ...finding });
  }
  // Deterministic output order; ids do not depend on it (see assignIds).
  diagnostics.sort((a, b) => compareText(a.code, b.code) || compareText(JSON.stringify(a.subject), JSON.stringify(b.subject)));
  assignIds(diagnostics, graph);
  if (facts) attachEvidenceDigests(diagnostics, graph, facts);
  const summary = { errors: 0, warnings: 0, info: 0 };
  const key = { error: 'errors', warning: 'warnings', info: 'info' };
  for (const d of diagnostics) summary[key[d.severity]] += 1;
  return {
    schema_version: 1,
    repository: graph.repository,
    rules: active.map((r) => r.code),
    summary: { ...summary, suppressed: suppressedCount },
    analysis: analysisContext({ graph, config, facts, active, suppressed, duplicates }),
    diagnostics,
  };
}

// What a run's findings depend on besides the source itself. Two runs are
// directly comparable only when these match: a finding that disappears after
// a rule was switched off, a threshold raised, the scan scope changed or a file
// stopped parsing was not fixed. lib/review.mjs compares two of these.
export function analysisContext({ graph, config = {}, facts = null, active = RULES, suppressed = new Set(config.ignore || []), duplicates = null }) {
  const excludedRoles = new Set(graph?.excluded?.roles || []);
  // Imported report transport is provenance; source adapters record their own
  // settings and coverage. It must not change the internal analyzer's context.
  const { schema_version: _ignored, external: _external, ...settings } = config || {};
  if (graph?.repository?.language !== 'ts') delete settings.typescript;
  // Kotlin-only source globs cannot affect another language's extraction,
  // because no non-Kotlin adapter reads .kt files: they stay out of the
  // comparability digest for non-Kotlin runs, even when a user wrote them.
  // Without this, adding Kotlin defaults would read as a config change for
  // every unchanged TypeScript/Python/Java comparison after upgrade.
  if (graph?.repository?.language !== 'kotlin') {
    const kotlinOnly = entry => typeof entry === 'string' && /\*\.kt$/.test(entry);
    if (Array.isArray(settings.include)) settings.include = settings.include.filter(entry => !kotlinOnly(entry));
    if (Array.isArray(settings.exclude)) settings.exclude = settings.exclude.filter(entry => !kotlinOnly(entry));
  }
  const goBuild = graph?.repository?.language === 'go' ? facts?.languageScope?.build : null;
  const tsProjects = graph?.repository?.language === 'ts' ? facts?.languageScope?.projects : null;
  const tsSdks = graph?.repository?.language === 'ts' ? facts?.languageScope?.sdks : null;
  const tsCompiledOutputs = graph?.repository?.language === 'ts' ? facts?.languageScope?.compiledOutputs : null;
  const cppBuild = ['c', 'cpp'].includes(graph?.repository?.language) ? facts?.languageScope?.build : null;
  return {
    analyzer: { name: PACKAGE.name, version: PACKAGE.version },
    language: graph?.repository?.language ?? null,
    adapter: graph?.repository?.adapter ?? null,
    adapterRevision: graph?.repository?.adapterRevision ?? null,
    // Key order is kept, not sorted: boundary layers and module groups are first-match
    // maps, so reordering them can change which layer or group owns a file. Reordering
    // any key therefore reads as a config change, which errs toward "not comparable".
    configDigest: sha256(JSON.stringify(graph?.grouping?.typescript ? { settings, moduleGrouping: graph.grouping.typescript } : settings)),
    ruleVersions: Object.fromEntries(active.filter((r) => !suppressed.has(r.code)).map((r) => [r.code, r.version ?? 1]).sort(([a], [b]) => compareText(a, b))),
    ...(duplicates ? { duplicates: duplicates.analysis } : {}),
    ...(tsProjects ? { tsProjects } : {}),
    ...(tsSdks ? { tsSdks } : {}),
    ...(tsCompiledOutputs ? { tsCompiledOutputs } : {}),
    ...(goBuild ? { goBuildScope: {
      goos: goBuild.goos, goarch: goBuild.goarch, cgo: goBuild.cgo, tests: goBuild.tests,
      tags: [...new Set(goBuild.tags || [])].sort(compareText),
      releaseTags: [...new Set(goBuild.releaseTags || [])].sort(compareText),
      toolTags: [...new Set(goBuild.toolTags || [])].sort(compareText),
    } } : {}),
    ...(cppBuild ? { cppBuildScope: {
      databaseSha256: cppBuild.databaseSha256, sysroot: cppBuild.sysroot, libclang: cppBuild.libclang,
      commands: cppBuild.units.map(unit => ({ file: unit.file, commandSha256: unit.commandSha256, status: unit.status })),
      excludedFiles: facts.languageScope.excludedFiles.map(item => item.file),
    } } : {}),
    coverage: {
      files: facts ? facts.files.filter((f) => !excludedRoles.has(f.role)).length : null,
      excludedRoles: [...excludedRoles].sort(compareText),
      parseErrors: facts?.parse_errors ? facts.parse_errors.map((e) => e.path).sort(compareText) : [],
    },
  };
}

// A finding id names the problem, not its position in the list: dimension
// prefix + a hash of the rule code and what the finding is about. Adding or
// fixing an unrelated finding leaves every other id unchanged, so ids can be
// compared across runs. Modules are identified by their grouping path, not by
// their generated id, which can change when another module's slug collides.
function assignIds(diagnostics, graph) {
  const anchors = moduleAnchors(graph);
  const taken = new Set();
  for (const d of diagnostics) {
    const identity = JSON.stringify([d.code, identityOf(d.subject, anchors)]);
    // Two findings with the same rule and subject should not exist; if one
    // ever does, the later one (in the deterministic order) is disambiguated.
    let id = idFor(d.dimension, identity);
    for (let n = 2; taken.has(id); n += 1) id = idFor(d.dimension, `${identity}#${n}`);
    taken.add(id);
    d.id = id;
  }
}

// evidenceDigest pins a finding to the source it was computed from: a hash
// over the text of only the files the finding is about (the subject's files,
// every file of the subject's modules, or both ends of each import crossing a
// boundary or reaching inside a module; for a function, only that function's lines). Editing an unrelated file leaves it
// unchanged; repository.snapshotId changes on any edit and is too coarse to
// tell whether this finding's evidence is still current.
function attachEvidenceDigests(diagnostics, graph, facts) {
  const text = new Map((facts.files || []).map((f) => [f.path, f.sourceText]));
  const moduleFiles = new Map();
  for (const [file, id] of Object.entries(graph?.fileModules || {})) {
    if (!moduleFiles.has(id)) moduleFiles.set(id, []);
    moduleFiles.get(id).push(file);
  }
  const sourceDigests = new Map();
  const sourceLines = new Map();
  for (const d of diagnostics) {
    if (d.code === duplicate.code) {
      const digest = createRangeDigest(d.subject.locations, text);
      if (!digest) fail('duplicates/report-invalid', 'Duplicate source ranges could not be bound to the captured evidence.', { supportedFixes: ['regenerate the analysis and report the invalid range'] });
      d.evidenceDigest = digest;
      continue;
    }
    const files = [...new Set(subjectFiles(d, moduleFiles))].sort(compareText);
    if (!files.length) continue;
    const sub = d.subject || {};
    // A function finding covers only the function's own lines: edits elsewhere in the file keep it current.
    const span = typeof sub.function === 'string' && Number.isInteger(sub.line) && Number.isInteger(sub.endLine) ? [sub.line, sub.endLine] : null;
    const parts = files.map((f) => {
      const source = text.get(f);
      if (typeof source !== 'string') return [f, null];
      if (span) {
        // Keep the original split, including a final empty line, for digest parity.
        // Bound retained line arrays so large repositories keep baseline peak memory.
        let lines = sourceLines.get(f);
        if (lines) {
          sourceLines.delete(f);
          sourceLines.set(f, lines);
        } else {
          lines = source.split(/\r?\n/);
          if (sourceLines.size >= 8) sourceLines.delete(sourceLines.keys().next().value);
          sourceLines.set(f, lines);
        }
        return [f, sha256(lines.slice(span[0] - 1, span[1]).join('\n'))];
      }
      if (!sourceDigests.has(f)) sourceDigests.set(f, sha256(source));
      return [f, sourceDigests.get(f)];
    });
    d.evidenceDigest = { files, ...(span ? { lines: span } : {}), sha256: sha256(JSON.stringify(parts)) };
  }
}

function subjectFiles(finding, moduleFiles) {
  const subject = finding.subject;
  if (Array.isArray(subject?.files)) return subject.files;
  if (typeof subject?.file === 'string') return [subject.file];
  // A boundary or internal-leak finding is about the imports it cites: both ends of each.
  if (subject?.boundary || finding.code === 'coupling/internal-leak') return (finding.evidence?.imports || []).flatMap((i) => [i.file, i.to]);
  // Unresolved imports: the importing files and the files whose names made them suspect.
  if (finding.code === 'coupling/low-resolution') return [...(finding.evidence?.imports || []).map((i) => i.file), ...(finding.evidence?.providers || [])];
  const modules = Array.isArray(subject?.modules) ? subject.modules : typeof subject?.module === 'string' ? [subject.module] : [];
  return modules.flatMap((id) => moduleFiles.get(id) || []);
}

function sha256(text) { return createHash('sha256').update(text).digest('hex'); }

function idFor(dimension, identity) {
  return `${dimension.toUpperCase().slice(0, 4)}-${createHash('sha256').update(identity).digest('hex').slice(0, 12)}`;
}

function identityOf(subject, anchors) {
  const anchor = (id) => anchors.get(id) ?? `id:${id}`;
  if (Array.isArray(subject.locations) && subject.locations.every(l => typeof l.identity === 'string')) return { locations: subject.locations.map(l => l.identity).sort(compareText) };
  // A function is identified by file and qualified name, not by its lines, so edits above it keep its id.
  if (typeof subject?.file === 'string' && typeof subject?.function === 'string') return { file: subject.file, function: subject.function };
  if (Array.isArray(subject?.files)) return { files: [...subject.files].sort(compareText) };
  if (Array.isArray(subject?.modules)) return { modules: subject.modules.map(anchor).sort(compareText) };
  if (typeof subject?.module === 'string') return { module: anchor(subject.module) };
  return canonical(subject);
}

function moduleAnchors(graph) {
  const groups = new Set(graph?.grouping?.groups || []);
  const anchors = new Map();
  for (const m of graph?.modules || []) {
    // path '' is either a single root-level file (label = its path) or the root directory.
    const anchor = m.path ? (groups.has(m.path) ? `group:${m.path}` : `dir:${m.path}`) : m.label === '(root)' ? 'root' : `file:${m.label}`;
    anchors.set(m.id, anchor);
  }
  return anchors;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort(compareText).map((k) => [k, canonical(value[k])]));
  return value;
}

function compareText(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
