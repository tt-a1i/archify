import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parse } from 'acorn';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';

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
  for (const withEvidence of [w => { w.meta.repository = {}; }, w => { w.nodes[0].sources = [{}]; }]) {
    const workflow = structuredClone(input);
    withEvidence(workflow);
    const result = browser({ workflow });
    assert.ok(result.notices.some(n => n.code === 'browser/git-evidence-unverified'));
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
