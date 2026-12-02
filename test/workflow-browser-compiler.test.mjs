import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { createWorkflowCompiler } from '../archify/renderers/workflow/workflow-compiler-core.mjs';
import { recordDiagnostic, recordedDiagnostics, withDiagnosticRecordingSuppressed, withIsolatedDiagnosticRecording } from '../archify/renderers/shared/diagnostics-core.mjs';

const baseline = JSON.parse(fs.readFileSync(new URL('./fixtures/workflow-browser-baseline.json', import.meta.url)));
test('browser dependency graph excludes Node, host APIs and runtime code generation', async () => {
  const visited = new Set();
  function visit(url) {
    if (visited.has(url.href)) return;
    visited.add(url.href);
    const source = fs.readFileSync(url, 'utf8');
    function walk(node) {
      if (!node || typeof node !== 'object') return;
      if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type) && node.source) {
        const specifier = node.source.value;
        assert.ok(typeof specifier === 'string' && specifier.startsWith('.'), `unresolved or non-local dependency in ${url.href}: ${specifier}`);
        visit(new URL(specifier, url));
      }
      if (node.type === 'MemberExpression' && node.object.type === 'Identifier') {
        assert.ok(!['process', 'Buffer', 'Atomics', 'window'].includes(node.object.name), `host global ${node.object.name} in ${url.href}`);
      }
      if (['CallExpression', 'NewExpression'].includes(node.type) && node.callee.type === 'Identifier') {
        assert.ok(!['require', 'eval', 'Function', 'fetch', 'SharedArrayBuffer', 'XMLHttpRequest'].includes(node.callee.name), `host/code-generation call ${node.callee.name} in ${url.href}`);
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === 'object') walk(value);
      }
    }
    walk(parse(source, { ecmaVersion: 'latest', sourceType: 'module' }));
  }
  visit(new URL('../archify/renderers/workflow/workflow-compiler-browser.mjs', import.meta.url));
  assert.ok(visited.size > 10);
  const generated = spawnSync(process.execPath, ['archify/scripts/generate-browser-locales.mjs', '--check'], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8',
  });
  assert.equal(generated.status, 0, generated.stderr);
});

test('CLI quality precedence and translation warnings survive the shared compiler boundary', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-browser-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = JSON.parse(fs.readFileSync(new URL('./fixtures/v1-workflow-700x400.workflow.json', import.meta.url)));
  const renderer = fileURLToPath(new URL('../archify/renderers/workflow/render-workflow.mjs', import.meta.url));
  for (const [environment, authored, expected] of [
    [undefined, undefined, 'standard'], [undefined, 'showcase', 'showcase'],
    ['standard', 'showcase', 'standard'], ['showcase', 'standard', 'showcase'], ['', 'showcase', 'showcase'],
  ]) {
    const workflow = structuredClone(input);
    if (authored) workflow.meta.quality_profile = authored;
    else delete workflow.meta.quality_profile;
    workflow.meta.locale = 'zz';
    const file = path.join(dir, 'input.json'), output = path.join(dir, 'output.html');
    fs.writeFileSync(file, JSON.stringify(workflow));
    const env = { ...process.env };
    delete env.ARCHIFY_QUALITY_PROFILE;
    delete env.ARCHIFY_DIAGNOSTIC_FORMAT;
    if (environment !== undefined) env.ARCHIFY_QUALITY_PROFILE = environment;
    const result = spawnSync(process.execPath, [renderer, file, output], { env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(fs.readFileSync(output, 'utf8'), new RegExp(`data-quality-profile="${expected}"`));
    assert.equal(result.stderr.split('has no bundled catalog').length - 1, 1);
  }
});

test('compile restores outer diagnostics and suppression even after an internal exception', () => {
  withIsolatedDiagnosticRecording(() => {
    const sentinel = { code: 'test/outer', message: 'Outer warning', severity: 'warning' };
    recordDiagnostic(sentinel);
    const before = recordedDiagnostics();
    const fail = createWorkflowCompiler({ createDocumentI18n() { throw new TypeError('internal probe'); } });
    withDiagnosticRecordingSuppressed(() => {
      const workflow = JSON.parse(fs.readFileSync(new URL('./fixtures/v1-workflow-700x400.workflow.json', import.meta.url)));
      assert.throws(() => fail({ workflow }), /internal probe/);
      recordDiagnostic({ code: 'test/suppressed', message: 'Should stay suppressed' });
    });
    assert.deepEqual(recordedDiagnostics(), before);
    compileWorkflow({ workflow: {} });
    recordDiagnostic(sentinel);
    assert.deepEqual(recordedDiagnostics(), before);
  });
});

test('browser and Node agree on schema, semantic, layout failures and translation warnings', async () => {
  const { compileWorkflow: browser } = await import('../archify/renderers/workflow/workflow-compiler-browser.mjs');
  const input = JSON.parse(fs.readFileSync(new URL('./fixtures/v1-workflow-700x400.workflow.json', import.meta.url)));
  const semantic = structuredClone(input);
  semantic.semanticChecks = { requiredEdges: [{ from: 'missing', to: 'absent' }] };
  const layout = structuredClone(input);
  layout.nodes[1].col = layout.nodes[0].col;
  layout.nodes[1].lane = layout.nodes[0].lane;
  for (const workflow of [{}, semantic, layout]) {
    const result = browser({ workflow });
    assert.equal(result.ok, false);
    assert.equal(result.svg, undefined);
    assert.deepEqual(result, compileWorkflow({ workflow }));
  }
  const warning = structuredClone(input);
  warning.meta.locale = 'zz';
  const result = browser({ workflow: warning });
  assert.equal(result.ok, true);
  assert.equal(result.receipt.diagnostics.filter(entry => entry.code === 'i18n/locale-fallback').length, 1);
  assert.deepEqual(result, compileWorkflow({ workflow: warning }));
  assert.match(result.svg, /lang="en"/);
});
test('Workflow extraction preserves pre-spike raw SVG, receipt and diagnostics', () => {
  for (const { file, qualityProfile, digest } of baseline) {
    const workflow = JSON.parse(fs.readFileSync(new URL(`../${file}`, import.meta.url)));
    const result = compileWorkflow({ workflow, qualityProfile: qualityProfile ?? undefined });
    assert.equal(createHash('sha256').update(JSON.stringify(result)).digest('hex'), digest, `${file}: ${qualityProfile}`);
  }
});

test('browser entry shares raw SVG, receipt and diagnostics with Node', async () => {
  const browser = await import('../archify/renderers/workflow/workflow-compiler-browser.mjs');
  for (const { file, qualityProfile } of baseline) {
    const workflow = JSON.parse(fs.readFileSync(new URL(`../${file}`, import.meta.url)));
    const before = structuredClone(workflow);
    const options = { workflow, qualityProfile: qualityProfile ?? undefined };
    assert.deepEqual(browser.compileWorkflow(options), compileWorkflow(options));
    assert.deepEqual(workflow, before);
  }
});

test('browser rejects both kinds of brand and discloses unverified Git evidence', async () => {
  const { compileWorkflow: browser } = await import('../archify/renderers/workflow/workflow-compiler-browser.mjs');
  const input = JSON.parse(fs.readFileSync(new URL('../test/fixtures/v1-workflow-700x400.workflow.json', import.meta.url)));
  for (const brand of ['github', { url: 'https://example.com', sha256: 'a'.repeat(64) }]) {
    const workflow = structuredClone(input);
    workflow.nodes[0].brand = brand;
    const result = browser({ workflow });
    assert.equal(result.ok, false);
    assert.equal(result.svg, undefined);
    assert.equal(result.diagnostics[0].code, 'browser/unsupported-brand');
    assert.equal(result.diagnostics[0].subject.path, '/nodes/0/brand');
  }
  for (const withEvidence of [
    w => { w.meta.repository = { url: 'https://github.com/example/project', revision: 'a'.repeat(40) }; },
    w => { w.nodes[0].sources = [{ path: 'src/main.mjs', line: 1 }]; },
  ]) {
    const workflow = structuredClone(input);
    withEvidence(workflow);
    const result = browser({ workflow });
    assert.ok(result.notices.some(n => n.code === 'browser/git-evidence-unverified'));
    assert.equal(result.ok, true);
    assert.equal(result.ok, compileWorkflow({ workflow }).ok);
  }
});

test('document translations and failures remain isolated across Node and browser calls', async () => {
  const { compileWorkflow: browser } = await import('../archify/renderers/workflow/workflow-compiler-browser.mjs');
  const input = JSON.parse(fs.readFileSync(new URL('./fixtures/v1-baseline/agent-tool-call.workflow.json', import.meta.url)));
  delete input.meta.subtitle;
  input.meta.locale = 'zh-CN';
  const results = [];
  for (const label of ['Override A', 'Override B', undefined, 'Override A']) {
    const workflow = structuredClone(input);
    if (label) workflow.meta.translations = { 'diagram.description.workflow': label, 'legend.title': label, 'legend.workflow.frontend': label };
    const result = browser({ workflow });
    assert.equal(result.ok, true);
    assert.match(result.svg, /lang="zh-CN"/);
    if (label) assert.ok(result.svg.includes(`<desc id="archify-diagram-description">${label}</desc>`));
    else assert.ok(!result.svg.includes('Override'));
    assert.deepEqual(result, compileWorkflow({ workflow }));
    results.push(result);
    assert.equal(browser({ workflow: {} }).ok, false);
    const invalid = structuredClone(input);
    invalid.semanticChecks = { requiredEdges: [{ from: 'missing', to: 'absent' }] };
    assert.equal(browser({ workflow: invalid }).ok, false);
  }
  assert.deepEqual(results[0], results[3]);
});
