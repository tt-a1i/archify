// Per-rule outcomes of a SARIF source (ruleOutcomes): what the report states
// explicitly about each rule, without inferring a pass from absence and
// without changing diagnostics, ids, baselines or comparisons.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { importExternal } from '../lib/external.mjs';
import { MAX_REPORTED_RULES, parseSarif } from '../import/sarif.mjs';
import { schemaErrors } from '../schemas/index.mjs';

const CHECK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'check.mjs');
const location = (uri, line = 1) => ({ physicalLocation: { artifactLocation: { uri }, region: { startLine: line } } });
const sarif = (rules, results, extensions) => ({
  version: '2.1.0',
  runs: [{ tool: { driver: { name: 'ArchUnit', version: '1.4.0', rules: rules.map(id => ({ id })) }, ...(extensions ? { extensions } : {}) }, results }],
});
// The case from #1850: four declared rules, one failure, one explicit pass,
// one explicit not-applicable and one rule the report says nothing about.
const fourRules = () => sarif(['CYCLE-01', 'JPA-01', 'LAYER-01', 'NAMING-01'], [
  { ruleId: 'LAYER-01', level: 'error', message: { text: 'Service accesses the web layer' }, locations: [location('src/Service.java')] },
  { ruleId: 'CYCLE-01', kind: 'pass', message: { text: 'No package cycles' } },
  { ruleId: 'JPA-01', kind: 'notApplicable', message: { text: 'No entities' } },
]);

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-rule-outcomes-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src/Service.java'), 'class Service {}\n');
  return root;
}
const load = (root, report) => {
  fs.writeFileSync(path.join(root, 'report.sarif'), JSON.stringify(report));
  return importExternal({ root, config: { external: { sources: [{ id: 'archunit', format: 'sarif', file: 'report.sarif' }] } }, facts: { files: [] } });
};

test('rule outcomes: explicit results are kept per rule and a silent rule is only counted', t => {
  const result = load(workspace(t), fourRules());
  assert.equal(result.diagnostics.length, 1, 'pass and not-applicable results never become findings');
  assert.deepEqual(result.sources[0].ruleOutcomes, {
    reported: [
      { ruleId: 'CYCLE-01', outcome: 'passed' },
      { ruleId: 'JPA-01', outcome: 'notApplicable' },
      { ruleId: 'LAYER-01', outcome: 'failed' },
    ],
    counts: { failed: 1, suppressed: 0, notApplicable: 1, passed: 1 },
    unreported: 1,
  });
  assert.equal(JSON.stringify(result.sources[0].ruleOutcomes).includes('NAMING-01'), false, 'a declared rule without a result is not listed, and never as passed');
});

test('rule outcomes: the most severe outcome wins and suppressed results count only as suppressed', t => {
  const report = sarif(['A', 'B', 'C', 'D'], [
    { ruleId: 'A', kind: 'pass', message: { text: 'ok here' } },
    { ruleId: 'A', message: { text: 'fails there' }, locations: [location('src/Service.java')] },
    { ruleId: 'B', kind: 'pass', message: { text: 'ok' } },
    { ruleId: 'B', message: { text: 'waived' }, locations: [location('src/Service.java')], suppressions: [{ kind: 'inSource' }] },
    { ruleId: 'C', kind: 'pass', message: { text: 'ok' } },
    { ruleId: 'C', kind: 'notApplicable', message: { text: 'not here' } },
    { ruleId: 'D', kind: 'pass', message: { text: 'ok' } },
    { ruleId: 'D', kind: 'pass', message: { text: 'ok again' } },
  ]);
  const source = load(workspace(t), report).sources[0];
  assert.deepEqual(source.ruleOutcomes.reported.map(r => [r.ruleId, r.outcome]), [['A', 'failed'], ['B', 'suppressed'], ['C', 'notApplicable'], ['D', 'passed']]);
  assert.equal(source.suppressed, 1);
  assert.equal(source.ruleOutcomes.unreported, 0);
});

test('rule outcomes: rule references by index, extensions and hierarchical ids', () => {
  const [run] = parseSarif(sarif(['ROOT', 'BY-INDEX'], [
    { ruleIndex: 1, kind: 'pass', message: { text: 'ok' } },
    { ruleId: 'ROOT/child', kind: 'notApplicable', message: { text: 'n/a' } },
    { rule: { index: 0, toolComponent: { index: 0 } }, kind: 'pass', message: { text: 'ok' } },
    { kind: 'pass', message: { text: 'names no rule' } },
  ], [{ name: 'custom-rules', rules: [{ id: 'EXT-01' }, { id: 'EXT-02' }] }]));
  assert.deepEqual(run.ruleOutcomes.reported.map(r => [r.ruleId, r.outcome]), [['BY-INDEX', 'passed'], ['EXT-01', 'passed'], ['ROOT/child', 'notApplicable']]);
  assert.equal(run.ruleOutcomes.unreported, 1, 'ROOT is covered by ROOT/child; only EXT-02 has no result');
});

test('rule outcomes: rule references by GUID alone, in the driver or an extension', () => {
  const guid = n => `00000000-0000-4000-8000-00000000000${n}`;
  const report = sarif([], [
    { rule: { guid: guid(1) }, kind: 'pass', message: { text: 'ok' } },
    { rule: { guid: guid(2) }, kind: 'notApplicable', message: { text: 'n/a' } },
    { rule: { guid: guid(3), toolComponent: { guid: guid(9) } }, message: { text: 'kept' }, suppressions: [{ kind: 'external' }] },
    { rule: { guid: guid(8) }, kind: 'pass', message: { text: 'unknown GUID stays non-fatal' } },
  ], [{ name: 'custom-rules', guid: guid(9), rules: [{ id: 'EXT-01', guid: guid(3) }] }]);
  report.runs[0].tool.driver.rules = [{ id: 'PASS-01', guid: guid(1) }, { id: 'NA-01', guid: guid(2) }, { id: 'SILENT-01', guid: guid(4) }];
  const [run] = parseSarif(report);
  assert.deepEqual(run.ruleOutcomes.reported.map(r => [r.ruleId, r.outcome]),
    [['EXT-01', 'suppressed'], ['NA-01', 'notApplicable'], ['PASS-01', 'passed']]);
  assert.equal(run.ruleOutcomes.unreported, 1, 'only SILENT-01 has no result');
});

test('rule outcomes: above the cap the list stops but the counts stay exact', () => {
  const ids = Array.from({ length: MAX_REPORTED_RULES + 5 }, (_, i) => `R${String(i).padStart(4, '0')}`);
  const [run] = parseSarif(sarif([...ids, 'SILENT'], ids.map(ruleId => ({ ruleId, kind: 'pass', message: { text: 'ok' } }))));
  assert.equal(run.ruleOutcomes.reported.length, MAX_REPORTED_RULES);
  assert.equal(run.ruleOutcomes.truncated, 5);
  assert.deepEqual(run.ruleOutcomes.counts, { failed: 0, suppressed: 0, notApplicable: 0, passed: MAX_REPORTED_RULES + 5 });
  assert.equal(run.ruleOutcomes.unreported, 1);
});

test('rule outcomes: absent for runs without rules or results, and never for other formats', t => {
  const [run] = parseSarif({ version: '2.1.0', runs: [{ tool: { driver: { name: 'Empty' } }, results: [] }] });
  assert.equal('ruleOutcomes' in run, false);
  const root = workspace(t);
  fs.writeFileSync(path.join(root, 'eslint.json'), JSON.stringify([{ filePath: 'src/Service.java', messages: [] }]));
  const eslint = importExternal({ root, config: { external: { sources: [{ id: 'lint', format: 'eslint', file: 'eslint.json' }] } }, facts: { files: [] } });
  assert.equal('ruleOutcomes' in eslint.sources[0], false);
});

test('rule outcomes: diagnostics and their ids do not depend on pass results', t => {
  const root = workspace(t);
  const withPass = load(root, fourRules()).diagnostics;
  const report = fourRules();
  report.runs[0].results = report.runs[0].results.filter(r => !r.kind);
  assert.deepEqual(load(root, report).diagnostics, withPass);
});

test('check: findings.json carries the rule outcomes and stays valid', t => {
  const root = workspace(t);
  fs.writeFileSync(path.join(root, 'report.sarif'), JSON.stringify(fourRules()));
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ external: { sources: [{ id: 'archunit', format: 'sarif', file: 'report.sarif' }] } }));
  const r = spawnSync(process.execPath, [CHECK, '.', '--language', 'java', '--config', 'config.json', '--out', 'out', '--fail-on', 'never', '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const findings = JSON.parse(fs.readFileSync(path.join(root, 'out/findings.json'), 'utf8'));
  assert.deepEqual(schemaErrors('findings', findings), []);
  const [source] = findings.analysis.external;
  assert.deepEqual(source.ruleOutcomes.counts, { failed: 1, suppressed: 0, notApplicable: 1, passed: 1 });
  const overview = JSON.parse(fs.readFileSync(path.join(root, 'out/overview.json'), 'utf8'));
  assert.deepEqual(overview.coverage.external[0].ruleOutcomes, source.ruleOutcomes, 'Sources & coverage reads the same record');
  const invalid = structuredClone(findings);
  invalid.analysis.external[0].ruleOutcomes.reported[0].outcome = 'clean';
  assert.notDeepEqual(schemaErrors('findings', invalid), []);
});
