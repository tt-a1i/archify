// Source-contained orientation, never a caller graph or runtime trace.
import ts from '../vendor/typescript.cjs';
import { rangeText, validSourceRange } from '../core/index.mjs';
import path from 'node:path';
import { measureFunctions } from '../extract/ts/functions.mjs';

// Saved captures retain their original contract; do not infer support from the
// current producer constant or a numeric adapter revision.
function javaCompilerCoverage(scope) {
  if (scope.semantic?.mode === 'unavailable') return 'static-source-candidates-jdk-unavailable-with-captured-build-scope';
  if (scope.semantic?.mode === 'partial') return 'partial-jdk-compiler-source-method-bindings-under-captured-build-scope';
  return 'optional-jdk-compiler-source-method-bindings-under-captured-build-scope';
}

const goInterfaceCoverage = scope => scope?.standardLibrary?.mode === 'disabled'
  ? 'go-types-direct-functions-concrete-methods-and-interface-declarations-with-sdk-types-disabled'
  : 'go-types-direct-functions-concrete-methods-and-interface-declarations-with-recorded-sdk-and-incomplete-thirdparty-types';

const clang = { adapter: /^libclang@/, models: new Map([
  ['cpp-source-direct-v1', 'libclang-direct-source-definitions-visible-in-one-translation-unit'],
]) };
const PRODUCERS = new Map([
  ['ts', { adapter: /^typescript@/, models: new Map([
    ['js-ts-lexical-v1', 'declarations-const-initializers-and-relative-named-imports'],
    ['js-ts-lexical-v2', 'declarations-const-initializers-relative-named-imports-and-default-functions'],
    ['js-ts-lexical-v3', 'declarations-const-initializers-relative-imports-and-stable-default-function-references'],
    ['js-ts-lexical-v4', 'declarations-const-initializers-captured-static-imports-and-stable-default-function-references'],
    ['js-ts-lexical-v5', 'declarations-const-initializers-and-stable-explicit-exports-through-captured-value-paths'],
    ['js-ts-lexical-v6', 'declarations-const-initializers-stable-explicit-exports-and-static-commonjs-require'],
  ]) }],
  ['py', { adapter: /^(?:python|pyright-parser)@/, models: new Map([
    ['python-lexical-v1', 'ordinary-module-definitions-and-direct-from-import-aliases'],
    ['python-lexical-v2', 'ordinary-module-definitions-direct-imports-and-one-explicit-reexport'],
    ['python-source-v1', 'captured-python-declarations-with-bounded-receiver-and-signature-types'],
    ['python-source-v2', 'captured-python-declarations-with-bounded-local-flow-and-protocol-types'],
    ['python-source-v3', 'captured-python-declarations-with-type-imports-generic-signatures-and-dependency-inputs'],
  ]) }],
  ['java', { adapter: /^java-parser@/, models: new Map([
    ['java-static-lexical-v1', 'top-level-class-unique-static-fixed-arity-source-candidates'],
    ['java-static-lexical-v2', 'top-level-class-and-explicit-qualified-static-source-candidates'],
    ['java-static-lexical-v3', 'top-level-class-unique-fixed-arity-static-source-candidates'],
    ['java-static-lexical-v4', 'top-level-class-static-source-candidates-with-captured-superclass-value-guards'],
    ['java-static-lexical-v5', 'static-source-candidates-with-captured-parents-and-declared-direct-project-dependencies'],
    ['java-static-lexical-v6', javaCompilerCoverage],
  ]) }],
  ['kotlin', { adapter: /^kotlin-source@1$/, models: new Map([
    // v1 excluded the caller before testing uniqueness. Fresh ranges alone
    // cannot establish whether a recorded overload target was unambiguous.
    ['kotlin-static-lexical-v2', 'kotlin-same-scope-unique-fixed-arity-source-functions'],
  ]) }],
  ['go', { adapter: /^go-parser@/, models: new Map([
    ['go-source-direct-v1', 'go-types-direct-source-functions-with-incomplete-external-types'],
    ['go-source-direct-v2', 'go-types-direct-functions-and-concrete-methods-with-incomplete-external-types'],
    ['go-source-direct-v3', goInterfaceCoverage],
    ['go-source-direct-v4', goInterfaceCoverage],
  ]) }],
  ['rust', { adapter: /^rust-syn@/, models: new Map([
    ['rust-source-direct-v1', 'rust-explicit-source-functions-under-declared-cargo-cfg-profile'],
    ['rust-source-direct-v2', 'rust-explicit-functions-and-monomorphic-inherent-source-candidates-under-declared-cargo-cfg-profile'],
    ['rust-source-direct-v3', 'rust-explicit-functions-monomorphic-and-unique-concrete-specialization-source-candidates-under-declared-cargo-cfg-profile'],
    ['rust-source-direct-v4', 'rust-explicit-functions-and-unique-lifetime-only-inherent-source-candidates-under-declared-cargo-cfg-profile'],
    ['rust-source-direct-v5', 'rust-trait-declarations-and-unique-impl-candidates'],
    ['rust-source-direct-v6', 'rust-trait-candidates-and-default-method-bodies'],
    ['rust-source-direct-v7', 'rust-accessor-return-types-and-generic-field-receivers'],
    ['rust-source-direct-v8', 'rust-accessor-traits-generic-defaults-and-tuple-variant-receivers'],
    ['rust-source-direct-v9', 'rust-preserved-local-macro-arguments'],
    ['rust-source-direct-v10', 'rust-scoped-macro-arguments-under-active-cfg'],
    ['rust-source-direct-v11', 'rust-trait-default-self-and-impl-body-macros'],
    ['rust-source-direct-v12', 'rust-cfg-aware-impl-macro-template-provenance'],
    ['rust-source-direct-v13', 'rust-closure-parameters-from-captured-function-signatures'],
    ['rust-source-direct-v14', 'rust-closure-parameters-with-module-qualified-type-identity'],
    ['rust-source-direct-v15', 'rust-declared-return-type-receivers-and-visible-trait-method-candidates'],
  ]) }],
  ['c', clang], ['cpp', clang],
]);

export function matchesQuestionProducer(repository) {
  return PRODUCERS.get(repository?.language)?.adapter.test(repository.adapter) ?? false;
}

// Saved questions and fresh comparisons must recognize the same models.
export function callBindingCoverage(facts) {
  if (!matchesQuestionProducer(facts?.repository)) return;
  const { callModel, languageScope } = facts;
  if (['java-static-lexical-v5', 'java-static-lexical-v6'].includes(callModel) && languageScope?.language !== 'java') return;
  const coverage = PRODUCERS.get(facts.repository.language).models.get(callModel);
  return typeof coverage === 'function' ? coverage(languageScope) : coverage;
}

const LIMIT = 40;
const point = (source, offset) => {
  const p = source.getLineAndCharacterOfPosition(offset);
  return { line: p.line + 1, column: p.character + 1 };
};
const before = (aLine, aColumn, bLine, bColumn) => aLine < bLine || (aLine === bLine && aColumn <= bColumn);

export function questionCalls({ facts, factsPath, inspect, entry, location, symbol, text, selectedFunction, context = null }) {
  const language = facts?.repository?.language;
  const bindingCoverage = callBindingCoverage(facts);
  const pythonModel = language === 'py' && Boolean(bindingCoverage);
  const pythonSource = pythonModel && facts.callModel.startsWith('python-source-');
  const javaVersion = language === 'java' && bindingCoverage ? Number(facts.callModel.split('-v').at(-1)) : 0;
  const capturedRangeModel = language !== 'ts' || facts.repository.adapterRevision >= 23;
  const result = {
    coverage: 'unavailable', reason: null,
    provenance: { rawFactsPath: factsPath ? path.resolve(factsPath) : null, adapter: facts?.repository?.adapter ?? null, adapterRevision: facts?.repository?.adapterRevision ?? null,
      snapshotId: facts?.repository?.snapshotId ?? null, callModel: facts?.callModel ?? null },
    bindingCoverage: bindingCoverage ?? 'unknown',
    factRole: 'captured-evidence; use targetNavigation for current target locations',
    selection: { file: entry.file, kind: symbol ? 'function-source-range' : 'entry-file', range: null },
    total: null, included: 0, omitted: null, limit: LIMIT, records: [],
    limitations: [
      'When JS/TS coverage is available, records are JS/TS CallExpressions contained in the selected source range, including nested functions and closures; they are not necessarily direct or executed calls of the selected function. Java java-static-lexical-v1 inventories method invocations, including lambdas and nested types in the selected range, excluding constructors and method references. Historical Python and Java captures without a recognized model do not supply call coverage; empty arrays are not a known zero.',
      'same-file-function identifies a lexical declaration; same-file-function-initializer identifies a direct const initializer. Neither proves execution, TDZ safety or runtime dispatch. Java same-file-static-method is a lexical source candidate only: unique explicit static body method, fixed arity, bare call within a top-level ordinary class without extends/implements; no nested/local/anonymous owners or Object method names. Argument type applicability and compilation are not checked. Named expressions use their measured inner function name. Unresolved calls require source reading; constructors and tagged templates are not collected. imported-function follows captured relative named imports to direct exports; js-ts-lexical-v2 additionally binds direct default function declarations. js-ts-lexical-v3 additionally follows same-module default identifier/export-specifier references to ordinary functions when no source writes or direct eval are observed; factories, variable/function-value references and re-export chains remain unsupported. js-ts-lexical-v4 additionally accepts configured non-relative static imports when module resolution selected an in-project captured implementation; external, excluded, declaration-only and re-export targets remain unsupported. This is lexical source evidence, not runtime callable identity or execution.',
      'Each factIndex identifies the unchanged record in this snapshot raw-facts.calls array. Full start/end ranges distinguish chained calls sharing a start. Original targets are captured evidence only. Use targetNavigation.location only when status is valid; imported targets have separate freshness and parse checks. Valid navigation verifies captured target content and coordinates, not current re-resolution after other files/configuration change.',
      'At most 40 records are included in source order; total/included/omitted describe only the selected range. Read current source or the captured raw facts for omitted records.',
    ],
  };
  if (javaVersion >= 2) result.limitations.push('Java v2 lexical binding follows explicit class-qualified paths to unique public static fixed-arity source methods in public top-level ordinary classes without explicit supertypes. In lexical fallback, type/value shadowing, duplicate classes, static value/wildcard imports, overload competition, varargs, inherited owners, lambdas and nested caller scopes can keep targets unknown. Lexical binding does not type-check argument applicability or establish compilation; valid navigation is captured evidence, not current whole-project re-resolution.');
  if (pythonModel) result.limitations = [
    'Records are captured Python ast.Call sites physically contained in the selected range, including nested functions and defaults; they are not necessarily direct or executed calls of the selected function. Definition ranges exclude preceding decorators.',
    'Targets identify unique ordinary undecorated module-level definitions or direct static from-import aliases. Attributes, classes, decorated targets, shadows and ambiguous bindings remain unresolved. This is lexical source navigation, not runtime callable identity, execution or reachability.',
    'Function ranges use captured UTF-16 coordinates and exact decoded-source slice hashes. Entry and imported target freshness are checked independently. Each factIndex refers to the unchanged captured calls array; at most 40 records are included.',
  ];
  if (javaVersion >= 3) result.limitations.push('In lexical fallback, different fixed arities may select a unique static declaration. Same-arity alternatives and any variable-arity sibling remain unknown; argument typing, generic applicability and full Java overload resolution are not performed.');
  if (javaVersion >= 4) result.limitations.push('Java v4 additionally permits explicit class qualifiers in callers extending a closed captured chain of ordinary top-level classes when inherited field names exclude the first qualifier. Inherited member types retain existing type guards. External, incomplete, cyclic or ambiguous ancestry remains unknown; no bare inherited calls, inherited target methods, argument applicability or runtime dispatch is established. Implicit Object contributes no value fields; the type-only JDK allowlist is not a value inventory. Under historical Java v4, new inherited-context targets and ancestor evidence had to stay within one captured Maven/Gradle marker root; cross-build classpaths remain unproved (java-inherited-build-scope). Existing non-inherited source-global candidates are not a Maven/Gradle classpath proof.');
  if (javaVersion >= 5) result.limitations.push(...(facts.languageScope?.limitations || []), 'Java v5 admits direct declared project jar/test-jar source routes under recorded default POM properties; buildEvidence identifies captured parent/project/reactor inputs. All recorded metadata must remain fresh. This is not a Maven effective model, artifact resolver or proof of a complete compiler/runtime classpath.');
  if (javaVersion >= 6) result.limitations.push('Optional JDK binding analyzes captured source groups with an empty external classpath and annotation processing disabled. Only exact invocation spans and captured method declarations receive targets; failed groups retain lexical results under strict project visibility. Interface/abstract declarations without a body are separate navigation targets, not complexity functions. Runtime virtual dispatch is not inferred.');
  if (facts?.languageScope?.language === 'ts') {
    result.limitations.push(...facts.languageScope.limitations);
    if (facts.languageScope.excludedByProject?.length) result.limitations.push(`${facts.languageScope.excludedByProject.length} JS/TS source file(s) were excluded by project configuration; see raw-facts languageScope.excludedByProject.`);
  }
  if (language === 'kotlin' && bindingCoverage) result.limitations = [
    ...(facts.languageScope?.limitations || []),
    'Kotlin records invocations in measured bodies. Only unqualified calls to a unique same-scope function with matching fixed arity can bind. Recursive calls and same-arity overloads stay unresolved. Imports, shadowing, default and vararg parameters, and receiver dispatch limit navigation. No compiler or runtime resolution is performed.',
  ];
  if (language === 'kotlin' && facts.callModel === 'kotlin-static-lexical-v1') result.limitations = [
    'Kotlin v1 could attribute recursion to another overload. Recapture the source with the current Kotlin adapter to navigate calls and callers.',
  ];
  if (language === 'go' && bindingCoverage) result.limitations = [
    ...facts.languageScope.limitations,
    ['go-source-direct-v2', 'go-source-direct-v3', 'go-source-direct-v4'].includes(facts.callModel) ? 'Records inventory Go ast.CallExpr, including type conversions and nested literals. Targets follow captured free functions or compiler-selected concrete method declarations, including promoted methods, expressions and generic instances; interfaces and function variables stay unresolved. No runtime execution, nil safety, argument applicability or complete compilation is proved.' : 'Records inventory Go ast.CallExpr, including type conversions and calls in nested literals; unresolved does not establish callable identity. Targets are captured free-function declarations only; methods, interfaces and function variables are not resolved.',
    'Locations use exact UTF-16 source ranges and hashes. Metadata freshness is checked by the question entrypoint; at most 40 call records are presented. Read languageScope for selected packages, build conditions, excluded files and incomplete typing.',
  ];
  if (language === 'rust' && bindingCoverage) result.limitations = [...(facts.languageScope?.limitations || []), 'Targets identify source declarations under the recorded crate/cfg profile, not compiler type attribution, general macro expansion or runtime dispatch. Records with macroEvidence come from the local macro_rules! binding visible at the callsite (including block-local shadowing) whose single argument expression is used exactly once under the active cfg; the definition location is the captured macro name. Read excluded/opaque regions before interpreting absent callers.'];
  if (['c', 'cpp'].includes(language) && bindingCoverage) result.limitations = [...facts.languageScope.limitations, 'Calls are collected from the selected translation-unit context. Bound targets are ordinary source definitions visible in that unit; runtime dispatch and cross-unit linkage are not inferred. The compilation database must remain byte-for-byte unchanged for saved navigation.'];
  if (pythonSource) result.limitations = [
    'Records inventory Python source calls in the selected exact range, including nested bodies and defaults. Parsing uses transplanted Pyright syntax code; no Python executable, target execution or full Pyright type evaluator is used.',
    'python-source-declaration identifies a unique captured source anchor using receiver declarations, source inheritance/C3, explicit annotations, PEP 695 substitution, annotated fields/properties or positive isinstance narrowing. It does not determine runtime dispatch, argument applicability or whole-project validity. Unknown bases before a candidate, shadows, callable fields, arbitrary decorators, ambiguous unions and overload-dependent results remain unknown.',
    'Direct ordinary module functions, preceding unique local from-imports and one unconditional explicit reexport retain lexical targets. External/stub-only targets and longer reexport chains remain unknown. Current entry/target freshness verifies saved coordinates and content; it does not re-resolve other files or runtime mutations.',
    'Definition ranges exclude preceding decorators. Coordinates are one-based UTF-16 and end-exclusive; hashes use the exact decoded source slice. Each factIndex identifies an unchanged snapshot call; at most 40 records are shown.',
  ];
  if (pythonSource && ['python-source-v2', 'python-source-v3'].includes(facts.callModel)) result.limitations.push('python-source-v2 additionally joins local reaching definitions, typed iteration/generator send/await/context-manager shapes, bound legacy TypeVars, property getter/setter groups, qualified contextlib decorators, early-exit narrowing and captured source super declarations. Conflicting/unknown paths remain unresolved. This bounded flow does not establish general overload applicability or runtime dispatch.');
  if (pythonSource && facts.callModel === 'python-source-v3') result.limitations.push('python-source-v3 additionally reads proved TYPE_CHECKING imports in annotations, captured callable-preserving F -> F decorator contracts and Type[T] factory signatures. Explicit python.declarations inputs can supply dependency signatures; they remain separate from project files and navigation targets. Unconfigured dependency contracts stay unknown. Captured dependency inputs are not re-resolved against current external files when reading a saved snapshot.');
  if (pythonModel && !pythonSource) result.limitations.push(facts.callModel === 'python-lexical-v2'
    ? 'One unconditional unique explicit from-import reexport may reach a captured ordinary function, including aliases. Longer chains, conditional/rebound/wildcard exports and runtime module initialization remain unproved.'
    : 'Historical python-lexical-v1 does not bind reexports; newer reader capabilities do not expand this saved capture.');
  if (['js-ts-lexical-v5', 'js-ts-lexical-v6'].includes(facts?.callModel)) result.limitations.push('JS/TS v5+ follows explicit ESM local/imported function exports over captured acyclic value import/export edges; via records each forwarding statement. Observed writes/eval block imported implementation attribution. Star/type-only/dynamic/CommonJS reexport forwarding and arbitrary value aliases/factory flow remain unsupported. Current forwarding-file freshness is required for target navigation; historical snapshots are not rebound.');
  if (facts?.callModel === 'js-ts-lexical-v6') result.limitations.push('JS/TS v6 additionally binds a top-level const destructured require to a uniquely exported top-level function in a captured CommonJS source. It requires static exports without module/exports aliases or observed writes/eval. Dynamic exports, reexports, property calls, targets outside the caller Program and cross-SDK targets remain unknown.');
  const unavailable = (reason) => ({ ...result, reason });
  if (entry.factsStatus !== 'valid') return unavailable(`entry-${entry.factsStatus}`);
  if (entry.parseErrors.length) return unavailable('entry-parse-errors');
  if (!bindingCoverage) return unavailable('unsupported-or-unknown-call-model');
  if (!Array.isArray(facts?.calls)) return unavailable('calls-not-captured');

  let range = null;
  if (symbol) {
    if (!location) return unavailable('function-range-unavailable');
    if (capturedRangeModel) {
      if (!validSourceRange(text, selectedFunction, facts.repository.language)) return unavailable('function-range-unavailable');
      const { sha256, ...capturedRange } = selectedFunction.sourceRange;
      range = capturedRange;
    } else {
      // Reuse the extractor's exact naming rules; historical function facts only
      // store lines, which cannot exclude adjacent functions on the same line.
      const source = ts.createSourceFile(entry.file, text, ts.ScriptTarget.Latest, true);
      if (source.parseDiagnostics.length) return unavailable('entry-parse-errors');
      const ranges = [];
      measureFunctions(source, entry.file, (fn, node) => {
        if (fn.qualname === location.symbol && fn.line === location.startLine && fn.endLine === location.endLine) {
          const start = point(source, node.getStart(source)); const end = point(source, node.getEnd());
          ranges.push({ line: start.line, column: start.column, endLine: end.line, endColumn: end.column });
        }
      });
      if (ranges.length !== 1) return unavailable('function-range-unavailable');
      [range] = ranges;
    }
  }
  const records = facts.calls.flatMap((fact, factIndex) => {
    if (fact.file !== entry.file || (context && !fact.contexts?.includes(context))) return [];
    if (range && (!before(range.line, range.column, fact.line, fact.column)
      || !before(fact.endLine, fact.endColumn, range.endLine, range.endColumn))) return [];
    return [{ factIndex, fact }];
  }).sort((a, b) => a.fact.line - b.fact.line || a.fact.column - b.fact.column
    || a.fact.endLine - b.fact.endLine || a.fact.endColumn - b.fact.endColumn || a.factIndex - b.factIndex);
  const navigate = questionCallNavigator({ facts, inspect, entry, capturedRangeModel });
  const included = records.slice(0, LIMIT).map(navigate);
  return { ...result, coverage: 'available', selection: { ...result.selection, range },
    total: records.length, included: Math.min(records.length, LIMIT), omitted: Math.max(0, records.length - LIMIT), records: included };
}

// Shared by outgoing orientation and reverse lookup; it verifies source
// evidence, not runtime execution or a fresh whole-project resolution.
export function questionCallNavigator({ facts, inspect, entry, capturedRangeModel }) {
  const captured = capturedRangeModel
    ? new Map(facts.files.map(file => [file.path, file.sourceText]))
    : new Set(facts.files.map(file => file.path));
  return record => {
    const target = record.fact.target;
    if (!target) return { ...record, targetNavigation: { status: 'unresolved', location: null, reason: record.fact.reason } };
    const originFile = entry?.file ?? record.fact.file;
    const file = target.file || originFile;
    if (!captured.has(file)) return { ...record, targetNavigation: { status: 'unverifiable', location: null, reason: 'target-not-captured' } };
    if (capturedRangeModel) {
      const traitDeclaration = facts.repository.language === 'rust' && facts.callModel === 'rust-source-direct-v15' && record.fact.resolution === 'rust-trait-method-candidate';
      const measured = traitDeclaration
        ? (facts.traits || []).flatMap(trait => trait.methods).filter(method => method.file === file && method.name === target.name && method.line === target.line && method.column === target.column)
        : (facts.functions || []).filter(fn => fn.file === file && fn.name === target.name && fn.sourceRange?.line === target.line && fn.sourceRange?.column === target.column);
      const abstractDeclarations = record.fact.resolution === 'java-compiler-source-method'
        ? (facts.methodDeclarations || []).filter(declaration => declaration.file === file && declaration.name === target.name
          && declaration.sourceRange?.line === target.line && declaration.sourceRange?.column === target.column) : [];
      const candidates = [...measured, ...abstractDeclarations];
      const valid = traitDeclaration
        ? measured.length > 0 && measured.every(method => validSourceRange(captured.get(file), { ...method, endLine: method.sourceRange?.endLine }, 'rust')
          && method.sourceRange.column === target.column && rangeText(captured.get(file), method.sourceRange, 'rust') === target.name)
        : candidates.length === 1 && validSourceRange(captured.get(file), candidates[0], facts.repository.language);
      if (!valid) return { ...record, targetNavigation: { status: 'unverifiable', location: null, reason: 'target-range-unavailable' } };
    }
    const support = {};
    for (const [key, points, prefix] of [
      ['forwarding', record.fact.via, 'forwarding-path'],
      ['qualifierAncestry', record.fact.qualifierAncestry, 'qualifier-ancestry'],
      ['buildEvidence', record.fact.buildEvidence, 'build-evidence'],
      ['macro', record.fact.macroEvidence?.map(item => item.definition), 'macro-definition'],
      ['macroTemplate', record.fact.macroTemplate ? [record.fact.macroTemplate.definition, ...record.fact.macroTemplate.expansions] : null, 'macro-template'],
    ]) {
      if (!points?.length) continue;
      const checked = points.map(point => ({ location: point, evidence: inspect(point.file) }));
      support[key] = checked;
      const stale = checked.find(item => item.evidence.factsStatus !== 'valid' || item.evidence.parseErrors.length);
      if (stale) return { ...record, targetNavigation: { status: 'unverifiable', location: null, reason: prefix + '-' + (stale.evidence.factsStatus === 'valid' ? 'parse-error' : stale.evidence.factsStatus), ...support } };
    }
    const evidence = file === entry?.file ? entry : inspect(file);
    const status = evidence.factsStatus === 'valid' && evidence.parseErrors.length ? 'parse-error' : evidence.factsStatus;
    return { ...record, targetNavigation: {
      status, location: status === 'valid' ? { ...target, file } : null,
      ...support,
      ...(status === 'valid' ? {} : { reason: status === 'parse-error' ? 'captured-target-parse-errors' : `target-${status}` }), evidence,
    } };
  };
}
