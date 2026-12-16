// Overlay: layer Bauify's module facts onto an Archify-delivered HTML.
//
// The delivered artifact is never modified; a new file is written next to it.
// The overlay adds one toolbar button ("Code analysis"). When it is on, the
// authored diagram and guided views recede and every mapped component gets a
// status ring around its box: pulsing red for an error (a circular dependency),
// amber when a rule warns (deferred cycle, hub, complex function), blue when only
// informational facts exist, green when nothing fired, grey when no code maps to it.
// The left column opens on a project overview (verdict, up to three findings
// to look at first, every finding by rule, coverage, and the colour key);
// opening a finding there switches the shared reading column and dims the
// components it does not involve. Clicking a component replaces the overview
// with that component's panel, which links back to it.
// Clicking a component opens a panel with the indicators, the mapped modules,
// every file with its LOC and import counts, and the module edges with
// file:line evidence. Clicking an indicator switches to a problem page with the
// findings behind it and a small diagram Bauify draws to explain them (the
// cycle ring, the hub star, the in/out bars). Every file:line a finding
// cites is a button; with --source the lines around it are embedded and open
// in the same reading column with the line highlighted. No import lines are drawn on
// the authored diagram itself.
// The whole Bauify dataset (module graph plus per-file facts) is embedded in
// the page so future findings can attach to a file without re-running.
// `findings` lists every finding once, with the modules and components it
// touches; a finding whose modules are on no component has componentIds []
// and is still listed, so a project-level view never loses it.
// Nothing in the authored IR is changed or inferred.
import fs from 'node:fs';
import { standaloneShell } from './standalone.mjs';
import { analysisLocale, messagesFor, createTranslator } from './i18n.mjs';
import { architectureHandoff } from './architecture-handoff.mjs';
import path from 'node:path';
import { fail } from '../core/index.mjs';
import { sourceChanges } from './source-changes.mjs';
import { buildOverview } from './overview.mjs';
import { buildTaskPayloads } from '../lib/task.mjs';
import { reviewTargetDigest } from '../lib/review.mjs';
import { buildAtlas, buildAtlas3dDetail, ATLAS_CSS, ATLAS_JS, ATLAS3D_CSS, ATLAS3D_JS, threeJs } from './atlas.mjs';
import { createTaskId } from '../lib/task-id.mjs';
import { evaluateVerification } from '../lib/verification.mjs';
import { clientAsset } from './client-assets.mjs';
import { resolveMapping } from '../lib/diagram-mapping.mjs';


export function alignDiagram({ ir, graph, map = null, facts = null, findings = [], run = {} }) {
  const modules = new Map(graph.modules.map((m) => [m.id, m]));
  const mapping = ir ? resolveMapping(ir, graph, map) : new Map();
  const claimed = new Set([...mapping.values()].flat());
  const owners = new Map();
  for (const [cid, ids] of mapping) for (const id of ids) {
    if (!owners.has(id)) owners.set(id, []);
    owners.get(id).push(cid);
  }
  const ambiguousModules = [...owners]
    .filter(([, ids]) => ids.length > 1)
    .map(([id, ids]) => ({ id, components: ids.sort() }))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const uniqueOwner = new Map([...owners].filter(([, ids]) => ids.length === 1).map(([id, ids]) => [id, ids[0]]));
  const fileIndex = indexFiles(graph, facts);
  const findingsByFile = new Map();
  for (const f of findings) {
    for (const file of findingFiles(f)) (findingsByFile.get(file) || findingsByFile.set(file, []).get(file)).push(f);
  }

  // Indicators and the diagram rings show open findings: a warning or info
  // accepted in the baseline (with unchanged evidence) stays listed but does not
  // colour the diagram. An accepted error keeps its red ring: the baseline stops
  // it from failing CI, it does not make the structure sound.
  const accepted = new Set(Object.entries(run.review ? run.review.findings : {}).filter(([, r]) => r.status === 'accepted').map(([id]) => id));
  const openFindings = findings.filter((f) => !accepted.has(f.id) || f.severity === 'error');
  const components = (ir?.components || []).map((c) => {
    const ids = mapping.get(c.id) || [];
    const mods = ids.map((id) => modules.get(id)).filter(Boolean);
    const set = new Set(ids);
    const unique = new Set(ids.filter((id) => uniqueOwner.get(id) === c.id));
    const filePaths = new Set(ids.flatMap((id) => (fileIndex.get(id) || []).map((f) => f.path)));
    const outgoing = aggregate(graph.edges.filter((e) => unique.has(e.from) && !unique.has(e.to)), 'to', uniqueOwner, owners);
    const incoming = aggregate(graph.edges.filter((e) => unique.has(e.to) && !unique.has(e.from)), 'from', uniqueOwner, owners);
    const internal = graph.edges.filter((e) => unique.has(e.from) && unique.has(e.to)).reduce((n, e) => n + e.weight, 0);
    const componentFindings = findings.filter((f) => touches(f, set, c.id, filePaths));
    return {
      id: c.id,
      label: c.label,
      ambiguousModules: ids.filter((id) => owners.get(id)?.length > 1).sort(),
      modules: mods.map((m) => ({ id: m.id, label: m.label, path: m.path, files: m.files, loc: m.loc, fanIn: m.fanIn, fanOut: m.fanOut, instability: m.instability, entry: m.entry })),
      files: mods.reduce((n, m) => n + m.files, 0),
      loc: mods.reduce((n, m) => n + m.loc, 0),
      internalImports: internal,
      outgoing,
      incoming,
      fileList: ids.flatMap((id) => (fileIndex.get(id) || []).map((f) => ({ ...f, module: id }))).map((f) => ({ ...f, findings: findingsByFile.get(f.path) || [] })),
      findings: componentFindings,
      indicators: indicators(set, mods, openFindings, uniqueOwner, filePaths, run, componentFindings, accepted),
    };
  });

  // Component-level edges (deduplicated, both directions kept separately).
  const edgeMap = new Map();
  for (const c of components) for (const o of c.outgoing) if (o.component) {
    const key = `${c.id}>${o.component}`;
    edgeMap.set(key, { from: c.id, to: o.component, weight: o.weight, evidence: o.evidence });
  }
  const edges = [...edgeMap.values()].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1));
  const declared = new Set((ir?.connections || []).filter((c) => c && typeof c.from === 'string' && typeof c.to === 'string').map((c) => `${c.from}>${c.to}`));
  // Whether the diagram draws each code-level edge: the analysis page marks the ones it does not.
  for (const e of edges) e.declared = declared.has(`${e.from}>${e.to}`);
  const undeclaredEdges = edges.filter((e) => !e.declared);
  const unmapped = graph.modules.filter((m) => !claimed.has(m.id)).map((m) => ({ id: m.id, label: m.label, path: m.path, files: m.files, loc: m.loc, fanIn: m.fanIn, fanOut: m.fanOut, fileList: (fileIndex.get(m.id) || []).map((f) => ({ ...f, module: m.id })) }));
  const fileModule = facts
    ? new Map([...fileIndex].flatMap(([id, list]) => list.map((f) => [f.path, id])))
    : new Map(Object.entries(graph.fileModules || {}));
  const reviewed = run.review ? run.review.findings : {};
  const listed = findings.map((f) => ({
    ...(reviewed[f.id] ? { review: reviewed[f.id] } : {}),
    ...f,
    reviewTarget: reviewTargetDigest(f),
    moduleIds: findingModules(f, fileModule),
    componentIds: components.filter((c) => c.findings.includes(f)).map((c) => c.id),
  }));
  const mapped = components.filter((c) => c.modules.length).length;
  return { components, edges, undeclaredEdges, unmapped, listed, mapped, ambiguousModules };
}

export function buildOverlay({ ir, graph, html, map, facts = null, findings = [], findingsDocument = null, sourceRoot = null, run = {}, writeSnippet = null }) {
  const pr = run.pullRequest;
  const tr = createTranslator(messagesFor(run.locale));
  if (!ir) html = standaloneShell({ locale: run.locale, title: pr ? pr.repository + ' · ' + (pr.local ? tr('Pinned local review') : pr.simulation ? tr('PR analysis · local simulation') : '#' + pr.number) : path.basename(sourceRoot || graph.repository.root || 'Repository') });
  if (ir && (!html.includes('data-node-id=') || !html.includes('class="toolbar"'))) {
    fail('overlay/not-archify-html', 'The HTML does not look like an Archify architecture artifact.', {
      evidence: { hasNodes: html.includes('data-node-id='), hasToolbar: html.includes('class="toolbar"') },
      supportedFixes: ['pass the HTML written by `archify deliver architecture`'],
    });
  }
  const { components, edges, unmapped, listed, mapped, ambiguousModules } = alignDiagram({ ir, graph, map, facts, findings, run });

  const payload = {
    generator: 'bauify',
    ui: { mode: ir ? 'diagram' : 'standalone', locale: analysisLocale(run.locale || ir?.meta?.locale), messages: messagesFor(run.locale || ir?.meta?.locale), resume: run.resume || null, openByDefault: run.openAnalysis === true },
    repository: graph.repository,
    pullRequest: pr ? Object.fromEntries(Object.entries(pr).filter(([key]) => key !== 'headSources')) : null,
    unresolved: graph.unresolved,
    excluded: graph.excluded,
    totals: { modules: graph.modules.length, edges: graph.edges.length, files: facts ? facts.files.length : null, findings: findings.length },
    hasFileFacts: Boolean(facts),
    components,
    edges,
    unmapped,
    ambiguousModules,
    findings: listed,
    verification: run.verification || null,
    tasks: facts && findingsDocument ? buildTaskPayloads({ findings: findingsDocument, facts, review: run.review }) : {},
    overview: buildOverview({ findings: listed, graph, facts, unmapped: ir ? unmapped : [], ambiguousModules, run, diagram: Boolean(ir) }),
    snippets: sourceRoot ? collectSnippets(findings, sourceRoot, components.concat(unmapped.filter((m) => listed.some((f) => (f.moduleIds || []).includes(m.id))), { fileList: [...(run.pullRequest?.changedFiles || []).map(file => ({ path: file.path })), ...(run.pullRequest?.impact?.records || []).flatMap(record => record.locations.map(item => ({ path: item.file }))), ...(pr?.componentDrift?.edges || []).flatMap(edge => [...edge.base, ...edge.head])] }), facts, findingsDocument?.externalEvidence, run.pullRequest, writeSnippet) : {},
  };

  payload.architectureBrief = architectureHandoff({ overview: payload.overview, repository: graph.repository, locale: run.locale || ir?.meta?.locale, diagram: Boolean(ir) });

  // The Atlas view needs raw facts (files, dependencies, functions); without them only the Classic view exists.
  const atlas = buildAtlas({ graph, facts, findings, review: run.review });
  // Its data precedes the Classic script, which offers the Atlas button only when the data is present.
  const atlasData = atlas ? `<script type="application/json" id="bauify-atlas-data">${scriptSafeJson(atlas)}</script>\n` : '';
  // Below a diagram, Atlas 3D is the second option: its detail and three.js (inert
  // text, run on first open) precede the Atlas script, which offers the option only when they are present.
  const atlas3d = atlas && ir
    ? `<script type="application/json" id="bauify-atlas3d-data">${scriptSafeJson(buildAtlas3dDetail({ findings, document: findingsDocument }))}</script>\n<script type="text/plain" id="bauify-three">${threeJs()}</script>\n`
    : '';
  const atlasView = atlas ? `${atlas3d}<style id="bauify-atlas-style">${ATLAS_CSS}</style>\n<script id="bauify-atlas-script">${ATLAS_JS}</script>\n${atlas3d ? `<style id="bauify-atlas3d-style">${ATLAS3D_CSS}</style>\n<script id="bauify-atlas3d-script">${ATLAS3D_JS}</script>\n` : ''}` : '';
  const injection = `\n<!-- bauify overlay: authored diagram untouched; analysis layer below -->\n<script type="application/json" id="bauify-analysis">${scriptSafeJson(payload)}</script>\n${atlasData}<style id="bauify-style">${CSS}</style>\n<script id="bauify-script">${JS}</script>\n${atlasView}`;
  const idx = html.lastIndexOf('</body>');
  const out = idx === -1 ? html + injection : html.slice(0, idx) + injection + html.slice(idx);
  return { html: out, overview: payload.overview, mapped, components: components.length, edges: edges.length, unmapped: unmapped.length, snippets: Object.keys(payload.snippets).length };
}

// Modules a finding is about: named directly, or owning one of its files.
// Files outside the graph (excluded roles, no facts) contribute nothing.
export function findingModules(f, fileModule) {
  const sub = f.subject || {};
  const ids = new Set();
  if (typeof sub.module === 'string') ids.add(sub.module);
  if (Array.isArray(sub.modules)) for (const m of sub.modules) ids.add(m);
  for (const file of findingFiles(f)) if (fileModule.has(file)) ids.add(fileModule.get(file));
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// A boundary finding is about both ends of every import that crosses it.
function boundaryFiles(f) {
  if (!f.subject || !f.subject.boundary) return [];
  return ((f.evidence && f.evidence.imports) || []).flatMap((i) => [i.file, i.to]);
}

// Subject files and source-tool related locations refer to the same owned
// files, unless the source marks related locations as references (for
// example the target of a forbidden dependency): then only primary locations
// own the finding, even when none resolved to a repository file. Only a
// finding whose report gives no primary location keeps its related owners.
// Supplemental captured text supplies evidence, never graph ownership.
function findingFiles(f) {
  const subject = f.subject || {};
  const external = f.external;
  // The importer drops unresolvable locations but keeps every reported role in nativeLocations.
  const primaryOnly = external?.relatedLocations === 'reference'
    && [...(external.locations || []), ...(external.origin?.nativeLocations || [])].some(location => location.role !== 'related');
  const owned = locations => {
    const list = Array.isArray(locations) ? locations : [];
    return primaryOnly ? list.filter(location => location.role !== 'related') : list;
  };
  return [...new Set([
    ...(typeof subject.file === 'string' ? [subject.file] : []),
    ...(Array.isArray(subject.files) ? subject.files : []),
    ...owned(subject.locations).map(location => location.file),
    ...owned(f.external?.locations).map(location => location.file),
    ...boundaryFiles(f),
  ].filter(file => typeof file === 'string'))];
}

// Embedded source text can contain `<!--` or `<script`, which move the HTML
// tokenizer into script-data escape states where the closing </script> no
// longer ends the element. Escaping every `<` keeps the JSON valid and inert.
export function scriptSafeJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

// A finding touches a component when its subject names the component, one of
// its modules, a cycle containing one of its modules, or a file on either end
// of an import crossing a declared boundary.
function touches(f, set, componentId, filePaths) {
  const sub = f.subject || {};
  if (sub.component === componentId) return true;
  if (filePaths && findingFiles(f).some(file => filePaths.has(file))) return true;
  if (sub.module && set.has(sub.module)) return true;
  if (Array.isArray(sub.modules) && sub.modules.some((m) => set.has(m))) return true;
  return false;
}

// Key indicators shown on the diagram and at the top of the panel. Each one
// states what was checked and the value found; status is red / amber / blue / green.
function indicators(set, mods, findings, owner, filePaths, run, componentFindings, accepted) {
  if (!mods.length) return { status: 'grey', items: [] };
  // The colour follows the highest reported severity among the cycles here
  // (module-scope and Java cycles are errors, deferred ones warnings, Rust
  // ones info); the text follows the kind of cycle. Neither a deferred cycle
  // nor a missing finding establishes import safety.
  const measured = code => !run?.suppressed?.includes(code) && (!run?.rules || run.rules.includes(code));
  const fileChecked = measured('coupling/import-cycle');
  const moduleChecked = measured('coupling/cycle');
  const hubChecked = measured('coupling/hub');
  const isFileCycle = f => f.code === 'coupling/import-cycle' && f.subject.files.some(p => filePaths.has(p));
  const isModuleCycle = f => f.code === 'coupling/cycle' && f.subject.modules.some(m => set.has(m));
  const fileCycles = findings.filter(isFileCycle);
  const eagerFileCycles = fileCycles.filter((f) => f.evidence.kind === 'eager');
  const structuralFileCycles = fileCycles.filter((f) => f.evidence.kind === 'structural');
  const lazyFileCycles = fileCycles.filter((f) => !['eager', 'structural'].includes(f.evidence.kind));
  const cycles = findings.filter(isModuleCycle);
  const hasAcceptedFileCycle = componentFindings.some(f => accepted.has(f.id) && isFileCycle(f));
  const hasAcceptedModuleCycle = componentFindings.some(f => accepted.has(f.id) && isModuleCycle(f));
  const fileConclusion = !fileChecked ? 'file cycles not checked'
    : hasAcceptedFileCycle ? 'no open file-cycle findings' : 'no file cycles';
  const moduleConclusion = !moduleChecked ? 'module cycles not checked'
    : hasAcceptedModuleCycle ? 'no open module-cycle findings' : 'no module cycles';
  const partners = new Set();
  for (const f of cycles) for (const m of f.subject.modules) if (!set.has(m)) partners.add(owner.get(m) ? `component:${owner.get(m)}` : `module:${m}`);
  const internalOnly = cycles.length > 0 && partners.size === 0;
  const worst = ['error', 'warning', 'info'].find((level) => [...fileCycles, ...cycles].some((f) => f.severity === level));
  const cycleStatus = worst ? { error: 'red', warning: 'amber', info: 'blue' }[worst]
    : fileChecked || moduleChecked ? 'green' : 'neutral';
  const rustCycle = structuralFileCycles.some((f) => /^Rust /.test(f.evidence.risk?.loadingNote || ''));
  let noOpenCycles = 'not checked';
  if (fileChecked && moduleChecked) noOpenCycles = hasAcceptedFileCycle || hasAcceptedModuleCycle ? 'no open cycle findings' : 'none';
  else if (fileChecked) noOpenCycles = `${fileConclusion}; ${moduleConclusion}`;
  else if (moduleChecked) noOpenCycles = `${moduleConclusion}; ${fileConclusion}`;
  const cycleValue = eagerFileCycles.length
      ? `module-scope import cycle (${eagerFileCycles.map((f) => f.subject.files.length).join(', ')} files); load-time behavior unverified`
      : structuralFileCycles.length
        ? `structural ${rustCycle ? 'Rust' : 'Java'} dependency cycle (${structuralFileCycles.map(f => f.subject.files.length).join(', ')} files); ${rustCycle ? 'runtime loading order not implied' : 'class initialization not assessed'}`
      : lazyFileCycles.length
        ? `cycle with deferred or conditional imports (${lazyFileCycles.map((f) => f.subject.files.length).join(', ')} files); initialization behavior not proven`
        : cycles.length
          ? `${internalOnly ? 'package-level cycle inside this component' : `package-level cycle with ${partners.size} other${partners.size === 1 ? '' : 's'}`}; ${fileConclusion}`
          : noOpenCycles;
  const hubs = findings.filter((f) => f.code === 'coupling/hub' && set.has(f.subject.module));
  // Only present when the rule reported a module or file here.
  const concentrated = findings.filter((f) => f.code === 'coupling/concentration' && (set.has(f.subject.module) || filePaths.has(f.subject.file)));
  // Only present when boundaries are configured and one is crossed here: an
  // unconfigured check must not show up as a green "no violations".
  const boundaries = findings.filter((f) => f.code === 'architecture/boundary' && boundaryFiles(f).some((p) => filePaths.has(p)));
  // Only present when the rule reported other modules reaching inside one of these modules.
  const leaks = findings.filter((f) => f.code === 'coupling/internal-leak' && set.has(f.subject.module));
  // Only present when functions were measured and one here reaches a threshold.
  const complex = findings.filter((f) => f.code === 'complexity/function' && filePaths.has(f.subject.file))
    .sort((a, b) => b.evidence.complexity - a.evidence.complexity || b.evidence.nesting - a.evidence.nesting);
  const imported = findings.filter(f => f.external && findingFiles(f).some(file => filePaths.has(file)));
  const importedBoundary = f => f.external.category === 'architecture/boundary';
  const externalItems = [
    ['imported-boundary', 'Architecture boundary', imported.filter(importedBoundary)],
    ['conventions', 'Project conventions', imported.filter(f => f.dimension !== 'external-review' && !importedBoundary(f))],
    ['external-review', 'External review', imported.filter(f => f.dimension === 'external-review')],
  ].filter(([, , group]) => group.length).map(([key, label, group]) => ({
    key, label,
    status: { error: 'red', warning: 'amber', info: 'blue' }[['error', 'warning', 'info'].find(severity => group.some(f => f.severity === severity))],
    value: `${group.length} finding${group.length === 1 ? '' : 's'} from ${[...new Set(group.map(f => f.external.tool))].sort().join(', ')}`,
    detail: [], findings: group.map(f => f.id),
  }));
  const fanIn = mods.reduce((n, m) => n + m.fanIn, 0);
  const fanOut = mods.reduce((n, m) => n + m.fanOut, 0);
  const instability = fanIn + fanOut === 0 ? null : Math.round((fanOut / (fanIn + fanOut)) * 100) / 100;
  const items = [
    {
      key: 'cycle', label: 'Circular dependency',
      status: cycleStatus,
      value: cycleValue,
      detail: cycleStatus === 'green' ? [] : [...partners].sort(),
      findings: [...fileCycles, ...cycles].map((f) => f.id).filter(Boolean),
    },
    {
      key: 'hub', label: 'Hub module',
      status: hubs.length ? 'amber' : hubChecked ? 'green' : 'neutral',
      value: hubs.length ? hubs.map((h) => `${h.subject.module} (in ${h.evidence.fanIn} · out ${h.evidence.fanOut})`).join(', ') : hubChecked ? 'none' : 'not checked',
      detail: [],
      findings: hubs.map((f) => f.id).filter(Boolean),
    },
    ...(concentrated.length ? [{
      key: 'concentration', label: 'Concentration',
      status: concentrated.some((f) => f.severity === 'warning') ? 'amber' : 'blue',
      value: concentrated.map((f) => f.subject.file
        ? `${f.subject.file}: ${f.evidence.loc} lines`
        : `${f.subject.module}: ${[f.evidence.reach ? `${f.evidence.reach.dependents} of ${f.evidence.reach.modules} other modules depend on it` : null, f.evidence.size ? `${Math.round(f.evidence.size.share * 100)}% of the analyzed lines` : null].filter(Boolean).join(', ')}`).join('; '),
      detail: [],
      findings: concentrated.map((f) => f.id).filter(Boolean),
    }] : []),
    ...(boundaries.length ? [{
      key: 'boundary', label: 'Architecture boundary',
      status: boundaries.some((f) => f.severity === 'error') ? 'red' : 'amber',
      value: boundaries.map((f) => `${f.subject.boundary.from} → ${f.subject.boundary.to} (${f.evidence.totalImports} import${f.evidence.totalImports === 1 ? '' : 's'})`).join(', ') + ' cross a configured boundary',
      detail: [],
      findings: boundaries.map((f) => f.id).filter(Boolean),
    }] : []),
    ...(leaks.length ? [{
      key: 'entry', label: 'Entry point',
      status: leaks.some((f) => f.severity === 'warning') ? 'amber' : 'blue',
      value: leaks.map((f) => `${f.subject.module}: ${f.evidence.consumers.length} module${f.evidence.consumers.length === 1 ? '' : 's'} import ${f.evidence.internalFiles.length} internal file${f.evidence.internalFiles.length === 1 ? '' : 's'}${f.evidence.entries.length ? ', bypassing its entry point' : ', no entry file'}`).join('; '),
      detail: [],
      findings: leaks.map((f) => f.id).filter(Boolean),
    }] : []),
    ...(complex.length ? [{
      key: 'complexity', label: 'Complex functions',
      status: complex.some((f) => f.severity === 'warning') ? 'amber' : 'blue',
      value: `${complex.length} function${complex.length === 1 ? '' : 's'} over the threshold; highest ${complex[0].subject.function} (complexity ${complex[0].evidence.complexity}, nesting ${complex[0].evidence.nesting})`,
      detail: [],
      findings: complex.map((f) => f.id).filter(Boolean),
    }] : []),
    ...externalItems,
    {
      key: 'instability', label: 'Instability',
      status: 'neutral',
      value: instability === null ? 'n/a (no edges)' : `${instability} (in ${fanIn} · out ${fanOut})`,
      detail: [],
      findings: [],
      fanIn, fanOut, instability,
    },
  ];
  const status = ['red', 'amber', 'blue'].find((t) => items.some((i) => i.status === t)) || 'green';
  return { status, items };
}

// moduleId -> [{ path, loc, role, importsOut, importedBy }], from raw-facts when
// available (per-file import counts count resolved in-tree edges only).
function indexFiles(graph, facts) {
  const index = new Map();
  if (!facts) return index;
  const byDepth = [...graph.modules].sort((a, b) => b.path.split('/').length - a.path.split('/').length);
  const excluded = new Set(graph.excluded.roles || []);
  const moduleOf = (file) => {
    if (graph.fileModules) return graph.fileModules[file] || null;
    for (const m of byDepth) { if (m.path === '') continue; if (file === m.path || file.startsWith(`${m.path}/`)) return m.id; }
    return file.includes('/') ? null : (graph.modules.find((m) => m.path === '' && m.entry.includes(file)) || {}).id || null;
  };
  const out = new Map(); const inn = new Map();
  for (const i of facts.imports) if (i.resolved) { out.set(i.from, (out.get(i.from) || 0) + 1); inn.set(i.to, (inn.get(i.to) || 0) + 1); }
  for (const f of facts.files) {
    if (excluded.has(f.role)) continue;
    const id = moduleOf(f.path);
    if (!id) continue;
    (index.get(id) || index.set(id, []).get(id)).push({ path: f.path, loc: f.loc, role: f.role, importsOut: out.get(f.path) || 0, importedBy: inn.get(f.path) || 0 });
  }
  for (const list of index.values()) list.sort((a, b) => (a.path < b.path ? -1 : 1));
  return index;
}

// Sources are filesystem paths. Module paths may instead be Go import paths,
// Rust crate identities or configured group names, so use captured file ownership.
function aggregate(edges, side, owner, owners) {
  const acc = new Map();
  for (const e of edges) {
    const other = e[side];
    const key = owner.get(other) || `module:${other}`;
    if (!acc.has(key)) acc.set(key, { component: owner.get(other) || null, module: owner.get(other) ? null : other, ...(owners.get(other)?.length > 1 ? { ambiguous: true } : {}), weight: 0, evidence: [] });
    const a = acc.get(key);
    a.weight += e.weight;
    a.evidence = [...a.evidence, ...e.evidence].slice(0, 6);
  }
  return [...acc.values()].sort((a, b) => b.weight - a.weight);
}

// Full text of every file a finding points at (evidence imports, the
// partial-init proof), captured by the extractor, so the
// page can show the cited line with the whole file around it to scroll
// through. Include listed component files as well as cited evidence files.
const INLINE_SOURCE_LIMIT = 8 * 1024 * 1024;
// JSON.stringify uses two-character escapes for the first group and six for
// other controls and lone surrogates. scriptSafeJson also escapes <, LS and PS.
const INLINE_LINE_ESCAPES = /(["\\\b\t\n\f\r])|[\x00-\x1f<\u2028\u2029\uD800-\uDFFF]/gu;

function remainingSnippetBudget(file, snippet, budget) {
  // Count source lines without creating an escaped copy of the source text.
  for (const [index, line] of snippet.lines.entries()) {
    budget -= line.length + 2 + (index === 0 ? 0 : 1); // quotes and array separators
    if (budget < 0) return budget;
    for (const [, shortEscape] of line.matchAll(INLINE_LINE_ESCAPES)) {
      budget -= shortEscape ? 1 : 5;
      if (budget < 0) return budget;
    }
  }
  return budget - scriptSafeJson(file).length - 1 - scriptSafeJson({ ...snippet, lines: [] }).length;
}

function collectSnippets(findings, sourceRoot, components, facts, externalEvidence = [], pullRequest = null, writeSnippet = null) {
  const captured = new Map([...(pullRequest?.headSources || []), ...externalEvidence, ...(facts?.files || [])].filter(f => typeof f.sourceText === 'string').map(f => [f.path, f.sourceText]));
  const wanted = new Set(components.flatMap((c) => (c.fileList || []).map((f) => f.path)));
  for (const f of findings) {
    const ev = f.evidence || {};
    for (const v of ev.imports || []) if (v.file) wanted.add(v.file);
    for (const v of ev.closingLazyImports || []) if (v.file) wanted.add(v.file);
    const candidate = ev.partialInitCandidate || ev.proof;
    if (candidate) { wanted.add(candidate.entry); wanted.add(candidate.importer); }
    if (f.subject && f.subject.file) wanted.add(f.subject.file);
    for (const location of f.external?.locations || []) if (location.file) wanted.add(location.file);
  }
  const selected = new Map([...wanted].filter(file => captured.has(file)).map(file => [file, captured.get(file)]));
  const previousPaths = new Map((pullRequest?.changedFiles || [])
    .filter(file => file.status === 'renamed' && file.previousPath)
    .map(file => [file.path, file.previousPath]));
  const changes = sourceChanges(pullRequest?.sourceGitRoot || sourceRoot, facts?.repository, selected, previousPaths);
  const out = Object.create(null);
  const deferSnippet = snippet => ({ total: snippet.total, sourceId: writeSnippet(snippet) });
  let budget = INLINE_SOURCE_LIMIT - 2; // outer object braces
  let hasInlineSnippet = false;
  for (const file of [...wanted].sort()) {
    let text = captured.get(file);
    // New working-tree facts must never fall back to mutable source files.
    if (text === undefined && ['working-tree', 'git-tree'].includes(facts?.repository?.sourceKind)) continue;
    if (text === undefined) {
      try {
        const root = fs.realpathSync(sourceRoot);
        const target = fs.realpathSync(path.resolve(root, file));
        const relative = path.relative(root, target);
        if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
        text = fs.readFileSync(target, 'utf8');
      } catch { continue; }
    }
    const lines = text.split(/\r?\n/);
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const snippet = { total: lines.length, lines, ...(changes.has(file) ? { changes: changes.get(file) } : {}) };
    if (writeSnippet && budget >= 0) {
      if (hasInlineSnippet) budget--; // object member separator
      budget = remainingSnippetBudget(file, snippet, budget);
      // Once the view outgrows the inline budget, publish every snippet as a sidecar.
      if (budget < 0) {
        for (const [name, inline] of Object.entries(out)) out[name] = deferSnippet(inline);
      }
      hasInlineSnippet = true;
    }
    out[file] = budget < 0 ? deferSnippet(snippet) : snippet;
  }
  return out;
}

const CSS = clientAsset('overlay.css') + clientAsset('entry.css');

const JS = `window.__archifyMakeAnalysisTranslator = ${createTranslator.toString()};\n`
  + `window.__archifyCreateVerificationTaskId = ${createTaskId.toString()};\n`
  + `window.__archifyEvaluateVerification = ${evaluateVerification.toString()};\n`
  + clientAsset('verification.js') + clientAsset('overlay.js');
