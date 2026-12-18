// TypeScript Compiler API adapter (JS + TS via allowJs). A no-resolution
// Program supplies imports and conservative lexical call bindings.
// Calls do not establish execution or runtime dispatch.
import path from 'node:path';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeTypeScriptText } from '../../core/index.mjs';
import { classifyRole, lineCount, listFiles, snapshotTree, toPosix, packageMarkersIn } from '../shared/files.mjs';
import { matcher } from '../shared/glob.mjs';
import { snapshotHostTools } from './snapshot-host.mjs';
import { runtimePackageTools } from './runtime-package-target.mjs';
import { describeRepository } from '../shared/git.mjs';
import { fail } from '../shared/diagnostics.mjs';
import { functionTools } from './functions.mjs';
import { CALL_MODEL, callTools } from './calls.mjs';
import { importedCallTools } from './imported-calls.mjs';
import { selectTypeScripts } from './sdk.mjs';
import { syntaxNodes } from './syntax-walk.mjs';

export const id = 'ts';
// Revision of this adapter's own extraction logic, recorded as
// repository.adapterRevision. Bump it when the same sources can yield different
// raw facts (see docs/TECH-GUIDE.md, "Extractor revisions").
export const REVISION = 32;

const SOURCE_EXT = /\.(?:[mc]?[jt]s|[jt]sx)$/;
// TypeScript and JavaScript project files, including build-only variants.
const CONFIG_NAME = /^(?:tsconfig|jsconfig)(?:\..+)?\.json$/;
// Emitted JavaScript and declaration files that a package import can select.
const OUTPUT_EXT = /\.(?:[cm]?js|jsx|d\.[cm]?ts)$/;
// Placeholder specifier for import()/require() calls whose argument is not a string literal.
export const OPAQUE = '<computed>';

export function detect(root, config, files = listFiles(root, config)) {
  return files.some((f) => SOURCE_EXT.test(f));
}

export function countSources(root, config, files = listFiles(root, config)) {
  return files.filter((f) => SOURCE_EXT.test(f)).length;
}

export function extract(root, config, { onCapture, capturedOnly = false } = {}) {
  const absRoot = path.resolve(root);
  const include = matcher(config.include), exclude = matcher(config.exclude);
  const selected = file => SOURCE_EXT.test(file) && include(file) && !exclude(file)
    && !file.split('/').slice(0, -1).some((_, i, parts) => exclude(`${parts.slice(0, i + 1).join('/')}/`));
  const snapshot = snapshotTree(absRoot, file => selected(file) || file.endsWith('.json'));
  const sdkGroups = selectTypeScripts(absRoot, snapshot, config, selected, { capturedOnly });
  const mixedSdks = sdkGroups.length > 1;
  const segments = sdkGroups.map(({ sdk, files }) => {
    const engine = createExtractor(sdk.ts);
    return { sdk, engine, prepared: engine.prepare(absRoot, files, snapshot, { capturedOnly, mixedSdks }) };
  });
  if (!capturedOnly && config.typescript?.requireProjectSdk) {
    const missing = segments.find(segment => segment.prepared.projects.length && segment.sdk.status === 'fallback');
    if (missing) fail('extract/typescript-sdk-required', 'A captured project has no installed TypeScript SDK.', {
      subject: { root: absRoot, file: missing.prepared.projects[0].files[0] },
      supportedFixes: ['install TypeScript 5.6–6.0 in the trusted project for "auto" discovery', 'set typescript.sdk to a validated package path you trust', 'disable typescript.requireProjectSdk to allow "bundled"'],
    });
  }
  const fileSet = new Set(segments.flatMap(segment => segment.prepared.projects.flatMap(project => project.files)));
  const outputs = compiledOutputs(fileSet, !segments[0].sdk.ts.sys.useCaseSensitiveFileNames,
    function* predict(ambiguity) {
      for (const segment of segments) yield* segment.engine.predictedOutputs(absRoot, segment.prepared, ambiguity);
    });
  const results = segments.map(segment => {
    const facts = segment.engine.run(absRoot, config, { snapshot, sdk: segment.sdk, prepared: segment.prepared,
      fileSet, capturedOnly, outputs });
    return { ...segment, facts };
  });
  for (const { prepared } of segments) prepared.inputs.assertUnchanged();
  const reads = new Map(), predictionOnly = new Set();
  for (const { prepared } of segments) for (const [file, value] of prepared.inputs.reads) {
    if (reads.has(file) && reads.get(file) !== value) fail('extract/source-changed', 'A TypeScript resolution input changed between project captures.', { subject: { file } });
    // An ordinary read by any SDK takes precedence over prediction.
    if (!prepared.inputs.predictionOnly.has(file)) predictionOnly.delete(file);
    else if (!reads.has(file)) predictionOnly.add(file);
    reads.set(file, value);
  }
  const sdkRecord = sdk => {
    const relative = sdk.packagePath && path.relative(fs.realpathSync(absRoot), sdk.packagePath);
    const inside = relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    const packagePath = sdk.packagePath ? (inside ? toPosix(relative) : sdk.packagePath) : null;
    return { version: sdk.version, source: sdk.source, status: sdk.status, packagePath };
  };
  if (onCapture) {
    const projects = results.flatMap(({ sdk, prepared }) => prepared.projects.map(project => ({
      config: project.config, options: project.options,
      ...(results.length > 1 ? { sdkVersion: sdk.version, sdk: sdkRecord(sdk) } : {}),
    })));
    projects.sort((a, b) => compareText(a.config ?? '', b.config ?? '')
      || compareText(JSON.stringify(a.sdk), JSON.stringify(b.sdk)));
    const realpaths = new Map(segments.flatMap(({ prepared }) => [...prepared.inputs.realpaths]));
    onCapture({ realpaths, predictionOnly, options: results.length === 1 && projects.length === 1 ? projects[0].options : projects, reads });
    for (const { prepared } of segments) prepared.inputs.assertUnchanged();
  }
  const base = results[0].facts;
  const projects = results.flatMap(({ facts, sdk }, sdkIndex) => facts.languageScope.projects.map(project => ({ ...project, sdkIndex, sdkVersion: sdk.version })));
  const evidence = outputs.evidence();
  const combined = { ...base,
    repository: { ...base.repository, adapter: results.length === 1 ? base.repository.adapter : 'typescript@multi' },
    languageScope: { language: 'ts', sdk: results.length === 1 ? base.languageScope.sdk : { version: 'multi', source: 'multi', status: 'matched' },
      sdks: results.map(({ sdk }) => sdkRecord(sdk)), projects,
      excludedByProject: [],
      ...(evidence.length ? { compiledOutputs: evidence } : {}),
      limitations: [...new Set([...results.flatMap(({ sdk }) => sdk.limitations), ...(projects.length > 1
        ? ['Call targets follow captured members of the caller Program. Cross-SDK targets and forwarding paths that disagree with recorded owner imports remain unresolved.'] : []),
      ...(outputs.mapped() ? ['A package import that resolves to a compiled output links to the one captured source that a project configuration predicts for that output. This is path correspondence, not build provenance.'] : []),
      ...(outputs.withheld() ? ['An in-root TypeScript configuration or its full set of source inputs could not be read, so package imports do not link through compiled outputs.'] : [])])] },
    files: results.flatMap(({ facts }) => facts.files).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    imports: results.flatMap(({ facts }) => facts.imports).sort((a, b) => a.from < b.from ? -1 : a.from > b.from ? 1 : a.line - b.line),
    functions: results.flatMap(({ facts }) => facts.functions).sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line),
    calls: results.flatMap(({ facts }) => facts.calls).sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column),
    unresolved: Object.fromEntries(Object.keys(base.unresolved).map(key => [key, results.reduce((sum, { facts }) => sum + facts.unresolved[key], 0)])),
  };
  const parseErrors = results.flatMap(({ facts }) => facts.parse_errors || []).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (parseErrors.length) combined.parse_errors = parseErrors;
  else delete combined.parse_errors;
  return combined;
}

function contains(dir, file) {
  const rel = path.relative(dir, file);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Compiled outputs of workspace packages, mapped back to captured sources.
// The index is built on first use: only when a package import selects or
// probes an in-root .js/.d.ts path outside the captured sources. An output
// links to a source only when every configuration that predicts it names the
// same captured source and at least one of them does so eligibly.
// Presence of the outputs consulted is recorded: a build or clean between runs
// changes results without any source change.
function compiledOutputs(fileSet, ignoreCase, predict) {
  const key = file => ignoreCase ? file.toLowerCase() : file;
  let index, blocked = false;
  const claims = () => {
    if (index) return index;
    index = new Map();
    for (const { output, source, eligible, unknown } of predict(false)) {
      if (unknown) { blocked = true; continue; }
      const claim = index.get(key(output));
      if (!claim) index.set(key(output), { source, eligible: eligible && fileSet.has(source) });
      else if (claim.source !== source) claim.ambiguous = true;
      else claim.eligible ||= eligible && fileSet.has(source);
    }
    // Other configurations can only make an indexed output ambiguous. One
    // whose layout is unknown could claim any of them.
    if (index.size) {
      for (const { output, source, unknown, mayEmit } of predict(true)) {
        if (mayEmit) {
          for (const [file, claim] of index) if (mayEmit(file)) claim.ambiguous = true;
          continue;
        }
        if (unknown) { blocked = true; continue; }
        const claim = index.get(key(output));
        if (claim && claim.source !== source) claim.ambiguous = true;
      }
    }
    return index;
  };
  const observed = new Map();
  let mapped = 0, withheld = 0;
  return {
    // Package directory links (node_modules entries) and their real paths.
    links: new Map(),
    // A package lookup probed this path; a build or clean can change the result.
    probed(file, present) {
      if (claims().has(key(file))) observed.set(file, present);
    },
    // The resolver selected this in-root file, outside the captured sources.
    // A refused link still records presence: a build or clean can change the
    // selected file.
    source(file, present, refused) {
      const claim = claims().get(key(file));
      if (!claim) return null;
      observed.set(file, present);
      if (refused || !present || claim.ambiguous || !claim.eligible) return null;
      if (blocked) { withheld += 1; return null; }
      mapped += 1;
      return claim.source;
    },
    mapped: () => mapped,
    withheld: () => withheld,
    evidence: () => [...observed].sort(([a], [b]) => compareText(a, b)).map(([path, present]) => {
      const claim = index.get(key(path));
      const unique = present && !blocked && claim.eligible && !claim.ambiguous;
      return { path, present, ...(unique ? { source: claim.source } : {}) };
    }),
  };
}

function createExtractor(ts) {
const { snapshotHost } = snapshotHostTools(ts);
const { runtimePackageTarget } = runtimePackageTools(ts);
const { isShortCircuitExpression, measureFunctions } = functionTools(ts);
const { callsite } = callTools(ts);
const { importedCallTarget, commonJsCallTarget, isRequireCall } = importedCallTools(ts);

const COMPILER_OPTIONS = {
  allowJs: true,
  module: ts.ModuleKind.Preserve,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ES2022,
  jsx: ts.JsxEmit.ReactJSX,
  allowImportingTsExtensions: true,
};

function prepare(root, files, snapshot, { capturedOnly, mixedSdks }) {
  const inputs = snapshotHost(root, snapshot, { capturedOnly });
  const configFiles = snapshot.names.filter(name => CONFIG_NAME.test(path.posix.basename(name)) && !name.split('/').includes('node_modules'));
  return { inputs, snapshot, configFiles, ...configuredProjects(root, files, inputs, snapshot, { mixedSdks, capturedOnly }) };
}

// Both project membership and lexical extraction read the same captured source
// bytes. External metadata can resolve a module, but cannot add source facts.
function sourceProgram(root, files, options, inputs, snapshot, missing) {
  const programOptions = { ...options, noLib: true, types: [] };
  const host = ts.createCompilerHost(programOptions);
  host.readFile = file => {
    const data = snapshot.contents.get(toPosix(path.relative(root, file)));
    return data === undefined ? undefined : file.endsWith('.json') ? inputs.readFile(file) : decodeTypeScriptText(data, true);
  };
  host.fileExists = inputs.fileExists;
  host.directoryExists = inputs.directoryExists;
  host.getDirectories = inputs.getDirectories;
  host.getCurrentDirectory = inputs.getCurrentDirectory;
  host.realpath = inputs.realpath;
  host.getSourceFile = (file, version) => {
    const text = host.readFile(file);
    if (text === undefined) missing?.(file);
    else return ts.createSourceFile(file, text, version, true);
  };
  return ts.createProgram(files.map(file => path.join(root, file)), programOptions, host);
}

function run(root, config, { snapshot, sdk, prepared, fileSet, capturedOnly, outputs }) {
  const absRoot = path.resolve(root);
  const { inputs, projects } = prepared;
  const imports = [];
  const unresolved = { external: 0, outside: 0, unknown: 0, opaque: 0 };
  const fileRecords = [];
  const functions = [];
  const calls = [];
  const parseErrors = [];
  const bindings = [], ownerImports = new Map();

  for (const project of projects) {
    const options = project.options;
    const owned = new Set(project.files);
    const program = sourceProgram(absRoot, project.members, { ...options, noResolve: true }, inputs, snapshot);
    const checker = program.getTypeChecker();
    const pendingCalls = [];
    const importTargets = new Map();
    const sources = new Map();
    for (const rel of project.members) {
      const abs = path.join(absRoot, rel);
      const source = program.getSourceFile(abs);
      // TypeScript recovers from syntax errors and returns a partial tree, so a broken
      // file can silently lose its imports and functions. Record it like Python's
      // parse_errors: coverage shows it, and run comparisons treat it as a scope change.
      const syntax = program.getSyntacticDiagnostics(source);
      if (owned.has(rel) && syntax.length) {
        const first = syntax[0];
        const line = first.start === undefined ? null : source.getLineAndCharacterOfPosition(first.start).line + 1;
        parseErrors.push({ path: rel, message: `${line ? `line ${line}: ` : ''}${ts.flattenDiagnosticMessageText(first.messageText, ' ')}${syntax.length > 1 ? ` (+${syntax.length - 1} more)` : ''}` });
      }
      if (owned.has(rel)) fileRecords.push({ path: rel, loc: lineCount(source.text), role: classifyRole(rel, config.roles), sourceText: source.text });
      const functionRecords = new Map();
      const measured = source.isDeclarationFile ? [] : measureFunctions(source, rel, (record, node) => functionRecords.set(node, record));
      if (owned.has(rel)) functions.push(...measured);
      sources.set(rel, { source, functionRecords, valid: !syntax.length && !source.isDeclarationFile });
      for (const found of collectImports(source, checker, options, !owned.has(rel) || syntax.length || source.isDeclarationFile ? null : (node) => pendingCalls.push({ node, source, rel, functionRecords }))) {
        const record = { from: rel, specifier: found.specifier, kind: found.kind, line: found.line, resolved: false };
        if (found.names.length) record.names = found.names;
        if (found.lazy) record.lazy = true;
        if (found.conditional) record.conditional = true;
        if (source.isDeclarationFile || found.typeOnly) record.typeOnly = true;
        // The compiler does not recognize createRequire aliases as require usage.
        const mode = found.kind === 'require' && found.statement ? ts.ModuleKind.CommonJS
          : program.getModeForUsageLocation(source, found.usage);
        const target = found.opaque ? { reason: 'opaque' } : resolve(record, abs, absRoot, fileSet, options, inputs, mode, outputs);
        if (target.to) {
          record.to = target.to; record.resolved = true;
          if (found.statement) importTargets.set(found.statement, target.to);
          if (owned.has(rel) && found.statement && !record.typeOnly) {
            const point = source.getLineAndCharacterOfPosition(found.statement.getStart(source));
            ownerImports.set(JSON.stringify([rel, point.line + 1, point.character + 1]), target.to);
          }
        } else if (owned.has(rel)) unresolved[target.reason] += 1;
        if (owned.has(rel)) imports.push(record);
      }
    }

    for (const { node, source, rel, functionRecords } of pendingCalls) {
      const call = callsite(node, source, rel, checker, functionRecords);
      const candidate = call.reason === 'no-local-function-binding' && ts.isIdentifier(node.expression);
      const target = candidate ? importedCallTarget(node, source, checker, importTargets, sources) : null;
      const commonJs = candidate && !target ? commonJsCallTarget(node, source, rel, checker, importTargets, sources) : null;
      if (!target && !commonJs) { calls.push(call); continue; }
      const { reason, ...record } = call;
      const bound = target ? { ...record, resolution: 'imported-function', ...target }
        : { ...record, resolution: 'commonjs-function', target: commonJs };
      const point = bound.target;
      const measurement = [...sources.get(point.file).functionRecords.values()].find(fn => fn.name === point.name
        && fn.sourceRange.line === point.line && fn.sourceRange.column === point.column);
      // Keep only plain evidence after this Program, so checkers/ASTs do not
      // accumulate while the other owners produce their canonical facts.
      bindings.push({ bound, fallback: call, measurement });
    }
  }

  const broken = new Set(parseErrors.map(error => error.path));
  const canonical = new Map(functions.map(fn => [JSON.stringify([fn.file, fn.name, fn.sourceRange.line, fn.sourceRange.column]), fn]));
  for (const { bound, fallback, measurement } of bindings) {
    const target = bound.target;
    const recorded = canonical.get(JSON.stringify([target.file, target.name, target.line, target.column]));
    const sameBody = recorded && measurement && !broken.has(target.file) && recorded.syntaxKind === measurement.syntaxKind
      && JSON.stringify(recorded.sourceRange) === JSON.stringify(measurement.sourceRange);
    // A shared barrel is resolved with caller options, while its saved graph
    // edge belongs to its owner. Do not emit a route the facts cannot support.
    const sameRoute = (bound.via || []).every((via, index, path) => !broken.has(via.file)
      && ownerImports.get(JSON.stringify([via.file, via.line, via.column])) === (path[index + 1]?.file || target.file));
    calls.push(sameBody && sameRoute ? bound : fallback);
  }

  imports.sort((a, b) => compareText(a.from, b.from) || a.line - b.line || compareText(a.specifier, b.specifier));

  inputs.assertUnchanged();
  // Markers come from the frozen inventory, like every other resolution input.
  const packageMarkers = packageMarkersIn(snapshot.names, config);
  const repo = capturedOnly
    ? { revision: null, baseRevision: null, sourceKind: 'working-tree', root: '.', url: null }
    : describeRepository(absRoot);
  return {
    schema_version: 1,
    repository: { ...repo, language: 'ts', adapter: `typescript@${ts.version}`, adapterRevision: REVISION },
    languageScope: { language: 'ts', sdk: { version: sdk.version, source: sdk.source, status: sdk.status },
      projects: projects.map(({ config, optionsDigest, selectionDigest, files, members }) => ({
        config, optionsDigest, ...(selectionDigest ? { selectionDigest } : {}), files, members,
      })),
      excludedByProject: [], limitations: [...sdk.limitations, ...(projects.length > 1
        ? ['Call targets follow captured members of the caller Program. Cross-SDK targets and forwarding paths that disagree with recorded owner imports remain unresolved.'] : [])] },
    files: fileRecords,
    packageMarkers,
    imports,
    symbols: [],
    functions: functions.sort((a, b) => compareText(a.file, b.file) || a.line - b.line || compareText(a.qualname, b.qualname)),
    callModel: CALL_MODEL,
    calls: calls.sort((a, b) => compareText(a.file, b.file) || a.line - b.line || a.column - b.column),
    ...(parseErrors.length ? { parse_errors: parseErrors } : {}),
    unresolved,
  };
}

function lineOf(source, node) {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

// TypeScript compares slash-normalized JSON diagnostics to the filename it
// was given. Keep the native path for the actual snapshot read.
function readProjectConfig(file, inputs) {
  return ts.readConfigFile(file.replaceAll('\\', '/'), () => inputs.readFile(file));
}

/** Assign selected sources to configured projects or inferred-project defaults. */
function configuredProjects(root, files, inputs, snapshot, { mixedSdks, capturedOnly }) {
  const parsed = new Map();
  const groups = new Map();
  const owners = [];
  const groupFiles = new Set(files);
  const invalidConfig = (relative, errors) => {
    const details = errors.map(error => ts.flattenDiagnosticMessageText(error.messageText, '\n'));
    // TypeScript reports a missing extends target as a file lookup or read error.
    const missing = errors.findIndex(error => [5012, 5083, 6053].includes(error.code));
    const supportedFixes = [];
    if (missing >= 0 && !capturedOnly) {
      supportedFixes.push("If a package provides the missing configuration, install the target project's dependencies with its package manager and retry.");
    }
    supportedFixes.push('Correct the TypeScript configuration or restore its referenced configuration files and retry.');
    const directory = path.posix.dirname(relative);
    if (directory !== '.' && directory !== '..' && !directory.startsWith('../')) {
      const glob = directory.replace(/[*?{}\\]/g, '\\$&') + '/**';
      supportedFixes.push(`If no included project references this config, add ${JSON.stringify(glob)} to the analysis JSON's "exclude" array, keeping the other patterns, then pass --config <analysis-config.json>.`);
      supportedFixes.push('For a working tree, pass an unaffected directory as <repo-root>. For --pr analysis, use --scope <path> to select an unaffected directory.');
    }
    fail('extract/tsconfig-invalid', `Invalid TypeScript project configuration in ${relative}. ${details[missing >= 0 ? missing : 0]}`, {
      subject: { file: path.join(root, relative) }, evidence: { errors: details }, supportedFixes,
    });
  };
  const followReferences = references => {
    for (const reference of references || []) {
      const referenced = ts.resolveProjectReferencePath(reference);
      if (inputs.fileExists(referenced)) loadConfig(toPosix(path.relative(root, referenced)));
    }
  };
  const loadConfig = relative => {
    if (parsed.has(relative)) return parsed.get(relative);
    const file = path.join(root, relative);
    const loaded = readProjectConfig(file, inputs);
    inputs.assertUnchanged();
    if (loaded.error) invalidConfig(relative, [loaded.error]);
    const result = ts.parseJsonConfigFileContent(loaded.config, inputs, path.dirname(file), undefined, file);
    inputs.assertUnchanged();
    const roots = result.fileNames.map(name => toPosix(path.relative(root, name)))
      .filter(name => snapshot.contents.has(name));
    // Configs serve the SDK groups whose sources they select as roots. Parsing
    // returns those roots and references even when this SDK rejects an option.
    // Follow foreign solutions and references without applying their options.
    if (mixedSdks && !roots.some(name => groupFiles.has(name))) {
      parsed.set(relative, null);
      followReferences(result.projectReferences);
      return null;
    }
    const errors = result.errors.filter(error => ![18002, 18003].includes(error.code));
    if (errors.length) invalidConfig(relative, errors);
    const options = result.options;
    const { files: rootSpec, include, exclude, references } = result.raw;
    const selection = JSON.stringify({ files: rootSpec, include, exclude, references });
    const selectionDigest = createHash('sha256').update(selection).digest('hex');
    // include/exclude selects roots, not the complete project. Let this SDK
    // follow imports and references; only captured source bytes are available.
    const members = new Set(roots);
    let missing;
    // Expansion cannot add facts when every captured candidate is already a
    // root. Avoid a second parse of that common case and explicit noResolve.
    if (!options.noResolve && files.some(name => !members.has(name))) {
      missing = new Set();
      const program = sourceProgram(root, roots, options, inputs, snapshot, file => missing.add(file));
      for (const source of program.getSourceFiles()) members.add(toPosix(path.relative(root, source.fileName)));
    }
    const project = { config: relative, options, members, missing, selectionDigest, fileNames: result.fileNames };
    parsed.set(relative, project);
    followReferences(result.projectReferences);
    return project;
  };
  for (const relative of files) {
    let directory = path.dirname(path.join(root, relative));
    const candidates = [];
    while (true) {
      const configFile = ['tsconfig.json', 'jsconfig.json'].map(name => path.join(directory, name))
        .find(inputs.fileExists);
      if (configFile) candidates.push(loadConfig(toPosix(path.relative(root, configFile))));
      if (directory === root) break;
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    owners.push([relative, candidates]);
  }
  for (const [relative, candidates] of owners) {
    // A nearer config can omit a source that another configured Program
    // imports. Prefer its own project when applicable, then an importing one.
    const owner = candidates.find(project => project?.members.has(relative))
      || [...parsed.values()].find(project => project?.members.has(relative));
    const key = owner?.config ?? null;
    if (!groups.has(key)) {
      const options = owner?.options ?? COMPILER_OPTIONS;
      const normalized = JSON.stringify(options, (_key, value) => {
        if (typeof value !== 'string' || !path.isAbsolute(value)) return value;
        const relativePath = path.relative(root, value);
        return relativePath === '..' || relativePath.startsWith(`..${path.sep}`) ? value : `<root>/${toPosix(relativePath)}`;
      });
      groups.set(key, { config: key, options, optionsDigest: createHash('sha256').update(normalized).digest('hex'), files: [], members: owner?.members, selectionDigest: owner?.selectionDigest });
    }
    groups.get(key).files.push(relative);
  }
  for (const project of groups.values()) {
    const members = project.members || new Set(project.files);
    if (project.config === null && files.some(file => !members.has(file))) {
      const program = sourceProgram(root, project.files, project.options, inputs, snapshot);
      for (const source of program.getSourceFiles()) members.add(toPosix(path.relative(root, source.fileName)));
    }
    // SDK groups never exchange ASTs or callable bodies. The actual Program
    // may also discover external/other-SDK files, outside this facts projection.
    project.members = files.filter(file => members.has(file)).sort(compareText);
  }
  return { projects: [...groups.values()], configs: [...parsed.values()].filter(Boolean) };
}

function outputInputs(root, config, inputs, snapshot, key) {
  // Include uncaptured inputs for TS5055. Reuse membership when the loaded
  // project already ran a Program. Otherwise expand even when all captured
  // files are roots, since imports can still name excluded declarations.
  const { options, fileNames: roots, missing = new Set() } = config;
  const files = new Set(roots.map(toPosix));
  if (config.missing) {
    for (const name of config.members) files.add(toPosix(path.join(root, name)));
  } else if (!options.noResolve && roots.length) {
    const program = sourceProgram(root, roots.map(file => path.relative(root, file)), options, inputs, snapshot, file => missing.add(file));
    for (const source of program.getSourceFiles()) files.add(toPosix(source.fileName));
  }
  for (const file of missing) if (contains(root, file) && inputs.fileExists(file)) files.add(toPosix(file));
  const fileNames = [...files];
  const inputPaths = new Set(fileNames.map(key));
  // An excluded implementation may import more emitters. Bound the
  // possibilities by inventory, without reading excluded source text.
  // Such a project can only contest claims, never supply a target.
  const incomplete = !options.noResolve && fileNames.some(file => SOURCE_EXT.test(file) && !/\.d\.[cm]?ts$/.test(file)
    && !snapshot.contents.has(toPosix(path.relative(root, file))));
  if (incomplete && (options.rootDir || options.composite || !options.outDir)) {
    for (const name of snapshot.names) {
      if (!SOURCE_EXT.test(name) || (/\.[cm]?jsx?$/.test(name) && !(options.allowJs ?? options.checkJs))) continue;
      const file = toPosix(path.join(root, name));
      if (!inputPaths.has(key(file))) fileNames.push(file);
    }
  }
  return { fileNames, inputPaths, incomplete };
}

// Output paths of emitting Programs, including transitive imports: first the loaded
// configurations with an explicit rootDir or composite, the only layout every
// supported SDK predicts alike, then the others, which only mark a path
// ambiguous. Without that layout, 5.x uses the common source directory and 6.0
// the configuration directory, so both layouts count. All roots claim
// outputs, so an excluded source can make an output ambiguous. Only a claim
// for a source inside the effective rootDir is eligible.
function* predictedOutputs(root, { configs, configFiles, inputs: host, snapshot }, ambiguity) {
  const inputs = { ...host, readFile: host.readForPrediction };
  const ignoreCase = !ts.sys.useCaseSensitiveFileNames;
  const fixed = ({ options }) => Boolean(options.rootDir || options.composite);
  const selected = ambiguity ? [...configs.filter(config => !fixed(config)), ...markerConfigs(root, configs, configFiles, inputs)]
    : configs.filter(fixed);
  const key = file => ignoreCase ? file.toLowerCase() : file;
  for (const config of selected) {
    const { options, marker, unknown } = config;
    if (unknown) { yield { unknown }; continue; }
    if (options.noEmit || options.outFile) continue;
    const { fileNames, inputPaths, incomplete } = outputInputs(root, config, inputs, snapshot, key);
    const configDir = path.dirname(options.configFilePath);
    const explicit = fixed({ options });
    // Without outDir or declarationDir, outputs sit beside their inputs in any layout.
    const relocated = options.outDir || options.declarationDir;
    const rootDirs = new Set([options.rootDir ?? configDir]);
    if (!explicit && relocated) {
      if (incomplete) {
        // An excluded entry can import a sibling outside the inventory.
        // The inferred emit root may be any ancestor, so only the output
        // directories bound these claims. Keep in-place predictions below.
        yield { mayEmit(output) {
          const declaration = /\.d\.[cm]?ts$/.test(output);
          if (declaration ? !options.declaration : options.emitDeclarationOnly) return false;
          const dir = declaration ? options.declarationDir ?? options.outDir : options.outDir;
          const file = key(toPosix(path.resolve(root, output)));
          return dir && contains(key(toPosix(dir)), file) && !inputPaths.has(file);
        } };
        if (options.outDir) continue;
      } else {
        const directory = commonDirectory(fileNames, ignoreCase);
        if (directory) rootDirs.add(directory);
      }
    }
    for (const rootDir of rootDirs) {
      const layout = explicit ? options : { ...options, rootDir };
      for (const file of fileNames) {
        const source = toPosix(path.relative(root, file));
        // With rootDir or composite set, the other roots cannot move this file's
        // outputs, so a single-file command line avoids a linear root lookup.
        for (const output of ts.getOutputFileNames({ options: layout, fileNames: [file] }, file, ignoreCase)) {
          // TypeScript never overwrites an input, such as an included JavaScript output.
          if (!OUTPUT_EXT.test(output) || inputPaths.has(key(output))) continue;
          const eligible = !incomplete && !marker && explicit && contains(rootDir, file);
          yield { output: toPosix(path.relative(root, output)), source, eligible };
        }
      }
    }
  }
}

// Configuration files that the analysis did not load, such as an excluded
// project or a build-only tsconfig.build.json, can still emit into a package's
// output directory. They only mark their outputs ambiguous. One that
// TypeScript cannot read, or whose extended configuration is missing, has an
// unknown layout.
function markerConfigs(root, configs, configFiles, inputs) {
  const loaded = new Set(configs.map(({ config }) => config));
  const markers = [];
  for (const relative of configFiles) {
    if (loaded.has(relative)) continue;
    const file = path.join(root, relative);
    const { config, error } = readProjectConfig(file, inputs);
    if (error || !config) { markers.push({ unknown: true }); continue; }
    const { options, fileNames, errors } = ts.parseJsonConfigFileContent(config, inputs, path.dirname(file), undefined, file);
    // The same missing-extends codes that make a loaded configuration invalid.
    if (errors.some(item => [5012, 5083, 6053].includes(item.code))) { markers.push({ unknown: true }); continue; }
    markers.push({ options, fileNames, marker: true });
  }
  return markers;
}

// TypeScript 5.x's inferred rootDir: the longest common directory of the
// non-declaration roots.
function commonDirectory(files, ignoreCase) {
  const same = (a, b) => ignoreCase ? a.toLowerCase() === b.toLowerCase() : a === b;
  let common = null;
  for (const file of files) {
    if (/\.d\.[cm]?ts$/.test(file)) continue;
    const parts = path.dirname(file).split(/[\\/]/);
    if (!common) { common = parts; continue; }
    let at = 0;
    while (at < common.length && at < parts.length && same(common[at], parts[at])) at += 1;
    common.length = at;
  }
  return common?.join('/') || null;
}

function collectImports(source, checker, options, onCall) {
  const found = [];
  for (const node of syntaxNodes(ts, source)) {
    if (onCall && ts.isCallExpression(node)) onCall(node);
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const inlineTypesOnly = !clause?.name && bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0 && bindings.elements.every((e) => e.isTypeOnly);
      found.push({ statement: node, specifier: node.moduleSpecifier.text, usage: node.moduleSpecifier, kind: 'static', line: lineOf(source, node), names: importedNames(clause), typeOnly: Boolean(clause?.isTypeOnly || (inlineTypesOnly && !options.verbatimModuleSyntax)) });
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)
      && node.moduleReference.expression && ts.isStringLiteral(node.moduleReference.expression)) {
      found.push({ specifier: node.moduleReference.expression.text, usage: node.moduleReference.expression, kind: 'require', line: lineOf(source, node), names: ['*'], typeOnly: Boolean(node.isTypeOnly) });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.exportClause;
      const inlineTypesOnly = clause && ts.isNamedExports(clause) && clause.elements.length > 0 && clause.elements.every((e) => e.isTypeOnly);
      found.push({ statement: node, specifier: node.moduleSpecifier.text, usage: node.moduleSpecifier, kind: 'export', line: lineOf(source, node), names: exportedNames(clause), typeOnly: Boolean(node.isTypeOnly || (inlineTypesOnly && !options.verbatimModuleSyntax)) });
    } else if (ts.isCallExpression(node) && node.arguments.length) {
      const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = !isImport && isRequireCall(node, checker);
      if (isImport || isRequire) {
        const kind = isImport ? 'dynamic' : 'require';
        const argument = node.arguments[0];
        const opaque = !ts.isStringLiteralLike(argument);
        found.push({
          statement: node, usage: argument, specifier: opaque ? OPAQUE : argument.text, kind, line: lineOf(source, node),
          names: [], opaque, ...loadContext(node, isRequire),
        });
      }
    }
  }
  return found;
}

function loadContext(node, isRequire) {
  const context = {};
  for (let current = node; current.parent; current = current.parent) {
    const parent = current.parent;
    if (ts.isFunctionLike(parent) && (parent.body === current || parent.parameters?.includes(current))) context.lazy = true;
    // Instance field initializers run on construction, unlike static fields.
    if (ts.isPropertyDeclaration(parent) && parent.initializer === current && !parent.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) context.lazy = true;
    if (isRequire && isConditionalChild(parent, current)) context.conditional = true;
  }
  return context;
}

function isConditionalChild(parent, child) {
  // Chain predicates include continuous ?. segments but exclude grouped chain
  // breaks. Only arguments/keys are guarded; the chain's base still runs.
  if (ts.isCallChain(parent)) return parent.arguments.includes(child);
  if (ts.isElementAccessChain(parent)) return child === parent.argumentExpression;
  if (ts.isIfStatement(parent)) return child === parent.thenStatement || child === parent.elseStatement;
  if (ts.isConditionalExpression(parent)) return child === parent.whenTrue || child === parent.whenFalse;
  if (isShortCircuitExpression(parent)) return child === parent.right;
  if (ts.isWhileStatement(parent)) return child === parent.statement;
  if (ts.isForStatement(parent)) return (child === parent.statement && Boolean(parent.condition)) || child === parent.incrementor;
  if (ts.isForInStatement(parent) || ts.isForOfStatement(parent)) return child === parent.statement || child === parent.initializer;
  if (ts.isCaseOrDefaultClause(parent)) {
    // The first case test runs even if a default precedes it. Later tests and
    // clause bodies depend on selection; a sole default always runs.
    const firstCase = parent.parent.clauses.find(ts.isCaseClause);
    return Boolean(firstCase && (child !== parent.expression || parent !== firstCase));
  }
  return ts.isCatchClause(parent);
}

function importedNames(clause) {
  if (!clause) return [];
  const names = [];
  if (clause.name) names.push('default');
  const bindings = clause.namedBindings;
  if (bindings) {
    if (ts.isNamespaceImport(bindings)) names.push('*');
    else for (const el of bindings.elements) names.push((el.propertyName || el.name).text);
  }
  return names.sort();
}

function exportedNames(clause) {
  if (!clause) return ['*'];
  if (ts.isNamespaceExport(clause)) return ['*'];
  return clause.elements.map((el) => (el.propertyName || el.name).text).sort();
}

function resolve(record, containingFile, absRoot, fileSet, options, inputs, resolutionMode, outputs) {
  const { specifier } = record;
  const isPathLike = specifier.startsWith('.') || specifier.startsWith('/');
  // Without the usage mode, NodeNext selects require conditions even for import().
  const correction = runtimePackageTarget(record, containingFile, absRoot, options, inputs, resolutionMode);
  if (correction && correction.status !== 'selected') return { reason: 'unknown' };
  const result = correction ? null : ts.resolveModuleName(specifier, containingFile, options, inputs, undefined, undefined, resolutionMode);
  inputs.recordFailedLookups(result?.failedLookupLocations);
  if (!isPathLike) probeOutputs(result?.failedLookupLocations, absRoot, inputs, outputs);
  let lookupOptions = options, lookupHost = inputs;
  const resolvedFile = correction?.file || result?.resolvedModule?.resolvedFileName;
  if (!resolvedFile) return { reason: isPathLike ? 'unknown' : 'external' };
  if (resolvedFile.split(path.sep).join('/').includes('/node_modules/')) return { reason: 'external' };
  let rel = toPosix(path.relative(absRoot, resolvedFile));
  // A different Windows drive leaves an absolute path. Within a drive, test
  // for a parent segment so "..generated/" still counts as in-root.
  // TS 5.6 also marks in-package #imports/self exports as external library
  // imports. Captured in-root source identity takes precedence over that flag.
  if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return { reason: result?.resolvedModule.isExternalLibraryImport ? 'external' : 'outside' };
  if (record.kind === 'require' && !record.typeOnly && /\.d\.(?:ts|cts|mts)$/.test(rel)) {
    const runtime = resolveRelativeRequire(specifier, containingFile, absRoot, fileSet, inputs);
    if (runtime) return runtime;
  }
  if ((!isPathLike || resolutionMode === ts.ModuleKind.ESNext) && !record.typeOnly && /\.[cm]?js$/.test(containingFile) && /\.d\.(?:ts|mts|cts)$/.test(rel)) {
    // Resolve once more with a captured host that exposes only JS candidates.
    // Type declarations and TS substitutions cannot become runtime edges;
    // excluded-file boundaries remain checked against the captured file set.
    lookupHost = { ...inputs, fileExists: file => !/\.[cm]?tsx?$/.test(file) && inputs.fileExists(file) };
    lookupOptions = { ...options, noDtsResolution: true };
    const runtimeResult = ts.resolveModuleName(specifier, containingFile, lookupOptions, lookupHost, undefined, undefined, resolutionMode);
    inputs.recordFailedLookups(runtimeResult.failedLookupLocations);
    if (!isPathLike) probeOutputs(runtimeResult.failedLookupLocations, absRoot, inputs, outputs);
    const runtime = runtimeResult.resolvedModule;
    const file = runtime?.resolvedFileName;
    if (!file || !/\.[cm]?js$/.test(file)) return { reason: 'unknown' };
    if (file.split(path.sep).join('/').includes('/node_modules/')) return { reason: 'external' };
    rel = toPosix(path.relative(absRoot, file));
    if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return { reason: runtime.isExternalLibraryImport ? 'external' : 'outside' };
  }
  if (fileSet.has(rel)) return { to: rel };
  // A package import that TypeScript resolved to an in-root compiled output of
  // that package. Relative paths and aliases name the file itself and keep their
  // existing result; a JavaScript importer never links through a declaration.
  const declarationForJs = /\.d\.[cm]?ts$/.test(rel) && /\.[cm]?jsx?$/.test(containingFile);
  const source = isPathLike ? null : outputs.source(rel, inputs.fileExists(path.join(absRoot, rel)),
    declarationForJs || !namesEnclosingPackage(specifier, path.join(absRoot, rel), absRoot, inputs)
      || aliasSelected(specifier, containingFile, lookupOptions, lookupHost, resolutionMode, absRoot, rel));
  return source ? { to: source } : { reason: 'unknown' };
}

// Ask the same SDK whether the alias lookup alone selects this file. Hide
// node_modules and self exports so a missed alias can still fall back to
// package resolution, including when both routes would select the same file.
function aliasSelected(specifier, containingFile, options, host, mode, root, rel) {
  if (!options.paths && !options.baseUrl) return false;
  const local = file => !toPosix(file).split('/').includes('node_modules');
  const aliasHost = { ...host,
    directoryExists: dir => local(dir) && host.directoryExists(dir),
    fileExists: file => local(file) && host.fileExists(file),
  };
  const result = ts.resolveModuleName(specifier, containingFile, { ...options, resolvePackageJsonExports: false },
    aliasHost, undefined, undefined, mode).resolvedModule;
  return result && toPosix(path.relative(root, result.resolvedFileName)) === rel;
}

// Whether the specifier names the package whose package.json encloses the file.
function namesEnclosingPackage(specifier, file, absRoot, inputs) {
  const parts = specifier.split('/');
  const name = parts.slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
  for (let dir = path.dirname(file); contains(absRoot, dir); dir = path.dirname(dir)) {
    const manifest = path.join(dir, 'package.json');
    if (inputs.fileExists(manifest)) {
      let declared;
      try { declared = JSON.parse(inputs.readFile(manifest) ?? '').name; } catch { declared = undefined; }
      if (typeof declared === 'string') return declared === name;
    }
    if (dir === absRoot) break;
  }
  return false;
}

// Failed package lookups name paths below the importer's node_modules link.
// Follow only that package directory link, and only to in-root real paths.
function probeOutputs(locations, absRoot, inputs, outputs) {
  for (const location of locations ?? []) {
    if (!OUTPUT_EXT.test(location)) continue;
    const parts = path.resolve(location).split(path.sep);
    const at = parts.lastIndexOf('node_modules');
    let file = parts.join(path.sep);
    if (at >= 0) {
      const end = at + (parts[at + 1]?.startsWith('@') ? 3 : 2);
      if (end >= parts.length) continue;
      const link = parts.slice(0, end).join(path.sep);
      if (!outputs.links.has(link)) outputs.links.set(link, inputs.directoryExists(link) ? inputs.realpath(link) : null);
      if (!outputs.links.get(link)) continue;
      file = path.join(outputs.links.get(link), ...parts.slice(end));
    }
    const rel = path.relative(absRoot, file);
    if (!contains(absRoot, file) || rel.split(path.sep).includes('node_modules')) continue;
    outputs.probed(toPosix(rel), inputs.fileExists(file));
  }
}

// TypeScript can prefer a declaration even for a runtime require. Check only
// relative files and directory entries using the analysis's frozen inventory.
function resolveRelativeRequire(specifier, containingFile, root, fileSet, inputs) {
  const parts = specifier.split('/');
  if (!['.', '..'].includes(parts[0])) return;
  const requested = path.resolve(path.dirname(containingFile), specifier);
  const relative = path.relative(root, requested);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return;

  const target = file => {
    const rel = toPosix(path.relative(root, file));
    return /\.[cm]?js$/.test(rel) && fileSet.has(rel) ? { to: rel } : { reason: 'unknown' };
  };
  // JSON, native, and excluded files also win before a directory. Their
  // presence must stop the search even though they cannot supply a JS edge.
  const explicitDirectory = ['', '.', '..'].includes(parts.at(-1));
  if (!explicitDirectory) {
    const file = ['', '.js', '.json', '.node'].map(ext => requested + ext).find(inputs.fileExists);
    if (file) return target(file);
  }
  if (!inputs.directoryExists(requested)) return { reason: 'unknown' };
  const manifest = inputs.readFile(path.join(requested, 'package.json'));
  let main = 'index.js';
  if (manifest !== undefined) {
    try {
      const pkg = JSON.parse(manifest);
      if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return { reason: 'unknown' };
      main = pkg.main || main;
    } catch { return { reason: 'unknown' }; }
  }
  if (typeof main !== 'string' || !/\.[cm]?js$/.test(main)) return { reason: 'unknown' };
  return target(path.resolve(requested, main));
}

return { prepare, run, predictedOutputs };
}
