import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { captureCommand } from './cli.mjs';
import { parseTaskArgs, runTask, runTaskCli } from '../bin/task.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { buildChangeQuestion, captureChangeSide, captureChangeQuestion, changeEntryLanguage } from '../lib/change-question.mjs';
import { extractFacts, loadConfig } from '../lib/analysis.mjs';

const cli = fileURLToPath(new URL('../../../bin/archify.mjs', import.meta.url));
const source = 'export function selected(){return 1}\nexport function untouched(){return 3}\n';
const caller = 'import {selected} from "./entry.mjs"; export function caller(){return selected()}\n';
const require = createRequire(import.meta.url);
function setup(t, a = { 'entry.mjs': source, 'caller.mjs': caller }, b = { 'entry.mjs': source.replace('return 1', 'return 2'), 'caller.mjs': caller }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-change-question-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, files] of [['base', a], ['head', b]]) {
    fs.mkdirSync(path.join(dir, name));
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, name, file), text);
    }
  }
  return { dir, baseRoot: path.join(dir, 'base'), root: path.join(dir, 'head'), entry: 'entry.mjs', question: 'What changed and where should I read next?' };
}
function capture(args, config = loadConfig(null)) {
  return { ...args, config, base: captureChangeSide(args.baseRoot, config, changeEntryLanguage(args.entry)), head: captureChangeSide(args.root, config, changeEntryLanguage(args.entry)) };
}
function taskArgs(args, extra = []) {
  return ['--question', args.question, '--base-root', args.baseRoot, '--root', args.root, '--entry', args.entry, '--format', 'json', ...extra];
}
function run(args, extra) {
  return spawnSync(process.execPath, [cli, 'code-analysis', 'task', ...taskArgs(args, extra)], { encoding: 'utf8' });
}

test('paired multi-SDK captures disclose a changed subproject version', t => {
  const files = {
    'a/package.json': JSON.stringify({ devDependencies: { typescript: '5.9.71' } }),
    'a/entry.mjs': 'export function selected(){ return 1; }',
    'b/package.json': JSON.stringify({ devDependencies: { typescript: '5.9.72' } }),
    'b/other.mjs': 'export function other(){ return 2; }',
  };
  const args = { ...setup(t, files, { ...files, 'b/package.json': JSON.stringify({ devDependencies: { typescript: '5.9.73' } }) }), entry: 'a/entry.mjs' };
  for (const [root, version] of [[args.baseRoot, '5.9.72'], [args.root, '5.9.73']]) {
    for (const [dir, installed] of [['a', '5.9.71'], ['b', version]]) {
      const sdk = path.join(root, dir, 'node_modules/typescript');
      fs.mkdirSync(sdk, { recursive: true });
      fs.writeFileSync(path.join(sdk, 'package.json'), JSON.stringify({ name: 'typescript', version: installed, main: 'index.cjs' }));
      fs.writeFileSync(path.join(sdk, 'index.cjs'), `module.exports = { ...require(${JSON.stringify(require.resolve('typescript'))}), version: ${JSON.stringify(installed)} };`);
    }
  }
  const brief = buildChangeQuestion(capture(args, { ...loadConfig(null), typescript: { sdk: 'auto' } }));
  assert.equal(brief.comparison.bindingAttribution, 'limited');
  assert.ok(brief.comparison.reasons.some(reason => reason.code === 'resolution-settings-differ'));
  assert.equal(brief.sides.base.languageScope.projects.find(project => project.config === null && project.files.includes('b/other.mjs')).sdkVersion, '5.9.72');
  assert.equal(brief.sides.head.languageScope.projects.find(project => project.config === null && project.files.includes('b/other.mjs')).sdkVersion, '5.9.73');
});

test('a source added ahead of the first project preserves paired compiler settings', t => {
  const files = {
    'tsconfig.json': '{"include":["*.ts"]}',
    'app/tsconfig.json': '{"compilerOptions":{"strict":true}}',
    'app/page.ts': 'export function page() {}',
    'entry.ts': 'export function entry() {}',
  };
  const args = { ...setup(t, files, { ...files, 'aaa.ts': 'export const added = 1;' }), entry: 'entry.ts' };
  const brief = buildChangeQuestion(capture(args));
  assert.equal(brief.comparison.bindingAttribution, 'same-observed-settings');
  assert.equal(brief.sides.base.resolution.digest, brief.sides.head.resolution.digest);
  assert.ok(!brief.comparison.reasons.some(reason => reason.code === 'resolution-settings-differ'));
});

test('paired Kotlin questions compare all measured definition kinds and keep same-scope callers', t => {
  const entry = 'Service.kt';
  const sources = n => ({ [entry]: `package demo
class Service {
    init { check(${n} > 0) }
    constructor(key: Int) { check(key > ${n}) }
    val label = { ${n} }
    fun helper() = ${n}
    fun caller() = helper()
}
` });
  const args = { ...setup(t, sources(1), sources(2)), entry };
  const paired = capture(args);
  const brief = buildChangeQuestion(paired);
  assert.equal(brief.status, 'ready');
  assert.equal(brief.language, 'kotlin');
  assert.deepEqual(brief.definitionCoverage, { base: 'available', head: 'available' });
  assert.deepEqual(brief.changedDefinitions.items.map(item => item.head.definition.kind),
    ['KtClassInitializer', 'KtSecondaryConstructor', 'KtProperty', 'KtNamedFunction']);
  const helper = brief.changedDefinitions.items.find(item => item.head.definition.name === 'helper');
  for (const side of ['base', 'head']) {
    assert.equal(brief.sides[side].resolution.options.build.model, 'kotlin-source-sets-v1');
    assert.equal(helper[side].knownReferences.total, 1);
    assert.equal(helper[side].knownReferences.items[0].navigation.location.line, 7);
  }
  for (const side of [paired.base, paired.head]) side.facts.repository.adapter = 'java-parser@3';
  assert.throws(() => buildChangeQuestion(paired), e => e.diagnostics[0].code === 'task/capture-mismatch');
});

test('Kotlin UTF-8 BOMs preserve saved and paired question evidence', async t => {
  const entry = 'Entry.kt';
  const sources = value => ({ [entry]: `\ufefffun helper() = ${value}\nfun caller() = helper()\n` });
  const args = { ...setup(t, sources(1), sources(2)), entry };
  const { facts } = extractFacts(args.root, { language: 'kotlin' });
  fs.writeFileSync(path.join(args.dir, 'raw-facts.json'), JSON.stringify(facts));
  const savedArgs = [args.dir, '--root', args.root, '--question', args.question, '--entry', entry, '--function', 'caller', '--format', 'json'];
  const saved = await runTask(savedArgs);
  assert.equal(saved.exitCode, 0);
  assert.deepEqual(JSON.parse(saved.body).calls.records[0].targetNavigation.location, { file: entry, name: 'helper', line: 1, column: 1 });

  const paired = await runTask(taskArgs(args));
  assert.equal(paired.exitCode, 0);
  const brief = JSON.parse(paired.body);
  assert.equal(brief.changedDefinitions.total, 1);
  for (const side of ['base', 'head']) {
    const helper = brief.changedDefinitions.items[0][side];
    assert.equal(helper.definition.name, 'helper');
    assert.equal(helper.knownReferences.items[0].navigation.status, 'valid');
  }

  fs.writeFileSync(path.join(args.root, entry), sources(3)[entry]);
  const stale = await runTask(savedArgs);
  assert.equal(stale.exitCode, 1);
  assert.equal(JSON.parse(stale.body).entry.factsStatus, 'changed');
});

test('paired Kotlin questions report source-set marker changes without source edits', t => {
  const entry = 'src/main/kotlin/Use.kt';
  const files = {
    [entry]: 'package p\nclass Use(val helper: Helper)\n',
    'src/test/kotlin/Helper.kt': 'package p\nclass Helper\n',
  };
  const args = { ...setup(t, files, { ...files, 'build.gradle.kts': '' }), entry };
  const brief = buildChangeQuestion(capture(args));
  assert.equal(brief.fileChanges.total, 0);
  assert.equal(brief.outgoingImports.base.items.find(item => item.fact.specifier === 'Helper').fact.resolved, true);
  assert.equal(brief.outgoingImports.head.items.find(item => item.fact.specifier === 'Helper').fact.resolved, false);
  assert.equal(brief.status, 'partial');
  assert.ok(brief.comparison.reasons.some(reason => reason.code === 'resolution-settings-differ'));
  assert.deepEqual(brief.comparison.resolutionChanges.optionChanges.items,
    [{ option: 'buildMarkers', base: [], head: ['build.gradle.kts'] }]);
  assert.equal(brief.comparison.resolutionChanges.inputChanges.total, 0);
});

test('Python BOM decoding preserves fresh paired definition bodies and known callers', t => {
  const files = { 'entry.py': '\ufeffdef work(): return 1\n', 'caller.py': '\ufefffrom entry import work\ndef caller(): return work()\n' };
  const args = { ...setup(t, files, { ...files, 'entry.py': '\ufeffdef work(): return 2\n' }), entry: 'entry.py' };
  const brief = buildChangeQuestion(capture(args));
  assert.equal(brief.status, 'ready'); assert.equal(brief.changedDefinitions.total, 1);
  for (const side of ['base', 'head']) {
    const refs = brief.changedDefinitions.items[0][side].knownReferences;
    assert.equal(refs.coverage, 'available'); assert.equal(refs.total, 1);
    assert.equal(refs.items[0].navigation.status, 'valid');
  }
});

test('Paired Python questions distinguish dependency declaration changes from project source edits', t => {
  const source = { 'entry.py': 'from dep import work\ndef chosen(): work()\n', 'dep.pyi': 'def work() -> int: ...\n' };
  const args = { ...setup(t, source, { ...source, 'dep.pyi': 'def work() -> str: ...\n' }), entry: 'entry.py' };
  const config = { ...loadConfig(null), python: { declarations: { dep: 'dep.pyi' } } };
  const base = captureChangeSide(args.baseRoot, config, 'py'), head = captureChangeSide(args.root, config, 'py');
  const brief = buildChangeQuestion({ ...args, base, head, config });
  assert.equal(brief.status, 'partial');
  assert.equal(brief.fileChanges.total, 0);
  assert.ok(brief.comparison.reasons.some(item => item.code === 'resolution-settings-differ'));
  const [input] = brief.comparison.resolutionChanges.inputChanges.items;
  assert.equal(input.file, '@python-declarations/dep/dep.pyi');
  assert.notEqual(input.baseSha256, input.headSha256);
});

test('optional capture observation leaves raw facts and their revision/snapshot fingerprints unchanged', t => {
  const args = setup(t), config = loadConfig(null);
  const plain = extractFacts(args.root, { language: 'ts', config });
  let observed;
  const watched = extractFacts(args.root, { language: 'ts', config, onCapture: input => { observed = input; } });
  assert.ok(observed.options); assert.ok(observed.reads instanceof Map);
  assert.deepEqual(watched.facts, plain.facts);
});

test('public paired question captures dirty working trees, preserves side coordinates and original task modes', t => {
  const defaultSource = source.replace('export function selected', 'export default function selected');
  const defaultCaller = 'import selected from "./entry.mjs"; export function caller(){return selected()}\n';
  const args = setup(t, { 'entry.mjs': defaultSource, 'caller.mjs': defaultCaller },
    { 'entry.mjs': defaultSource.replace('return 1', 'return 2'), 'caller.mjs': defaultCaller });
  const git = (...command) => spawnSync('git', ['-C', args.root, ...command], { encoding: 'utf8' });
  assert.equal(git('init', '-q').status, 0);
  assert.equal(git('add', '.').status, 0);
  assert.equal(git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture').status, 0);
  fs.writeFileSync(path.join(args.root, 'entry.mjs'), '\n' + defaultSource.replace('return 1', 'return 2'));
  const result = run(args); assert.equal(result.status, 0, result.stderr);
  const brief = JSON.parse(result.stdout);
  assert.equal(brief.kind, 'archify-change-question'); assert.equal(brief.stage, 'orientation-only');
  assert.equal(brief.changedDefinitions.total, 1); assert.equal(brief.positionOnlyDefinitions.total, 1);
  const change = brief.changedDefinitions.items[0];
  assert.equal(change.base.definition.line, 1); assert.equal(change.head.definition.line, 2);
  for (const side of ['base', 'head']) {
    assert.equal(brief.sides[side].callModel, 'js-ts-lexical-v6');
    const ref = change[side].knownReferences.items[0];
    assert.equal(ref.fact.target.line, change[side].definition.line);
    assert.equal(ref.navigation.location.file, 'caller.mjs'); assert.equal(ref.side, side);
    assert.equal(ref.snapshotId, brief.sides[side].snapshot.snapshotId);
  }
  assert.equal(brief.sides.head.sourceIdentity, 'valid'); assert.equal(brief.sides.head.snapshot.revision, null);
  // Existing mode parser contracts remain unchanged; full behavior is owned by
  // explain.test and task.test, which run alongside this suite.
  assert.equal(parseTaskArgs(['analysis', '--finding', 'F-1']).dir, 'analysis');
  assert.equal(parseTaskArgs(['--question', 'q', '--root', args.root, '--entry', args.entry, '--function', 'selected']).options['--function'], 'selected');
});

test('added and deleted files/functions are normal, and file moves do not infer identity', t => {
  const args = setup(t, { 'entry.mjs': 'export function oldName(){return 1}', 'gone.mjs': source }, { 'entry.mjs': 'export function newName(){return 1}', 'moved.mjs': source });
  const brief = captureChangeQuestion(args);
  assert.equal(brief.status, 'ready'); assert.equal(brief.changedDefinitions.total, 0);
  assert.deepEqual(brief.fileChanges.items.map(x => [x.file, x.status]), [['entry.mjs', 'text-changed'], ['gone.mjs', 'base-only'], ['moved.mjs', 'head-only']]);
  assert.deepEqual(brief.unpairedDefinitions.items.map(x => x.reason), ['base-only', 'head-only']);
  const deleted = captureChangeQuestion({ ...args, entry: 'gone.mjs' });
  assert.equal(deleted.status, 'ready'); assert.equal(deleted.unpairedDefinitions.total, 2);
  assert.ok(deleted.unpairedDefinitions.items.every(x => x.side === 'base'));
  const added = captureChangeQuestion({ ...args, entry: 'moved.mjs' });
  assert.ok(added.unpairedDefinitions.items.every(x => x.side === 'head'));
});

test('same-line functions use exact ranges and duplicate qualified slots remain unpaired', t => {
  const args = setup(t, { 'entry.mjs': 'function a(){ obj.first() } function b(){ obj.second() }' }, { 'entry.mjs': 'function a(){ obj.changed() } function b(){ obj.second() }' });
  const brief = captureChangeQuestion(args), change = brief.changedDefinitions.items[0];
  assert.equal(change.head.definition.name, 'a'); assert.equal(brief.changedDefinitions.total, 1);
  assert.equal(change.head.unresolvedWithinSourceRange.total, 1);
  assert.ok(change.head.unresolvedWithinSourceRange.items[0].fact.endColumn < brief.positionOnlyDefinitions.items[0].head.definition.column);
  for (const root of [args.baseRoot, args.root]) fs.writeFileSync(path.join(root, 'entry.mjs'), '{function f(){return 1}} {function f(){return 2}}');
  const duplicate = captureChangeQuestion(args);
  assert.equal(duplicate.changedDefinitions.total, 0); assert.equal(duplicate.unpairedDefinitions.total, 4);
  assert.ok(duplicate.unpairedDefinitions.items.every(x => x.reason === 'duplicate-slot'));
});

test('both sides lose stale definition navigation; stale caller retains evidence but no live location', t => {
  const args = setup(t), captured = capture(args);
  for (const root of [args.baseRoot, args.root]) fs.appendFileSync(path.join(root, 'entry.mjs'), '\n// drift');
  const drift = buildChangeQuestion(captured);
  assert.equal(drift.status, 'partial'); assert.equal(drift.changedDefinitions.total, 0);
  for (const side of ['base', 'head']) assert.equal(drift.sides[side].unavailableFiles.items[0].status, 'changed');
  const fresh = capture(args);
  fs.unlinkSync(path.join(args.root, 'caller.mjs'));
  const changed = buildChangeQuestion(fresh).changedDefinitions.items[0];
  const ref = changed.head.knownReferences.items[0];
  assert.equal(ref.navigation.status, 'missing'); assert.equal(ref.navigation.location, null); assert.ok(ref.fact.target);
  fs.writeFileSync(path.join(args.baseRoot, 'tsconfig.json'), '{}');
  assert.ok(buildChangeQuestion(fresh).comparison.reasons.some(x => x.code === 'resolution-input-changed' && x.side === 'base'));
});

test('parse errors are partial and suppress affected definitions without losing valid regions', t => {
  const args = setup(t, { 'entry.mjs': source, 'broken.mjs': 'function invalid( {' }, { 'entry.mjs': source.replace('return 1', 'return 2'), 'broken.mjs': 'function invalid( {' });
  const r = run(args); assert.equal(r.status, 1, r.stderr);
  const brief = JSON.parse(r.stdout); assert.equal(brief.changedDefinitions.total, 1);
  assert.equal(brief.sides.base.parseErrors, 1); assert.equal(brief.sides.head.parseErrors, 1);
  const broken = captureChangeQuestion({ ...args, entry: 'broken.mjs' });
  assert.equal(broken.status, 'partial'); assert.equal(broken.changedDefinitions.total, 0); assert.equal(broken.unpairedDefinitions.total, 0);
});

test('root/extended compiler settings and package contents limit binding attribution, even with one analysis config', t => {
  const args = setup(t);
  for (const root of [args.baseRoot, args.root]) {
    fs.writeFileSync(path.join(root, 'tsconfig.json'), '{"extends":"./settings.json","compilerOptions":{"allowJs":true,"module":"NodeNext","moduleResolution":"NodeNext"}}');
    fs.writeFileSync(path.join(root, 'settings.json'), '{"compilerOptions":{"customConditions":["first"]}}');
  }
  assert.equal(captureChangeQuestion(args).comparison.bindingAttribution, 'same-observed-settings');
  fs.writeFileSync(path.join(args.root, 'settings.json'), '{"compilerOptions":{"customConditions":["second"]}}');
  let brief = captureChangeQuestion(args);
  assert.equal(brief.status, 'partial'); assert.equal(brief.changedDefinitions.total, 1);
  assert.equal(brief.comparison.bindingAttribution, 'limited');
  assert.ok(brief.comparison.reasons.some(x => x.code === 'resolution-settings-differ'));
  assert.ok(brief.comparison.resolutionChanges.optionChanges.items.some(x => x.option === 'customConditions'));
  assert.ok(brief.comparison.resolutionChanges.inputChanges.items.some(x => x.file === '<root>/settings.json'));
  assert.equal(brief.changedDefinitions.items[0].head.knownReferences.items[0].bindingAttribution, 'limited');
  const textReceipt = run(args, ['--out', path.join(args.dir, 'partial.json')]);
  assert.equal(textReceipt.status, 1); assert.match(textReceipt.stderr, /resolution-settings-differ/);
  assert.match(textReceipt.stderr, /capture\/configuration limits, not a finding gate/);
  const captured = capture(args);
  fs.appendFileSync(path.join(args.baseRoot, 'settings.json'), '\n');
  brief = buildChangeQuestion(captured);
  assert.ok(brief.comparison.reasons.some(x => x.code === 'resolution-input-changed' && x.side === 'base'));
  assert.equal(brief.changedDefinitions.items[0].base.knownReferences.items[0].navigation.location, null);
  // Package "imports" are resolver inputs despite not being captured source.
  for (const root of [args.baseRoot, args.root]) {
    fs.writeFileSync(path.join(root, 'settings.json'), '{}');
    fs.writeFileSync(path.join(root, 'entry.mjs'), 'import "#local"; export function selected(){return 1}');
    fs.writeFileSync(path.join(root, 'package.json'), '{"imports":{"#local":"./caller.mjs"}}');
  }
  fs.writeFileSync(path.join(args.root, 'package.json'), '{"imports":{"#local":"./entry.mjs"}}');
  brief = captureChangeQuestion(args);
  assert.equal(brief.comparison.bindingAttribution, 'limited');
});

test('new source candidates may change known binding without a configuration mismatch', t => {
  const args = setup(t, { 'entry.js': 'export function f(){return 1}', 'caller.mjs': 'import {f} from "./entry.js"; f()' }, { 'entry.js': 'export function f(){return 2}', 'caller.mjs': 'import {f} from "./entry.js"; f()', 'entry.ts': 'export function f(){return 3}' });
  const brief = captureChangeQuestion({ ...args, entry: 'entry.js' });
  assert.equal(brief.status, 'ready');
  assert.equal(brief.changedDefinitions.items[0].base.knownReferences.total, 1);
  assert.equal(brief.changedDefinitions.items[0].head.knownReferences.total, 0);
  assert.ok(brief.fileChanges.items.some(x => x.file === 'entry.ts' && x.status === 'head-only'));
});

test('fresh mode rejects incompatible options and protects either root from output overwrite', async t => {
  const args = setup(t);
  for (const extra of [['analysis'], ['--function', 'selected'], ['--finding', 'F-1'], ['--verify', 'task.json']]) {
    const r = await captureCommand(runTaskCli, taskArgs(args, [...extra, '--json'])); assert.equal(r.status, 2); assert.equal(JSON.parse(r.stdout).diagnostics[0].code, 'cli/usage');
  }
  for (const root of [args.baseRoot, args.root]) {
    const original = fs.readFileSync(path.join(root, 'entry.mjs'));
    const r = await captureCommand(runTaskCli, taskArgs(args, ['--out', path.join(root, 'entry.mjs'), '--json']));
    assert.equal(r.status, 2); assert.equal(JSON.parse(r.stdout).diagnostics[0].code, 'task/output-conflict');
    assert.deepEqual(fs.readFileSync(path.join(root, 'entry.mjs')), original);
  }
  const configPath = path.join(args.dir, 'analysis.json'); fs.writeFileSync(configPath, '{"exclude":["**/caller.mjs"]}');
  const conflict = await captureCommand(runTaskCli, taskArgs(args, ['--config', configPath, '--out', configPath, '--json']));
  assert.equal(conflict.status, 2); assert.equal(JSON.parse(conflict.stdout).diagnostics[0].code, 'task/output-conflict');
  const r = run(args, ['--config', configPath]); assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).changedDefinitions.items[0].head.knownReferences.total, 0);
});

test('bounded orientation counts omitted references and missing entry never looks successful', t => {
  const manyCalls = 'import {selected} from "./entry.mjs";\n' + 'selected();\n'.repeat(45);
  const args = setup(t, { 'entry.mjs': source, 'caller.mjs': manyCalls }, { 'entry.mjs': source.replace('return 1', 'return 2'), 'caller.mjs': manyCalls });
  const refs = captureChangeQuestion(args).changedDefinitions.items[0].head.knownReferences;
  assert.equal(refs.total, 45); assert.equal(refs.included, 40); assert.equal(refs.omitted, 5);
  assert.equal(captureChangeQuestion({ ...args, entry: 'absent.mjs' }).status, 'partial');
});

test('explicit declaration entries disclose unsupported definitions separately from an available file with no functions', t => {
  const args = setup(t, { 'entry.mjs': 'export const version = 1;', 'types.d.mts': 'export declare function parse(value: string): string;' },
    { 'entry.mjs': 'export const version = 2;', 'types.d.mts': 'export declare function parse(value: string | number): string;' });
  const declaration = captureChangeQuestion({ ...args, entry: 'types.d.mts' });
  assert.equal(declaration.status, 'partial');
  assert.deepEqual(declaration.definitionCoverage, { base: 'declaration-file-unsupported', head: 'declaration-file-unsupported' });
  assert.ok(declaration.comparison.reasons.some(reason => reason.code === 'definition-regions-unsupported' && reason.count === 1));
  assert.equal(declaration.changedDefinitions.total, 0);
  const implementation = captureChangeQuestion(args);
  assert.equal(implementation.status, 'ready');
  assert.deepEqual(implementation.definitionCoverage, { base: 'available', head: 'available' });
  assert.equal(implementation.changedDefinitions.total, 0);
  const out = path.join(args.dir, 'question.json');
  const r = run({ ...args, entry: 'types.d.mts' }, ['--out', out, '--json']);
  assert.equal(r.status, 1, r.stderr);
  const receipt = JSON.parse(r.stdout);
  assert.equal(receipt.evidence, 'partial');
  assert.deepEqual(receipt.definitionCoverage, declaration.definitionCoverage);
  assert.ok(receipt.reasons.some(reason => reason.code === 'definition-regions-unsupported'));
  assert.deepEqual(JSON.parse(fs.readFileSync(out)).definitionCoverage, declaration.definitionCoverage);
});


test('module reading keeps resolved dependency kinds separate from calls and preserves bounded original facts', t => {
  const consumer = 'import "./entry.mjs";\nexport {selected} from "./entry.mjs";\nimport type {Something} from "./entry.mjs";\nfunction later(){return import("./entry.mjs")}\nimport "missing-external";\n';
  const args = setup(t, { 'entry.mjs': source, 'consumer.ts': consumer }, { 'entry.mjs': source.replace('return 1', 'return 2'), 'consumer.ts': consumer });
  const captured = capture(args), brief = buildChangeQuestion(captured);
  const reading = brief.moduleReading.head;
  assert.equal(reading.resolvedReferences.total, 4); assert.equal(reading.unresolvedImports, 1);
  assert.equal(brief.changedDefinitions.items[0].head.knownReferences.total, 0);
  for (const record of reading.resolvedReferences.items) {
    assert.deepEqual(record.fact, captured.head.facts.imports[record.factIndex]);
    assert.equal(record.side, 'head'); assert.equal(record.snapshotId, brief.sides.head.snapshot.snapshotId);
    assert.equal(record.navigation.location.file, 'consumer.ts');
  }
  assert.ok(reading.resolvedReferences.items.some(x => x.fact.kind === 'export'));
  assert.ok(reading.resolvedReferences.items.some(x => x.fact.typeOnly));
  assert.ok(reading.resolvedReferences.items.some(x => x.fact.kind === 'dynamic' && x.fact.lazy));
  for (const root of [args.baseRoot, args.root]) fs.writeFileSync(path.join(root, 'consumer.ts'), 'import "./entry.mjs";\n'.repeat(43));
  const many = captureChangeQuestion(args).moduleReading.head.resolvedReferences;
  assert.equal(many.total, 43); assert.equal(many.included, 40); assert.equal(many.omitted, 3);
});

test('dependency navigation requires fresh parseable origin/entry and resolution inputs on its own side', t => {
  const args = setup(t), captured = capture(args);
  fs.appendFileSync(path.join(args.baseRoot, 'caller.mjs'), '// changed');
  fs.appendFileSync(path.join(args.root, 'entry.mjs'), '// changed');
  const brief = buildChangeQuestion(captured);
  assert.equal(brief.moduleReading.base.resolvedReferences.items[0].navigation.location, null);
  assert.equal(brief.moduleReading.base.resolvedReferences.items[0].originStatus, 'changed');
  assert.equal(brief.moduleReading.head.resolvedReferences.items[0].navigation.status, 'entry-changed');
  const fresh = capture(args);
  fs.writeFileSync(path.join(args.root, 'tsconfig.json'), '{}');
  assert.equal(buildChangeQuestion(fresh).moduleReading.head.resolvedReferences.items[0].navigation.status, 'resolution-input-changed');
  fs.writeFileSync(path.join(args.root, 'entry.mjs'), 'export function selected( {');
  const broken = captureChangeQuestion(args);
  assert.equal(broken.moduleReading.head.resolvedReferences.items[0].navigation.status, 'entry-parse-error');
});


// Expected slices below are authored independently of extractor coordinates.
const sha = text => createHash('sha256').update(text).digest('hex');
test('Python paired CLI selects the entry language in mixed roots and compares owned decorator headers', t => {
  const baseText = 'from external import decorate\n\n@decorate("old")\ndef selected():\n    return helper()\n\ndef helper():\n    return 1\n';
  const headText = baseText.replace('@decorate("old")', '@decorate("new")');
  const args = { ...setup(t, { 'entry.py': baseText, 'other.mjs': source, 'more.ts': source }, { 'entry.py': headText, 'other.mjs': source, 'more.ts': source }), entry: 'entry.py' };
  const r = run(args); assert.equal(r.status, 0, r.stderr);
  const brief = JSON.parse(r.stdout), change = brief.changedDefinitions.items[0];
  assert.equal(brief.language, 'py'); assert.equal(brief.changedDefinitions.total, 1);
  assert.equal(brief.comparison.bindingAttribution, 'source-import-model-only');
  assert.equal(brief.sides.base.snapshot.language, 'py');
  assert.equal(brief.sides.head.snapshot.language, 'py');
  assert.equal(brief.sides.base.analysisConfigDigest, brief.sides.head.analysisConfigDigest);
  assert.equal(brief.sides.base.resolution.coverage, 'not-applicable');
  assert.equal(brief.sides.base.resolution.model, 'captured-source-import-resolution');
  assert.equal(brief.sides.base.resolution.inputs, undefined);
  assert.equal(brief.fileChanges.total, 1);
  assert.deepEqual(change.base.definition.sourceRange, { line: 3, column: 1, endLine: 5, endColumn: 20, sha256: sha('@decorate("old")\ndef selected():\n    return helper()') });
  assert.equal(change.base.definition.line, 4); assert.equal(change.head.definition.line, 4);
  assert.equal(change.base.definition.kind, 'FunctionDef');
  assert.equal(change.head.knownReferences.coverage, 'available');
  assert.equal(change.head.unresolvedWithinSourceRange.total, 1); // owned decorator call
  assert.equal(change.head.unresolvedWithinSourceRange.items[0].fact.line, 3);
  const outgoing = brief.outgoingImports.head.items[0];
  assert.equal(outgoing.fact.specifier, 'external');
  assert.equal(outgoing.originStatus, 'valid'); assert.equal(outgoing.side, 'head');
  assert.equal(outgoing.targetNavigation.location, null);
  assert.equal(outgoing.targetNavigation.status, 'external-or-unresolved');
  assert.ok(outgoing.targetNavigation.reason);
});

test('Python direct-name references keep def-start identity separate from paired header extent', t => {
  const a = 'def selected():\n    return 1\n\ndef caller():\n    return selected()\n';
  const args = { ...setup(t, { 'entry.py': a }, { 'entry.py': a.replace('return 1', 'return 2') }), entry: 'entry.py' };
  const changed = captureChangeQuestion(args).changedDefinitions.items[0];
  assert.equal(changed.base.knownReferences.total, 1);
  assert.equal(changed.base.knownReferences.items[0].fact.target.line, changed.base.definition.line);
  assert.equal(changed.base.knownReferences.items[0].fact.target.column, changed.base.definition.column);
  assert.equal(changed.base.knownReferences.items[0].navigation.location.line, 5);
});

test('Java paired headers have exact same-line ranges and fresh zero call totals', t => {
  const a = 'class Entry { public int selected() { return 1; } int other() { return 2; } }\n';
  const b = a.replace('public int selected', 'private int selected');
  const args = { ...setup(t, { 'Entry.java': a }, { 'Entry.java': b }), entry: 'Entry.java' };
  const brief = captureChangeQuestion(args), change = brief.changedDefinitions.items[0];
  assert.equal(brief.status, 'ready'); assert.equal(brief.changedDefinitions.total, 1);
  assert.equal(change.base.definition.kind, 'methodDeclaration');
  const expected = 'public int selected() { return 1; }';
  assert.deepEqual(change.base.definition.sourceRange, { line: 1, column: a.indexOf(expected) + 1, endLine: 1, endColumn: a.indexOf(expected) + expected.length + 1, sha256: sha(expected) });
  assert.equal(brief.positionOnlyDefinitions.total, 1);
  for (const side of ['base', 'head']) for (const field of ['knownReferences', 'unresolvedWithinSourceRange']) {
    assert.equal(change[side][field].coverage, 'available');
    assert.equal(change[side][field].total, 0); assert.equal(change[side][field].omitted, 0);
  }
});

test('paired Java changed static method retains references and unresolved members without inventing old-model coverage', t => {
  const a = 'class Entry { static int selected() { obj.read(); return 1; } static int caller() { return selected(); } }\n';
  const args = { ...setup(t, { 'Entry.java': a }, { 'Entry.java': a.replace('return 1', 'return 2') }), entry: 'Entry.java' };
  const captured = capture(args);
  const brief = buildChangeQuestion(captured);
  assert.equal(brief.comparison.bindingAttribution, 'source-import-model-only');
  assert.equal(brief.changedDefinitions.total, 1);
  const change = brief.changedDefinitions.items[0];
  for (const side of ['base', 'head']) {
    const selected = change[side];
    const fn = captured[side].facts.functions.find(fn => fn.name === 'selected');
    assert.deepEqual(selected.definition.sourceRange, fn.definition.sourceRange);
    assert.equal(selected.knownReferences.coverage, 'available');
    assert.equal(selected.knownReferences.total, 1);
    const reference = selected.knownReferences.items[0];
    assert.equal(reference.fact.resolution, 'same-file-static-method');
    assert.equal(reference.fact.target.line, fn.sourceRange.line);
    assert.equal(reference.fact.target.column, fn.sourceRange.column);
    assert.equal(reference.navigation.status, 'valid');
    assert.equal(reference.navigation.location.column, a.indexOf('selected();') + 1);
    assert.equal(selected.unresolvedWithinSourceRange.total, 1);
    assert.equal(selected.unresolvedWithinSourceRange.items[0].fact.reason, 'unsupported-callee');
    delete captured[side].facts.callModel;
  }
  const historical = buildChangeQuestion(captured).changedDefinitions.items[0];
  for (const side of ['base', 'head']) for (const field of ['knownReferences', 'unresolvedWithinSourceRange']) {
    assert.equal(historical[side][field].coverage, 'unavailable');
    assert.equal(historical[side][field].total, null);
    assert.equal(historical[side][field].reason, 'unsupported-or-unknown-call-model');
  }
});

test('non-TS historical missing metadata and incorrect hashes stay partial without line-only guesses', t => {
  const args = { ...setup(t, { 'entry.py': 'def selected():\n    return 1\n' }, { 'entry.py': 'def selected():\n    return 2\n' }), entry: 'entry.py' };
  const captured = capture(args);
  delete captured.base.facts.functions[0].definition;
  let brief = buildChangeQuestion(captured);
  assert.equal(brief.status, 'partial'); assert.equal(brief.changedDefinitions.total, 0);
  assert.equal(brief.definitionCoverage.base, 'definition-regions-unavailable');
  assert.equal(brief.unavailableDefinitions.base.items[0].reason, 'definition-metadata-unavailable');
  assert.equal(brief.unpairedDefinitions.items[0].reason, 'counterpart-unavailable');
  const invalid = capture(args);
  invalid.head.facts.functions[0].definition.sourceRange.sha256 = '0'.repeat(64);
  brief = buildChangeQuestion(invalid);
  assert.equal(brief.changedDefinitions.total, 0); assert.equal(brief.status, 'partial');
  assert.equal(brief.unavailableDefinitions.head.items[0].reason, 'definition-metadata-invalid');
});

test('non-TS captures preserve stale/parse/missing coverage and reject mismatched capture provenance', t => {
  const a = 'def selected():\n    return 1\n';
  const args = { ...setup(t, { 'entry.py': a }, { 'entry.py': a.replace('return 1', 'return 2') }), entry: 'entry.py' };
  const captured = capture(args);
  fs.appendFileSync(path.join(args.root, 'entry.py'), '# drift\n');
  assert.equal(buildChangeQuestion(captured).definitionCoverage.head, 'changed');
  assert.equal(buildChangeQuestion(captured).status, 'partial');
  fs.unlinkSync(path.join(args.root, 'entry.py'));
  assert.equal(buildChangeQuestion(captured).definitionCoverage.head, 'missing');
  fs.writeFileSync(path.join(args.root, 'entry.py'), 'def broken(\n');
  assert.equal(captureChangeQuestion(args).definitionCoverage.head, 'parse-error');
  assert.equal(captureChangeQuestion({ ...args, entry: 'missing.py' }).status, 'partial');
  const wrong = capture(args); wrong.head.facts.callModel = 'future-model';
  assert.throws(() => buildChangeQuestion(wrong), /call models must match/);
  wrong.head.facts.callModel = wrong.base.facts.callModel; wrong.head.configDigest = 'different';
  assert.throws(() => buildChangeQuestion(wrong), /same analysis configuration/);
});

test('non-TS duplicate slots and bounded outgoing imports keep uncertainty and original records', t => {
  const defs = 'def repeated():\n    return 1\ndef repeated():\n    return 2\n';
  const imports = Array.from({ length: 43 }, (_, n) => `import external_${n}\n`).join('');
  const args = { ...setup(t, { 'entry.py': imports + defs }, { 'entry.py': imports + defs.replace('return 1', 'return 3') }), entry: 'entry.py' };
  const captured = capture(args), brief = buildChangeQuestion(captured);
  assert.equal(brief.changedDefinitions.total, 0); assert.equal(brief.unpairedDefinitions.total, 4);
  assert.ok(brief.unpairedDefinitions.items.every(item => item.reason === 'duplicate-slot'));
  assert.equal(brief.outgoingImports.base.total, 43); assert.equal(brief.outgoingImports.base.included, 40); assert.equal(brief.outgoingImports.base.omitted, 3);
  for (const record of brief.outgoingImports.base.items) assert.deepEqual(record.fact, captured.base.facts.imports[record.factIndex]);
});

test('paired mode rejects unsupported suffixes and invalid entry paths before capture', async t => {
  const args = setup(t);
  for (const entry of ['entry.pyi', 'settings.gradle.kts', 'entry.txt', '../entry.py', '/tmp/entry.py', './entry.py', 'folder/../entry.java', 'folder\\entry.py']) {
    const r = await captureCommand(runTaskCli, taskArgs({ ...args, entry }, ['--json']));
    assert.equal(r.status, 2, entry + r.stderr);
    assert.equal(JSON.parse(r.stdout).diagnostics[0].code, 'task/entry-invalid', entry);
  }
});

test('Python changed implementation retrieves a caller through one explicit API reexport', t => {
  const api = 'from impl import chosen as exposed\n';
  const consumer = 'from api import exposed as invoke\ndef ask():\n    invoke()\n';
  const args = setup(t, { 'impl.py': 'def chosen(): return 1\n', 'api/__init__.py': api, 'consumer.py': consumer },
    { 'impl.py': 'def chosen(): return 2\n', 'api/__init__.py': api, 'consumer.py': consumer });
  const brief = captureChangeQuestion({ ...args, entry: 'impl.py' });
  assert.equal(brief.changedDefinitions.total, 1);
  for (const side of ['base', 'head']) {
    const refs = brief.changedDefinitions.items[0][side].knownReferences;
    assert.equal(refs.coverage, 'available');
    assert.equal(refs.total, 1);
    assert.equal(refs.items[0].navigation.status, 'valid');
    assert.equal(refs.items[0].navigation.location.file, 'consumer.py');
    assert.equal(refs.items[0].fact.line, 3);
  }
});

test('changed implementation retains its known caller through an explicit ESM forwarding module',t=>{
 const api="import {selected} from './impl.mjs';export {selected as publicWork};\n";
 const consumer="import {publicWork} from './api.mjs';\nexport function ask(){publicWork();}\n";
 const args=setup(t,{'impl.mjs':'export function selected(){return 1}\n','api.mjs':api,'consumer.mjs':consumer},
  {'impl.mjs':'export function selected(){return 2}\n','api.mjs':api,'consumer.mjs':consumer});
 const q=captureChangeQuestion({...args,entry:'impl.mjs'});assert.equal(q.changedDefinitions.total,1);
 for(const side of ['base','head']){
  const refs=q.changedDefinitions.items[0][side].knownReferences;assert.equal(refs.coverage,'available');assert.equal(refs.total,1);
  assert.equal(refs.items[0].navigation.status,'valid');assert.equal(refs.items[0].navigation.location.file,'consumer.mjs');
  assert.deepEqual(refs.items[0].fact.via,[{file:'api.mjs',line:1,column:1}]);
 }
});

test('changed CommonJS implementation retains a stable destructured require caller', t => {
  const caller = "const { selected } = require('./impl.cjs');\nfunction ask() { selected(); }\n";
  const args = setup(t,
    { 'impl.cjs': 'function selected() { return 1; }\nmodule.exports.selected = selected;\n', 'caller.cjs': caller },
    { 'impl.cjs': 'function selected() { return 2; }\nmodule.exports.selected = selected;\n', 'caller.cjs': caller });
  const brief = captureChangeQuestion({ ...args, entry: 'impl.cjs' });
  assert.equal(brief.changedDefinitions.total, 1);
  for (const side of ['base', 'head']) {
    const references = brief.changedDefinitions.items[0][side].knownReferences;
    assert.equal(references.coverage, 'available');
    assert.equal(references.total, 1);
    assert.equal(references.items[0].fact.resolution, 'commonjs-function');
    assert.equal(references.items[0].navigation.location.file, 'caller.cjs');
  }
});
