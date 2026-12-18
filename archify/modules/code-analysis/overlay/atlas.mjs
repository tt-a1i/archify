// Atlas: a second way to read the same analysis. The Classic view reads the
// result against the authored architecture diagram and opens source evidence;
// the Atlas draws the whole analyzed tree at file and function level so the
// shape of the problems is visible at once:
//
// - modules are arcs around a circle (a thicker arc is a reported hub);
// - files are ticks just inside the arcs, grouped by module;
// - every resolved in-tree dependency between two files is a curve, bundled
//   through its modules so dense coupling reads as thick strands;
// - every measured function is a spike outside its file whose length is its
//   cyclomatic complexity; reported functions carry a dot in their severity colour;
// - a selected finding (import cycle path, module cycle, hub, boundary imports,
//   imports reaching inside a module, complex function) is drawn over everything else;
// - a focused module marks the files other modules import, so its public
//   surface (or the lack of one) shows without any rule having to fire.
//
// Nothing here is new analysis: the payload is a projection of raw facts, the
// module graph and the findings already shown in the Classic view. Unresolved
// dependency records draw no curve, so a missing curve is not proof of absent
// coupling; the side panel states the unresolved counts. Source text stays in
// the Classic view, which the Atlas links to for any finding's evidence.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { clientAsset } from './client-assets.mjs';

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const require = createRequire(import.meta.url);

// A function expression's measured range does not include its binding. Only
// accept a uniquely bound top-level anonymous expression whose captured range
// still matches the parsed source; otherwise its apparent name may be local
// to the expression or ambiguous across scopes.
function boundExpressions(facts) {
  const wanted = new Set((facts.functions || []).filter(fn => fn.syntaxKind === 'FunctionExpression').map(fn => fn.file));
  const result = new Map();
  if (!wanted.size) return result;
  const ts = require('../vendor/typescript.cjs');
  for (const file of facts.files || []) {
    if (!wanted.has(file.path) || typeof file.sourceText !== 'string') continue;
    const source = ts.createSourceFile(file.path, file.sourceText, ts.ScriptTarget.Latest, true);
    if (source.parseDiagnostics.length) continue;
    const declarations = new Map(), expressions = [], pending = [source];
    while (pending.length) {
      const node = pending.pop();
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const name = node.name.text;
        declarations.set(name, (declarations.get(name) || 0) + 1);
        let init = node.initializer;
        while (init && (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression?.(init) || ts.isTypeAssertionExpression(init))) init = init.expression;
        if (init && ts.isFunctionExpression(init) && !init.name && node.parent?.parent?.parent === source) expressions.push({ name, init });
      }
      ts.forEachChild(node, child => { pending.push(child); });
    }
    for (const { name, init } of expressions) {
      if (declarations.get(name) !== 1) continue;
      const start = init.getStart(source), end = init.getEnd(), pos = source.getLineAndCharacterOfPosition(start);
      const digest = createHash('sha256').update(file.sourceText.slice(start, end)).digest('hex');
      result.set(`${file.path}\0${pos.line + 1}\0${pos.character + 1}`, { name, digest });
    }
  }
  return result;
}

function stableFunctionName(fn, expressions) {
  if (fn.syntaxKind === 'FunctionExpression') {
    const binding = expressions.get(`${fn.file}\0${fn.line}\0${fn.sourceRange?.column}`);
    if (!binding || binding.name !== fn.name || binding.digest !== fn.sourceRange?.sha256) return false;
  }
  const name = fn.qualname || fn.name;
  const owner = /^(?:MethodDeclaration|GetAccessor|SetAccessor)$/.test(fn.syntaxKind || '') && fn.name && name.endsWith(fn.name)
    ? name.slice(0, -fn.name.length) : name;
  return !/<(?:callback of |anonymous(?:#\d+)?>|(?:static|instance) initializer>)/.test(owner);
}

// Shortest unambiguous label for each module: the fewest trailing path
// segments that no other module shares (`executor`, `cache/decorators`).
// The full path stays available for tooltips.
export function moduleLabels(paths) {
  const labels = new Array(paths.length);
  const cursors = new Int32Array(paths.length);
  const tails = new Array(paths.length);
  let active = [];
  const counts = new Map();

  for (let i = 0; i < paths.length; i += 1) {
    const p = paths[i];
    if (!p) {
      // An empty path still reserves the empty trailing segment against `dir/` or `/`.
      labels[i] = '.';
      counts.set('', (counts.get('') || 0) + 1);
      continue;
    }
    const slash = p.lastIndexOf('/');
    cursors[i] = slash;
    const tail = slash === -1 ? p : p.slice(slash + 1);
    tails[i] = tail;
    counts.set(tail, (counts.get(tail) || 0) + 1);
    active.push(i);
  }

  while (active.length) {
    const next = [];
    for (let k = 0; k < active.length; k += 1) {
      const i = active[k];
      if (counts.get(tails[i]) === 1) labels[i] = tails[i];
      else if (cursors[i] === -1) labels[i] = paths[i];
      else next.push(i);
    }
    if (!next.length) break;
    counts.clear();
    for (let k = 0; k < next.length; k += 1) {
      const i = next[k];
      const p = paths[i];
      const slash = cursors[i] > 0 ? p.lastIndexOf('/', cursors[i] - 1) : -1;
      cursors[i] = slash;
      const tail = slash === -1 ? p : p.slice(slash + 1);
      tails[i] = tail;
      counts.set(tail, (counts.get(tail) || 0) + 1);
    }
    active = next;
  }

  return labels;
}

function fileModuleOf(graph) {
  if (graph.fileModules) return new Map(Object.entries(graph.fileModules));
  // Graphs written before fileModules existed: the deepest module path containing the file.
  const byDepth = [...graph.modules].sort((a, b) => b.path.split('/').length - a.path.split('/').length);
  return {
    get: (file) => (byDepth.find((m) => m.path && (file === m.path || file.startsWith(`${m.path}/`))) || {}).id,
    has() { return true; },
  };
}

function title(f, labelOf) {
  const s = f.subject || {};
  if (f.external) return `${f.external.tool}${f.external.ruleId ? ` / ${f.external.ruleId}` : ''} · ${f.message}`;
  if (f.code === 'complexity/function' && s.function) return s.function + (s.function.endsWith(')') ? '' : '()');
  if (f.code === 'coupling/import-cycle' && s.files) return `Import cycle · ${s.files.length} files`;
  if (f.code === 'coupling/cycle' && s.modules) return `Module cycle · ${s.modules.length} modules`;
  if (f.code === 'coupling/hub' && s.module) return `Hub · ${labelOf(s.module)}`;
  if (f.code === 'coupling/concentration') return s.file ? `Large file · ${s.file.split('/').pop()}` : `Concentration · ${labelOf(s.module)}`;
  if (f.code === 'coupling/internal-leak' && s.module) return `Internal imports · ${labelOf(s.module)}`;
  if (f.code === 'coupling/low-resolution') return `Unresolved internal imports · ${f.evidence?.unresolved}`;
  if (f.code === 'architecture/boundary' && s.boundary) return `${s.boundary.from} → ${s.boundary.to}`;
  return f.code;
}

// The Atlas payload: compact arrays indexed by position. Returns null without
// raw facts, since files, dependencies and functions all come from them.
export function buildAtlas({ graph, facts, findings = [], review = null }) {
  if (!facts || !graph) return null;
  const fileModule = fileModuleOf(graph);
  const graphModules = [...graph.modules].sort((a, b) => compareText(a.path, b.path) || compareText(a.id, b.id));
  const excludedRoles = new Set(graph.excluded?.roles || []);
  const byModule = new Map();
  for (const f of facts.files) {
    if (excludedRoles.has(f.role)) continue;
    const id = fileModule.get(f.path);
    if (!id) continue;
    const group = byModule.get(id);
    if (group) group.push(f);
    else byModule.set(id, [f]);
  }
  const modules = graphModules.filter((m) => byModule.has(m.id));
  // A file at the selected scope root can form its own module with an empty directory path.
  const labels = moduleLabels(modules.map((m) => m.path || (m.label === '(root)' ? '' : m.label)));
  const moduleIndex = new Map(modules.map((m, i) => [m.id, i]));
  const labelOf = (id) => (moduleIndex.has(id) ? labels[moduleIndex.get(id)] : id);

  const files = [];
  const fileIndex = new Map();
  modules.forEach((m, mi) => {
    for (const f of byModule.get(m.id).sort((a, b) => compareText(a.path, b.path))) {
      fileIndex.set(f.path, files.length);
      files.push({ path: f.path, module: mi, loc: f.loc });
    }
  });

  const targetsBySource = new Array(files.length);
  let resolved = 0;
  for (const i of facts.imports) {
    if (!i.resolved) continue;
    resolved += 1;
    const fromIdx = fileIndex.get(i.from);
    const toIdx = fileIndex.get(i.to);
    if (fromIdx === undefined || toIdx === undefined || fromIdx === toIdx) continue;
    const targets = targetsBySource[fromIdx] ??= new Set();
    targets.add(toIdx);
  }
  const edges = [];
  for (let fromIdx = 0; fromIdx < targetsBySource.length; fromIdx += 1) {
    const targets = targetsBySource[fromIdx];
    if (!targets) continue;
    for (const toIdx of [...targets].sort((a, b) => a - b)) edges.push([fromIdx, toIdx]);
  }

  const accepted = new Set(Object.entries(review?.findings || {}).filter(([, r]) => r.status === 'accepted').map(([id]) => id));
  const listed = [];
  // A qualified name can identify multiple declarations in the same file.
  // Link only a unique finding and function with the same declaration range.
  const functionKey = (file, name, line, endLine) => file && name && Number.isInteger(line) && Number.isInteger(endLine) && endLine >= line
    ? JSON.stringify([file, name, line, endLine]) : null;
  const functionFinding = new Map();
  for (const f of findings) {
    const s = f.subject || {};
    const entry = { id: f.id, code: f.code, severity: f.severity, title: title(f, labelOf), accepted: accepted.has(f.id) };
    if (f.external) {
      const paths = [...new Set([s.file, ...(f.external.locations || []).map(location => location.file)].filter(file => fileIndex.has(file)))];
      entry.kind = paths.length ? 'file' : 'other';
      if (paths.length) {
        entry.file = fileIndex.get(paths[0]);
        entry.files = paths.map(file => fileIndex.get(file));
      }
    } else if (f.code === 'complexity/function' && fileIndex.has(s.file)) {
      entry.kind = 'function';
      const key = functionKey(s.file, s.function, s.line, s.endLine);
      if (key) functionFinding.set(key, functionFinding.has(key) ? -1 : listed.length);
    } else if (f.code === 'coupling/import-cycle' && Array.isArray(s.files)) {
      entry.kind = 'cycle';
      entry.files = s.files.filter((p) => fileIndex.has(p)).map((p) => fileIndex.get(p));
      const path = (f.evidence?.path || []).filter((p) => fileIndex.has(p)).map((p) => fileIndex.get(p));
      entry.path = path.length > 1 ? path : entry.files;
    } else if (f.code === 'coupling/cycle' && Array.isArray(s.modules)) {
      entry.kind = 'modules';
      entry.modules = s.modules.filter((id) => moduleIndex.has(id)).map((id) => moduleIndex.get(id));
    } else if (f.code === 'coupling/hub' && moduleIndex.has(s.module)) {
      entry.kind = 'module';
      entry.module = moduleIndex.get(s.module);
    } else if (f.code === 'coupling/concentration' && moduleIndex.has(s.module)) {
      // Highlights the module like a hub, without being counted as one.
      entry.kind = 'area';
      entry.module = moduleIndex.get(s.module);
    } else if (f.code === 'coupling/concentration' && fileIndex.has(s.file)) {
      entry.kind = 'file';
      entry.file = fileIndex.get(s.file);
    } else if (f.code === 'coupling/internal-leak' && moduleIndex.has(s.module)) {
      // Drawn like a boundary finding (the cited imports), plus the module whose
      // internals they reach and its entry files, if it has any.
      entry.kind = 'edges';
      entry.module = moduleIndex.get(s.module);
      entry.edges = (f.evidence?.imports || []).filter((i) => fileIndex.has(i.file) && fileIndex.has(i.to)).map((i) => [fileIndex.get(i.file), fileIndex.get(i.to)]);
      entry.entries = (f.evidence?.entries || []).filter((p) => fileIndex.has(p)).map((p) => fileIndex.get(p));
    } else if (f.code === 'architecture/boundary') {
      entry.kind = 'edges';
      entry.edges = (f.evidence?.imports || []).filter((i) => fileIndex.has(i.file) && fileIndex.has(i.to)).map((i) => [fileIndex.get(i.file), fileIndex.get(i.to)]);
    } else entry.kind = 'other';
    listed.push(entry);
  }

  // [file, name, line, complexity, nesting, length, finding, range, digest, stable name]
  const expressions = boundExpressions(facts);
  const functionCounts = new Map();
  for (const fn of facts.functions || []) {
    const key = functionKey(fn.file, fn.qualname || fn.name, fn.line, fn.endLine);
    if (functionFinding.has(key)) functionCounts.set(key, (functionCounts.get(key) || 0) + 1);
  }
  const functions = [];
  for (const fn of facts.functions || []) {
    const fi = fileIndex.get(fn.file);
    if (fi === undefined) continue;
    const name = fn.qualname || fn.name;
    const key = functionKey(fn.file, name, fn.line, fn.endLine);
    const finding = functionCounts.get(key) === 1 ? functionFinding.get(key) : -1;
    functions.push([fi, name, fn.line, fn.complexity, fn.nesting ?? 0, (fn.endLine ?? fn.line) - fn.line + 1, finding,
      fn.sourceRange ? { column: fn.sourceRange.column, endLine: fn.sourceRange.endLine, endColumn: fn.sourceRange.endColumn } : null,
      fn.definition ? fn.definition.sourceRange?.sha256 || null : fn.sourceRange?.sha256 || null,
      stableFunctionName(fn, expressions)]);
  }
  functions.sort((a, b) => a[0] - b[0] || a[2] - b[2] || compareText(a[1], b[1]));
  for (let i = 0; i < functions.length; i += 1) {
    const finding = functions[i][6];
    if (finding !== -1) listed[finding].fn = i;
  }

  const unresolved = facts.unresolved || graph.unresolved || {};
  return {
    language: facts.repository?.language ?? null,
    measured: Array.isArray(facts.functions),
    modules: modules.map((m, i) => ({ id: m.id, label: labels[i], path: m.path, rootGroup: m.path === '' && m.label === '(root)', fanIn: m.fanIn, fanOut: m.fanOut })),
    files: files.map((f) => [f.path, f.module, f.loc]),
    edges,
    functions,
    findings: listed,
    coverage: {
      records: facts.imports.length,
      resolved,
      external: unresolved.external || 0,
      unknown: (unresolved.unknown || 0) + (unresolved.opaque || 0),
      outside: unresolved.outside || 0,
      parseErrors: (facts.parse_errors || []).length,
      ...(['c', 'cpp'].includes(facts.repository?.language) ? { notCompiled: facts.languageScope?.excludedFiles?.length || 0 } : {}),
      excluded: graph.excluded?.files || 0,
    },
  };
}

export const ATLAS_CSS = clientAsset('atlas.css');

export const ATLAS_JS = clientAsset('atlas.js');

// Atlas 3D draws the same payload as a tree. Besides it, its side panel quotes
// each finding's own message and first suggested fix, and checks the drawing
// against the run's totals; nothing else is added.
export function buildAtlas3dDetail({ findings = [], document: findingsDocument = null }) {
  return {
    detail: Object.fromEntries(findings.map((f) => [f.id, { message: f.message || '', fix: (f.supportedFixes || [])[0] || null }])),
    run: { summary: findingsDocument?.summary ?? null },
  };
}

export const ATLAS3D_CSS = clientAsset('atlas3d.css');

export const ATLAS3D_JS = clientAsset('atlas3d.js');

// three.js r128 (MIT, vendor/THREE-LICENSE.txt), embedded as inert text: atlas3d.js
// runs it the first time Atlas 3D opens. Read on first use only.
let threeSource = null;
export function threeJs() {
  if (threeSource === null) threeSource = fs.readFileSync(new URL('./vendor/three.min.js', import.meta.url), 'utf8');
  return threeSource;
}
