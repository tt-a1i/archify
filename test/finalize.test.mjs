import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FINALIZE_STAGES,
  compactFinalizeReceipt,
  defaultFinalizeReceiptPath,
  defaultFinalizeSummaryPath,
  runFinalize,
} from '../archify/bin/finalize.mjs';
import { CAPTURE_VIEWPORTS, VISUAL_CHECK_VIEWPORTS } from '../archify/bin/visual-check.mjs';
import { bipartiteArchitectureSpec } from './helpers/dense-fixture.mjs';

function workspace(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-finalize-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function result(receipt, status = 0, stderr = '') {
  return { status, signal: null, stdout: `${JSON.stringify(receipt)}\n`, stderr };
}

function artifactIdentity(contents) {
  const bytes = Buffer.isBuffer(contents) ? contents : Buffer.from(contents);
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.byteLength,
  };
}

function writeCurrentDelivery(output, receipt) {
  fs.writeFileSync(output.replace(/\.html?$/i, '.delivery.json'), `${JSON.stringify({
    schemaVersion: 1,
    receiptId: receipt.receiptId,
    status: 'current',
    command: 'deliver',
    type: receipt.type,
    input: receipt.input,
    output: receipt.output,
    specification: receipt.specification,
    artifact: receipt.artifact,
  })}\n`);
}

function passingDelivery({ input, output, source, artifact = '<!doctype html><title>verified</title>', receiptId = '11111111-1111-4111-8111-111111111111', quality = 'showcase', type = 'architecture' }) {
  fs.writeFileSync(output, artifact);
  const receipt = {
    schemaVersion: 1,
    receiptId,
    ok: true,
    command: 'deliver',
    type,
    input,
    output,
    specification: artifactIdentity(source),
    artifact: artifactIdentity(artifact),
    validation: {
      checksPassed: 9,
      checkCount: 9,
      compositionProfile: quality,
      compositionStatus: 'pass',
      errors: 0,
      warnings: 0,
    },
  };
  writeCurrentDelivery(output, receipt);
  return receipt;
}

function passingCheck({ output, artifact, deliveryReceiptId, quality = 'showcase', checkCount = 9 }) {
  return {
    schemaVersion: 1,
    ok: true,
    file: output,
    artifact,
    checks: Array.from({ length: checkCount }, (_, index) => ({ name: `artifact-${index}`, ok: true })),
    provenance: 'current',
    deliveryReceiptId,
    composition: {
      schemaVersion: 1,
      profile: quality,
      status: 'pass',
      summary: { errors: 0, warnings: 0 },
    },
  };
}

function passingBrowserCheck({ output, artifact, deliveryReceiptId, outDir }) {
  return {
    schemaVersion: 1,
    ok: true,
    command: 'browser-check',
    evidenceKind: 'automated-browser',
    status: 'pass',
    visualReview: 'not-requested',
    provenance: 'current',
    deliveryReceiptId,
    artifact: { path: output, ...artifact },
    diagnostics: [],
    containment: {
      status: 'pass',
      viewports: VISUAL_CHECK_VIEWPORTS.map(({ width, height }) => ({ width, height, theme: 'light', ok: true })),
    },
    themeStates: {
      status: 'pass',
      viewports: [
        ...VISUAL_CHECK_VIEWPORTS.map((viewport) => ({ ...viewport, requestedTheme: 'light', resolvedTheme: 'light', ok: true })),
        ...CAPTURE_VIEWPORTS.map((viewport) => ({ ...viewport, requestedTheme: 'dark', resolvedTheme: 'dark', ok: true })),
      ],
    },
    readability: {
      status: 'pass',
      viewports: VISUAL_CHECK_VIEWPORTS.map(({ width, height }) => ({ width, height, theme: 'light', ok: true, readabilityOk: true })),
    },
    viewerChrome: {
      status: 'pass',
      viewports: VISUAL_CHECK_VIEWPORTS.map(({ width, height }) => ({ width, height, theme: 'light', ok: true, viewerChromeOk: true })),
    },
    captures: { status: 'not-requested', screenshots: [], contactSheet: null, contactSheetImage: null },
    sidecars: { directory: outDir, receipt: 'diagram.browser-check.json' },
  };
}

test('Explainer finalize rejects incomplete browser receipts without Chrome', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'explainer.json');
  const output = path.join(directory, 'explainer.html');
  const source = JSON.stringify({
    schema_version: 1, diagram_type: 'explainer', meta: { id: 'page', title: 'Delivery checks' },
    answer: { summary: 'Delivery uses evidence from four desktop viewports.' },
    panels: [{ id: 'panel', title: 'Evidence', blocks: [{ id: 'prose', type: 'prose', text: 'Each viewport has its own report.' }] }],
    sources: [],
  });
  fs.writeFileSync(input, source);
  const delivery = passingDelivery({ input, output, source, type: 'explainer' });
  const bound = { output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId };
  const checked = passingCheck(bound);
  const browser = {
    ...passingBrowserCheck({ ...bound, outDir: directory }),
    family: 'explainer',
    viewportPolicy: 'explainer-desktop-v1',
  };
  const themes = ['light', 'dark'];
  const observations = [1280, 1440].flatMap(width => themes.map(theme => ({ width, theme, ok: true })));
  const viewports = observations.map(entry => ({ ...entry, height: 900 }));
  browser.containment.viewports = viewports;
  browser.readability.viewports = viewports.map(entry => ({ ...entry, readabilityOk: true }));
  browser.viewerChrome.viewports = viewports.map(entry => ({ ...entry, viewerChromeOk: true }));
  browser.themeStates.viewports = viewports.map(({ theme, ...entry }) => ({
    ...entry, requestedTheme: theme, resolvedTheme: theme,
  }));
  for (const name of ['commonQa', 'interactions', 'references']) {
    browser[name] = { status: 'pass', observations: structuredClone(observations) };
  }
  browser.noJavaScript = { status: 'pass', observations: observations.map(row => ({
    ...row, states: themes.map(theme => ({ theme, ok: true })),
  })) };
  browser.print = { status: 'pass', observations: [1280, 1440].map(width => ({ width, ok: true })) };

  function replay(observed) {
    const receipts = { deliver: delivery, check: checked, 'browser-check': observed };
    return runFinalize({
      cliPath: '/fake/archify.mjs', type: 'explainer', input, output, browserCheck: true, updateNotice: false,
      runCommand: ({ stage }) => result(receipts[stage]),
    });
  }
  const complete = await replay(browser);
  assert.equal(complete.exitCode, 0, JSON.stringify(complete.receipt.diagnostics));
  const reversed = structuredClone(browser);
  for (const group of Object.values(reversed)) {
    group?.viewports?.reverse();
    group?.observations?.reverse();
  }
  assert.equal((await replay(reversed)).exitCode, 0);
  for (const [name, tamper] of [
    ['containment missing a viewport', b => { b.containment.viewports.pop(); }],
    ['readability failed at one viewport', b => { b.readability.viewports[0].readabilityOk = false; }],
    ['viewer chrome failed at one viewport', b => { b.viewerChrome.viewports[0].viewerChromeOk = false; }],
    ['resolved theme differs from the requested theme', b => { b.themeStates.viewports[0].resolvedTheme = 'wrong'; }],
    ['common QA missing a viewport', b => { b.commonQa.observations.pop(); }],
    ['interactions repeats one viewport', b => { b.interactions.observations.fill(b.interactions.observations[0]); }],
    ['references measured at one viewport', b => { b.references.observations.splice(1); }],
    ['no-JavaScript states missing', b => { delete b.noJavaScript.observations[0].states; }],
    ['no-JavaScript dark state failed', b => { b.noJavaScript.observations[0].states.find(state => state.theme === 'dark').ok = false; }],
    ['print measured at only one width', b => { b.print.observations = b.print.observations.filter(row => row.width === 1280); }],
    ['print included an out-of-policy width', b => { b.print.observations.push({ width: 1024, ok: true }); }],
  ]) {
    const altered = structuredClone(browser);
    tamper(altered);
    const { exitCode, receipt } = await replay(altered);
    assert.equal(exitCode, 1, name);
    assert.equal(receipt.stages['browser-check'].status, 'fail', name);
    assert.equal(receipt.diagnostics[0]?.code, 'finalize/invalid-stage-receipt', name);
  }
});

test('finalize reuses delivery validation, runs one build, and keeps full stage receipts out of its compact summary', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const outDir = path.join(directory, 'evidence');
  const source = '{"meta":{"quality_profile":"showcase"}}';
  fs.writeFileSync(input, source);
  fs.writeFileSync(path.join(directory, 'server.js'), 'export const port = 3000;');
  const calls = [];
  const runCommand = ({ stage, args }) => {
    calls.push({ stage, args });
    if (stage === 'deliver') {
      return result(passingDelivery({ input, output, source }));
    }
    if (stage === 'check') {
      const delivery = passingDelivery({ input, output, source });
      return result(passingCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId }));
    }
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'diagram.browser-check.json'), 'browser evidence');
    const delivery = passingDelivery({ input, output, source });
    const browser = passingBrowserCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir });
    browser.containment.viewports[0].large = 'large-stage-array-is-kept-only-in-full-receipt';
    return result(browser);
  };

  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output,
    outDir,
    repoRoot: directory,
    runCommand,
    checkMissingAnalysisDependencies: () => [],
  });

  assert.equal(finalized.exitCode, 0);
  assert.equal(finalized.receipt.ok, true);
  assert.deepEqual(calls.map(({ stage }) => stage), ['deliver', 'check', 'browser-check']);
  assert.deepEqual(finalized.summary.gates, {
    validate: 'pass', deliver: 'pass', check: 'pass', 'browser-check': 'pass',
  });
  assert.equal(finalized.summary.evidence.browserCheckReceipt, path.join(outDir, 'diagram.browser-check.json'));
  assert.equal(finalized.summary.visualReview, 'not-requested');
  assert.equal(finalized.summary.repositoryReferences.status, 'not-declared');
  assert.equal(finalized.summary.repositoryReferences.count, 0);
  assert.equal(finalized.summary.codeAnalysisOffer.action, 'offer-code-analysis');
  assert.equal(finalized.summary.codeAnalysisOffer.dependencies, 'installed');
  assert.equal(finalized.summary.codeAnalysisOffer.diagramButton, false);
  assert.equal(finalized.summary.codeAnalysisOffer.quality, 'showcase');
  assert.deepEqual(finalized.summary.codeAnalysisOffer.start.argv, [
    process.execPath, '/fake/archify.mjs', 'start', directory, '--ir', input, '--quality', 'showcase',
  ]);
  assert.equal('linkedDiagrams' in finalized.summary.codeAnalysisOffer, false);
  assert.equal('stages' in finalized.summary, false);
  assert.equal(JSON.stringify(finalized.summary).includes('large-stage-array'), false);
  assert.equal(finalized.receipt.stages['browser-check'].receipt.containment.viewports.length, VISUAL_CHECK_VIEWPORTS.length);

  const receiptPath = defaultFinalizeReceiptPath(output, { outDir });
  assert.equal(finalized.summary.evidence.receipt, receiptPath);
  const summaryPath = defaultFinalizeSummaryPath(receiptPath);
  assert.equal(finalized.summary.evidence.summaryReceipt, summaryPath);
  const persisted = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  assert.equal(persisted.ok, true);
  assert.equal(persisted.stages.validate.execution, 'embedded-in-deliver');
  assert.equal(persisted.stages.validate.receipt.validation.checkCount, 9);
  const persistedSummary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
  assert.equal(persistedSummary.ok, true);
  assert.deepEqual(persisted.codeAnalysisOffer, finalized.summary.codeAnalysisOffer);
  assert.deepEqual(persistedSummary.codeAnalysisOffer, finalized.summary.codeAnalysisOffer);
  assert.equal('stages' in persistedSummary, false);
});

test('finalize offers Architecture Diagnosis only for supported repository-backed Architecture and never starts it', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const outDir = path.join(directory, 'evidence');
  let dependencyChecks = 0;
  const checkMissingAnalysisDependencies = () => {
    dependencyChecks += 1;
    return ['typescript'];
  };
  const finalizeWith = async ({ type, repoRoot, navigation, quality = 'showcase', checkDependencies = checkMissingAnalysisDependencies }) => {
    const source = JSON.stringify({ meta: { quality_profile: 'showcase' }, ...navigation });
    fs.writeFileSync(input, source);
    const stages = [];
    const runCommand = ({ stage }) => {
      stages.push(stage);
      const delivery = passingDelivery({ input, output, source, type, quality });
      if (stage === 'deliver') return result(delivery);
      if (stage === 'check') return result(passingCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, quality }));
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, 'diagram.browser-check.json'), 'browser evidence');
      return result(passingBrowserCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir }));
    };
    const finalized = await runFinalize({
      cliPath: '/fake/archify.mjs', type, input, output, outDir, repoRoot, quality, runCommand,
      checkMissingAnalysisDependencies: checkDependencies,
    });
    assert.equal(finalized.exitCode, 0);
    assert.deepEqual(stages, ['deliver', 'check', 'browser-check']);
    return finalized.summary;
  };

  const withoutRepository = await finalizeWith({ type: 'architecture' });
  assert.equal('codeAnalysisOffer' in withoutRepository, false);

  const workflow = await finalizeWith({ type: 'workflow', repoRoot: directory });
  assert.equal(workflow.repositoryReferences.status, 'not-declared');
  assert.equal('codeAnalysisOffer' in workflow, false);
  assert.equal(dependencyChecks, 0);

  fs.writeFileSync(path.join(directory, 'site.php'), '<?php echo "fixture";');
  const unsupported = await finalizeWith({ type: 'architecture', repoRoot: directory });
  assert.equal(unsupported.repositoryReferences.status, 'not-declared');
  assert.equal('codeAnalysisOffer' in unsupported, false);
  assert.equal(dependencyChecks, 0);

  fs.mkdirSync(path.join(directory, 'dist'));
  fs.writeFileSync(path.join(directory, 'dist', 'generated.js'), 'export const generated = true;');
  const excluded = await finalizeWith({ type: 'architecture', repoRoot: directory });
  assert.equal('codeAnalysisOffer' in excluded, false);
  assert.equal(dependencyChecks, 0);

  fs.mkdirSync(path.join(directory, 'src'));
  fs.writeFileSync(path.join(directory, 'src', 'server.js'), 'export const port = 3000;');
  fs.writeFileSync(path.join(directory, 'src', 'worker.py'), 'pass');
  const architecture = await finalizeWith({ type: 'architecture', repoRoot: directory, quality: 'standard' });
  assert.equal(dependencyChecks, 1);
  assert.equal(architecture.codeAnalysisOffer.dependencies, 'missing');
  assert.equal(architecture.codeAnalysisOffer.quality, 'standard');
  assert.deepEqual(architecture.codeAnalysisOffer.start.argv, [
    process.execPath, '/fake/archify.mjs', 'start', directory, '--ir', input, '--quality', 'standard',
  ]);
  assert.equal('prepare' in architecture.codeAnalysisOffer, false);
  assert.equal('alignWithDiagram' in architecture.codeAnalysisOffer, false);

  for (const [label, navigation] of [
    ['component href', { components: [{ id: 'child', href: 'child.html' }] }],
    ['drilldown list', { components: [{ id: 'child', drilldowns: [{ href: 'child.html', label: 'Child' }] }] }],
    ['parent link', { meta: {
      quality_profile: 'showcase', parentHref: 'parent.html',
      repository: { url: 'https://github.com/example/fixture', revision: 'a'.repeat(40) },
    } }],
  ]) {
    const linked = await finalizeWith({ type: 'architecture', repoRoot: directory, navigation });
    assert.equal(linked.codeAnalysisOffer.linkedDiagrams, true, label);
    assert.equal(linked.codeAnalysisOffer.diagramButton, label === 'parent link', label);
  }

  await t.test('finalize keeps a successful delivery when the Diagnosis dependency check throws', async () => {
    let attempted = false;
    const summary = await finalizeWith({
      type: 'architecture',
      repoRoot: directory,
      checkDependencies: async () => {
        attempted = true;
        throw new Error('Code Analysis module unavailable');
      },
    });
    assert.equal(attempted, true);
    assert.equal(summary.ok, true);
    assert.deepEqual(summary.gates, { validate: 'pass', deliver: 'pass', check: 'pass', 'browser-check': 'pass' });
    assert.equal('codeAnalysisOffer' in summary, false);
    const receipt = JSON.parse(fs.readFileSync(summary.evidence.receipt, 'utf8'));
    assert.equal(receipt.ok, true);
    assert.equal('codeAnalysisOffer' in receipt, false);
    assert.equal(fs.readFileSync(output, 'utf8'), '<!doctype html><title>verified</title>');
  });
});

test('finalize stops at the failed gate and persists actionable failure evidence', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  fs.writeFileSync(input, '{}');
  const calls = [];
  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output,
    repoRoot: directory,
    runCommand: ({ stage }) => {
      calls.push(stage);
      return result({
        ok: false,
        command: 'deliver',
        stage: 'render',
        diagnostics: [{
          code: 'composition/route-crossing',
          severity: 'error',
          message: 'A route crosses an unrelated node.',
          subject: { edge: 'a-b' },
          evidence: { intersection: [12, 40] },
          supportedFixes: ['move the diagnosed route'],
        }],
      }, 1);
    },
  });

  assert.equal(finalized.exitCode, 1);
  assert.deepEqual(calls, ['deliver']);
  assert.equal(finalized.receipt.failedStage, 'validate');
  assert.equal(finalized.summary.gates.deliver, 'not-run');
  assert.equal(finalized.summary.gates.check, 'not-run');
  assert.equal(finalized.summary.gates['browser-check'], 'not-run');
  assert.equal('codeAnalysisOffer' in finalized.summary, false);
  assert.deepEqual(finalized.summary.diagnostics, [{
    code: 'composition/route-crossing',
    severity: 'error',
    message: 'A route crosses an unrelated node.',
    subject: { edge: 'a-b' },
    evidence: { intersection: [12, 40] },
    supportedFixes: ['move the diagnosed route'],
  }]);
  assert.deepEqual(finalized.summary.diagnosticSummary, { total: 1, shown: 1, truncated: false });
  assert.deepEqual(finalized.summary.nextAction, {
    action: 'edit-in-place',
    candidate: input,
    constraint: 'Preserve unaffected semantics and geometry; apply each diagnostic\'s supportedFixes, or the fix its message names, and do not replace the whole candidate.',
    then: 'finalize-once',
  });
  assert.equal(finalized.receipt.diagnostics[0].evidence.intersection[1], 40);
  assert.equal(JSON.parse(fs.readFileSync(finalized.summary.evidence.receipt)).status, 'fail');
  const persistedSummary = JSON.parse(fs.readFileSync(finalized.summary.evidence.summaryReceipt));
  assert.deepEqual(persistedSummary, finalized.summary);
});

test('compact finalize receipts preserve the acceptance boundary', () => {
  const compact = compactFinalizeReceipt({
    ok: true,
    status: 'pass',
    type: 'sequence',
    quality: 'showcase',
    specification: { path: '/tmp/spec.json', sha256: 'spec' },
    artifact: { path: '/tmp/artifact.html', sha256: 'artifact' },
    stages: Object.fromEntries(['validate', 'deliver', 'check', 'browser-check'].map((stage) => [stage, { status: 'pass' }])),
    diagnostics: [],
    evidence: { receipt: '/tmp/artifact.finalize.json', browserCheckReceipt: '/tmp/artifact.browser-check.json' },
    visualReview: 'not-requested',
    durationMs: 4200,
  });
  assert.equal(compact.ok, true);
  assert.equal(compact.visualReview, 'not-requested');
  assert.equal(compact.gates['browser-check'], 'pass');
  assert.equal(compact.evidence.browserCheckReceipt.endsWith('.json'), true);
  assert.deepEqual(compact.diagnosticSummary, { total: 0, shown: 0, truncated: false });
  assert.equal('nextAction' in compact, false);
});

test('compact success retains route-quality review signals without claiming perceptual approval', () => {
  const compact = compactFinalizeReceipt({
    ok: true, status: 'pass', diagnostics: [],
    stages: { check: { status: 'pass', receipt: { composition: { metrics: {
      resolvedCrossovers: 12, routesOverSuggestedBends: 11, routesOverSuggestedStretch: 0,
    } } } } },
  });
  assert.equal(compact.ok, true);
  assert.equal(compact.visualReview, 'not-requested');
  assert.deepEqual(compact.visualReviewRecommendation.signals, { resolvedCrossovers: 12, routesOverSuggestedBends: 11 });
  assert.equal(compact.visualReviewRecommendation.action, 'inspect-route-readability');
  const uncomplicated = compactFinalizeReceipt({ ok: true, stages: { check: { receipt: { composition: { metrics: {
    resolvedCrossovers: 0, routesOverSuggestedBends: 0, routesOverSuggestedStretch: 0,
  } } } } } });
  assert.equal('visualReviewRecommendation' in uncomplicated, false);
});

test('finalize suggests releasing optional grid pins only for editable diagrams with measured route issues', () => {
  const relationship = { from: 'a', to: 'b' };
  const cases = [
    {
      type: 'dataflow', pinned: { nodes: [{ id: 'a', stage: 0, row: 0 }] }, free: { nodes: [{ id: 'a', stage: 0 }] },
      metrics: { resolvedCrossovers: 1 }, fields: /nodes\[\]\.row/,
      routeReview: { crossings: [{ left: relationship, right: { from: 'c', to: 'd' } }], detours: [] },
    },
    {
      type: 'class', pinned: { types: [{ id: 'a', row: 0, col: 0 }] }, free: { types: [{ id: 'a' }] },
      metrics: { routesOverSuggestedBends: 1 }, fields: /types\[\]\.row.*types\[\]\.col/,
      routeReview: { crossings: [], detours: [{ relationship, bends: 3 }] },
    },
  ];
  for (const { type, pinned, free, metrics, fields, routeReview } of cases) {
    const review = (candidate, signals, frozen = false) => compactFinalizeReceipt({
      ok: true, type, stages: { check: { receipt: { composition: { metrics: signals, routeReview } } } },
    }, { candidateBytes: Buffer.from(JSON.stringify(candidate)), frozen }).visualReviewRecommendation;
    const editable = review(pinned, metrics);
    assert.match(editable.repair, fields);
    assert.match(editable.repair, /relationship.*member.*source/i);
    assert.match(editable.repair, /rerun finalize/i);
    const frozen = review(pinned, metrics, true);
    assert.deepEqual(frozen.affectedRoutes, editable.affectedRoutes);
    assert.match(frozen.repair, /unchanged/);
    assert.doesNotMatch(frozen.repair, fields);
    assert.doesNotMatch(review(free, metrics).repair, fields);
    if (type === 'class') assert.doesNotMatch(review({ types: [{ pos: [0, 0] }] }, metrics).repair, fields);
    assert.match(review(pinned, { routesOverSuggestedStretch: 1 }).repair, fields);
    assert.equal(review(pinned, {}), undefined);
  }
});

test('finalize reports unattributed Waterfall time without editing or failing a valid trace', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'candidate.json');
  const output = path.join(directory, 'diagram.html');
  const source = JSON.stringify({
    schema_version: 1, diagram_type: 'waterfall', meta: { title: 'Read records', evidence: 'illustrative' },
    spans: [
      { id: 'request', name: 'Read records', start: 0, end: 96 },
      { id: 'close', name: 'Close', parent: 'request', start: 86, duration: 10 },
      { id: 'read', name: 'Read', parent: 'request', start: 0, end: 40 },
      { id: 'format', name: 'Format', parent: 'request', start: 40, duration: 12 },
    ],
  });
  fs.writeFileSync(input, source);
  const deliver = passingDelivery({ input, output, source, type: 'waterfall' });
  const bound = { output, artifact: deliver.artifact, deliveryReceiptId: deliver.receiptId };
  const stages = { deliver, check: passingCheck(bound), 'browser-check': passingBrowserCheck(bound) };
  for (const frozen of [false, true]) {
    const { exitCode, summary } = await runFinalize({
      cliPath: '/fake/archify.mjs', type: 'waterfall', input, output, updateNotice: false,
      env: { ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
      candidateSha256: frozen ? deliver.specification.sha256 : undefined,
      runCommand: ({ stage }) => result(stages[stage]),
    });
    assert.equal(exitCode, 0);
    assert.equal(summary.status, 'pass');
    assert.deepEqual(summary.diagnostics, []);
    assert.equal(summary.visualReview, 'not-requested');
    assert.equal(fs.readFileSync(input, 'utf8'), source);
    assert.deepEqual(JSON.parse(fs.readFileSync(summary.evidence.summaryReceipt)), summary);
    const review = summary.timingReviewRecommendation;
    assert.deepEqual(review.evidence, {
      parentId: 'request', parentLabel: 'Read records', start: 52, end: 86,
      duration: 34, parentDuration: 96, unit: 'ms', share: 34 / 96,
    });
    assert.match(review.reason, /35\.42%/);
    assert.match(review.repair, /instrumentation.*unattributed time/i);
    assert.match(review.repair, /preserve measured spans/i);
    if (frozen) assert.match(review.repair, /unchanged/);
  }
});

test('Waterfall review uses the largest internal gap in merged, clipped direct children and includes exactly 25%', () => {
  const review = (children, parent = { start: 10, duration: 100 }) => {
    const spans = [
      { id: 'root', name: 'Batch', ...parent },
      ...children.map((child, i) => ({ id: 'c' + i, parent: 'root', ...child })),
    ];
    const candidateBytes = Buffer.from(JSON.stringify({ meta: { unit: 'us', evidence: 'measured' }, spans }));
    return compactFinalizeReceipt({ ok: true, type: 'waterfall' }, { candidateBytes }).timingReviewRecommendation;
  };
  const gap = review([
    { start: 0, end: 20 }, { start: 30, end: 50 }, { start: 75, end: 120 },
    { start: 50, end: 75, parent: 'c1' },
  ]);
  assert.deepEqual(gap.evidence, {
    parentId: 'root', parentLabel: 'Batch', start: 50, end: 75,
    duration: 25, parentDuration: 100, unit: 'us', share: 0.25,
  });
  assert.equal(review([
    { start: 0, end: 20 }, { start: 70, end: 100 }, { start: 20, status: 'incomplete' },
  ], { start: 0, end: 100 }), undefined, 'an incomplete child covering the gap suppresses unattributed time');
  const trimmedByIncomplete = review([
    { start: 0, end: 20 }, { start: 70, end: 100 }, { start: 50, status: 'incomplete' },
  ], { start: 0, end: 100 });
  assert.deepEqual(trimmedByIncomplete.evidence, {
    parentId: 'root', parentLabel: 'Batch', start: 20, end: 50,
    duration: 30, parentDuration: 100, unit: 'us', share: 0.3,
  });
  const instant = review([
    { start: 10, end: 10 }, { start: 75, end: 100 },
  ], { start: 0, end: 100 });
  assert.deepEqual(instant.evidence, {
    parentId: 'root', parentLabel: 'Batch', start: 10, end: 75,
    duration: 65, parentDuration: 100, unit: 'us', share: 0.65,
  });
  const largest = review([{ start: 10, end: 20 }, { start: 45, end: 50 }, { start: 80, end: 100 }]);
  assert.equal(largest.evidence.duration, 30, 'a later gap can be larger than the first qualifying gap');
  const nested = review([
    { start: 20, end: 60 }, { parent: 'c0', start: 20, end: 30 }, { parent: 'c0', start: 40, end: 60 },
  ]);
  assert.equal(nested.evidence.parentId, 'c0', 'a quarter of a nested span can be less than a quarter of the trace');
  assert.equal(nested.evidence.share, 0.25);
  const fractional = review([{ start: 5, end: 5.2 }, { start: 5.3, end: 5.4 }], { start: 5, end: 5.4 });
  assert.match(fractional.reason, /0\.1 us.*25(?:\.00)?%/);
  const shiftedQuarter = review([{ start: 5000, end: 5000.1 }, { start: 5000.2, end: 5000.4 }], { start: 5000, end: 5000.4 });
  assert.equal(shiftedQuarter.evidence.start, 5000.1);
  assert.equal(shiftedQuarter.evidence.end, 5000.2);
  assert.equal(review([{ start: 5000, end: 5000.1001 }, { start: 5000.2, end: 5000.4 }],
    { start: 5000, end: 5000.4 }), undefined, 'sub-quarter gap at 5000 ms offset stays excluded');
  const offset = 1e16;
  assert.equal(review([{ start: offset, end: offset + 2 }, { start: offset + 4, end: offset + 10 }],
    { start: offset, duration: 10 }), undefined, 'a large offset cannot turn a 20% gap into a quarter');
  assert.equal(review([{ start: 10, end: 40 }, { start: 64.99, end: 110 }]), undefined);
  assert.equal(review([{ start: 10, end: 80 }, { start: 15, end: 20 }, { start: 75, end: 110 }]), undefined);
  assert.equal(review([{ start: 0, end: 5 }, { start: 45, end: 55 }, { start: 120, end: 130 }]), undefined);
  assert.equal(review([{ start: 10, end: 20 }, { start: 80, end: 90 }], { start: 0, status: 'incomplete' }), undefined);
  assert.equal(review([
    { start: 10, end: 28.25 }, { start: 28.25, end: 42.5 },
    { start: 42.5, end: 76.75 }, { start: 76.75, end: 110 },
  ]), undefined);
});

test('compact leading-space advice preserves successful gates and optional visual review', () => {
  const leadingSpace = { occupiedTop: 181, emptyTopPx: 181, canvasHeight: 576,
    emptyTopRatio: 181 / 576, reviewSuggested: true };
  const receipt = { ok: true, status: 'pass', diagnostics: [], stages: {
    check: { status: 'pass', receipt: { composition: { leadingSpace } } },
  } };
  const compact = compactFinalizeReceipt(receipt);
  assert.equal(compact.status, 'pass');
  assert.equal(compact.gates.check, 'pass');
  assert.deepEqual(compact.diagnostics, []);
  assert.equal(compact.visualReview, 'not-requested');
  assert.equal(compact.layoutReviewRecommendation.action, 'inspect-leading-space');
  assert.deepEqual(compact.layoutReviewRecommendation.evidence, leadingSpace);
  assert.match(compact.layoutReviewRecommendation.repair, /user-fixed geometry/);
  assert.match(compact.layoutReviewRecommendation.repair, /No screenshot is required/);
  const frozen = compactFinalizeReceipt(receipt, { frozen: true }).layoutReviewRecommendation;
  assert.deepEqual(frozen.evidence, leadingSpace);
  assert.match(frozen.repair, /unchanged/);
  leadingSpace.reviewSuggested = false;
  assert.equal('layoutReviewRecommendation' in compactFinalizeReceipt(receipt), false);
  leadingSpace.reviewSuggested = true;
  assert.equal('layoutReviewRecommendation' in compactFinalizeReceipt({ ...receipt, ok: false, status: 'fail' }), false);
});

test('compact success bounds review context and preserves relationship identity', () => {
  const crossings = Array.from({ length: 10 }, (_, index) => ({ left: { id: `edge-${index}` }, right: { id: 'hub' }, point: [index, 50] }));
  const detours = [{ relationship: { id: 'return', from: 'worker', to: 'api' }, bends: 4, stretch: 1.5,
    directCorridorBlockers: [{ id: 'store', label: 'Shared store', box: [100, 40, 80, 50] }],
  }];
  const receipt = { ok: true, type: 'architecture', stages: { check: { receipt: { composition: {
    metrics: { resolvedCrossovers: 10, routesOverSuggestedBends: 1 }, routeReview: { crossings, detours },
  } } } } };
  const compact = compactFinalizeReceipt(receipt);
  assert.deepEqual(compact.visualReviewRecommendation.affectedRoutes, {
    crossings: crossings.slice(0, 8), detours, truncated: true,
  });
  assert.equal(crossings.length, 10, 'compaction does not truncate the full evidence');
  assert.equal(compact.visualReview, 'not-requested');
  assert.match(compact.visualReviewRecommendation.repair, /architecture-layout-repair\.md/);
  const frozen = compactFinalizeReceipt(receipt, { frozen: true }).visualReviewRecommendation;
  assert.deepEqual(frozen.affectedRoutes, compact.visualReviewRecommendation.affectedRoutes);
  assert.equal(frozen.hints, undefined, 'a frozen handoff keeps evidence without node-move hints');
  assert.match(frozen.repair, /unchanged/);
});

test('compact success turns route evidence into node-move hints that keep relationships', () => {
  const routeReview = {
    crossings: [
      { left: { from: 'desktop', to: 'http' }, right: { from: 'tunnel', to: 'http' }, sharedNode: 'http' },
      { left: { from: 'teamcli', to: 'http' }, right: { from: 'runtime', to: 'sqlite' } },
    ],
    crowdedSides: [{ node: 'app', side: 'right', relationships: 4, sidePx: 70, neededPx: 74 }],
    detours: [
      { relationship: { from: 'registry', to: 'shim' }, bends: 3 },
      { relationship: { from: 'worker', to: 'api' }, bends: 4, directCorridorBlockers: [{ id: 'store' }] },
    ],
  };
  const { hints } = compactFinalizeReceipt({ ok: true, stages: { check: { receipt: { composition: {
    metrics: { resolvedCrossovers: 2, routesOverSuggestedBends: 2 }, routeReview,
  } } } } }).visualReviewRecommendation;
  assert.equal(hints.length, 4, 'a detour with named corridor blockers keeps its existing repair path');
  assert.match(hints[0], /app has 4 relationships facing its right side, which fits 3 ports: make that side at least 74px/);
  assert.match(hints[1], /move node desktop or tunnel so the two reach http from different sides/);
  assert.match(hints[2], /teamcli → http crosses runtime → sqlite/);
  assert.match(hints[3], /move node registry or shim/);
  assert.ok(hints.every((hint) => !/endpoint/.test(hint)), 'hints move nodes, never re-attach relationships');
  assert.equal('hints' in compactFinalizeReceipt({ ok: true, stages: { check: { receipt: { composition: {
    metrics: { resolvedCrossovers: 1 }, routeReview: { crossings: [], detours: [] },
  } } } } }).visualReviewRecommendation, false);
});

test('compact success identifies both directions of a crossing between the same nodes', () => {
  const crossing = {
    left: { id: 'pty-input', from: 'runtime', to: 'orchestrator' },
    right: { id: 'team-send', from: 'orchestrator', to: 'runtime' },
    sharedNode: 'runtime',
  };
  const { hints } = compactFinalizeReceipt({ ok: true, type: 'architecture', stages: { check: { receipt: { composition: {
    metrics: { resolvedCrossovers: 1 }, routeReview: { crossings: [crossing], detours: [] },
  } } } } }).visualReviewRecommendation;
  assert.equal(hints.length, 1);
  assert.match(hints[0], /runtime → orchestrator and orchestrator → runtime cross next to runtime/);
  assert.match(hints[0], /trace both routes near runtime/);
  assert.doesNotMatch(hints[0], /move node/);
});

test('compact failure receipts retain diverse actionable subjects without embedding full stage evidence', () => {
  const diagnostics = Array.from({ length: 20 }, (_, index) => ({
    code: 'composition/proper-crossing',
    severity: 'error',
    message: `Connection edge-${index} crosses another route.`,
    subject: { id: `edge-${index}`, collection: 'connections', index },
    evidence: { crossing: { x: index * 10, y: index * 20 } },
    supportedFixes: [`move edge-${index} without changing its endpoints`],
  }));
  const receipt = {
    ok: false,
    status: 'fail',
    failedStage: 'validate',
    type: 'architecture',
    quality: 'showcase',
    specification: { path: '/tmp/spec.json', sha256: 'spec' },
    artifact: { path: '/tmp/artifact.html' },
    stages: { validate: { status: 'fail', receipt: { diagnostics, renderedHtml: 'x'.repeat(100000) } } },
    diagnostics,
    evidence: {
      receipt: '/tmp/artifact.finalize.json',
      summaryReceipt: '/tmp/artifact.finalize-summary.json',
    },
  };

  const compact = compactFinalizeReceipt(receipt);
  assert.equal(compact.diagnostics.length, 8);
  assert.equal(new Set(compact.diagnostics.map(({ subject }) => subject.id)).size, 8);
  assert.deepEqual(compact.diagnosticSummary, { total: 20, shown: 8, truncated: true, omittedByCode: { 'composition/proper-crossing': 12 } });
  assert.equal(compact.nextAction.action, 'edit-in-place');
  assert.match(compact.nextAction.constraint, /Preserve all semantics and user-fixed geometry/);
  assert.match(compact.nextAction.constraint, /local repair or connected-scene reflow/);
  assert.equal('stages' in compact, false);
  assert.ok(JSON.stringify(compact).length < JSON.stringify(receipt).length / 4);
});

test('compact failure summaries count omitted entries by code with repeated subjects', () => {
  const codes = ['composition/proper-crossing', 'layout/constraint', '__proto__'];
  const diagnostics = Array.from({ length: 14 }, (_, index) => ({
    code: codes[index % codes.length],
    message: `Failure ${index}`,
    subject: { id: `edge-${Math.floor(index / 3)}` },
  }));
  const receipt = { ok: false, status: 'fail', diagnostics };
  const originalDiagnostics = structuredClone(diagnostics);
  const compact = compactFinalizeReceipt(receipt);
  assert.deepEqual(compact.diagnostics.map(({ message }) => message),
    [0, 1, 2, 3, 6, 9, 12, 4].map(index => `Failure ${index}`));
  const omitted = diagnostics.filter(entry => !compact.diagnostics.some(shown => shown.message === entry.message));
  assert.equal(omitted.length, compact.diagnosticSummary.total - compact.diagnosticSummary.shown);
  assert.deepEqual(compact.diagnosticSummary.omittedByCode, { 'layout/constraint': 3, ['__proto__']: 3 });
  assert.deepEqual(Object.entries(compact.diagnosticSummary.omittedByCode), [
    ['layout/constraint', omitted.filter(({ code }) => code === 'layout/constraint').length],
    ['__proto__', omitted.filter(({ code }) => code === '__proto__').length],
  ]);
  assert.equal(Object.values(compact.diagnosticSummary.omittedByCode).reduce((sum, count) => sum + count, 0), omitted.length);
  assert.deepEqual(receipt.diagnostics, originalDiagnostics);
  for (const entries of [[], diagnostics.slice(0, 8)]) {
    const summary = compactFinalizeReceipt({ ...receipt, diagnostics: entries }).diagnosticSummary;
    assert.equal('omittedByCode' in summary, false);
  }
});

test('compact finalize moves a repair owner ahead of duplicate diagnostics and rebases sibling references', () => {
  const subject = { path: '/components/0/size' };
  const ordinary = { code: 'layout/size', message: 'Ordinary diagnostic', subject };
  const owner = { ...ordinary, message: 'Repair owner', evidence: { verifiedRepair: { kind: 'optional-component-size' } } };
  const sibling = {
    code: 'layout/label', message: 'Sibling', subject,
    evidence: { verifiedRepairIndex: 1 },
    supportedFixes: ['If the size can change, apply the verifiedRepair bundle in diagnostics[1] together.'],
  };
  const diagnostics = [ordinary, owner, sibling];
  const original = structuredClone(diagnostics);
  const summary = compactFinalizeReceipt({ ok: false, diagnostics });
  assert.deepEqual(summary.diagnostics.map(({ message }) => message), ['Repair owner', 'Sibling', 'Ordinary diagnostic']);
  assert.equal(summary.diagnostics[1].evidence.verifiedRepairIndex, 0);
  assert.equal(summary.diagnostics[1].supportedFixes[0], sibling.supportedFixes[0].replace('[1]', '[0]'));
  assert.deepEqual(diagnostics, original);
});

test('compact finalize retains owners referenced by index and path when the summary is full', () => {
  const diagnostics = Array.from({ length: 10 }, (_, index) => ({
    code: `layout/check-${index}`, message: `Failure ${index}`, subject: { path: `/checks/${index}` },
  }));
  const indexFix = 'If approved, apply the verifiedRepair bundle on diagnostics[8] together.';
  const pathFix = 'If approved, apply the verifiedRepair bundle on /checks/9 together.';
  diagnostics[0].evidence = { verifiedRepairIndex: 8 };
  diagnostics[0].supportedFixes = [indexFix];
  diagnostics[1].evidence = { verifiedRepairAt: '/checks/9' };
  diagnostics[1].supportedFixes = [pathFix];
  for (const index of [8, 9]) diagnostics[index].evidence = { verifiedRepair: { kind: 'optional-viewbox-removal' } };
  const summary = compactFinalizeReceipt({ ok: false, diagnostics });
  const [byIndex, byPath] = summary.diagnostics;
  const index = byIndex.evidence.verifiedRepairIndex;
  assert.equal(summary.diagnostics[index].code, 'layout/check-8');
  assert.equal(summary.diagnostics[index].evidence.verifiedRepair.kind, 'optional-viewbox-removal');
  assert.deepEqual(byIndex.supportedFixes, [indexFix.replace('[8]', `[${index}]`)]);
  assert.ok(summary.diagnostics.some(({ subject, evidence }) => subject.path === byPath.evidence.verifiedRepairAt && evidence?.verifiedRepair));
  assert.deepEqual(byPath.supportedFixes, [pathFix]);
  assert.deepEqual(summary.diagnosticSummary, {
    total: 10, shown: 8, truncated: true, omittedByCode: { 'layout/check-6': 1, 'layout/check-7': 1 },
  });
});

test('compact finalize keeps the last requesting diagnostic when making room for its repair owner', () => {
  const diagnostics = Array.from({ length: 9 }, (_, index) => ({
    code: `layout/check-${index}`, message: `Failure ${index}`, subject: { path: `/checks/${index}` },
  }));
  diagnostics[8].evidence = { verifiedRepair: { kind: 'optional-component-size' } };
  for (const reference of [{ verifiedRepairIndex: 8 }, { verifiedRepairAt: '/checks/8' }]) {
    diagnostics[7].evidence = reference;
    const { diagnostics: shown } = compactFinalizeReceipt({ ok: false, diagnostics });
    assert.equal(shown.length, 8);
    const requester = shown.find(entry => entry.code === 'layout/check-7');
    assert.ok(requester);
    const owner = 'verifiedRepairIndex' in reference
      ? shown[requester.evidence.verifiedRepairIndex]
      : shown.find(entry => entry.subject.path === requester.evidence.verifiedRepairAt);
    assert.deepEqual(owner.evidence, diagnostics[8].evidence);
  }
});

test('compact finalize removes dangling bundle instructions and preserves independent advice', () => {
  const { diagnostics } = compactFinalizeReceipt({ ok: false, diagnostics: [{
    code: 'layout/label', message: 'Sibling', evidence: { verifiedRepairIndex: 1, verifiedRepairAt: '/meta/viewBox', width: 720 },
    supportedFixes: [
      'If the canvas can change, apply the verifiedRepair bundle in diagnostics[1] together.',
      'If the canvas can change, apply the verifiedRepair bundle on /meta/viewBox together.',
      'Move the label into the canvas.',
    ],
  }] });
  assert.deepEqual(diagnostics[0].evidence, { width: 720 });
  assert.deepEqual(diagnostics[0].supportedFixes, ['Move the label into the canvas.']);
});

test('merged viewport-overflow diagnostics preserve each subject, evidence, and detection source', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  fs.writeFileSync(input, '{}');
  const diagnostics = [
    {
      code: 'viewer/viewport-overflow',
      severity: 'error',
      message: 'meta.title overflows the 2048px viewport by 193px.',
      subject: { diagramType: 'architecture', path: '/meta/title', viewport: '2048x1200' },
      evidence: { scrollWidth: 2241, scrollHeight: 1200, overflowX: true, overflowY: false, overflowDisposition: 'clipped' },
      supportedFixes: ['shorten meta.title'],
    },
    {
      code: 'viewer/viewport-overflow',
      severity: 'error',
      message: 'meta.subtitle overflows the 2048px viewport by 91px.',
      subject: { diagramType: 'architecture', path: '/meta/subtitle', viewport: '2048x1200' },
      evidence: { scrollWidth: 2139, scrollHeight: 1200, overflowX: true, overflowY: false, overflowDisposition: 'clipped' },
      supportedFixes: ['shorten meta.subtitle'],
    },
    {
      code: 'viewer/viewport-overflow',
      severity: 'error',
      message: 'meta.title (~4090px estimated) exceeds the widest 2048px viewport — it will overflow before render.',
      subject: { diagramType: 'architecture', path: '/meta/title' },
      evidence: { estimatedTextWidthPx: 4090, widestViewportPx: 2048, prediction: 'text-width estimate' },
      supportedFixes: ['shorten meta.title'],
    },
    {
      code: 'layout/constraint',
      severity: 'error',
      message: 'Two distinct subjects share this identical message.',
      subject: { diagramType: 'architecture', path: '/nodes/0/label' },
      evidence: { node: 0 },
      supportedFixes: [],
    },
    {
      code: 'layout/constraint',
      severity: 'error',
      message: 'Two distinct subjects share this identical message.',
      subject: { diagramType: 'architecture', path: '/nodes/1/label' },
      evidence: { node: 1 },
      supportedFixes: [],
    },
  ];

  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output,
    runCommand: () => result({ ok: false, command: 'deliver', diagnostics }, 1),
  });

  assert.equal(finalized.exitCode, 1);
  const [merged, ...rest] = finalized.receipt.diagnostics;
  assert.equal(merged.code, 'viewer/viewport-overflow');
  assert.equal(merged.subject.path, undefined, 'the merged entry must not keep only the first subject');
  assert.equal(merged.evidence.overflows.length, 3);
  assert.deepEqual(
    merged.evidence.overflows.map((entry) => [entry.subject.path, entry.detection]),
    [
      ['/meta/title', 'browser-measurement'],
      ['/meta/subtitle', 'browser-measurement'],
      ['/meta/title', 'validate-prediction'],
    ],
  );
  assert.equal(merged.evidence.overflows[0].evidence.scrollWidth, 2241);
  assert.equal(merged.evidence.overflows[1].evidence.scrollWidth, 2139);
  assert.equal(merged.evidence.overflows[2].evidence.estimatedTextWidthPx, 4090);
  // Identical messages with different subjects are not duplicates.
  assert.deepEqual(rest.map((entry) => entry.subject.path), ['/nodes/0/label', '/nodes/1/label']);
});

test('finalize refuses a receipt path that aliases a gate sidecar', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const visualReceipt = path.join(directory, 'diagram.browser-check.json');
  fs.writeFileSync(input, '{}');
  fs.writeFileSync(visualReceipt, 'preserve me');
  let invoked = false;

  await assert.rejects(() => runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output,
    receiptPath: visualReceipt,
    runCommand: () => { invoked = true; return result({ ok: true }); },
  }), /gate sidecars/);
  assert.equal(invoked, false);
  assert.equal(fs.readFileSync(visualReceipt, 'utf8'), 'preserve me');
});

test('finalize binds a passing validate receipt to the unchanged candidate', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const source = '{"meta":{"quality_profile":"showcase"}}';
  fs.writeFileSync(input, source);
  const candidateSha256 = createHash('sha256').update(source).digest('hex');
  const calls = [];
  const pass = await runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output,
    candidateSha256,
    runCommand: ({ stage }) => {
      calls.push(stage);
      const delivery = passingDelivery({ input, output, source, artifact: '<!doctype html>' });
      if (stage === 'deliver') return result(delivery);
      if (stage === 'check') return result(passingCheck({
        output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId,
      }));
      return result(passingBrowserCheck({
        output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir: directory,
      }));
    },
  });
  assert.equal(pass.exitCode, 0);
  assert.deepEqual(calls, ['deliver', 'check', 'browser-check']);

  fs.writeFileSync(input, `${source}\n`);
  await assert.rejects(() => runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output: path.join(directory, 'changed.html'),
    candidateSha256,
    runCommand: () => { throw new Error('must not run'); },
  }), error => {
    assert.equal(error.finalizeCode, 'finalize/candidate-changed');
    assert.equal(error.finalizeEvidence.expectedSha256, candidateSha256);
    return true;
  });
});

test('finalize fails closed when a stage exits zero without a valid passing receipt', async t => {
  const invalidOutputs = [
    '',
    'not json',
    '{}',
    '"success"',
    '{"ok":true,"status":"fail","command":"validate","checks":[]}',
  ];

  for (const [index, stdout] of invalidOutputs.entries()) {
    const directory = workspace(t);
    const input = path.join(directory, `diagram-${index}.json`);
    const output = path.join(directory, `diagram-${index}.html`);
    fs.writeFileSync(input, '{}');
    const calls = [];
    const finalized = await runFinalize({
      cliPath: '/fake/archify.mjs',
      type: 'architecture',
      input,
      output,
      runCommand: ({ stage }) => {
        calls.push(stage);
        return { status: 0, signal: null, stdout, stderr: '' };
      },
    });
    assert.equal(finalized.exitCode, 1, `invalid receipt ${index} must fail`);
    assert.deepEqual(calls, ['deliver']);
    assert.equal(finalized.receipt.failedStage, 'deliver');
    assert.equal(finalized.summary.diagnostics[0].code, 'finalize/invalid-stage-receipt');
  }
});

test('showcase delivery warnings name the checker issue without advancing to later gates', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const source = '{"meta":{"quality_profile":"showcase"}}';
  fs.writeFileSync(input, source);
  const calls = [];
  const issue = {
    severity: 'warning', code: 'composition/viewport-height',
    viewBoxHeight: 700, overflowPx: 193,
    detail: '[composition/viewport-height] Preserve every node and compact vertical spacing to fit the Reader.',
  };
  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs', type: 'architecture', input, output,
    runCommand: ({ stage }) => {
      calls.push(stage);
      const delivery = passingDelivery({ input, output, source });
      delivery.validation.warnings = 1;
      delivery.validation.compositionIssues = [issue];
      return result(delivery);
    },
  });

  assert.equal(finalized.exitCode, 1);
  assert.deepEqual(calls, ['deliver']);
  assert.equal(finalized.receipt.failedStage, 'deliver');
  assert.equal(finalized.summary.gates.deliver, 'fail');
  assert.equal(finalized.summary.gates.check, 'not-run');
  assert.equal(finalized.summary.diagnostics[0].code, issue.code);
  assert.equal(finalized.summary.diagnostics[0].evidence.overflowPx, 193);
  assert.match(finalized.summary.diagnostics[0].supportedFixes[0], /compact vertical spacing/);
  assert.equal(finalized.summary.diagnostics[0].evidence.reportedSeverity, 'warning');
  assert.equal(JSON.parse(fs.readFileSync(finalized.summary.evidence.receipt)).diagnostics[0].code, issue.code);
});

test('showcase warning diagnostic never masks a mismatched delivery artifact', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const source = '{}';
  fs.writeFileSync(input, source);
  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs', type: 'architecture', input, output,
    runCommand: () => {
      const delivery = passingDelivery({ input, output, source });
      delivery.validation.warnings = 1;
      delivery.validation.compositionIssues = [{
        severity: 'warning', code: 'composition/viewport-height', detail: 'Reduce height.',
      }];
      delivery.artifact = artifactIdentity('another artifact');
      return result(delivery);
    },
  });
  assert.equal(finalized.exitCode, 1);
  assert.equal(finalized.summary.diagnostics[0].code, 'finalize/artifact-binding-mismatch');
});

test('showcase warning count without matching issue details still fails with a quality diagnostic', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const source = '{}';
  fs.writeFileSync(input, source);
  const calls = [];
  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs', type: 'workflow', input, output,
    runCommand: ({ stage }) => {
      calls.push(stage);
      const delivery = passingDelivery({ input, output, source, type: 'workflow' });
      delivery.validation.warnings = 1;
      delivery.validation.compositionIssues = [{ severity: 'warning', code: 'composition/viewport-height' }];
      return result(delivery);
    },
  });
  assert.equal(finalized.exitCode, 1);
  assert.deepEqual(calls, ['deliver']);
  assert.equal(finalized.summary.diagnostics[0].code, 'finalize/showcase-warnings');
  assert.equal(finalized.summary.diagnostics[0].evidence.warnings, 1);
});

test('public deliver and finalize CLI propagate a real workflow viewport warning', t => {
  const directory = workspace(t);
  const input = path.join(directory, 'warning.workflow.json');
  const output = path.join(directory, 'warning.html');
  const cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url));
  fs.writeFileSync(input, `${JSON.stringify({
    schema_version: 1,
    diagram_type: 'workflow',
    meta: {
      title: 'Viewport warning fixture', output: 'warning.html',
      quality_profile: 'showcase', viewBox: [1080, 780], legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'work', label: 'Work' }],
    nodes: [
      { id: 'start', lane: 'work', col: 0, type: 'frontend', label: 'Start' },
      { id: 'finish', lane: 'work', col: 2, type: 'backend', label: 'Finish' },
    ],
    edges: [{ id: 'flow', from: 'start', to: 'finish' }],
  }, null, 2)}\n`);
  const run = (command) => spawnSync(process.execPath, [
    cli, command, 'workflow', input, ...(command === 'validate' ? [] : [output]),
    '--quality', 'showcase', '--json',
  ], { encoding: 'utf8', timeout: 30000 });

  const validated = run('validate');
  assert.equal(validated.status, 0, validated.stderr || validated.stdout);
  const validation = JSON.parse(validated.stdout);
  assert.equal(validation.checks.length, 9);
  assert.equal(validation.checks.every((check) => check.ok), true);
  assert.deepEqual(validation.composition.summary, { errors: 0, warnings: 1 });

  const delivered = run('deliver');
  assert.equal(delivered.status, 0, delivered.stderr || delivered.stdout);
  const delivery = JSON.parse(delivered.stdout);
  assert.equal(delivery.validation.checksPassed, 9);
  assert.equal(delivery.validation.errors, 0);
  assert.equal(delivery.validation.warnings, 1);
  assert.equal(delivery.validation.compositionIssues.length, 1);
  assert.equal(delivery.validation.compositionIssues[0].code, 'composition/viewport-height');

  const finalized = run('finalize');
  assert.equal(finalized.status, 1, finalized.stderr || finalized.stdout);
  const summary = JSON.parse(finalized.stdout);
  assert.equal(summary.failedStage, 'deliver');
  assert.equal(summary.gates.check, 'not-run');
  assert.equal(summary.diagnostics[0].code, 'composition/viewport-height');
  assert.equal(summary.diagnostics[0].evidence.overflowPx, validation.composition.issues[0].overflowPx);
  assert.match(summary.diagnostics[0].supportedFixes[0], /meta\.viewBox height/);
  assert.equal(JSON.parse(fs.readFileSync(summary.evidence.receipt)).diagnostics[0].code, 'composition/viewport-height');
});

test('finalize rejects an interleaved delivery whose check proves another artifact and receipt', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'a.json');
  const replacement = path.join(directory, 'b.json');
  const output = path.join(directory, 'diagram.html');
  const source = '{"meta":{"title":"A"}}';
  const replacementSource = '{"meta":{"title":"B"}}';
  fs.writeFileSync(input, source);
  fs.writeFileSync(replacement, replacementSource);
  const calls = [];

  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output,
    runCommand: ({ stage }) => {
      calls.push(stage);
      if (stage === 'deliver') return result(passingDelivery({
        input, output, source, artifact: '<!doctype html><title>A</title>', receiptId: '11111111-1111-4111-8111-111111111111',
      }));
      const deliveredB = passingDelivery({
        input: replacement,
        output,
        source: replacementSource,
        artifact: '<!doctype html><title>B</title>',
        receiptId: '22222222-2222-4222-8222-222222222222',
      });
      return result(passingCheck({
        output,
        artifact: deliveredB.artifact,
        deliveryReceiptId: deliveredB.receiptId,
      }));
    },
  });

  assert.equal(finalized.exitCode, 1);
  assert.deepEqual(calls, ['deliver', 'check']);
  assert.equal(finalized.receipt.failedStage, 'check');
  assert.equal(finalized.summary.diagnostics[0].code, 'finalize/artifact-binding-mismatch');
  assert.equal(finalized.summary.diagnostics[0].evidence.expectedDeliveryReceiptId, '11111111-1111-4111-8111-111111111111');
  assert.equal(finalized.summary.diagnostics[0].evidence.actualDeliveryReceiptId, '22222222-2222-4222-8222-222222222222');
});

test('finalize verifies the artifact and delivery sidecar after browser evidence completes', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const source = '{"meta":{"title":"stable"}}';
  fs.writeFileSync(input, source);
  let delivery;

  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output,
    runCommand: ({ stage }) => {
      if (stage === 'deliver') {
        delivery = passingDelivery({ input, output, source });
        return result(delivery);
      }
      if (stage === 'check') return result(passingCheck({
        output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId,
      }));
      const browser = passingBrowserCheck({
        output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir: directory,
      });
      fs.unlinkSync(output);
      return result(browser);
    },
  });

  assert.equal(finalized.exitCode, 1);
  assert.equal(finalized.receipt.failedStage, 'finalize');
  assert.equal(finalized.summary.diagnostics[0].code, 'finalize/final-artifact-mismatch');
  assert.deepEqual(finalized.receipt.artifact, { path: output });
});

test('a successful finalize receipt keeps the delivery identity after its final verification snapshot', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const source = '{"meta":{"title":"stable"}}';
  fs.writeFileSync(input, source);
  let delivery;
  let originalRead;
  let mutated = false;

  try {
    const finalized = await runFinalize({
      cliPath: '/fake/archify.mjs',
      type: 'architecture',
      input,
      output,
      runCommand: ({ stage }) => {
        if (stage === 'deliver') {
          delivery = passingDelivery({ input, output, source, artifact: '<!doctype html><title>A</title>' });
          return result(delivery);
        }
        if (stage === 'check') return result(passingCheck({
          output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId,
        }));
        const browser = passingBrowserCheck({
          output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir: directory,
        });
        originalRead = fs.readFileSync;
        fs.readFileSync = function interceptedRead(file, ...args) {
          const contents = originalRead.call(this, file, ...args);
          if (!mutated && path.resolve(file) === output) {
            mutated = true;
            fs.writeFileSync(output, '<!doctype html><title>B</title>');
          }
          return contents;
        };
        return result(browser);
      },
    });

    assert.equal(mutated, true);
    assert.equal(finalized.exitCode, 0);
    assert.equal(finalized.receipt.ok, true);
    assert.deepEqual(finalized.receipt.artifact, { path: output, ...delivery.artifact });
    assert.notDeepEqual(artifactIdentity(fs.readFileSync(output)), delivery.artifact);
  } finally {
    if (originalRead) fs.readFileSync = originalRead;
  }
});

test('finalize rejects a delivery sidecar replaced after the browser receipt', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const replacement = path.join(directory, 'replacement.json');
  const output = path.join(directory, 'diagram.html');
  const source = '{"meta":{"title":"stable"}}';
  const replacementSource = '{"meta":{"title":"replacement"}}';
  fs.writeFileSync(input, source);
  fs.writeFileSync(replacement, replacementSource);
  let delivery;

  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output,
    runCommand: ({ stage }) => {
      if (stage === 'deliver') {
        delivery = passingDelivery({ input, output, source });
        return result(delivery);
      }
      if (stage === 'check') return result(passingCheck({
        output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId,
      }));
      const browser = passingBrowserCheck({
        output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir: directory,
      });
      const replacementDelivery = {
        ...delivery,
        receiptId: '22222222-2222-4222-8222-222222222222',
        input: replacement,
        specification: artifactIdentity(replacementSource),
      };
      writeCurrentDelivery(output, replacementDelivery);
      return result(browser);
    },
  });

  assert.equal(finalized.exitCode, 1);
  assert.equal(finalized.receipt.failedStage, 'finalize');
  assert.equal(finalized.summary.diagnostics[0].code, 'finalize/final-artifact-mismatch');
  assert.equal(finalized.summary.diagnostics[0].evidence.currentDeliveryReceiptId, '22222222-2222-4222-8222-222222222222');
});

test('finalize rejects a delivery type mismatch before checking a different diagram contract', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const source = '{"meta":{"title":"type"}}';
  fs.writeFileSync(input, source);
  const calls = [];

  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output,
    runCommand: ({ stage }) => {
      calls.push(stage);
      return result(passingDelivery({ input, output, source, type: 'workflow' }));
    },
  });

  assert.equal(finalized.exitCode, 1);
  assert.deepEqual(calls, ['deliver']);
  assert.equal(finalized.receipt.failedStage, 'deliver');
  assert.equal(finalized.summary.diagnostics[0].code, 'finalize/delivery-type-mismatch');
  assert.deepEqual(finalized.summary.diagnostics[0].evidence, {
    expectedType: 'architecture', actualType: 'workflow',
  });
});

test('finalize binds the prepared Explainer, input and final sidecar to the delivery', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'page.json');
  const copy = path.join(directory, 'copy.json');
  const output = path.join(directory, 'page.html');
  const source = JSON.stringify({ schema_version: 1, diagram_type: 'explainer', meta: { title: 'Receipt' }, panels: [] });
  for (const file of [input, copy]) fs.writeFileSync(file, source);
  const dependency = { kind: 'diagram-spec', id: 'flow', inline: true, ...artifactIdentity('{}') };
  const preparedExplainer = {
    digest: artifactIdentity(source).sha256,
    dependencies: [{ ...dependency, contentBase64: Buffer.from('{}').toString('base64') }],
  };
  const expected = { preparedSha256: preparedExplainer.digest, dependencies: [dependency] };
  for (const [name, code, failedStage, warn] of [
    ['current'],
    ['delivery input', 'finalize/candidate-changed-during-delivery', 'validate'],
    ['delivery bundle', 'finalize/prepared-evidence-mismatch', 'deliver'],
    ['delivery dependencies', 'finalize/prepared-evidence-mismatch', 'deliver'],
    ['sidecar input', 'finalize/final-artifact-mismatch', 'finalize'],
    ['sidecar specification', 'finalize/final-artifact-mismatch', 'finalize'],
    ['sidecar dependencies', 'finalize/final-artifact-mismatch', 'finalize'],
    ['delivery input', 'finalize/candidate-changed-during-delivery', 'validate', true],
    ['delivery dependencies', 'finalize/prepared-evidence-mismatch', 'deliver', true],
  ]) {
    const label = warn ? `${name} with a Showcase warning` : name;
    const stages = [];
    let delivery;
    let sidecar;
    const finalized = await runFinalize({
      cliPath: '/fake/archify.mjs', type: 'explainer', input, output, preparedExplainer,
      runCommand: ({ stage }) => {
        stages.push(stage);
        if (stage === 'deliver') {
          delivery = passingDelivery({ input, output, source, type: 'explainer' });
          delivery.explainer = structuredClone(expected);
          if (name === 'delivery input') delivery.input = copy;
          if (name === 'delivery bundle') delivery.explainer.preparedSha256 = artifactIdentity('old').sha256;
          if (name === 'delivery dependencies') delivery.explainer.dependencies.push({ id: 'old' });
          if (warn) {
            delivery.validation.warnings = 1;
            delivery.validation.compositionIssues = [{
              severity: 'warning', code: 'composition/viewport-height', detail: 'Reduce height.',
            }];
          }
          return result(delivery);
        }
        sidecar = { ...delivery, status: 'current', explainer: structuredClone(expected) };
        if (name === 'sidecar input') sidecar.input = copy;
        if (name === 'sidecar specification') sidecar.specification = artifactIdentity('other');
        if (name === 'sidecar dependencies') sidecar.explainer.dependencies.push({ id: 'old' });
        fs.writeFileSync(path.join(directory, 'page.delivery.json'), JSON.stringify(sidecar));
        return result(passingCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId }));
      },
    });
    const diagnostic = finalized.receipt.diagnostics[0];
    const failsAtDelivery = name.startsWith('delivery ');
    assert.equal(finalized.exitCode, code ? 1 : 0, label);
    assert.equal(diagnostic?.code, code, label);
    assert.deepEqual(stages, failsAtDelivery ? ['deliver'] : ['deliver', 'check'], label);
    assert.equal(finalized.receipt.failedStage, failedStage, label);
    if (code === 'finalize/final-artifact-mismatch') {
      assert.equal(diagnostic.evidence.expectedInput, input, label);
      assert.equal(diagnostic.evidence.currentInput, sidecar.input, label);
      assert.deepEqual(diagnostic.evidence.expectedSpecification, artifactIdentity(source), label);
      assert.deepEqual(diagnostic.evidence.currentSpecification, sidecar.specification, label);
      assert.equal(diagnostic.evidence.preparedEvidenceMatches, name !== 'sidecar dependencies', label);
    }
  }
});

test('public Explainer finalize binds a relative input through a symlinked directory', t => {
  const directory = fs.realpathSync(workspace(t));
  const drafts = path.join(directory, 'drafts');
  fs.mkdirSync(drafts);
  fs.copyFileSync(new URL('../archify/examples/delivery.explainer.json', import.meta.url), path.join(drafts, 'page.json'));
  fs.symlinkSync(drafts, path.join(directory, 'linked'), 'junction');
  const cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url));
  const finalized = spawnSync(process.execPath, [
    cli, 'finalize', 'explainer', './linked/page.json', 'page.html', '--quality', 'standard', '--json', '--no-update-notice',
  ], { cwd: directory, encoding: 'utf8', timeout: 30000 });
  assert.equal(finalized.status, 0, finalized.stderr || finalized.stdout);
  const summary = JSON.parse(finalized.stdout);
  assert.equal(summary.ok, true);
  const receipt = JSON.parse(fs.readFileSync(summary.evidence.receipt, 'utf8'));
  const sidecar = JSON.parse(fs.readFileSync(path.join(directory, 'page.delivery.json'), 'utf8'));
  assert.equal(receipt.specification.path, path.join(directory, 'linked', 'page.json'));
  assert.equal(sidecar.input, receipt.specification.path);
  assert.deepEqual(sidecar.explainer, receipt.stages.deliver.receipt.explainer);
});

test('finalize rejects a final delivery sidecar whose type no longer matches the requested diagram', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const source = '{"meta":{"title":"type-sidecar"}}';
  fs.writeFileSync(input, source);
  let delivery;

  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output,
    runCommand: ({ stage }) => {
      if (stage === 'deliver') {
        delivery = passingDelivery({ input, output, source });
        return result(delivery);
      }
      if (stage === 'check') return result(passingCheck({
        output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId,
      }));
      writeCurrentDelivery(output, { ...delivery, type: 'workflow' });
      return result(passingBrowserCheck({
        output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir: directory,
      }));
    },
  });

  assert.equal(finalized.exitCode, 1);
  assert.equal(finalized.receipt.failedStage, 'finalize');
  assert.equal(finalized.summary.diagnostics[0].code, 'finalize/final-artifact-mismatch');
  assert.equal(finalized.summary.diagnostics[0].evidence.currentType, 'workflow');
});

test('finalize rejects a showcase delivery whose count does not match the complete artifact checker', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'diagram.json');
  const output = path.join(directory, 'diagram.html');
  const source = '{"meta":{"title":"incomplete"}}';
  fs.writeFileSync(input, source);
  let delivery;

  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs',
    type: 'architecture',
    input,
    output,
    runCommand: ({ stage }) => {
      if (stage === 'deliver') {
        delivery = passingDelivery({ input, output, source });
        delivery.validation.checksPassed = 4;
        delivery.validation.checkCount = 4;
        return result(delivery);
      }
      return result(passingCheck({
        output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, checkCount: 9,
      }));
    },
  });

  assert.equal(finalized.exitCode, 1);
  assert.equal(finalized.receipt.failedStage, 'check');
  assert.equal(finalized.summary.diagnostics[0].code, 'finalize/delivery-validation-mismatch');
  assert.deepEqual(finalized.summary.diagnostics[0].evidence, {
    deliveryCheckCount: 4, checkerCheckCount: 9,
  });
});

test('finalize requires the canonical check and browser artifact paths without inventing fallbacks', async t => {
  const cases = [
    {
      stage: 'check',
      receipt: ({ output, delivery }) => {
        const receipt = passingCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId });
        delete receipt.file;
        return receipt;
      },
    },
    {
      stage: 'browser-check',
      receipt: ({ output, delivery, directory }) => {
        const receipt = passingBrowserCheck({
          output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir: directory,
        });
        delete receipt.artifact.path;
        return receipt;
      },
    },
  ];

  for (const scenario of cases) {
    const directory = workspace(t);
    const input = path.join(directory, 'diagram.json');
    const output = path.join(directory, 'diagram.html');
    const source = '{"meta":{"title":"path"}}';
    fs.writeFileSync(input, source);
    let delivery;
    const finalized = await runFinalize({
      cliPath: '/fake/archify.mjs',
      type: 'architecture',
      input,
      output,
      runCommand: ({ stage }) => {
        if (stage === 'deliver') {
          delivery = passingDelivery({ input, output, source });
          return result(delivery);
        }
        if (stage === 'check') {
          return result(scenario.stage === stage
            ? scenario.receipt({ output, delivery, directory })
            : passingCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId }));
        }
        return result(scenario.receipt({ output, delivery, directory }));
      },
    });

    assert.equal(finalized.exitCode, 1, scenario.stage);
    assert.equal(finalized.receipt.failedStage, scenario.stage);
    assert.equal(finalized.summary.diagnostics[0].code, 'finalize/artifact-binding-mismatch');
  }
});

test('finalize requires complete passing browser evidence coverage', async t => {
  const cases = [
    {
      name: 'missing containment viewport',
      mutate: (receipt) => { receipt.containment.viewports.pop(); },
    },
    {
      name: 'null containment viewport before a valid matching entry',
      mutate: (receipt) => { receipt.containment.viewports = [null, ...receipt.containment.viewports.slice(0, -1)]; },
    },
    {
      name: 'failed readability child',
      mutate: (receipt) => { receipt.readability.viewports[0].readabilityOk = false; },
    },
    {
      name: 'non-light containment viewport',
      mutate: (receipt) => { receipt.containment.viewports[1].theme = 'dark'; },
    },
    {
      name: 'missing viewer chrome viewport',
      mutate: (receipt) => { receipt.viewerChrome.viewports = []; },
    },
    {
      name: 'incomplete theme coverage',
      mutate: (receipt) => { receipt.themeStates.viewports.pop(); },
    },
    {
      name: 'missing intermediate light-theme coverage',
      mutate: (receipt) => {
        receipt.themeStates.viewports = receipt.themeStates.viewports.filter(({ width }) => width !== 1600);
      },
    },
    {
      name: 'mismatched intermediate light theme despite passing parent status',
      mutate: (receipt) => {
        receipt.themeStates.viewports.find(({ width }) => width === 1920).resolvedTheme = 'dark';
      },
    },
  ];

  for (const scenario of cases) {
    const directory = workspace(t);
    const input = path.join(directory, 'diagram.json');
    const output = path.join(directory, 'diagram.html');
    const source = '{"meta":{"title":"browser"}}';
    fs.writeFileSync(input, source);
    let delivery;
    const finalized = await runFinalize({
      cliPath: '/fake/archify.mjs',
      type: 'architecture',
      input,
      output,
      runCommand: ({ stage }) => {
        if (stage === 'deliver') {
          delivery = passingDelivery({ input, output, source });
          return result(delivery);
        }
        if (stage === 'check') return result(passingCheck({
          output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId,
        }));
        const browser = passingBrowserCheck({
          output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir: directory,
        });
        scenario.mutate(browser);
        return result(browser);
      },
    });

    assert.equal(finalized.exitCode, 1, scenario.name);
    assert.equal(finalized.receipt.failedStage, 'browser-check', scenario.name);
    assert.equal(finalized.summary.diagnostics[0].code, 'finalize/invalid-stage-receipt', scenario.name);
  }
});

test('finalize rejects incomplete or mismatched successful protocol receipts', async t => {
  const cases = [
    {
      name: 'standard validation reported for a showcase delivery',
      stage: 'deliver',
      receipt: ({ input, output, source }) => {
        const receipt = passingDelivery({ input, output, source, quality: 'standard' });
        receipt.validation.checksPassed = 4;
        receipt.validation.checkCount = 4;
        return receipt;
      },
    },
    {
      name: 'empty artifact checker receipt',
      stage: 'check',
      receipt: () => ({ ok: true, artifact: {}, checks: [], provenance: 'current' }),
    },
    {
      name: 'artifact checker child failure',
      stage: 'check',
      receipt: ({ output, delivery }) => ({
        ...passingCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId }),
        checks: [{ name: 'artifact', ok: false }],
      }),
    },
    {
      name: 'minimal browser receipt',
      stage: 'browser-check',
      receipt: () => ({ ok: true, command: 'browser-check', status: 'pass' }),
    },
  ];

  for (const scenario of cases) {
    const directory = workspace(t);
    const input = path.join(directory, 'diagram.json');
    const output = path.join(directory, 'diagram.html');
    const source = '{"meta":{"title":"protocol"}}';
    fs.writeFileSync(input, source);
    let delivery;
    const calls = [];
    const finalized = await runFinalize({
      cliPath: '/fake/archify.mjs',
      type: 'architecture',
      input,
      output,
      runCommand: ({ stage }) => {
        calls.push(stage);
        if (stage === 'deliver') {
          delivery = passingDelivery({ input, output, source });
          return result(scenario.stage === stage ? scenario.receipt({ input, output, source, delivery }) : delivery);
        }
        if (stage === 'check') {
          const receipt = scenario.stage === stage
            ? scenario.receipt({ input, output, source, delivery })
            : passingCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId });
          return result(receipt);
        }
        return result(scenario.receipt({ input, output, source, delivery }));
      },
    });

    assert.equal(finalized.exitCode, 1, scenario.name);
    assert.equal(finalized.receipt.failedStage, scenario.stage, scenario.name);
    assert.deepEqual(calls, FINALIZE_STAGES.slice(1, FINALIZE_STAGES.indexOf(scenario.stage) + 1), scenario.name);
    assert.equal(finalized.summary.diagnostics[0].code, 'finalize/invalid-stage-receipt', scenario.name);
  }
});

test('finalize rechecks delivery barriers and the frozen candidate after the browser gate', async t => {
  for (const scenario of ['pending-delivery', 'changed-candidate']) {
    const directory = workspace(t);
    const input = path.join(directory, 'diagram.json');
    const output = path.join(directory, 'diagram.html');
    const source = '{}';
    fs.writeFileSync(input, source);
    let delivery;
    const finalized = await runFinalize({
      cliPath: '/fake/archify.mjs', type: 'architecture', input, output,
      ...(scenario === 'pending-delivery' ? { inspectDelivery: () => ({
        ok: false, status: 'pending', diagnostics: [{
          code: 'delivery/provenance-pending', severity: 'error', message: 'A new delivery is pending.',
        }],
      }) } : {}),
      runCommand: ({ stage }) => {
        if (stage === 'deliver') {
          delivery = passingDelivery({ input, output, source });
          return result(delivery);
        }
        if (stage === 'check') return result(passingCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId }));
        if (scenario === 'changed-candidate') fs.writeFileSync(input, '{"changed":true}');
        return result(passingBrowserCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir: directory }));
      },
    });
    assert.equal(finalized.exitCode, 1, scenario);
    assert.equal(finalized.summary.failedStage, 'finalize');
    assert.equal(finalized.summary.ok, false);
    assert.equal(finalized.summary.diagnostics[0].code, scenario === 'pending-delivery' ? 'delivery/provenance-pending' : 'finalize/candidate-changed');
  }
});

test('default finalize JSON preserves complete verified workflow repairs', t => {
  const directory = workspace(t);
  const input = path.join(directory, 'shared-endpoint.json');
  const output = path.join(directory, 'shared-endpoint.html');
  const receipt = path.join(directory, 'receipt.json');
  const cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url));
  const source = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Shared missing endpoint', output: 'shared-endpoint.html', legend: { mode: 'hidden' } },
    lanes: [{ id: 'main', label: 'M' }],
    nodes: ['a', 'b', 'c'].map((id, col) => ({ id, lane: 'main', col, type: 'backend', label: id.toUpperCase() })),
    edges: [{ id: 'ab', from: 'a', to: 'ghost' }, { id: 'bc', from: 'ghost', to: 'c' }],
    mainPath: ['a', 'ghost', 'c'],
  };
  fs.writeFileSync(input, JSON.stringify(source));
  const finalized = spawnSync(process.execPath, [
    cli, 'finalize', 'workflow', input, output, '--quality', 'standard', '--json', '--receipt', receipt,
  ], { encoding: 'utf8', timeout: 30000 });
  assert.equal(finalized.status, 1, finalized.stderr || finalized.stdout);
  const summary = JSON.parse(finalized.stdout);
  const full = JSON.parse(fs.readFileSync(receipt, 'utf8'));
  const diagnostic = summary.diagnostics.find(entry => entry.code === 'workflow/unknown-edge-endpoint');
  assert.ok(diagnostic);
  assert.deepEqual(diagnostic.supportedFixes,
    full.diagnostics.find(entry => entry.code === diagnostic.code).supportedFixes);
  const candidates = new Map();
  for (const fix of diagnostic.supportedFixes) {
    const match = /^set (\/\S+) to verified node id "([^"]+)"$/.exec(fix);
    assert.ok(match, `Expected an executable verified repoint: ${fix}`);
    const [, pointer, candidate] = match;
    if (!candidates.has(candidate)) candidates.set(candidate, []);
    candidates.get(candidate).push(pointer);
  }
  assert.ok(candidates.size > 0);
  for (const [candidate, pointers] of candidates) {
    assert.deepEqual([...pointers].sort(), ['/edges/0/to', '/edges/1/from', '/mainPath/1']);
    const repaired = structuredClone(source);
    for (const pointer of pointers) {
      const segments = pointer.slice(1).split('/');
      const key = segments.pop();
      const parent = segments.reduce((value, segment) => value[segment], repaired);
      parent[key] = candidate;
    }
    fs.writeFileSync(input, JSON.stringify(repaired));
    const validated = spawnSync(process.execPath, [
      cli, 'validate', 'workflow', input, '--quality', 'standard', '--json',
    ], { encoding: 'utf8', timeout: 30000 });
    assert.equal(validated.status, 0, validated.stderr || validated.stdout);
    assert.equal(JSON.parse(validated.stdout).ok, true);
  }
});

test('runFinalize reads the capture limit from the supplied env, not process.env', { timeout: 180000 }, async (t) => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const skillRoot = path.join(here, '..', 'archify');
  const cliPath = path.join(skillRoot, 'bin', 'archify.mjs');
  const directory = workspace(t);
  const input = path.join(directory, 'env-capture.architecture.json');
  fs.writeFileSync(input, JSON.stringify(bipartiteArchitectureSpec(10)));
  const output = path.join(directory, 'env-capture.html');
  const missingChrome = path.join(directory, 'missing-chrome');

  // The parent process sees a 5 MiB knob while the supplied env raises it
  // to 10 MiB. The dense check echo sits between the two knobs (6.1 MiB on
  // dev `9102a91`; it has drifted with dev-side warning volume before —
  // 8.8 MiB on `7d3594e`, 10.5 MiB at 11+11 on `baffbdd3`), so a runner
  // reading process.env overflows at the check gate while the child stages
  // (which inherit the supplied env) pass. The overflow probe below pins
  // the lower end of that window: if the echo ever drops under 5 MiB the
  // test fails loudly instead of passing without exercising the regression.
  // Restore, rather than clear, the variables this test overrides so a
  // preconfigured environment cannot be damaged for later tests.
  const previousCheckMaxBuffer = process.env.ARCHIFY_CHECK_MAX_BUFFER;
  const previousChrome = process.env.ARCHIFY_CHROME;
  process.env.ARCHIFY_CHECK_MAX_BUFFER = String(5 * 1024 * 1024);
  process.env.ARCHIFY_CHROME = missingChrome;
  t.after(() => {
    if (previousCheckMaxBuffer === undefined) delete process.env.ARCHIFY_CHECK_MAX_BUFFER;
    else process.env.ARCHIFY_CHECK_MAX_BUFFER = previousCheckMaxBuffer;
    if (previousChrome === undefined) delete process.env.ARCHIFY_CHROME;
    else process.env.ARCHIFY_CHROME = previousChrome;
  });

  const finalized = await runFinalize({
    cliPath,
    type: 'architecture',
    input,
    output,
    quality: 'standard',
    cwd: skillRoot,
    env: {
      ...process.env,
      ARCHIFY_CHECK_MAX_BUFFER: String(10 * 1024 * 1024),
      ARCHIFY_CHROME: missingChrome,
    },
  });

  assert.equal(finalized.exitCode, 2, JSON.stringify(finalized.summary?.gates || finalized.receipt?.failedStage));
  assert.equal(finalized.receipt.stages.check.status, 'pass');
  assert.equal(finalized.receipt.stages['browser-check'].status, 'skipped');
  assert.equal(finalized.receipt.stages.check.receipt.provenance, 'current');

  // Same fixture, supplied env pinned to the parent's 5 MiB: the check
  // echo must overflow there, proving the window the first run relied on.
  const overflowed = await runFinalize({
    cliPath,
    type: 'architecture',
    input,
    output,
    quality: 'standard',
    cwd: skillRoot,
    env: {
      ...process.env,
      ARCHIFY_CHECK_MAX_BUFFER: String(5 * 1024 * 1024),
      ARCHIFY_CHROME: missingChrome,
    },
  });

  assert.equal(overflowed.receipt.stages.validate.status, 'fail');
  assert.equal(overflowed.receipt.stages.validate.receipt.diagnostics[0].code, 'artifact/check-output-limit');
});

test('compact review and repair guidance follow the mode and the failing diagnostics', () => {
  const routeReview = { crossings: [{ left: { from: 'a', to: 'b' }, right: { from: 'c', to: 'd' } }], detours: [] };
  const lifecycle = compactFinalizeReceipt({ ok: true, type: 'lifecycle', stages: { check: { receipt: { composition: {
    metrics: { resolvedCrossovers: 1 }, routeReview,
  } } } } }).visualReviewRecommendation;
  assert.equal('hints' in lifecycle, false);
  assert.doesNotMatch(lifecycle.repair, /architecture-layout-repair/);

  const failure = (code) => compactFinalizeReceipt({
    ok: false, status: 'fail', failedStage: 'validate', type: 'architecture',
    diagnostics: [{ code, severity: 'error', message: code }],
  });
  assert.doesNotMatch(failure('composition/desktop-readability').nextAction.constraint, /architecture-layout-repair/);
  assert.match(failure('composition/proper-crossing').nextAction.constraint, /architecture-layout-repair/);
  const missing = failure('input/read');
  assert.equal(missing.diagnostics[0].code, 'input/read');
  assert.equal(missing.nextAction, undefined, 'an unreadable file cannot be edited in place');
  assert.equal(failure('input/json-parse').nextAction.action, 'edit-in-place');
});

function rangeDraft() {
  return `${JSON.stringify({ meta: {}, components: [{ id: 'a', pos: [40, 40],
    sources: [{ path: 'a.js', line: 1, end_line: 99 }] }], connections: [] }, null, 2)}\n`;
}

function rangeDiagnostic(overrides = {}) {
  return { code: 'repository-evidence/line-out-of-range', severity: 'error', message: 'past EOF',
    subject: { path: '/components/0/sources/0' },
    evidence: { sourcePath: 'a.js', line: 1, endLine: 99, lineCount: 3 }, ...overrides };
}

test('finalize narrows only the source end_line and completes every gate once on repaired bytes', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'candidate.json');
  const output = path.join(directory, 'diagram.html');
  const original = rangeDraft();
  fs.writeFileSync(input, original);
  const stages = [];
  let delivery;
  const finalized = await runFinalize({ cliPath: '/fake/archify.mjs', type: 'architecture', input, output,
    runCommand: ({ stage }) => {
      stages.push(stage);
      if (stages.length === 1) return result({ ok: false, command: 'deliver', stage: 'input', diagnostics: [rangeDiagnostic()] }, 1);
      const candidate = JSON.parse(fs.readFileSync(input, 'utf8'));
      const expected = JSON.parse(original);
      expected.components[0].sources[0].end_line = 3;
      assert.deepEqual(candidate, expected, 'all authored content except end_line is preserved');
      if (stage === 'deliver') return result(delivery = passingDelivery({ input, output, source: fs.readFileSync(input, 'utf8') }));
      if (stage === 'check') return result(passingCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId }));
      return result(passingBrowserCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir: directory }));
    } });
  assert.equal(finalized.exitCode, 0);
  assert.deepEqual(stages, ['deliver', 'deliver', 'check', 'browser-check']);
  assert.equal(finalized.summary.autoRepair.outcome, 'applied');
  assert.deepEqual(finalized.summary.autoRepair.sourceRanges, [{ path: '/components/0/sources/0', endLine: [99, 3] }]);
  assert.deepEqual(finalized.receipt.specification, { path: input, ...artifactIdentity(fs.readFileSync(input)) });
});

test('finalize reports an out-of-range citation without editing a hash-bound candidate', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'candidate.json');
  const original = rangeDraft();
  fs.writeFileSync(input, original);
  const stages = [];
  const finalized = await runFinalize({
    cliPath: '/fake/archify.mjs', type: 'architecture', input, output: path.join(directory, 'diagram.html'),
    candidateSha256: createHash('sha256').update(original).digest('hex'),
    runCommand: ({ stage }) => {
      stages.push(stage);
      return result({ ok: false, command: 'deliver', stage: 'input', diagnostics: [rangeDiagnostic()] }, 1);
    },
  });
  assert.equal(finalized.exitCode, 1);
  assert.deepEqual(stages, ['deliver']);
  assert.equal(finalized.summary.diagnostics[0].code, 'repository-evidence/line-out-of-range');
  assert.equal(finalized.summary.autoRepair, undefined);
  assert.equal(finalized.summary.nextAction, undefined);
  assert.equal(fs.readFileSync(input, 'utf8'), original);
});

test('finalize preserves noncanonical source candidates byte for byte without retrying', async t => {
  const canonical = rangeDraft();
  const withRevision = revision => `${JSON.stringify({ ...JSON.parse(canonical), meta: { revision } }, null, 2)}\n`;
  const variants = [
    ['compact', JSON.stringify(JSON.parse(canonical))],
    ['CRLF', canonical.replaceAll('\n', '\r\n')],
    ['BOM', `\uFEFF${canonical}`],
    ['precision-sensitive integer', withRevision(9007199254740992).replace('9007199254740992', '9007199254740993')],
    ['exponent spelling', withRevision(1000).replace('1000', '1e3')],
  ];
  for (const [format, original] of variants) {
    const directory = workspace(t);
    const input = path.join(directory, 'candidate.json');
    const output = path.join(directory, 'diagram.html');
    fs.writeFileSync(input, original);
    let deliveries = 0;
    const finalized = await runFinalize({ cliPath: '/fake/archify.mjs', type: 'architecture', input, output,
      runCommand: () => {
        deliveries++;
        return result({ ok: false, command: 'deliver', stage: 'input', diagnostics: [rangeDiagnostic()] }, 1);
      } });
    assert.equal(finalized.exitCode, 1, format);
    assert.equal(deliveries, 1, format);
    assert.equal(finalized.summary.autoRepair, undefined, format);
    assert.deepEqual(fs.readFileSync(input), Buffer.from(original), format);
  }
});

test('finalize leaves invalid, empty, missing, mismatched and mixed source diagnostics for the author', async t => {
  const good = rangeDiagnostic();
  const cases = [
    [],
    [rangeDiagnostic({ evidence: { ...good.evidence, line: 5, lineCount: 3 } })],
    [rangeDiagnostic({ evidence: { ...good.evidence, lineCount: 0 } })],
    [rangeDiagnostic({ evidence: { sourcePath: 'a.js', line: 1, lineCount: 3 } })],
    [rangeDiagnostic({ evidence: { ...good.evidence, line: 0 } })],
    [rangeDiagnostic({ evidence: { ...good.evidence, sourcePath: 'other.js' } })],
    [rangeDiagnostic({ subject: { path: '/components/0/sources/4' } })],
    [rangeDiagnostic({ code: 'repository-evidence/file-missing' })],
    [good, { code: 'composition/label-collision', severity: 'error' }],
  ];
  for (const diagnostics of cases) {
    const directory = workspace(t);
    const input = path.join(directory, 'candidate.json');
    const output = path.join(directory, 'diagram.html');
    const original = rangeDraft();
    fs.writeFileSync(input, original);
    let deliveries = 0;
    const finalized = await runFinalize({ cliPath: '/fake/archify.mjs', type: 'architecture', input, output,
      runCommand: () => { deliveries++; return result({ ok: false, command: 'deliver', stage: 'input', diagnostics }, 1); } });
    assert.equal(deliveries, 1);
    assert.equal(finalized.summary.autoRepair, undefined);
    assert.equal(fs.readFileSync(input, 'utf8'), original);
  }
});

for (const terminal of ['retry-validate', 'check', 'browser-check', 'command-exception', 'browser-exception', 'pending-provenance', 'external-candidate', 'foreign-sidecar', 'receipt-publication']) {
  test(`finalize source-range repair recovers at ${terminal} failure`, async t => {
    const directory = workspace(t);
    const input = path.join(directory, 'candidate.json');
    const output = path.join(directory, 'diagram.html');
    const receiptPath = path.join(directory, 'custom.json');
    const original = rangeDraft();
    const external = '{"external":true}';
    fs.writeFileSync(input, original);
    let deliveries = 0;
    let delivery;
    const failed = { code: 'test/later-failure', severity: 'error', message: 'later failure' };
    const options = { cliPath: '/fake/archify.mjs', type: 'architecture', input, output, receiptPath,
      ...(terminal === 'browser-exception' ? { runBrowserCheck: () => { throw new Error('browser callback failed'); }, resolveChrome: () => null } : {}),
      ...(['pending-provenance', 'external-candidate', 'foreign-sidecar'].includes(terminal) ? { inspectDelivery: () => {
        if (terminal === 'external-candidate') fs.writeFileSync(input, external);
        if (terminal === 'foreign-sidecar') writeCurrentDelivery(output, { ...delivery, receiptId: '22222222-2222-4222-8222-222222222222' });
        return { ok: false, diagnostics: [failed] };
      } } : {}),
      runCommand: ({ stage }) => {
        if (stage === 'deliver') {
          if (++deliveries === 1) return result({ ok: false, command: 'deliver', stage: 'input', diagnostics: [rangeDiagnostic()] }, 1);
          if (terminal === 'retry-validate') return result({ ok: false, command: 'deliver', stage: 'input', diagnostics: [rangeDiagnostic()] }, 1);
          if (terminal === 'command-exception') throw new Error('command runner failed');
          delivery = passingDelivery({ input, output, source: fs.readFileSync(input, 'utf8') });
          if (terminal === 'receipt-publication') {
            const foreign = path.join(directory, 'foreign.json');
            fs.writeFileSync(foreign, external);
            fs.renameSync(foreign, receiptPath);
          }
          return result(delivery);
        }
        if (stage === terminal) return result({ ok: false, diagnostics: [failed] }, 1);
        if (stage === 'check') return result(passingCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId }));
        return result(passingBrowserCheck({ output, artifact: delivery.artifact, deliveryReceiptId: delivery.receiptId, outDir: directory }));
      } };
    if (['command-exception', 'browser-exception', 'receipt-publication'].includes(terminal)) {
      await assert.rejects(runFinalize(options), terminal === 'receipt-publication' ? error => error.finalizeCode === 'finalize/receipt-publication' : /failed/);
    } else {
      const finalized = await runFinalize(options);
      assert.equal(finalized.exitCode, 1);
      assert.equal(finalized.summary.autoRepair.outcome, terminal === 'external-candidate' ? 'restore-failed' : 'reverted');
      assert.equal(finalized.receipt.diagnostics[0].code, terminal === 'retry-validate' ? rangeDiagnostic().code : failed.code);
    }
    assert.equal(deliveries, 2, 'only one repair retry');
    assert.equal(fs.readFileSync(input, 'utf8'), terminal === 'external-candidate' ? external : original);
    const sidecar = output.replace(/\.html?$/i, '.delivery.json');
    if (terminal === 'foreign-sidecar') assert.equal(JSON.parse(fs.readFileSync(sidecar, 'utf8')).receiptId, '22222222-2222-4222-8222-222222222222');
    else assert.equal(fs.existsSync(sidecar), false, 'rolled-back retries cannot claim current delivery');
    if (terminal === 'receipt-publication') assert.equal(fs.readFileSync(receiptPath, 'utf8'), external);
  });
}

for (const replacement of ['in-place bytes', 'new identity']) {
  test(`finalize never applies source-range diagnostics after external ${replacement} change`, async t => {
    const directory = workspace(t);
    const input = path.join(directory, 'candidate.json');
    const output = path.join(directory, 'diagram.html');
    const original = rangeDraft();
    const edited = replacement === 'new identity' ? original : '{"external":true}';
    fs.writeFileSync(input, original);
    let deliveries = 0;
    const finalized = await runFinalize({ cliPath: '/fake/archify.mjs', type: 'architecture', input, output,
      runCommand: () => {
        deliveries++;
        if (replacement === 'new identity') {
          const foreign = path.join(directory, 'foreign.json');
          fs.writeFileSync(foreign, edited);
          fs.renameSync(foreign, input);
        } else fs.writeFileSync(input, edited);
        return result({ ok: false, command: 'deliver', stage: 'input', diagnostics: [rangeDiagnostic()] }, 1);
      } });
    assert.equal(deliveries, 1);
    assert.equal(finalized.summary.autoRepair, undefined);
    assert.equal(fs.readFileSync(input, 'utf8'), edited);
  });
}

test('finalize restores a source repair published with a cleanup warning and exposes its recovery outcome', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'candidate.json');
  const output = path.join(directory, 'diagram.html');
  const original = rangeDraft();
  fs.writeFileSync(input, original);
  const rmdir = fs.rmdirSync;
  let injected = false;
  let deliveries = 0;
  fs.rmdirSync = function (...args) {
    const stack = new Error().stack;
    if (!injected && stack.includes('replaceCandidate') && stack.includes('cleanupRecoveryDirectory')) {
      injected = true;
      throw Object.assign(new Error('injected cleanup failure'), { code: 'EACCES' });
    }
    return rmdir.apply(this, args);
  };
  try {
    await assert.rejects(runFinalize({ cliPath: '/fake/archify.mjs', type: 'architecture', input, output,
      runCommand: () => { deliveries++; return result({ ok: false, command: 'deliver', stage: 'input', diagnostics: [rangeDiagnostic()] }, 1); } }),
    error => error.finalizeCode === 'finalize/candidate-publication'
      && error.finalizeEvidence.autoRepair.outcome === 'reverted'
      && error.finalizeEvidence.autoRepair.publicationWarning.status === 'committed-with-warning');
  } finally { fs.rmdirSync = rmdir; }
  assert.ok(injected);
  assert.equal(deliveries, 1, 'cleanup failure is terminal before retry');
  assert.equal(fs.readFileSync(input, 'utf8'), original);
});

test('finalize preserves a same-inode sidecar edit during repair rollback', async t => {
  const directory = workspace(t);
  const input = path.join(directory, 'candidate.json');
  const output = path.join(directory, 'diagram.html');
  const sidecar = output.replace(/\.html?$/i, '.delivery.json');
  fs.writeFileSync(input, rangeDraft());
  const physicalSidecar = path.join(fs.realpathSync(directory), path.basename(sidecar));
  const rename = fs.renameSync;
  let injected = false;
  let deliveries = 0;
  let delivery;
  const foreignId = '22222222-2222-4222-8222-222222222222';
  fs.renameSync = function (source, target) {
    if (!injected && (source === sidecar || source === physicalSidecar) && new Error().stack.includes('invalidateRepairedDelivery')) {
      injected = true;
      writeCurrentDelivery(output, { ...delivery, receiptId: foreignId });
    }
    return rename.call(this, source, target);
  };
  let finalized;
  try {
    finalized = await runFinalize({ cliPath: '/fake/archify.mjs', type: 'architecture', input, output,
      runCommand: ({ stage }) => {
        if (stage === 'deliver') {
          if (++deliveries === 1) return result({ ok: false, command: 'deliver', stage: 'input', diagnostics: [rangeDiagnostic()] }, 1);
          return result(delivery = passingDelivery({ input, output, source: fs.readFileSync(input, 'utf8') }));
        }
        return result({ ok: false, diagnostics: [{ code: 'test/later-failure' }] }, 1);
      } });
  } finally { fs.renameSync = rename; }
  assert.ok(injected);
  assert.equal(finalized.exitCode, 1);
  assert.equal(finalized.summary.autoRepair.outcome, 'restore-failed');
  assert.equal(JSON.parse(fs.readFileSync(sidecar, 'utf8')).receiptId, foreignId);
});
