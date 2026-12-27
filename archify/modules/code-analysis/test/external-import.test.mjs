import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { importExternal } from '../lib/external.mjs';
import { findingModules } from '../overlay/inject.mjs';
import { acceptFinding, reviewFindings } from '../lib/review.mjs';
import { lineFingerprints } from '../import/fingerprints.mjs';
import { schemaErrors } from '../schemas/index.mjs';
import { DiagnosticError } from '../core/index.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
function workspace(t, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-external-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
  };
  for (const [file, text] of Object.entries(files)) write(file, text);
  return { root, write, load(format, report, options = {}) {
    write('report.json', report);
    const source = { id: 'project-lint', format, file: 'report.json', ...(options.source || {}) };
    const result = importExternal({ root, config: { external: { sources: [source], ...(options.severity ? { severity: options.severity } : {}) }, ...(options.config || {}) }, facts: options.facts || { files: [] } });
    const doc = { schema_version: 1, repository: {}, rules: [...new Set(result.diagnostics.map(d => d.code))], summary: { errors: 0, warnings: 0, info: 0, suppressed: 0 }, diagnostics: result.diagnostics };
    assert.deepEqual(schemaErrors('findings', doc), []);
    return result;
  } };
}
const eslintMessage = (ruleId = 'no-unused-vars', overrides = {}) => ({ ruleId, severity: 2, message: "'unused' is defined but never used.", line: 1, column: 7, endLine: 1, endColumn: 13, ...overrides });

test('external imports are absent by default and never require a readable root', () => {
  assert.deepEqual(importExternal({ root: '/nonexistent', config: {} }), { diagnostics: [], sources: [], evidenceFiles: [] });
});

test('external lint defaults to a warning cap while source severity and explicit source policy remain available', t => {
  const w = workspace(t, { 'a.js': 'const unused = 1;\n', 'a.py': 'unused = 1\n' });
  const reports = [
    ['eslint', [{ filePath: 'a.js', messages: [eslintMessage()] }], 2],
    ['ruff', [{ filename: 'a.py', code: 'F841', severity: 'error', message: 'Unused variable', location: { row: 1, column: 1 } }], 'error'],
    ['sarif', { version: '2.1.0', runs: [{ tool: { driver: { name: 'Checker' } }, results: [{ ruleId: 'R', level: 'error', message: { text: 'Source error' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'a.py' }, region: { startLine: 1 } } }] }] }] }, 'error'],
  ];
  for (const [format, report, originalSeverity] of reports) {
    const normal = w.load(format, report);
    const capped = w.load(format, report, { severity: 'warning' });
    const source = w.load(format, report, { severity: 'source' });
    assert.equal(normal.diagnostics[0].severity, 'warning', format);
    assert.equal(normal.diagnostics[0].external.originalSeverity, originalSeverity);
    assert.equal(normal.diagnostics[0].external.severityDefaulted, undefined, 'a policy cap does not invent a missing native severity');
    assert.equal(normal.sources[0].severityPolicy, 'warning');
    assert.equal(normal.sources[0].importSettingsDigest, capped.sources[0].importSettingsDigest);
    assert.equal(normal.diagnostics[0].external.reviewDigest, capped.diagnostics[0].external.reviewDigest);
    assert.equal(source.diagnostics[0].severity, 'error');
    assert.equal(source.diagnostics[0].external.originalSeverity, originalSeverity);
    assert.equal(source.diagnostics[0].id, normal.diagnostics[0].id);
    assert.notEqual(source.diagnostics[0].external.reviewDigest, normal.diagnostics[0].external.reviewDigest);
  }
  for (const severity of ['warning', 'info']) {
    const result = w.load('ruff', [{ filename: 'a.py', code: 'R', severity, message: 'Source signal', location: { row: 1, column: 1 } }]);
    assert.equal(result.diagnostics[0].severity, severity);
    assert.equal(result.diagnostics[0].external.originalSeverity, severity);
  }
  const review = w.load('github-review', [{ id: 1, body: 'Review claim', path: 'a.py' }], { severity: 'source' });
  assert.equal(review.diagnostics[0].severity, 'warning');
  assert.equal(review.sources[0].severityPolicy, 'warning');
});

test('ESLint metadata keeps original rule, message, explicit source severity, links and source suppressions', t => {
  const source = 'const unused = 1;\n';
  const w = workspace(t, { 'src/a.js': source });
  const report = { results: [{ filePath: 'src/a.js', source, messages: [eslintMessage('@typescript-eslint/no-unused-vars')], suppressedMessages: [{ ruleId: 'semi' }] }], metadata: { rulesMeta: { '@typescript-eslint/no-unused-vars': { docs: { url: 'https://typescript-eslint.io/rules/no-unused-vars' } } } } };
  const { diagnostics: [d], sources: [s], evidenceFiles } = w.load('eslint', report, { severity: 'source' });
  assert.equal(d.external.ruleId, '@typescript-eslint/no-unused-vars');
  assert.equal(d.message, report.results[0].messages[0].message);
  assert.equal(d.severity, 'error');
  assert.equal(d.confidence, null);
  assert.equal(d.external.originalSeverity, 2);
  assert.equal(d.external.helpUri, report.metadata.rulesMeta[d.external.ruleId].docs.url);
  assert.equal(d.external.reportPointer, '/results/0/messages/0');
  assert.equal(d.external.binding, 'verified');
  assert.equal(d.evidenceDigest.sha256, sha(JSON.stringify([['src/a.js', sha(source)]])));
  assert.equal(s.suppressed, 1);
  assert.equal(s.coverage.complete, null);
  assert.equal(evidenceFiles[0].sourceText, source);
});

test('Ruff legacy severity defaults explicitly and Unicode point columns become UTF-16', t => {
  const w = workspace(t, { 'app.py': 'a😀x = 1\n' });
  const { diagnostics: [d], sources: [s] } = w.load('ruff', [{ code: 'F821', filename: 'app.py', message: 'Undefined name x', location: { row: 1, column: 3 }, end_location: { row: 1, column: 4 } }]);
  assert.deepEqual(d.external.locations, [{ file: 'app.py', line: 1, endLine: 1, column: 4, endColumn: 5 }]);
  assert.equal(d.external.originalSeverity, null);
  assert.equal(d.external.severityDefaulted, true);
  assert.equal(d.severity, 'warning');
  assert.equal(s.binding, 'unverified');
  assert.equal(s.code, 'conventions/ruff');
});

test('Ruff syntax errors and notebook coordinates remain visible without false coverage or JSON line evidence', t => {
  const w = workspace(t, { 'app.py': 'match value:\n', 'note.ipynb': '{"cells": []}\n' });
  const result = w.load('ruff', [
    { code: null, name: 'invalid-syntax', severity: 'error', filename: 'app.py', message: 'Unsupported match statement', location: { row: 1, column: 1 } },
    { code: 'F401', severity: 'error', filename: 'note.ipynb', cell: 4, message: 'Unused import', location: { row: 20, column: 5 } },
  ]);
  const notebook = result.diagnostics.find(d => d.subject.file === 'note.ipynb');
  assert.equal(notebook.subject.line, undefined);
  assert.equal(notebook.evidenceDigest, undefined);
  assert.equal(notebook.external.origin.cell, 4);
  assert.equal(result.diagnostics.find(d => d.subject.file === 'app.py').external.ruleId, 'invalid-syntax');
  assert.equal(result.sources[0].status, 'partial');
  assert.equal(result.sources[0].coverage.complete, false);
});

test('configured missing, malformed and unsupported inputs fail as structured diagnostics', t => {
  const w = workspace(t);
  assert.throws(() => importExternal({ root: w.root, config: { external: { sources: [{ id: 'a', format: 'eslint', file: 'missing.json' }] } } }), e => e instanceof DiagnosticError && e.diagnostics[0].code === 'external/input-unreadable');
  w.write('report.json', '{');
  assert.throws(() => importExternal({ root: w.root, config: { external: { sources: [{ id: 'a', format: 'ruff', file: 'report.json' }] } } }), e => e instanceof DiagnosticError && e.diagnostics[0].code === 'external/input-not-json');
  assert.throws(() => w.load('eslint', {}), e => e instanceof DiagnosticError && e.diagnostics[0].code === 'external/report-invalid');
  assert.throws(() => w.load('sarif', { version: '2.1.0', runs: [{ tool: { driver: { name: 'Bad' } }, results: [{ message: { text: 'bad' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'x.js' }, region: { startLine: 0 } } }] }] }] }), e => e instanceof DiagnosticError && e.diagnostics[0].code === 'external/report-invalid');
});

test('explicit Windows producer roots map exactly; an unrelated absolute root never matches by basename', t => {
  const w = workspace(t, { 'pkg/a.py': 'unused = 1\n' });
  const input = [{ filename: 'C:\\agent\\repo\\pkg\\a.py', code: 'F841', message: 'Unused variable', location: { row: 1, column: 1 } }];
  const mapped = w.load('ruff', input, { source: { pathMappings: [{ from: 'C:/agent/repo', to: '.' }] } });
  assert.equal(mapped.diagnostics[0].subject.file, 'pkg/a.py');
  assert.ok(mapped.diagnostics[0].evidenceDigest);
  const unresolved = w.load('ruff', input);
  assert.deepEqual(unresolved.diagnostics[0].subject, {});
  assert.equal(unresolved.diagnostics[0].evidenceDigest, undefined);
  assert.equal(unresolved.sources[0].status, 'partial');
  assert.equal(unresolved.diagnostics[0].external.origin.nativeLocations[0].path, input[0].filename);
});

test('source-context identity survives leading lines, while whole-file evidence and policy changes require re-review', t => {
  const w = workspace(t, { 'a.js': 'const unused = 1;\nexport const value = 1;\n' });
  const report = [{ filePath: 'a.js', messages: [eslintMessage()] }];
  const first = w.load('eslint', report, { severity: 'source' }).diagnostics[0];
  w.write('a.js', '// Heading\nconst unused = 1;\nexport const value = 1;\n');
  const moved = w.load('eslint', [{ filePath: 'a.js', messages: [eslintMessage('no-unused-vars', { line: 2, endLine: 2 })] }], { severity: 'source' }).diagnostics[0];
  assert.equal(moved.id, first.id);
  assert.notEqual(moved.evidenceDigest.sha256, first.evidenceDigest.sha256);
  assert.equal(moved.external.reviewDigest, first.external.reviewDigest);
  const demoted = w.load('eslint', [{ filePath: 'a.js', messages: [eslintMessage('no-unused-vars', { line: 2, endLine: 2 })] }]).diagnostics[0];
  assert.equal(demoted.id, moved.id);
  assert.equal(demoted.severity, 'warning');
  assert.notEqual(demoted.external.reviewDigest, moved.external.reviewDigest);
});

test('same-rule occurrences stay distinct and repeated identical records do not inflate findings', t => {
  const w = workspace(t, { 'a.js': 'foo(); foo();\n' });
  const one = eslintMessage('no-undef', { column: 1, endColumn: 4, message: 'foo is undefined' });
  const two = { ...one, column: 8, endColumn: 11 };
  const report = [{ filePath: 'a.js', messages: [two, one, one] }, { filePath: './a.js', messages: [one] }];
  const first = w.load('eslint', report);
  const reordered = w.load('eslint', [{ filePath: 'a.js', messages: [one, two] }]);
  assert.equal(first.diagnostics.length, 2);
  assert.deepEqual(first.diagnostics.map(d => d.id), reordered.diagnostics.map(d => d.id));
});

test('generation-time byte hashes bind manifests; importing current text alone does not prove freshness', t => {
  const text = "print('😀')\n";
  const w = workspace(t, { 'app.py': text, 'clean.py': 'pass\n' });
  const manifest = { schema_version: 1, toolVersion: '0.11.0', configDigest: sha('config'), scope: { files: ['app.py', 'clean.py'], complete: true }, files: { 'app.py': sha(text), 'clean.py': sha('pass\n') }, command: 'ruff check --output-format json .' };
  const report = [{ code: 'F821', filename: 'app.py', message: 'Sample warning', location: { row: 1, column: 1 } }];
  const verified = w.load('ruff', report, { source: { manifest } });
  assert.equal(verified.sources[0].binding, 'verified');
  assert.equal(verified.sources[0].coverage.complete, true);
  assert.deepEqual(verified.sources[0].sourceHashes, manifest.files);
  assert.deepEqual(verified.evidenceFiles.map(f => f.path), ['app.py']);
  assert.equal(verified.diagnostics[0].external.binding, 'verified');
  w.write('app.py', "print('changed')\n");
  assert.equal(w.load('ruff', report, { source: { manifest } }).diagnostics[0].external.binding, 'changed');
  const naked = w.load('ruff', report);
  assert.equal(naked.sources[0].binding, 'unverified');
  assert.equal(naked.sources[0].coverage.complete, null);
  const empty = w.load('ruff', [], { source: { manifest } });
  assert.equal(empty.sources[0].binding, 'changed');
  assert.deepEqual(empty.sources[0].coverage.files, ['app.py', 'clean.py']);
});

test('manifest paths stay repository-relative under a workspace pathBase, with raw-byte encoded source hashes', t => {
  const w = workspace(t);
  const bytes = Buffer.from('# coding: cp1252\nvalue = "\x80"\n', 'latin1');
  fs.mkdirSync(path.join(w.root, 'packages/api'), { recursive: true });
  fs.writeFileSync(path.join(w.root, 'packages/api/app.py'), bytes);
  const text = '# coding: cp1252\nvalue = "€"\n';
  const manifest = { schema_version: 1, toolVersion: '0.11.0', configDigest: sha('cfg'), files: { 'packages/api/app.py': sha(bytes) }, scope: { files: ['packages/api/app.py'], complete: true } };
  const result = w.load('ruff', [{ code: 'F841', filename: 'app.py', message: 'Unused variable', location: { row: 2, column: 1 } }], { source: { pathBase: 'packages/api', manifest }, facts: { files: [{ path: 'packages/api/app.py', sourceText: text }] } });
  assert.equal(result.sources[0].binding, 'verified');
  assert.deepEqual(result.sources[0].coverage.files, ['packages/api/app.py']);
  assert.equal(result.diagnostics[0].subject.file, 'packages/api/app.py');
  assert.equal(result.diagnostics[0].external.binding, 'verified');
  assert.equal(result.evidenceFiles.length, 0);
  assert.equal(result.diagnostics[0].evidenceDigest.sha256, sha(JSON.stringify([['packages/api/app.py', sha(text)]])));
});

test('unexpected scanners and malformed native fields fail without raw implementation errors', t => {
  const w = workspace(t, { 'a.js': 'const unused = 1;\n' });
  assert.throws(() => w.load('eslint', [{ filePath: 'a.js', messages: [eslintMessage()] }], { source: { tool: 'Ruff' } }), e => e instanceof DiagnosticError && e.diagnostics[0].code === 'external/tool-mismatch');
  assert.throws(() => w.load('eslint', [{ filePath: 'a.js', messages: [eslintMessage('rule', { suggestions: {} })] }]), e => e instanceof DiagnosticError && e.diagnostics[0].code === 'external/report-invalid');
  assert.throws(() => w.load('ruff', [{ filename: 'a.js', code: null, name: {}, message: 'bad' }]), e => e instanceof DiagnosticError && e.diagnostics[0].code === 'external/report-invalid');
});

test('SARIF resolves runs, ruleIndex, message templates, URI bases and source suppressions', t => {
  const text = 'a😀x = 1;\nuse(x);\n';
  const w = workspace(t, { 'src/a.js': text });
  const report = { version: '2.1.0', runs: [{
    columnKind: 'unicodeCodePoints', tool: { driver: { name: 'ESLint', version: '9.0.0', rules: [{ id: '@plugin/rule', defaultConfiguration: { level: 'note' }, messageStrings: { unused: { text: 'Unused {0}' } }, helpUri: 'https://example.com/rule' }] } },
    originalUriBaseIds: { ROOT: { uri: 'file:///ci/work/' } },
    artifacts: [{ location: { uri: 'src/a.js', uriBaseId: 'ROOT' }, contents: { text } }],
    results: [
      { ruleIndex: 0, message: { id: 'unused', arguments: ['x'] }, partialFingerprints: { 'stable/v1': 'abc' }, locations: [{ physicalLocation: { artifactLocation: { index: 0 }, region: { startLine: 1, startColumn: 3, endColumn: 4 } } }], relatedLocations: [{ id: 1, physicalLocation: { artifactLocation: { index: 0 }, region: { startLine: 2 } } }] },
      { ruleId: '@plugin/rule', message: { text: 'suppressed' }, suppressions: [{ kind: 'inSource' }] },
      { ruleId: '@plugin/rule', kind: 'pass', message: { text: 'passed' } },
    ],
  }, { tool: { driver: { name: 'Other' } } }] };
  const result = w.load('sarif', report, { source: { pathMappings: [{ from: '/ci/work', to: '.' }] } });
  assert.equal(result.diagnostics.length, 1);
  const d = result.diagnostics[0];
  assert.equal(d.message, 'Unused x');
  assert.equal(d.external.ruleId, '@plugin/rule');
  assert.equal(d.severity, 'info');
  assert.equal(d.subject.column, 4);
  assert.equal(d.external.locations.length, 2);
  assert.match(d.external.fingerprint, /^sarif-partial\/v1:/);
  assert.equal(d.external.identityRevision, 2);
  assert.equal(result.sources.find(s => s.tool === 'ESLint').adapterRevision, 2);
  assert.equal(d.external.binding, 'verified');
  assert.equal(result.sources.find(s => s.tool === 'ESLint').suppressed, 1);
  assert.equal(result.sources.find(s => s.tool === 'Other').status, 'partial');
  const reordered = w.load('sarif', { ...report, runs: [...report.runs].reverse() }, { source: { pathMappings: [{ from: '/ci/work', to: '.' }] } });
  assert.equal(reordered.diagnostics[0].id, d.id);
});

test('SARIF relatedLocations reference marks ownership without changing identity or review state', t => {
  const caller = 'class OrderController { void get() { repository.findById(); } }\n';
  const callee = 'class OrderRepository { void findById() {} }\n';
  const w = workspace(t, { 'src/OrderController.java': caller, 'src/OrderRepository.java': callee });
  const report = { version: '2.1.0', runs: [{
    tool: { driver: { name: 'ArchUnit', rules: [{ id: 'LAYER-01' }] } },
    results: [{ ruleId: 'LAYER-01', level: 'error', message: { text: 'LAYER-01: Method OrderController.get() calls method OrderRepository.findById()' },
      locations: [{ physicalLocation: { artifactLocation: { uri: 'src/OrderController.java' }, region: { startLine: 1 } } }],
      relatedLocations: [{ id: 1, physicalLocation: { artifactLocation: { uri: 'src/OrderRepository.java' }, region: { startLine: 1 } } }] }],
  }] };
  const owner = w.load('sarif', report).diagnostics[0];
  assert.equal(owner.external.relatedLocations, undefined, 'owner is the default and adds no field');
  const explicitOwner = w.load('sarif', report, { source: { relatedLocations: 'owner' } }).diagnostics[0];
  assert.deepEqual(explicitOwner, owner);
  const reference = w.load('sarif', report, { source: { relatedLocations: 'reference' } }).diagnostics[0];
  assert.equal(reference.external.relatedLocations, 'reference');
  assert.equal(reference.id, owner.id);
  assert.equal(reference.external.reviewDigest, owner.external.reviewDigest);
  assert.deepEqual(reference.external.locations.map(l => [l.file, l.role]), [['src/OrderController.java', 'primary'], ['src/OrderRepository.java', 'related']]);
  assert.throws(() => w.load('sarif', report, { source: { relatedLocations: 'primary' } }),
    e => e instanceof DiagnosticError && e.diagnostics[0].code === 'external/config-invalid');
});

test('SARIF reference ownership: an unresolved primary is not replaced by a related file, and is not merged with a related-only result', t => {
  const w = workspace(t, { 'lib/b.py': 'pass\n' });
  const fileModule = new Map([['lib/b.py', 'lib']]);
  const related = { physicalLocation: { artifactLocation: { uri: 'lib/b.py' }, region: { startLine: 1 } } };
  const report = results => ({ version: '2.1.0', runs: [{ tool: { driver: { name: 'ArchUnit', rules: [{ id: 'R' }] } }, results }] });
  const result = extra => ({ ruleId: 'R', level: 'warning', message: { text: 'calls lib' }, relatedLocations: [related], ...extra });
  const modules = (results, relatedLocations) => w.load('sarif', report(results), { source: { relatedLocations } }).diagnostics.map(d => findingModules(d, fileModule));

  const logical = [result({ locations: [{ logicalLocations: [{ fullyQualifiedName: 'app.Controller.call' }] }] })];
  assert.deepEqual(modules(logical, 'owner'), [['lib']]);
  assert.deepEqual(modules(logical, 'reference'), [[]], 'the finding stays in the global results');

  // Same rule and message, no fingerprints: one result reports no primary, the other a primary without a path mapping.
  const pair = [result(), result({ locations: [{ physicalLocation: { artifactLocation: { uri: 'file:///build-source/Caller.java' }, region: { startLine: 1 } } }] })];
  assert.deepEqual(modules(pair, 'owner'), [['lib']], 'owner keeps today\'s duplicate merge');
  const reference = w.load('sarif', report(pair), { source: { relatedLocations: 'reference' } }).diagnostics;
  assert.deepEqual(reference.map(d => findingModules(d, fileModule)).sort(), [[], ['lib']]);
  assert.equal(new Set(reference.map(d => d.id)).size, 2);

  // A finding sharing the rule and line fingerprint keeps its id and acceptance when the mode changes.
  const withPrimary = [...pair, result({ message: { text: 'uses lib' }, locations: [related], relatedLocations: undefined })];
  const ownerRun = w.load('sarif', report(withPrimary), { source: { relatedLocations: 'owner' } }).diagnostics;
  const uses = ownerRun.find(d => d.message === 'uses lib');
  const baseline = acceptFinding(uses, { reason: 'Reviewed: lib may use itself.' });
  const referenceRun = w.load('sarif', report(withPrimary), { source: { relatedLocations: 'reference' } }).diagnostics;
  assert.equal(referenceRun.length, ownerRun.length + 1);
  for (const d of ownerRun) assert.ok(referenceRun.some(r => r.id === d.id && r.message === d.message), `${d.message} keeps its id`);
  const statuses = reviewFindings(referenceRun, { baseline }).findings;
  assert.equal(statuses[uses.id].status, 'accepted');
  assert.ok(Object.entries(statuses).every(([id, review]) => id === uses.id || review.status !== 'accepted-changed'));
});

test('SARIF categories map chosen rules to the boundary category without changing identity, severity or review state', t => {
  const w = workspace(t, { 'src/OrderController.java': 'class OrderController {}\n', 'src/Naming.java': 'class naming {}\n' });
  const at = file => [{ physicalLocation: { artifactLocation: { uri: file }, region: { startLine: 1 } } }];
  const report = { version: '2.1.0', runs: [{ tool: { driver: { name: 'ArchUnit', rules: [{ id: 'LAYER-01' }, { id: 'NAMING-01' }] } }, results: [
    { ruleId: 'LAYER-01', level: 'error', message: { text: 'LAYER-01: Controller calls Repository' }, locations: at('src/OrderController.java') },
    { ruleId: 'NAMING-01', level: 'warning', message: { text: 'NAMING-01: class name' }, locations: at('src/Naming.java') },
  ] }] };
  const plain = w.load('sarif', report);
  const mapped = w.load('sarif', report, { source: { categories: { 'architecture/boundary': ['LAYER-01'] } } });
  const byRule = result => Object.fromEntries(result.diagnostics.map(d => [d.external.ruleId, d]));
  const before = byRule(plain), after = byRule(mapped);
  assert.equal(after['LAYER-01'].dimension, 'architecture');
  assert.equal(after['LAYER-01'].external.category, 'architecture/boundary');
  assert.equal(after['LAYER-01'].code, 'conventions/archunit', 'the code still names the source tool');
  assert.deepEqual(after['NAMING-01'], before['NAMING-01'], 'unmapped rules are unchanged');
  for (const field of ['id', 'severity', 'evidenceDigest']) assert.deepEqual(after['LAYER-01'][field], before['LAYER-01'][field], field);
  assert.equal(after['LAYER-01'].external.reviewDigest, before['LAYER-01'].external.reviewDigest);
  assert.equal(plain.sources[0].importSettingsDigest, mapped.sources[0].importSettingsDigest);
  assert.deepEqual(mapped.sources[0].categories, { 'architecture/boundary': ['LAYER-01'] });
  assert.equal(plain.sources[0].categories, undefined);
  const baseline = acceptFinding(before['LAYER-01'], { reason: 'Reviewed layer exception.' });
  assert.equal(reviewFindings(mapped.diagnostics, { baseline }).findings[before['LAYER-01'].id].status, 'accepted', 'adding a mapping does not reopen an accepted finding');

  for (const categories of [[], { 'architecture/cycle': ['LAYER-01'] }, { 'architecture/boundary': [] }, { 'architecture/boundary': 'LAYER-01' }, { 'architecture/boundary': ['LAYER-01', 'LAYER-01'] }, { 'architecture/boundary': [''] }]) {
    assert.throws(() => w.load('sarif', report, { source: { categories } }),
      e => e instanceof DiagnosticError && e.diagnostics[0].code === 'external/config-invalid', JSON.stringify(categories));
  }
});

test('GitHub review imports preserve old diff coordinates and replies without claiming current source evidence', t => {
  const w = workspace(t, { 'app.py': 'pass\n' });
  const head = 'a'.repeat(40);
  const comment = { id: 42, body: 'Review this intentional behavior', path: 'app.py', side: 'LEFT', line: null, original_line: 17, commit_id: 'b'.repeat(40), original_commit_id: 'b'.repeat(40), html_url: 'https://github.com/example/repo/pull/1#discussion_r42', user: { login: 'coderabbitai[bot]' } };
  const report = { headCommit: head, author: 'coderabbitai[bot]', comments: [comment, { id: 43, in_reply_to_id: 42, body: 'Retained intentionally', user: { login: 'maintainer' } }, { id: 44, body: 'Another reviewer', user: { login: 'human' } }] };
  const facts = { repository: { baseRevision: head }, files: [] };
  const result = w.load('github-review', report, { source: { tool: 'CodeRabbit' }, facts });
  assert.equal(result.diagnostics.length, 1);
  const d = result.diagnostics[0];
  assert.equal(d.severity, 'warning');
  assert.equal(d.external.binding, 'unverified');
  assert.equal(d.evidenceDigest, undefined);
  assert.equal(d.subject.line, undefined);
  assert.equal(d.external.origin.originalLine, 17);
  assert.equal(d.external.origin.replies[0].body, 'Retained intentionally');
  const updated = w.load('github-review', { ...report, comments: [{ ...comment, body: 'Updated review claim' }] }, { source: { tool: 'CodeRabbit' }, facts }).diagnostics[0];
  assert.equal(updated.id, d.id);
  assert.notEqual(updated.external.reviewDigest, d.external.reviewDigest);
});

test('GitHub review indexes roots by original position and keeps empty and out-of-order replies as context', t => {
  const w = workspace(t);
  const comments = [
    { id: 1, in_reply_to_id: 3, body: '', user: { login: 'reviewer' } },
    { id: 2, body: 'Other thread', user: { login: 'another' } },
    { id: 3, body: 'Check the return value', user: { login: 'reviewer' } },
    { id: 4, in_reply_to_id: 3, body: 'Checked', user: { login: 'author' } },
    { id: 5, in_reply_to_id: 2, body: 'Unrelated' },
  ];
  const result = w.load('github-review', { author: 'reviewer', comments });
  assert.equal(result.diagnostics.length, 1);
  const { external } = result.diagnostics[0];
  assert.equal(external.reportPointer, '/comments/2');
  assert.deepEqual(external.origin.replies.map(reply => [reply.id, reply.body]), [[1, ''], [4, 'Checked']]);
  assert.throws(() => w.load('github-review', [{ id: 1, body: '' }]), e => e.diagnostics[0].code === 'external/report-invalid');
});

test('GitHub review uses only ordered positive integer start lines for current ranges', t => {
  const w = workspace(t, { 'app.py': 'one\ntwo\nthree\n' });
  const head = 'a'.repeat(40);
  const facts = { repository: { revision: head }, files: [] };
  const comments = [1, 3, 0, -1, 4, 1.5, '2', null].map((start_line, id) => ({
    id, body: 'Check the range', path: 'app.py', commit_id: head, side: 'RIGHT', line: 3, start_line,
  }));
  const { diagnostics } = w.load('github-review', { headCommit: head, comments }, { facts });
  assert.equal(diagnostics.length, comments.length);
  for (const { subject, external } of diagnostics) {
    const { commentId, startLine } = external.origin;
    assert.equal(startLine, comments[commentId].start_line);
    assert.deepEqual(subject, { file: 'app.py', line: commentId === 0 ? 1 : 3, endLine: 3 });
  }
});

test('CodeQL line-hash adaptation retains upstream reference vectors and newline equivalence', () => {
  // Reference vectors from github/codeql-action fingerprints.test.ts at 592d162b.
  assert.deepEqual([...lineFingerprints('').values()], ['c129715d7a2bc9a3:1']);
  const expected = ['271789c17abda88f:1', '54703d4cd895b18:1', '180aee12dab6264:1', 'a23a3dc5e078b07b:1'];
  assert.deepEqual([...lineFingerprints(' a\nb\n  \t\tc\n d').values()], expected);
  assert.deepEqual([...lineFingerprints(' a\r\nb\r\n  \t\tc\r\n d').values()], expected);
});
