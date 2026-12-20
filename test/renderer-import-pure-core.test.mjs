import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE_ENTRY = path.join(ROOT, 'archify/renderers/core/index.mjs');
const DATAFLOW_LAYOUT = path.join(ROOT, 'archify/renderers/dataflow/dataflow-layout.mjs');
const BRAND_MARKS_LOOKUP = path.join(ROOT, 'archify/renderers/shared/brand-marks-lookup.mjs');

const IMPORT_RE = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const FORBIDDEN_SPECIFIERS = ['template.html', 'generated-validators.mjs'];
const PROCESS_GLOBAL_RE = /\bprocess\.(env|argv|cwd|exit|platform|stdout|stderr)\b/;

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function traceTransitiveGraph(entryPath) {
  const visited = new Set();
  const nodeImports = [];
  const forbiddenImports = [];
  const processGlobals = [];
  const queue = [path.resolve(entryPath)];

  while (queue.length > 0) {
    const file = queue.pop();
    if (visited.has(file)) continue;
    visited.add(file);

    const source = fs.readFileSync(file, 'utf8');
    const code = stripComments(source);
    const rel = path.relative(ROOT, file);

    for (const match of code.matchAll(IMPORT_RE)) {
      const specifier = match[1] || match[2];
      if (!specifier) continue;
      if (specifier.startsWith('node:')) {
        nodeImports.push({ file: rel, specifier });
        continue;
      }
      if (FORBIDDEN_SPECIFIERS.some((blocked) => specifier.includes(blocked))) {
        forbiddenImports.push({ file: rel, specifier });
        continue;
      }
      if (specifier.startsWith('.')) {
        const target = path.resolve(path.dirname(file), specifier);
        if (FORBIDDEN_SPECIFIERS.some((blocked) => target.includes(blocked))) {
          forbiddenImports.push({ file: rel, specifier });
          continue;
        }
        if (fs.existsSync(target) && target.endsWith('.mjs')) {
          queue.push(target);
        }
      }
    }

    const procMatch = PROCESS_GLOBAL_RE.exec(code);
    if (procMatch) {
      processGlobals.push({ file: rel, token: procMatch[0] });
    }
    if (code.includes('template.html') || code.includes('generated-validators.mjs')) {
      forbiddenImports.push({ file: rel, specifier: 'inline-reference' });
    }
  }

  return { files: [...visited].map((f) => path.relative(ROOT, f)).sort(), nodeImports, forbiddenImports, processGlobals };
}

test('pure core entry has zero transitive node:*, process.*, template.html, or generated-validators dependencies', () => {
  const graph = traceTransitiveGraph(CORE_ENTRY);
  assert.ok(graph.files.length >= 10, `expected core graph to include shared modules, saw ${graph.files.length}`);
  assert.deepEqual(graph.nodeImports, [], `unexpected node:* imports: ${JSON.stringify(graph.nodeImports)}`);
  assert.deepEqual(graph.processGlobals, [], `unexpected process.* globals: ${JSON.stringify(graph.processGlobals)}`);
  assert.deepEqual(graph.forbiddenImports, [], `unexpected forbidden references: ${JSON.stringify(graph.forbiddenImports)}`);
});

test('brand-marks-lookup and dataflow-layout drop their direct Node dependencies', () => {
  const lookupGraph = traceTransitiveGraph(BRAND_MARKS_LOOKUP);
  assert.deepEqual(lookupGraph.nodeImports, []);
  assert.deepEqual(lookupGraph.processGlobals, []);

  const dataflowSource = stripComments(fs.readFileSync(DATAFLOW_LAYOUT, 'utf8'));
  assert.equal(/\bnode:async_hooks\b/.test(dataflowSource), false, 'dataflow-layout must not import node:async_hooks');
  assert.equal(/\bAsyncLocalStorage\b/.test(dataflowSource), false, 'dataflow-layout must not use AsyncLocalStorage');
});

test('pure core exports execute without Node globals', async () => {
  const core = await import(pathToFileURL(CORE_ENTRY).href);

  // renderer-context-core stack isolation
  assert.equal(core.rendererContext(), undefined);
  assert.deepEqual(core.rendererEnv(), {});
  core.withRendererContext({ env: { ARCHIFY_QUALITY_PROFILE: 'fast' }, tag: 'outer' }, () => {
    assert.equal(core.rendererEnv().ARCHIFY_QUALITY_PROFILE, 'fast');
    core.withRendererContext({ env: { archify_quality_profile: 'showcase' }, tag: 'inner' }, () => {
      assert.equal(core.rendererEnv().ARCHIFY_QUALITY_PROFILE, 'showcase');
    }, { caseInsensitive: true });
    assert.equal(core.rendererContext().tag, 'outer');
  });
  assert.equal(core.rendererContext(), undefined);

  // diagnostics-core isolated recording and formatting
  const captured = [];
  core.withIsolatedDiagnosticRecording(() => {
    core.recordDiagnostic({
      code: 'layout/test',
      severity: 'warning',
      message: 'sample diagnostic',
      subject: { id: 'api' },
      supportedFixes: ['widen the node'],
    });
    assert.equal(captured.length, 1);
    assert.equal(captured[0].code, 'layout/test');
  }, { capture: true, diagnostics: captured });
  assert.match(core.formatDiagnostics('Failed', captured), /\[layout\/test\] sample diagnostic/);

  // diagnostics-core async suppression persists across await and restores after settle/throw
  const asyncCaptured = [];
  await core.withIsolatedDiagnosticRecording(async () => {
    await core.withAsyncDiagnosticSuppression(async () => {
      core.recordDiagnostic({ code: 'suppressed/before-await', message: 'hidden before' });
      await Promise.resolve();
      core.recordDiagnostic({ code: 'suppressed/after-await', message: 'hidden after' });
    });
    core.recordDiagnostic({ code: 'recorded/after-suppression', message: 'visible' });
  }, { capture: true, diagnostics: asyncCaptured });
  assert.deepEqual(asyncCaptured.map((entry) => entry.code), ['recorded/after-suppression']);

  const rejectedCaptured = [];
  await assert.rejects(
    core.withIsolatedDiagnosticRecording(() => core.withAsyncDiagnosticSuppression(async () => {
      await Promise.resolve();
      throw new Error('async boom');
    }), { capture: true, diagnostics: rejectedCaptured }),
    /async boom/,
  );
  core.withIsolatedDiagnosticRecording(() => {
    core.recordDiagnostic({ code: 'recorded/after-reject', message: 'still recording' });
  }, { capture: true, diagnostics: rejectedCaptured });
  assert.deepEqual(rejectedCaptured.map((entry) => entry.code), ['recorded/after-reject']);

  // Custom thenables without .finally() must not throw and must still clean up.
  const thenableCaptured = [];
  const thenableResult = await core.withIsolatedDiagnosticRecording(
    () => core.withAsyncDiagnosticSuppression(() => ({
      then(resolve) {
        core.recordDiagnostic({ code: 'suppressed/thenable', message: 'hidden' });
        resolve('ok-thenable');
      },
    })),
    { capture: true, diagnostics: thenableCaptured },
  );
  assert.equal(thenableResult, 'ok-thenable');
  assert.deepEqual(thenableCaptured, []);

  // resetDiagnosticRecording clears stale entries from the active recording.
  const resetTarget = [];
  core.withIsolatedDiagnosticRecording(() => {
    core.recordDiagnostic({ code: 'stale/one', message: 'stale' });
    assert.equal(resetTarget.length, 1);
    core.resetDiagnosticRecording();
    assert.equal(resetTarget.length, 0);
  }, { capture: true, diagnostics: resetTarget });

  // brand-marks-lookup offline lookup and SVG render
  const mark = core.findBrandMark('postgres');
  assert.ok(mark, 'expected built-in postgres brand mark');
  const node = { id: 'db', label: 'Postgres' };
  core.attachBrandMark(node, { ...mark, kind: 'preset', status: 'preset', sourceUrl: mark.provenance.source });
  assert.equal(core.brandMarkFor(node).id, mark.id);
  assert.match(core.renderBrandMark(node, { x: 8, y: 8 }), /data-brand-mark="/);
  assert.equal(core.brandLabelFitWidth(node, 160), 112);

  // brand-marks-lookup offline width matches utils.mjs#textUnits on VS16 and punctuation glyphs.
  const { textUnits } = await import('../archify/renderers/shared/utils.mjs');
  const glyphSamples = ['©️', 'Postgres', '…', '—', '数据库', '🚀'];
  for (const sample of glyphSamples) {
    const sampleNode = { id: 'g', label: sample };
    core.attachBrandMark(sampleNode, { ...mark, kind: 'preset', status: 'preset', sourceUrl: mark.provenance.source });
    const pureRes = core.measureBrandTopRailProblem(sampleNode, 50, 10, 'Node');
    const nodeRes = core.measureBrandTopRailProblem(sampleNode, 50, 10, 'Node', textUnits);
    assert.deepEqual(pureRes, nodeRes, `width mismatch for ${JSON.stringify(sample)}`);
  }

  // i18n createI18n supports injected catalogLoader without touching fs
  const { createI18n } = await import('../archify/renderers/shared/i18n.mjs');
  const custom = createI18n({
    manifest: { catalogs: [{ locale: 'en', file: 'en.json' }, { locale: 'fr', file: 'fr.json' }] },
    catalogLoader: {
      en: { 'ui.greeting': 'Hello {name}' },
      fr: { 'ui.greeting': 'Bonjour {name}' },
    },
    getContext: () => core.rendererContext(),
  });
  assert.equal(custom.translateMessage('en', 'ui.greeting', { name: 'Archify' }), 'Hello Archify');
  assert.equal(custom.translateMessage('fr', 'ui.greeting', { name: 'Archify' }), 'Bonjour Archify');
  assert.deepEqual(custom.SUPPORTED_LOCALES, ['en', 'fr']);

  // createI18n normalizes mixed-case defaultLocale and isolates registered catalogs per instance.
  const zhDefault = createI18n({
    defaultLocale: 'zh-CN',
    manifest: { catalogs: [{ locale: 'zh-CN', file: 'zh-CN.json' }] },
    catalogLoader: { 'zh-CN': { 'ui.greeting': '你好 {name}' } },
    getContext: () => core.rendererContext(),
  });
  assert.equal(zhDefault.translateMessage('zh-CN', 'ui.greeting', { name: '世界' }), '你好 世界');

  const secondCustom = createI18n({
    manifest: { catalogs: [{ locale: 'en', file: 'en.json' }] },
    catalogLoader: { en: { 'ui.greeting': 'InstanceTwo {name}' } },
    getContext: () => core.rendererContext(),
  });
  core.withRendererContext({ env: {} }, () => {
    custom.registerLocale('en', { 'ui.greeting': 'InstanceOne {name}' });
    assert.equal(custom.translateMessage('en', 'ui.greeting', { name: 'X' }), 'InstanceOne X');
    assert.equal(secondCustom.translateMessage('en', 'ui.greeting', { name: 'X' }), 'InstanceTwo X');
  });

  // Node default i18n loader stays intact
  const defaultI18n = await import('../archify/renderers/shared/i18n.mjs');
  assert.ok(defaultI18n.SUPPORTED_LOCALES.includes('en'));
  assert.ok(defaultI18n.SUPPORTED_LOCALES.includes('zh-CN'));
  assert.ok(defaultI18n.catalogKeys().length > 20);
});
