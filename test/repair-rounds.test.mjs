import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { repairFromDiagnostics } from '../benchmarks/repair-rounds/repairs.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(here, '..', 'archify');
const repoRoot = path.resolve(skillRoot, '..');
const benchmark = path.join(repoRoot, 'benchmarks/repair-rounds/benchmark.mjs');
const manifest = path.join(repoRoot, 'benchmarks/repair-rounds/manifest.json');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-repair-rounds-'));
const chromeAvailable = Boolean(process.env.ARCHIFY_CHROME)
  || fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');

function run(args) {
  return spawnSync(process.execPath, [benchmark, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
}

function writeJson(name, value) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

function miniManifest(id, type, defects, fixtureOverride) {
  const fixture = fixtureOverride || path.join(skillRoot, 'examples', {
    architecture: 'web-app.architecture.json',
    workflow: 'agent-tool-call.workflow.json',
    sequence: 'cache-miss-request.sequence.json',
    dataflow: 'product-analytics.dataflow.json',
    lifecycle: 'deployment-release.lifecycle.json',
  }[type]);
  return writeJson(`${id}.manifest.json`, {
    schema_version: 1,
    id,
    purpose: 'feedback-efficiency',
    evidence_eligible: false,
    fixtures: { [type]: fixture },
    cases: [{ id, type, defects }],
  });
}

test('check accepts the checked-in suite end to end', () => {
  const result = run(['check', '--manifest', manifest]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.benchmark, 'repair-rounds');
  assert.equal(receipt.caseCount, 41);
  assert.equal(receipt.evidenceEligible, false);
  for (const entry of receipt.cases) {
    assert.deepEqual(entry.problems, [], entry.caseId);
  }
});

test('check reports an unknown defect class instead of crashing', () => {
  const bad = miniManifest('bad-defect', 'architecture', [{ class: 'does-not-exist' }]);
  const result = run(['check', '--manifest', bad]);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  assert.match(receipt.cases[0].problems[0], /unknown defect class/);
});

test('rules repair converges a schema defect reported with a path and evidence', () => {
  const file = miniManifest('flow-missing-output', 'workflow', [{ class: 'meta-missing-output' }]);
  const result = run(['run', '--manifest', file, '--command', 'validate']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout.split('\n')[0]);
  assert.equal(receipt.passed, true);
  assert.equal(receipt.totals.rounds, 2);
  assert.deepEqual(receipt.defects.map((d) => d.firstSeenGate), ['validate:render']);
  assert.equal(receipt.rounds[0].diagnostics[0].code, 'schema/required');
  assert.equal(receipt.rounds[0].diagnostics[0].hasSubjectDetail, true);
  assert.equal(receipt.rounds[0].diagnostics[0].hasEvidence, true);
  assert.equal(receipt.rounds[0].diagnostics[0].hasSupportedFixes, true);
  assert.equal(receipt.rounds[0].diagnostics[0].subject.path, '/meta');
  assert.ok(receipt.rounds[0].diagnostics[0].evidenceKeys.includes('missingProperty'));
  assert.match(receipt.rounds[0].diagnostics[0].supportedFixes.join(' '), /output/);
  assert.equal(receipt.rounds[0].repairs.applied.length, 1);
  assert.equal(receipt.totals.tokens.context > 0, true);
  assert.equal(receipt.totals.tokens.receipts > 0, true);
});

test('keeps a valid boundary label visible to the repair-rounds suite', () => {
  const fixture = writeJson('valid-boundary.architecture.json', {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: {
      title: 'Valid boundary label',
      output: 'boundary.html',
      quality_profile: 'showcase',
      viewBox: [1600, 300],
    },
    components: [{
      id: 'boundary',
      type: 'backend',
      label: 'i'.repeat(205),
      sublabel: '',
      pos: [80, 100],
      size: [1400, 60],
    }],
    boundaries: [],
    connections: [],
    cards: [],
  });
  const file = miniManifest('architecture-valid-boundary', 'architecture', [], fixture);
  const result = run(['run', '--manifest', file, '--command', 'validate']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout.split('\n')[0]);
  assert.equal(receipt.passed, true);
  assert.equal(receipt.rounds[0].ok, true);
  assert.deepEqual(receipt.defects, []);
});

test('keeps a valid narrow-glyph header and wrapping subtitle visible', () => {
  const fixture = writeJson('valid-header-boundary.architecture.json', {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: {
      title: 'i'.repeat(205),
      subtitle: 'A deliberately long subtitle made of ordinary words that wraps across lines inside the header instead of overflowing the viewport',
      output: 'header-boundary.html',
      quality_profile: 'showcase',
      viewBox: [1600, 300],
    },
    components: [{
      id: 'api',
      type: 'backend',
      label: 'API',
      pos: [80, 100],
      size: [200, 60],
    }],
    boundaries: [],
    connections: [],
    cards: [],
  });
  const file = miniManifest('architecture-valid-header', 'architecture', [], fixture);
  const result = run(['run', '--manifest', file, '--command', 'validate']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout.split('\n')[0]);
  assert.equal(receipt.passed, true);
  assert.equal(receipt.rounds[0].ok, true);
  assert.deepEqual(receipt.defects, []);
});

test('reports diagnostics the manifest cannot attribute to an injected defect', () => {
  const file = miniManifest('arch-duplicate-id-unattributed', 'architecture', [{ class: 'node-duplicate-id' }]);
  const result = run(['run', '--manifest', file, '--command', 'validate']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout.split('\n')[0]);
  assert.deepEqual(receipt.rounds[0].attributions, [{ defect: 0, code: 'layout/constraint' }]);
  assert.deepEqual(receipt.rounds[0].unattributed.map((d) => d.code),
    ['architecture/unknown-endpoint']);
  const resultsFile = path.join(tmp, 'unattributed-results.jsonl');
  fs.writeFileSync(resultsFile, `${JSON.stringify(receipt)}\n`);
  const report = run(['report', '--results', resultsFile]);
  assert.equal(report.status, 0, report.stderr || report.stdout);
  const summary = JSON.parse(report.stdout);
  const expectedUnattributed = receipt.rounds
    .reduce((total, round) => total + (round.unattributed || []).length, 0);
  assert.equal(summary.overall.diagnostics.unattributed, expectedUnattributed);
});

test('verified endpoint suggestions repair the dangling-edge fixtures in one round', () => {
  const expected = new Map([
    ['arch-dangling-edge', 'set /connections/0/to to "cdn"'],
    ['seq-dangling-edge', 'set /messages/0/to to "web"'],
    ['df-dangling-edge', 'set /flows/0/to to "edge"'],
    ['lc-dangling-edge', 'set /transitions/0/to to "building"'],
  ]);
  const result = run(['run', '--manifest', manifest, '--command', 'validate',
    ...[...expected.keys()].flatMap(id => ['--case', id])]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipts = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(receipts.length, expected.size);
  for (const receipt of receipts) {
    assert.deepEqual(receipt.rounds.map(round => round.ok), [false, true], receipt.caseId);
    assert.deepEqual(receipt.rounds[0].repairs.applied.map(repair => repair.detail), [expected.get(receipt.caseId)], receipt.caseId);
  }
});

test('rules apply verified lossless label repairs after the relevant diagnostic surfaces', () => {
  const expected = new Map([
    ['arch-long-label', [1, 'architecture/component-label-overflow']],
    ['flow-long-label', [1, 'workflow/node-label-overflow']],
    ['seq-long-label', [1, 'sequence/participant-label-overflow']],
    ['df-long-label', [1, 'dataflow/node-label-overflow']],
    ['lc-long-label', [1, 'lifecycle/state-text-too-long']],
    ['seq-mixed-staged', [2, 'sequence/participant-label-overflow']],
  ]);
  const workDir = path.join(tmp, 'lossless-labels');
  const result = run(['run', '--manifest', manifest, '--command', 'validate', '--work-dir', workDir,
    ...[...expected.keys()].flatMap(id => ['--case', id])]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipts = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(receipts.length, expected.size);
  for (const receipt of receipts) {
    const [firstSeenRound, code] = expected.get(receipt.caseId);
    const label = receipt.defects.find(defect => defect.class === 'node-long-label');
    assert.equal(label.firstSeenRound, firstSeenRound, receipt.caseId);
    assert.equal(receipt.passed, true, receipt.caseId);
    assert.equal(receipt.totals.rounds, firstSeenRound + 1, receipt.caseId);
    const round = receipt.rounds[firstSeenRound - 1];
    assert.ok(round.diagnostics.some(d => d.code === code && d.evidenceKeys.includes('verifiedRepair')));
    assert.deepEqual(round.repairs.applied.map(repair => repair.code), [code]);
    if (receipt.caseId === 'arch-long-label' || receipt.caseId === 'flow-long-label') {
      assert.deepEqual(receipt.rounds.map(({ ok }) => ok), [false, true]);
      assert.equal(receipt.totals.unactionable, 0);
      const candidate = JSON.parse(fs.readFileSync(path.join(workDir, receipt.caseId, 'candidate.json'), 'utf8'));
      const original = JSON.parse(fs.readFileSync(path.join(repoRoot, receipt.fixture), 'utf8'));
      const collection = receipt.caseId === 'flow-long-label' ? 'nodes' : 'components';
      const title = collection === 'nodes' ? 'chat' : 'auth';
      original[collection][1].label = title;
      const card = {
        dot: 'slate', title,
        items: ['Quarterly Cross-Regional Compliance Reconciliation And Settlement Orchestration Service'],
      };
      original.cards.push(card);
      if (collection === 'nodes') assert.deepEqual(candidate.cards[2], card);
      assert.deepEqual(candidate, original);
    }
    if (receipt.caseId === 'df-long-label') assert.equal(receipt.totals.unactionable, 0);
  }
});

test('rules apply each joint repair once and leave the input intact if an edit cannot be applied', () => {
  const doc = { messages: [{ from: 'weeb', to: 'api' }, { from: 'api', to: 'weeb' }], participants: [{ label: 'Long label' }] };
  const repair = (code, kind, changes) => ({ code, evidence: { verifiedRepair: { kind, changes } } });
  const refs = {
    subject: { path: '/messages/0/from' },
    ...repair('sequence/unknown-endpoint', 'optional-reference-bundle', [
      { op: 'replace', path: '/messages/0/from', value: 'web' },
      { op: 'replace', path: '/messages/1/to', value: 'web' },
    ]),
  };
  const siblingRef = {
    code: 'sequence/unknown-endpoint',
    subject: { path: '/messages/1/to' },
    evidence: { verifiedRepairAt: '/messages/0/from' },
  };
  const newCards = [{ dot: 'slate', title: 'web', items: ['Long label'] }];
  const label = repair('sequence/participant-label-overflow', 'optional-card-backed-label', [
    { op: 'replace', path: '/participants/0/label', value: 'web' },
    { op: 'add', path: '/cards', value: newCards },
  ]);
  const context = { type: 'sequence', nodes: 'participants' };
  const result = repairFromDiagnostics(doc, [refs, siblingRef, structuredClone(refs), label], context);
  assert.deepEqual(result.applied.map(({ code }) => code), [refs.code, label.code]);
  assert.deepEqual(result.unactionable, []);
  assert.deepEqual(doc, {
    messages: [{ from: 'web', to: 'api' }, { from: 'api', to: 'web' }],
    participants: [{ label: 'web' }], cards: newCards,
  });
  const before = structuredClone(doc);
  label.evidence.verifiedRepair.changes[0].value = 'Stale edit';
  const blocked = repairFromDiagnostics(doc, [label], context);
  assert.equal(blocked.applied.length, 0);
  assert.deepEqual(doc, before);
});

test('a staged second defect surfaces only after the first is repaired', () => {
  const file = miniManifest('arch-staged', 'architecture', [
    { class: 'meta-missing-output' },
    { class: 'node-long-label' },
  ]);
  const result = run(['run', '--manifest', file, '--command', 'validate', '--repair', 'oracle']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout.split('\n')[0]);
  assert.equal(receipt.passed, true);
  assert.equal(receipt.totals.rounds, 3);
  const [schema, label] = receipt.defects;
  assert.equal(schema.class, 'meta-missing-output');
  assert.equal(schema.firstSeenRound, 1);
  assert.equal(label.class, 'node-long-label');
  assert.equal(label.firstSeenRound, 2);
});

test('advertised fixes repoint every reference verification rewrote', () => {
  const file = miniManifest('workflow-shared-ghost', 'workflow', [{ class: 'endpoint-shared-ghost' }]);
  const result = run(['run', '--manifest', file, '--command', 'validate']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout.split('\n')[0]);
  assert.equal(receipt.passed, true);
  assert.equal(receipt.totals.rounds, 2);
  const diagnostic = receipt.rounds[0].diagnostics
    .find((d) => d.code === 'workflow/unknown-edge-endpoint');
  assert.ok(diagnostic, 'expected an unknown-edge-endpoint diagnostic');
  const fixes = diagnostic.supportedFixes
    .map((entry) => entry.match(/set (\S+) to verified node id "([^"]+)"/))
    .filter(Boolean);
  assert.ok(fixes.length > 0, 'expected advertised repoint fixes');
  const byTarget = new Map();
  for (const [, pointer, target] of fixes) {
    byTarget.set(target, [...(byTarget.get(target) || []), pointer]);
  }
  for (const [target, pointers] of byTarget) {
    assert.deepEqual([...pointers].sort(), ['/edges/0/from', '/mainPath/0'],
      `candidate "${target}" must advertise every reference to the unknown id`);
  }
  assert.equal(receipt.rounds[0].repairs.applied[0].detail.includes('/mainPath/0'), true);
});

test('duplicate declarations stall without rule edits and pass when the oracle restores the source ID', () => {
  const duplicateCases = ['arch-duplicate-id', 'flow-duplicate-id', 'seq-duplicate-id', 'df-duplicate-id', 'lc-duplicate-id'];
  // This staged case also starts with a duplicate declaration.
  const blocked = new Set([...duplicateCases, 'df-mixed-staged']);
  const validate = (mode, cases = []) => {
    const result = run(['run', '--manifest', manifest, '--command', 'validate', '--repair', mode,
      ...cases.flatMap(id => ['--case', id])]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result.stdout.trim().split('\n').map(line => JSON.parse(line));
  };
  const rules = validate('rules', [...blocked]);
  assert.equal(rules.length, blocked.size);
  for (const receipt of rules) {
    assert.equal(receipt.stalled, true, receipt.caseId);
    assert.deepEqual(receipt.rounds.map(({ ok }) => ok), [false], receipt.caseId);
    assert.deepEqual(receipt.rounds[0].repairs.applied, [], receipt.caseId);
    assert.equal(receipt.defects.find(({ class: kind }) => kind === 'node-duplicate-id')?.detected, true, receipt.caseId);
    assert.ok(receipt.totals.unactionable > 0, receipt.caseId);
    assert.ok(receipt.rounds[0].diagnostics.every(entry => !entry.evidenceKeys.includes('verifiedRepair')), receipt.caseId);
  }
  const oracle = validate('oracle', [...blocked]);
  assert.equal(oracle.length, blocked.size);
  for (const receipt of oracle) {
    assert.equal(receipt.passed, true, receipt.caseId);
    if (!duplicateCases.includes(receipt.caseId)) continue;
    assert.deepEqual(receipt.rounds.map(({ ok }) => ok), [false, true], receipt.caseId);
    assert.deepEqual(receipt.rounds[0].repairs.applied, [{ defect: 'node-duplicate-id' }], receipt.caseId);
  }
});

test('a header overflow is detected at the browser-check gate, where measurement is authoritative', { skip: !chromeAvailable }, () => {
  // Desktop titles now break anywhere. Use the unbroken subtitle to exercise
  // real horizontal overflow, including the repair back to a contained header.
  const file = miniManifest('arch-subtitle-overflow', 'architecture', [{ class: 'subtitle-overflow' }]);
  const result = run(['run', '--manifest', file, '--command', 'finalize', '--repair', 'oracle']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout.split('\n')[0]);
  assert.equal(receipt.passed, true);
  assert.deepEqual(receipt.rounds.map(({ ok }) => ok), [false, true]);
  assert.equal(receipt.defects[0].firstSeenGate, 'browser-check');
  assert.equal(receipt.defects[0].late, true);
});

test('report aggregates disclosure, late discovery, and token cost across receipts', () => {
  const receipts = [
    {
      schemaVersion: 1,
      benchmark: 'repair-rounds',
      caseId: 'early-case',
      diagramType: 'workflow',
      command: 'validate',
      repairMode: 'rules',
      defects: [{ class: 'meta-missing-output', detected: true, firstSeenRound: 1, firstSeenGate: 'validate', late: false }],
      rounds: [{ diagnostics: [{ code: 'schema/required', hasSubjectDetail: true, hasEvidence: true, hasSupportedFixes: true }] }],
      passed: true,
      stalled: false,
      totals: { rounds: 2, diagnostics: 1, unactionable: 0, tokens: { estimate: 40000, receipts: 900 }, wallMs: 500 },
    },
    {
      schemaVersion: 1,
      benchmark: 'repair-rounds',
      caseId: 'late-case',
      diagramType: 'architecture',
      command: 'validate',
      repairMode: 'rules',
      defects: [
        { class: 'node-long-label', detected: true, firstSeenRound: 1, firstSeenGate: 'validate', late: false },
        { class: 'title-overflow', detected: true, firstSeenRound: 2, firstSeenGate: 'browser-check', late: true },
        { class: 'subtitle-overflow', detected: false, silent: true, firstSeenRound: null, firstSeenGate: null, late: false },
      ],
      rounds: [{ diagnostics: [{ code: 'viewer/viewport-overflow', hasSubjectDetail: true, hasEvidence: true, hasSupportedFixes: true }] }],
      passed: true,
      stalled: false,
      totals: { rounds: 3, diagnostics: 1, unactionable: 0, tokens: { estimate: 80000, receipts: 6000 }, wallMs: 4000 },
    },
  ];
  const resultsFile = path.join(tmp, 'repair-results.jsonl');
  fs.writeFileSync(resultsFile, `${receipts.map((row) => JSON.stringify(row)).join('\n')}\n`);

  const result = run(['report', '--results', resultsFile]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.overall.cases, 2);
  assert.equal(report.overall.passed, 2);
  assert.deepEqual(report.overall.roundsToPass, { mean: 2.5, median: 3, max: 3 });
  assert.equal(report.overall.disclosure.defects, 4);
  assert.equal(report.overall.disclosure.detected, 3);
  assert.equal(report.overall.disclosure.silent, 1);
  assert.equal(report.overall.disclosure.unreached, 0);
  assert.equal(report.overall.disclosure.firstRoundDisclosureRate, 0.5);
  assert.equal(report.overall.disclosure.lateDiscoveryRate, 1 / 3);
  assert.equal(report.overall.disclosure.firstSeenGate['browser-check'], 1);
  assert.equal(report.overall.tokens.meanEstimatePerCase, 60000);
});

test('report rejects duplicate and foreign receipts', () => {
  const receipt = {
    schemaVersion: 1,
    benchmark: 'repair-rounds',
    caseId: 'dup',
    diagramType: 'workflow',
    command: 'validate',
    repairMode: 'rules',
    defects: [],
    rounds: [],
    passed: true,
    totals: { rounds: 1, diagnostics: 0, unactionable: 0, tokens: { estimate: 1, receipts: 1 }, wallMs: 1 },
  };
  const dupFile = path.join(tmp, 'dup-results.jsonl');
  fs.writeFileSync(dupFile, `${JSON.stringify(receipt)}\n${JSON.stringify(receipt)}\n`);
  const dup = run(['report', '--results', dupFile]);
  assert.equal(dup.status, 2);
  assert.equal(JSON.parse(dup.stdout).error.code, 'DUPLICATE_RESULT');

  const foreignFile = path.join(tmp, 'foreign-results.jsonl');
  fs.writeFileSync(foreignFile, `${JSON.stringify({ schemaVersion: 1, benchmark: 'ordinary-model-floor' })}\n`);
  const foreign = run(['report', '--results', foreignFile]);
  assert.equal(foreign.status, 2);
  assert.equal(JSON.parse(foreign.stdout).error.code, 'INVALID_RESULT');
});

function reportRow(caseId, overrides = {}) {
  return {
    schemaVersion: 1, benchmark: 'repair-rounds', caseId, diagramType: 'workflow',
    command: 'validate', repairMode: 'rules', defects: [], rounds: [],
    passed: true, stalled: false,
    totals: { rounds: 2, unactionable: 0, tokens: { estimate: 10, receipts: 5 } },
    ...overrides,
  };
}

function aggregateRows(name, rows, extraArgs = []) {
  const file = path.join(tmp, `${name}.jsonl`);
  fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n'));
  return run(['report', '--results', file, ...extraArgs]);
}

test('rounds to pass excludes stalled and exhausted cases', () => {
  const failed = [
    reportRow('stalled', { passed: false, stalled: true, totals: { rounds: 1, unactionable: 1, tokens: { estimate: 10, receipts: 5 } } }),
    reportRow('exhausted', { passed: false }),
  ];
  const result = aggregateRows('outcomes', [reportRow('success'), ...failed]);
  assert.equal(result.status, 0);
  const { overall } = JSON.parse(result.stdout);
  assert.deepEqual(overall.roundsToPass, { mean: 2, median: 2, max: 2 });
  assert.equal(overall.passed, 1);
  assert.equal(overall.stalled, 1);
  assert.equal(overall.exhausted, 1);
  const noPass = aggregateRows('no-pass', failed);
  assert.equal(noPass.status, 0);
  assert.deepEqual(JSON.parse(noPass.stdout).overall.roundsToPass, { mean: null, median: null, max: null });
});

test('report rejects mixed modes instead of counting one case twice toward coverage', () => {
  const manifestFile = writeJson('coverage-manifest.json', { id: 'coverage', cases: [{ id: 'A' }, { id: 'B' }] });
  for (const override of [{ repairMode: 'oracle' }, { command: 'finalize' }]) {
    const result = aggregateRows('mixed', [reportRow('A'), reportRow('A', override)], ['--manifest', manifestFile]);
    assert.equal(result.status, 2);
    assert.equal(JSON.parse(result.stdout).error.code, 'MIXED_MODES');
  }
  for (const [name, rows, complete, missing] of [
    ['missing', [reportRow('A')], false, ['B']],
    ['foreign-case', [reportRow('A'), reportRow('C')], false, ['B']],
    ['complete', [reportRow('A'), reportRow('B')], true, []],
  ]) {
    const result = aggregateRows(name, rows, ['--manifest', manifestFile]);
    assert.equal(result.status, 0);
    const report = JSON.parse(result.stdout);
    assert.equal(report.coverage.complete, complete);
    assert.equal(report.evidenceEligible, complete);
    assert.deepEqual(report.coverage.missing, missing);
  }
});
