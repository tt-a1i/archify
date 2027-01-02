import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { changedCases, classifyPaths, comparisonPlan, testCacheMode } from '../scripts/ci-scope.mjs';
import { selectAffectedTests } from '../scripts/run-affected-tests.mjs';
import { testRunnerOptions } from '../scripts/test-runner-options.mjs';
import { browserTestFiles } from '../scripts/browser-test-inventory.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflow = parse(fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));

test('owned changes add their real gates without requiring every unrelated lane', () => {
  assert.equal(classifyPaths(['README.md', 'docs/assets/community/qq.svg']).scope, 'docs');
  assert.equal(classifyPaths(['README_JA.md']).scope, 'docs');
  const render = classifyPaths(['archify/renderers/workflow/render-workflow.mjs']);
  assert.equal(render.scope, 'core');
  assert.deepEqual(render.owners, ['workflow']);
  assert.ok(render.generated && render.browser && render.package);
  assert.equal(render.windows, false);
  assert.equal(classifyPaths(['archify/renderers/workflow/render-workflow.mjs', 'archify.zip']).scope, 'full');
  const fullPaths = [];
  assert.equal(classifyPaths(['README.md', 'archify.zip'], file => fullPaths.push(file)).scope, 'full');
  assert.deepEqual(fullPaths, ['archify.zip']);
  const newBrowser = classifyPaths(['test/new-browser.test.mjs']);
  assert.equal(newBrowser.browser, true);
  assert.ok(newBrowser.changedTests.includes('test/browser-gate.test.mjs'));
  const mixed = classifyPaths(['pnpm-lock.yaml', 'test/new-browser.test.mjs']);
  assert.equal(mixed.scope, 'full');
  assert.ok(mixed.changedTests.includes('test/browser-gate.test.mjs'));
  const viewer = classifyPaths(['viewer/toolbar.mjs']);
  assert.ok(viewer.browser && viewer.webm);
  const website = classifyPaths(['website/src/pages/index.astro']);
  assert.ok(website.website);
  assert.equal(website.browser, false);
  assert.equal(website.package, false);
  assert.equal(website.changedTests.includes('test/browser-gate.test.mjs'), false);
  for (const siteBrowserFile of [
    'website/scripts/run-browser-tests.mjs',
    'website/test/mermaid-editor-browser.test.mjs',
    'website/test/source-cases.test.mjs',
    'website/test/task-cases.test.mjs',
  ]) {
    const plan = devPr(siteBrowserFile);
    assert.equal(plan.scope, 'core', siteBrowserFile);
    assert.equal(plan.website, true, siteBrowserFile);
    assert.equal(plan.browser, false, siteBrowserFile);
    assert.equal(plan.compatibility, false, siteBrowserFile);
    assert.deepEqual(plan.owners, [], siteBrowserFile);
    assert.deepEqual(plan.changedTests, ['test/browser-gate.test.mjs'], siteBrowserFile);
    assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests,
      ['test/browser-gate.test.mjs', 'test/run-affected-tests.test.mjs']), ['test/browser-gate.test.mjs'], siteBrowserFile);
  }
  assert.deepEqual(devPr('website/scripts/run-browser-tests.mjs', 'website/test/source-cases.test.mjs').changedTests,
    ['test/browser-gate.test.mjs']);
  assert.ok(classifyPaths(['docs/skill-updates/archify/stable.json']).manifest);
});

test('the local corpus replay tool selects only its own regression suite', () => {
  const source = 'scripts/replay-corpus.mjs';
  const suite = 'test/replay-corpus.test.mjs';
  const available = [suite, 'test/cli.test.mjs', 'test/ci-scope.test.mjs'];
  for (const paths of [[source], [suite], [source, suite]]) {
    const plan = classifyPaths(paths);
    assert.equal(plan.scope, 'core');
    assert.deepEqual(plan.owners, paths.includes(source) ? ['corpus-replay'] : []);
    assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, available), [suite]);
    assert.equal(plan.compatibility, false);
    for (const gate of ['generated', 'browser', 'webm', 'package', 'windows', 'manifest', 'website']) {
      assert.equal(plan[gate], false, `${paths}: ${gate}`);
    }
  }
});

test('the cross-tool benchmark harness selects only its own regression suite', () => {
  const source = 'benchmarks/cross-tool/evaluate-svg.mjs';
  const suite = 'test/cross-tool-benchmark.test.mjs';
  const available = [suite, 'test/cli.test.mjs', 'test/ci-scope.test.mjs'];
  for (const paths of [[source], [suite], [source, suite]]) {
    const plan = classifyPaths(paths);
    assert.equal(plan.scope, 'core');
    assert.deepEqual(plan.owners, paths.includes(source) ? ['cross-tool-benchmark'] : []);
    assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, available), [suite]);
    assert.equal(plan.compatibility, false);
    for (const gate of ['generated', 'browser', 'webm', 'package', 'windows', 'manifest', 'website']) {
      assert.equal(plan[gate], false, `${paths}: ${gate}`);
    }
  }
});

test('MCP, Story and Action inputs select only the gates they affect on dev PRs', () => {
  const gates = ['compatibility', 'generated', 'browser', 'webm', 'package', 'windows', 'manifest', 'website'];
  for (const [source, expected] of [
    ['archify/mcp/server.mjs', ['compatibility', 'package']],
    ['server.json', []],
    ['docs/mcp.md', ['website']],
    ['archify/story/story-primitives.mjs', ['compatibility', 'generated', 'browser', 'webm', 'package']],
    ['archify/story/story-pptx.mjs', ['compatibility', 'generated', 'browser', 'webm', 'package']],
    ['scripts/build-action-mirror.mjs', []],
    ['integrations/github-action/action.yml', []],
    ['integrations/github-action/MARKETPLACE.md', []],
    ['integrations/github-action/mirror/archify.mjs', []],
    ['scripts/build-npm-packages.mjs', []],
    ['scripts/build-homebrew-formula.mjs', []],
    ['docs/distribution-npm-homebrew.md', ['website']],
  ]) {
    const plan = devPr(source);
    assert.equal(plan.scope, 'core', source);
    assert.deepEqual(gates.filter(gate => plan[gate]), expected, source);
  }
  const mixed = devPr('archify/mcp/server.mjs', 'docs/mcp.md', 'integrations/github-action/action.yml');
  assert.ok(mixed.package && mixed.website && mixed.compatibility);
  for (const unknown of ['archify/mcp/other.mjs', 'archify/story/other.mjs', 'scripts/build-action-other.mjs',
    'integrations/github-action/run.mjs', 'integrations/github-action/other.md', 'server.local.json']) {
    assert.equal(devPr('server.json', unknown).scope, 'full', unknown);
  }
});

test('shared renderer semantics keep renderer ownership and all shared gates', () => {
  const consumers = {
    'svg-semantics': ['settled-flow', 'drilldown-navigation', 'svg-bake', 'animation'],
    'diagram-semantics': ['explainer-validation', 'passport-explanation', 'relationship-permalink', 'reference-bundle-repairs'],
  };
  for (const [name, suites] of Object.entries(consumers)) {
    const plan = classifyPaths([`archify/renderers/shared/${name}.mjs`]);
    assert.equal(plan.scope, 'core', name);
    assert.ok(plan.owners.includes('renderer'), name);
    assert.deepEqual(plan.changedTests, [], name);
    assert.ok(plan.generated && plan.browser && plan.package && plan.compatibility, name);
    assert.equal(plan.windows, false, name);
    assert.equal(plan.webm, name === 'svg-semantics', name);
    assert.equal(plan.webmProfile, 'full', name);
    const expected = suites.map(suite => `test/${suite}.test.mjs`).sort();
    assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, [...expected, 'test/readme-showcase.test.mjs']), expected);
  }
});

test('site content and GEO notes keep the published install brief in sync without selecting media', () => {
  const note = 'journal/geo-2026-11/offsite-playbook-global.md';
  const brief = classifyPaths([note, 'llms.txt']);
  assert.equal(brief.scope, 'core');
  assert.ok(brief.website && !brief.webm && !brief.package);
  assert.deepEqual(selectAffectedTests(brief.owners, [], ['test/llms-txt.test.mjs', 'test/export-browser.test.mjs']), ['test/llms-txt.test.mjs']);
  const site = classifyPaths([note, 'website/src/data/faq-facts.mjs']);
  assert.equal(site.scope, 'core');
  assert.ok(site.website && !site.webm && !site.package);
  assert.ok(classifyPaths([note, 'viewer/export.js']).webm);
  assert.ok(classifyPaths([note, 'journal/geo-2026-11/tool.mjs']).webm);
});

test('Atlas-only changes keep CLI, overlay, browser and package checks without unrelated gates', () => {
  const paths = ['archify/modules/code-analysis/overlay/client/atlas.js',
    'archify/modules/code-analysis/docs/USAGE.md', 'test/code-analysis-browser.test.mjs'];
  const plan = classifyPaths(paths);
  assert.equal(plan.scope, 'core');
  assert.equal(plan.codeAnalysis, false);
  assert.equal(plan.browserProfile, 'atlas');
  assert.deepEqual(plan.owners, ['atlas']);
  assert.ok(plan.browser && plan.package);
  assert.ok(!plan.webm && !plan.website && !plan.windows);
  assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, [
    'test/browser-gate.test.mjs', 'test/code-analysis.test.mjs', 'test/code-analysis-browser.test.mjs',
    'test/export-browser.test.mjs',
  ]), ['test/browser-gate.test.mjs', 'test/code-analysis-browser.test.mjs', 'test/code-analysis.test.mjs']);
  assert.equal(workflow.jobs.scope.outputs.browserProfile, '${{ steps.classify.outputs.browserProfile }}');
  assert.equal(classifyPaths([...paths, 'viewer/css/01-theme.css']).browserProfile, 'full');
  assert.equal(classifyPaths([...paths, 'viewer/fonts.css']).browserProfile, 'full');
  assert.equal(classifyPaths([...paths, 'test/export-browser.test.mjs']).browserProfile, 'full');
  for (const extra of ['archify/modules/code-analysis/extract/ts/index.mjs',
    'archify/modules/code-analysis/overlay/inject.mjs']) {
    const mixed = classifyPaths([...paths, extra]);
    assert.equal(mixed.scope, 'core', extra);
    assert.equal(mixed.codeAnalysis, true, extra);
    assert.equal(mixed.windows, true, extra);
    assert.equal(mixed.browserProfile, 'atlas', extra);
  }
  const atlas3d = classifyPaths([...paths, 'archify/modules/code-analysis/overlay/client/atlas3d.js']);
  assert.equal(atlas3d.scope, 'full');
  assert.equal(atlas3d.browserProfile, 'full');
  assert.equal(classifyPaths(['test/story-browser.test.mjs']).webm, true);
});

test('independent browser test edits run the exact suites once with their owned runtime', () => {
  const i18n = 'test/i18n-browser.test.mjs';
  const desktop = 'test/desktop-reader-browser.test.mjs';
  const story = 'test/story-browser.test.mjs';
  const browserGate = 'test/browser-gate.test.mjs';
  const available = [i18n, desktop, story, browserGate];
  for (const [files, expectedBrowser, expectedWebm] of [
    [[i18n], [i18n], false],
    [[story], [], true],
    [[i18n, desktop, story], [i18n, desktop], true],
  ]) {
    const plan = classifyPaths(files);
    assert.equal(plan.scope, 'core');
    assert.equal(plan.browserProfile, expectedBrowser.length ? 'changed' : 'full');
    assert.equal(plan.browser, expectedBrowser.length > 0);
    assert.deepEqual(plan.browserTests, expectedBrowser);
    assert.equal(plan.webm, expectedWebm);
    assert.equal(plan.webmProfile, expectedWebm ? 'story' : 'full');
    assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, available), [browserGate]);
  }

  const grid = classifyPaths([i18n, 'archify/renderers/erd/grid.mjs']);
  assert.ok(grid.browserTests.includes(i18n) && grid.browserTests.includes('test/class-motion-browser.test.mjs'));
  assert.deepEqual(grid.changedTests, [browserGate]);

  for (const extra of ['viewer/css/01-theme.css', 'viewer/fonts.css', 'test/new-browser.test.mjs',
    'test/helpers/browser.mjs', 'test/fixtures/viewer.html', 'CONTRIBUTING.md']) {
    const plan = classifyPaths([i18n, extra]);
    assert.equal(plan.browserProfile, 'full', extra);
    assert.equal(plan.browser, true, extra);
    assert.deepEqual(plan.browserTests, [], extra);
    assert.ok(plan.changedTests.includes(i18n), extra);
  }
});

test('Viewer interaction changes keep artifact coverage and use Chrome for Story', () => {
  const source = 'viewer/intent-trace.js';
  const template = 'archify/assets/template.html';
  const storyGolden = 'examples/workflow-agent-tool-call-rendered.html';
  const rebuilt = [source, template, storyGolden, 'examples/checkout-platform-delta.html'];
  for (const paths of [[source], rebuilt]) {
    const plan = classifyPaths(paths);
    assert.equal(plan.scope, 'core');
    assert.ok(plan.generated && plan.browser && plan.webm && plan.package);
    assert.equal(plan.webmProfile, 'viewer');
  }
  const treeOnly = classifyPaths(['viewer/tree-branches.js', template, storyGolden]);
  assert.ok(treeOnly.generated && treeOnly.browser && treeOnly.package);
  assert.equal(treeOnly.webm, false);
  for (const css of ['viewer/css/01-theme.css', 'viewer/fonts.css']) {
    const plan = classifyPaths([css]);
    assert.deepEqual(plan.owners, ['viewer', 'viewer-artifacts'], css);
    assert.ok(plan.generated && plan.browser && plan.webm && plan.package, css);
    assert.equal(plan.webmProfile, 'full', css);
  }
  for (const extra of ['viewer/css/01-theme.css', 'viewer/fonts.css', 'viewer/export.js', 'viewer/motion-governor.js',
    'archify/renderers/workflow/render-workflow.mjs', 'archify/examples/agent-tool-call.workflow.json',
    'archify/story/story-export.js', 'test/story-browser.test.mjs', 'test/fixtures/unknown.json',
    'archify/assets/generated-unknown.js']) {
    const mixed = classifyPaths([...rebuilt, extra]);
    assert.ok(mixed.webm, extra);
    assert.equal(mixed.webmProfile, 'full', extra);
  }
  const unattributed = classifyPaths([template]);
  assert.ok(unattributed.webm && unattributed.generated);
  assert.equal(unattributed.webmProfile, 'full');
  assert.equal(classifyPaths([storyGolden]).webmProfile, 'story');
});

test('Viewer CSS and template changes select embedded artifact freshness without a full regression', () => {
  const freshness = ['test/generated-artifact-xml.test.mjs', 'test/gallery.test.mjs', 'test/readme-showcase.test.mjs', 'test/architecture-delta.test.mjs'];
  const available = [...freshness,
    'test/readme-support.test.mjs', 'test/cursor-onboarding.test.mjs',
    'test/llms-txt.test.mjs', 'test/workflow-compiler.test.mjs'];
  for (const name of ['viewer/css/07-focus.css', 'viewer/template.source.html', 'archify/assets/template.html', 'viewer/tree-branches.js']) {
    const plan = classifyPaths([name]);
    assert.equal(plan.scope, 'core', name);
    assert.ok(plan.owners.includes('viewer') && plan.owners.includes('viewer-artifacts'), name);
    assert.deepEqual(plan.changedTests, [], name);
    assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, available), freshness.slice().sort(), name);
  }
  const readme = classifyPaths(['viewer/README.md']);
  assert.deepEqual(readme.owners, ['viewer']);
  assert.deepEqual(selectAffectedTests(readme.owners, readme.changedTests, available), []);
  const license = 'archify/assets/JetBrainsMono-OFL.txt';
  const font = classifyPaths([license]);
  assert.equal(font.scope, 'core', license);
  assert.deepEqual(font.owners, ['viewer'], license);
  assert.deepEqual(selectAffectedTests(font.owners, font.changedTests, available), [], license);
});

test('media fixtures and Story inputs select the check that reads them', () => {
  for (const [source, profile] of [
    ['archify/story/story-container.js', 'story'],
    ['archify/story/story-primitives.mjs', 'story'],
    ['archify/story/story-pptx.mjs', 'story'],
    ['archify/renderers/shared/svg-bake.mjs', 'story'],
    ['archify/schemas/story-choreography.schema.json', 'story'],
    ['examples/checkout-platform-delta.html', 'viewer'],
    ['archify/examples/production-deployment.architecture.json', 'viewer'],
    ['archify/examples/agent-tool-call.workflow.json', 'full'],
    ['archify/examples/checkout-request.waterfall.json', 'story'],
  ]) {
    const plan = classifyPaths([source]);
    assert.ok(plan.webm, source);
    assert.equal(plan.webmProfile, profile, source);
  }
  const siteFixture = classifyPaths(['test/site-language-continuity.test.mjs']);
  assert.equal(siteFixture.website, true);
  assert.equal(siteFixture.webm, false);
});

test('pure code-analysis changes keep analysis shards, root and Atlas coverage without unrelated lanes', () => {
  const browser = 'test/code-analysis-browser.test.mjs';
  const node = 'test/code-analysis.test.mjs';
  const paths = ['archify/modules/code-analysis/extract/py/parser.mjs', 'CHANGELOG.md', browser, node];
  const plan = classifyPaths(paths);
  assert.equal(plan.scope, 'core');
  assert.equal(plan.codeAnalysis, true);
  assert.deepEqual(plan.owners, ['code-analysis', 'changelog']);
  assert.equal(plan.browserProfile, 'atlas');
  assert.ok(plan.browser && plan.package && plan.windows && plan.compatibility);
  for (const gate of ['generated', 'webm', 'manifest', 'website']) assert.equal(plan[gate], false, gate);
  assert.ok(plan.changedTests.includes('test/browser-gate.test.mjs'));
  assert.ok(!plan.changedTests.includes(browser));
  assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, [
    'test/browser-gate.test.mjs', node, 'test/finalize.test.mjs',
    'test/repository-directory-evidence.test.mjs', 'test/export-browser.test.mjs',
  ]), ['test/browser-gate.test.mjs', node, 'test/finalize.test.mjs', 'test/repository-directory-evidence.test.mjs']);
  const browserFiles = new Set(browserTestFiles.map(file => `test/${file}`));
  const nodeInventory = fs.readdirSync(path.join(repoRoot, 'test'))
    .filter(file => /^code-analysis.*\.test\.mjs$/.test(file) && !browserFiles.has(`test/${file}`))
    .map(file => `test/${file}`);
  assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, nodeInventory), nodeInventory);
  for (const language of ['py', 'rust', 'go', 'cpp', 'c']) {
    const independent = classifyPaths([`archify/modules/code-analysis/extract/${language}/parser.mjs`]);
    assert.equal(independent.scope, 'core', language);
    assert.equal(independent.codeAnalysis, true, language);
    assert.equal(independent.windows, false, language);
    assert.ok(independent.browser && independent.package && independent.compatibility, language);
    assert.equal(independent.generated, false, language);
    assert.equal(independent.webm, false, language);
    assert.equal(independent.website, false, language);
  }
  for (const source of ['archify/modules/code-analysis/extract/java/parser.mjs',
    'archify/modules/code-analysis/extract/ts/parser.mjs',
    'archify/modules/code-analysis/extract/shared/parser.mjs',
    'archify/modules/code-analysis/lib/parser.mjs',
    'archify/modules/code-analysis/overlay/inject.mjs',
    'archify/modules/code-analysis/bin/task.mjs', 'benchmarks/java-binding-probe/probe.mjs', node]) {
    const native = classifyPaths([source]);
    assert.equal(native.scope, 'core', source);
    assert.equal(native.codeAnalysis, true, source);
    assert.equal(native.windows, true, source);
    assert.equal(native.browserProfile, 'atlas', source);
    assert.equal(native.compatibility, true, source);
  }
  const browserOnly = classifyPaths([browser]);
  assert.equal(browserOnly.scope, 'core');
  assert.equal(browserOnly.codeAnalysis, false);
  assert.equal(browserOnly.browserProfile, 'changed');
  assert.deepEqual(browserOnly.browserTests, [browser]);
  const mixedBrowserOnly = classifyPaths([browser, 'test/export-browser.test.mjs']);
  assert.equal(mixedBrowserOnly.scope, 'core');
  assert.equal(mixedBrowserOnly.codeAnalysis, false);
  assert.equal(mixedBrowserOnly.browserProfile, 'changed');
  assert.deepEqual(mixedBrowserOnly.browserTests, [browser, 'test/export-browser.test.mjs']);
});

test('mixed code-analysis changes fail closed to every regression lane', () => {
  for (const source of ['archify/modules/code-analysis/extract/py/parser.mjs', 'test/code-analysis.test.mjs',
    'benchmarks/java-binding-probe/probe.mjs']) {
    for (const extra of ['viewer/css/01-theme.css', 'archify/renderers/workflow/render-workflow.mjs',
      'archify/assets/template.html', 'package.json', '.github/workflows/ci.yml', 'unknown.txt']) {
      const plan = classifyPaths([source, extra]);
      assert.equal(plan.scope, 'full', extra);
      assert.equal(plan.codeAnalysis, false, extra);
      assert.equal(plan.browserProfile, 'full', extra);
      assert.ok(plan.generated && plan.browser && plan.webm && plan.package && plan.windows && plan.compatibility, extra);
    }
  }
});

test('isolated Explainer rendering changes run its Node and Chrome cases and retain package smoke', () => {
  const browser = 'test/explainer-browser.test.mjs';
  const embeds = 'test/explainer-embeds-browser.test.mjs';
  const files = ['archify/explainer/reader.js', 'archify/explainer/diagrams.mjs', 'archify/explainer/render.mjs',
    'test/explainer-renderer.test.mjs', browser];
  const plan = classifyPaths(files);
  assert.equal(plan.scope, 'core');
  assert.deepEqual(plan.owners, ['explainer']);
  assert.deepEqual(plan.browserTests, [browser, embeds]);
  assert.deepEqual(classifyPaths(['archify/explainer/reader.js']).browserTests, [browser, embeds]);
  assert.equal(plan.browserProfile, 'changed');
  assert.ok(plan.browser && plan.package);
  assert.ok(plan.website);
  for (const gate of ['generated', 'webm', 'windows', 'manifest']) assert.equal(plan[gate], false, gate);
  const available = [browser, embeds, 'test/explainer-renderer.test.mjs', 'test/explainer-cli.test.mjs',
    'test/explainer-input-publication.test.mjs', 'test/repository-evidence-replacement.test.mjs'];
  assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, available),
    ['test/explainer-cli.test.mjs', 'test/explainer-input-publication.test.mjs', 'test/explainer-renderer.test.mjs']);
  assert.equal(classifyPaths([...files, 'docs/cases/explainer/first-rental.archify.md']).website, true);
  const fullPaths = [];
  const sources = classifyPaths([...files, 'archify/explainer/sources.mjs'], file => fullPaths.push(file));
  assert.equal(sources.scope, 'full');
  assert.ok(fullPaths.includes('archify/explainer/reader.js'));
  assert.ok(sources.windows && !sources.webm);
  for (const extra of ['archify/bin/archify.mjs',
    'archify/renderers/shared/generated-validators.mjs', 'archify/assets/template.html',
    'test/helpers/unknown.mjs']) {
    const mixed = classifyPaths([...files, extra]);
    assert.equal(mixed.scope, 'full', extra);
    assert.ok(mixed.webm && mixed.windows, extra);
  }
});

test('locale catalog changes keep i18n, golden, package and website checks without full regression', () => {
  const browser = ['test/i18n-browser.test.mjs', 'test/i18n-locales-browser.test.mjs'];
  for (const files of [['archify/locales/zh-CN.json'], ['archify/locales/pt-BR.json', 'archify/locales/manifest.json',
    'archify/locales/README.md', 'test/i18n.test.mjs']]) {
    const plan = classifyPaths(files);
    assert.equal(plan.scope, 'core', files.join());
    assert.deepEqual(plan.owners, ['locales']);
    assert.ok(plan.generated && plan.browser && plan.package && plan.website, files.join());
    for (const gate of ['webm', 'windows', 'manifest']) assert.equal(plan[gate], false, gate);
    assert.equal(plan.browserProfile, 'changed');
    assert.deepEqual(plan.browserTests, browser);
  }
  const available = ['test/i18n.test.mjs', 'test/erd-i18n.test.mjs', 'test/new-type-translations.test.mjs',
    'test/architecture-delta-translations.test.mjs', 'test/action-mirror-bundle.test.mjs',
    'test/code-analysis.test.mjs', 'test/architecture-layers.test.mjs'];
  const plan = classifyPaths(['archify/locales/ja.json']);
  assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, available), available.slice(0, 5).sort());
  const story = classifyPaths(['archify/locales/ja.json', 'test/story-browser.test.mjs']);
  assert.equal(story.scope, 'core');
  assert.ok(story.webm && story.webmProfile === 'story');
  assert.deepEqual(story.browserTests, browser);
  assert.deepEqual(story.changedTests, ['test/browser-gate.test.mjs']);
  for (const files of [['archify/locales/en.json'], ['archify/locales/en.json', 'archify/locales/ja.json'],
    ['archify/locales/en.json', 'test/i18n-browser.test.mjs', 'test/story-browser.test.mjs']]) {
    const english = classifyPaths(files);
    assert.equal(english.scope, 'core', files.join());
    assert.deepEqual(english.owners, ['locales']);
    assert.ok(english.generated && english.browser && english.package && english.website, files.join());
    assert.equal(english.browserProfile, 'full', files.join());
    assert.deepEqual(english.browserTests, []);
    assert.deepEqual(english.changedTests, files.length === 3 ? ['test/browser-gate.test.mjs'] : []);
  }
  const renderer = classifyPaths(['archify/locales/ja.json', 'archify/renderers/erd/erd-svg.mjs']);
  assert.equal(renderer.scope, 'core');
  assert.equal(renderer.browserProfile, 'full');
  for (const extra of ['archify/locales/nested/ja.json', 'archify/bin/archify.mjs', 'pnpm-lock.yaml']) {
    assert.equal(classifyPaths(['archify/locales/ja.json', extra]).scope, 'full', extra);
  }
});

test('DeepSeek Harness documentation runs the integration docs contract without Archify product lanes', () => {
  const files = ['integrations/deepseek-harness/README.md', 'integrations/deepseek-harness/test/docs-contract.test.mjs'];
  for (const paths of [files, [files[1]]]) {
    const plan = classifyPaths(paths);
    assert.equal(plan.scope, 'docs');
    assert.deepEqual(plan.owners, ['dsh-docs']);
    for (const gate of ['generated', 'browser', 'webm', 'package', 'windows', 'manifest', 'website']) {
      assert.equal(plan[gate], false, gate);
    }
  }
  assert.equal(classifyPaths([...files, 'integrations/deepseek-harness/package.json']).scope, 'full');
  assert.equal(classifyPaths([...files, 'archify.zip']).scope, 'full');
  for (const viewerSource of ['viewer/css/01-theme.css', 'viewer/fonts.css']) {
    const mixed = classifyPaths([...files, viewerSource]);
    assert.ok(mixed.owners.includes('dsh-docs') && mixed.generated && mixed.browser && mixed.webm && mixed.package);
  }
});

test('five README languages and changelog use documentation checks and preserve mixed product gates', () => {
  const readmes = ['README.md', 'README_EN.md', 'README_ZH.md', 'README_JA.md', 'README_KO.md'];
  const available = ['readme-showcase', 'readme-support', 'cursor-onboarding', 'llms-txt', 'skill-metadata',
    'preview-contract', 'community-proof-intake', 'real-repository-proof', 'workflow-compiler']
    .map(name => `test/${name}.test.mjs`);
  for (const file of readmes) {
    const plan = classifyPaths([file]);
    assert.equal(plan.scope, 'docs', file);
    assert.deepEqual(selectAffectedTests(plan.owners, [], available), available.slice(0, -1).sort());
    for (const gate of ['generated', 'browser', 'webm', 'package', 'windows', 'manifest', 'website']) assert.equal(plan[gate], false, `${file}: ${gate}`);
  }
  assert.deepEqual(
    selectAffectedTests(classifyPaths(['CONTRIBUTING.md']).owners, [], [...available, 'test/compatibility-gate.test.mjs', 'test/release-docs-contract.test.mjs', 'test/release-package-gates.test.mjs']),
    ['test/community-proof-intake.test.mjs', 'test/compatibility-gate.test.mjs', 'test/release-docs-contract.test.mjs'],
  );
  const evidenceOnly = classifyPaths(['docs/evidence/review/shot.png']);
  assert.deepEqual(selectAffectedTests(evidenceOnly.owners, [], available), ['test/community-proof-intake.test.mjs']);
  assert.equal(evidenceOnly.website, false);
  assert.deepEqual(selectAffectedTests(classifyPaths(['docs/assets/community/qq.svg']).owners, [], available), ['test/readme-showcase.test.mjs']);
  const changelog = classifyPaths(['CHANGELOG.md']);
  assert.equal(changelog.scope, 'docs');
  assert.deepEqual(selectAffectedTests(changelog.owners, [], available), []);
  assert.equal(classifyPaths([...readmes, 'CHANGELOG.md']).scope, 'docs');
  const mixed = classifyPaths(['README_KO.md', 'CHANGELOG.md', 'archify/renderers/workflow/render-workflow.mjs']);
  assert.equal(mixed.scope, 'core');
  assert.ok(mixed.generated && mixed.browser && mixed.package);
  assert.deepEqual(selectAffectedTests(mixed.owners, [], available), available.slice().sort());
  assert.equal(classifyPaths(['README_JA.md', 'test/readme-support.test.mjs']).scope, 'core');
  for (const file of ['README_FR.md', 'CHANGELOG_ZH.md', 'archify/README.md']) assert.equal(classifyPaths([file]).scope, 'full', file);
});

test('review files run their documentation contracts without opting adjacent paths out of full CI', () => {
  const available = fs.readdirSync(path.join(repoRoot, 'test'))
    .filter(name => name.endsWith('.test.mjs')).map(name => `test/${name}`);
  const selected = plan => selectAffectedTests(plan.owners, plan.changedTests, available);
  const policy = ['test/community-proof-intake.test.mjs'];
  const skill = ['test/skill-installation.test.mjs', 'test/skill-metadata.test.mjs'];
  const review = '.agents/skills/archify-review/SKILL.md';
  const template = '.github/PULL_REQUEST_TEMPLATE.md';
  const full = {
    scope: 'full', codeAnalysis: false, browserProfile: 'full', browserTests: [], webmProfile: 'full',
    owners: [], changedTests: [], generated: true, browser: true, webm: true, package: true,
    windows: false, manifest: true, website: true, compatibility: true, browserShards: [1, 2, 3, 4, 5, 6],
    nodeMatrix: false, nativePackage: false, cloudflare: false, cloudflareFull: false,
  };
  // Unknown paths retain the previous fallback for these files on dev PRs.
  for (const file of ['.coderabbit.yml', '.github/other.md', '.agents/skills/other/SKILL.md']) {
    assert.deepEqual(devPr(file), full, file);
    assert.deepEqual(selected(devPr(file)), []);
  }
  for (const [paths, owners, tests] of [
    [['CLAUDE.md'], ['policy'], policy],
    [['REVIEW.md'], ['policy'], policy],
    [['.coderabbit.yaml'], ['policy'], policy],
    [[template], ['policy'], policy],
    [[review], ['review-skill'], skill],
    [[template, review], ['policy', 'review-skill'], [...policy, ...skill]],
  ]) {
    const plan = devPr(...paths);
    assert.deepEqual(plan, {
      ...full, scope: 'docs', owners, generated: false, browser: false, webm: false,
      package: false, manifest: false, website: false, compatibility: false,
    }, paths.join(', '));
    assert.deepEqual(selected(plan), tests);
    const push = comparisonPlan({ event: 'push', ref: 'refs/heads/dev', base: 'a'.repeat(40) },
      () => paths.map(name => `M\0${name}\0`).join(''));
    assert.deepEqual(push, plan);
    const mixed = devPr(...paths, 'archify/renderers/workflow/render-workflow.mjs');
    assert.equal(mixed.scope, 'core');
    assert.ok(mixed.generated && mixed.browser && mixed.package && mixed.compatibility);
    for (const file of tests) assert.ok(selected(mixed).includes(file), file);
    assert.equal(devPr(...paths, '.github/workflows/ci.yml').scope, 'full');
  }
});

test('documentation workflow installs parser dependencies and runs the affected contracts', () => {
  const steps = workflow.jobs.scope.steps;
  const install = steps.findIndex(step => step.name === 'Install documentation check dependencies');
  const check = steps.findIndex(step => step.name === 'Check affected documentation contracts');
  assert.ok(install >= 0 && check > install);
  assert.match(steps[install].if, /scope == 'docs'/);
  assert.match(steps[install].if, /'readme'/);
  assert.match(steps[install].if, /'changelog'/);
  assert.match(steps[install].if, /'policy'/);
  assert.match(steps[install].if, /'review-skill'/);
  assert.match(steps[install].if, /'compatibility-gate'/);
  assert.match(steps[install].run, /^pnpm --filter archify-repository install --frozen-lockfile\b/);
  assert.equal(steps[install].if, steps[install - 1].if, 'setup-pnpm and install dependencies must share the same docs owners condition');
  assert.equal(steps[check].if, "steps.classify.outputs.scope == 'docs'");
  assert.equal(steps[check].run, 'node scripts/run-affected-tests.mjs');
  assert.equal(steps[check].env.CI_TEST_OWNERS, '${{ steps.classify.outputs.owners }}');
});

test('Windows-only regressions retain native coverage and provision the package job for delivery-lock tests', () => {
  for (const file of ['test/repository-evidence-replacement.test.mjs', 'test/cli-delivery-lock.test.mjs']) {
    const plan = classifyPaths([file]);
    assert.equal(plan.scope, 'core', file);
    assert.equal(plan.windows, true, file);
    assert.deepEqual(plan.changedTests, [file]);
    assert.equal(plan.browser, false, file);
    assert.equal(plan.package, false, file);
  }
  const steps = workflow.jobs['package-smoke'].steps;
  for (const action of ['actions/checkout', 'actions/setup-node']) {
    const step = steps.find(step => step.uses?.startsWith(`${action}@`));
    assert.equal(step.if, "needs.scope.outputs.package == 'true' || (needs.scope.outputs.windows == 'true' && runner.os != 'Linux')");
  }
});

test('Story filesystem and process owners retain full regression and Windows gates', () => {
  for (const file of ['output.mjs', 'tool.mjs', 'cli.mjs', 'choreography-plan.mjs']) {
    const plan = classifyPaths([`archify/story/${file}`]);
    assert.equal(plan.scope, 'full', file);
    assert.equal(plan.windows, true, file);
  }
  const mixed = devPr('archify/story/story-pptx.mjs', 'archify/story/cli.mjs', 'archify/story/tool.mjs');
  assert.equal(mixed.scope, 'full');
  assert.ok(mixed.windows && mixed.webm);
});

test('recipe, schema and shared renderer owners include their real source consumers', () => {
  const available = ['test/guide.test.mjs', 'test/gallery.test.mjs', 'test/engineering-profile.test.mjs', 'test/legend-contract.test.mjs', 'test/generate-validators.test.mjs'];
  const recipe = classifyPaths(['archify/recipes/scenarios.mjs']);
  assert.equal(recipe.scope, 'core');
  assert.equal(recipe.website, true);
  assert.deepEqual(selectAffectedTests(recipe.owners, [], available), available.slice(0, 2).sort());
  const shared = classifyPaths(['archify/renderers/shared/engineering-profiles.mjs', 'archify/renderers/shared/legend.mjs']);
  const selected = selectAffectedTests(shared.owners, [], available);
  assert.ok(selected.includes('test/engineering-profile.test.mjs'));
  assert.ok(selected.includes('test/legend-contract.test.mjs'));
  const schema = classifyPaths(['archify/schemas/workflow.schema.json']);
  assert.equal(schema.scope, 'core');
  assert.ok(selectAffectedTests(schema.owners, [], available).includes('test/generate-validators.test.mjs'));
  const storySchema = classifyPaths(['archify/schemas/story-choreography.schema.json']);
  assert.equal(storySchema.scope, 'core');
  assert.ok(storySchema.owners.includes('schema') && storySchema.generated && storySchema.browser && storySchema.package);
  const storyMod = classifyPaths(['archify/story/story-svg.mjs']);
  assert.equal(storyMod.scope, 'core');
  assert.ok(storyMod.owners.includes('viewer') && storyMod.generated && storyMod.browser && storyMod.webm && storyMod.package);
});

test('shared SVG parser changes retain the public checker suite without selecting unrelated tests', () => {
  const available = ['test/svg-path-analysis.test.mjs', 'test/svg-path-checker.test.mjs',
    'test/cli.test.mjs', 'test/readme-showcase.test.mjs'];
  const plan = classifyPaths(['archify/renderers/shared/svg-path-analysis.mjs']);
  assert.equal(plan.scope, 'core');
  assert.deepEqual(plan.changedTests, []);
  assert.ok(plan.generated && plan.browser && plan.package);
  assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, available), available.slice(0, 2));

  const prose = classifyPaths(['README.md']);
  assert.deepEqual(selectAffectedTests(prose.owners, prose.changedTests, available), ['test/readme-showcase.test.mjs']);
});

test('review export and PR pack changes retain their offline, export and sandbox suites', () => {
  const available = ['test/pr-pack.test.mjs', 'test/pr-attach.test.mjs', 'test/pr-attach-gitlab.test.mjs', 'test/svg-bake.test.mjs',
    'test/svg-export-img-browser.test.mjs', 'test/change-marks.test.mjs', 'test/cli.test.mjs', 'test/workflow-compiler.test.mjs'];
  for (const source of ['archify/renderers/shared/svg-export.mjs', 'archify/pr/attach.mjs']) {
    const plan = classifyPaths([source]);
    assert.equal(plan.scope, 'core', source);
    assert.deepEqual(plan.owners, ['pr']);
    assert.ok(plan.browser && plan.package, source);
    assert.equal(plan.generated, false);
    assert.deepEqual(selectAffectedTests(plan.owners, [], available), available.slice(0, 6).sort());
  }
  const marks = classifyPaths(['archify/renderers/shared/change-marks.mjs']);
  assert.deepEqual(marks.owners, ['renderer']);
  assert.ok(marks.generated && marks.browser && marks.package);
  assert.ok(selectAffectedTests(marks.owners, [], available).includes('test/change-marks.test.mjs'));
  const guide = classifyPaths(['archify/references/pr-review.md']);
  assert.equal(guide.scope, 'core');
  assert.deepEqual(guide.owners, ['pr', 'authoring']);
  assert.ok(guide.generated && guide.package);
  assert.equal(guide.website, false);
  const consumers = ['test/pr-pack.test.mjs', 'test/skill-metadata.test.mjs'];
  assert.deepEqual(selectAffectedTests(guide.owners, guide.changedTests, [...consumers, 'test/cli.test.mjs']), consumers);
});

test('individual documentation inputs select the Node suites that read them alongside website checks', () => {
  const release = 'test/release-package-gates.test.mjs';
  const layout = 'test/explainer-layout.test.mjs';
  const privacy = 'test/explainer-privacy-trim.test.mjs';
  const available = [release, layout, privacy, 'test/explainer-cli.test.mjs', 'test/skill-installation.test.mjs'];
  for (const [source, expected] of [
    ['docs/cases/explainer/p99-tail-latency.archify.md', [privacy]],
    ['docs/specs/explainer/examples/comparison.md', [layout]],
    ['docs/specs/explainer/examples/mechanism.md', [layout]],
    ['docs/specs/explainer/examples/diagram.md', [layout]],
    ['docs/specs/explainer.md', []],
  ]) {
    const plan = classifyPaths([source]);
    assert.equal(plan.scope, 'core', source);
    assert.ok(plan.website, source);
    assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, available), expected, source);
  }
  const metrics = classifyPaths(['docs/artifact-install-v2-measurement.md']);
  assert.equal(metrics.scope, 'core');
  assert.ok(metrics.website);
  assert.ok(metrics.owners.includes('start-metrics'));
  const contributing = classifyPaths(['CONTRIBUTING.md']);
  assert.equal(contributing.scope, 'docs');
  assert.ok(contributing.owners.includes('compatibility-gate'));
  assert.ok(contributing.owners.includes('release-docs'));
});

test('shared SVG baking and Story primitives run both PR export and Story regression gates', () => {
  const affected = ['test/pr-pack.test.mjs', 'test/svg-bake.test.mjs', 'test/story-choreography.test.mjs',
    'test/story-choreography-browser.test.mjs'].sort();
  for (const source of ['archify/renderers/shared/svg-bake.mjs', 'archify/story/story-primitives.mjs']) {
    const plan = classifyPaths([source]);
    assert.equal(plan.scope, 'core', source);
    assert.deepEqual(plan.owners, ['pr', 'viewer'], source);
    assert.ok(plan.generated && plan.browser && plan.webm && plan.package, source);
    assert.deepEqual(selectAffectedTests(plan.owners, [], [...affected, 'test/cli.test.mjs']), affected, source);
  }
  assert.deepEqual(classifyPaths(['archify/story/story-svg.mjs']).owners, ['viewer']);
});

test('companion PR skill changes keep PR authoring suites without packaging or browser gates', () => {
  const available = ['test/skill-metadata.test.mjs', 'test/skill-installation.test.mjs',
    'test/pr-pack.test.mjs', 'test/pr-attach.test.mjs', 'test/cli.test.mjs'];
  for (const source of ['archify-pr/SKILL.md', 'archify-pr/bin/archify-pr.mjs',
    'archify-pr/references/pr-workflow.md', 'archify-pr/LICENSE']) {
    const plan = classifyPaths([source]);
    assert.equal(plan.scope, 'core', source);
    assert.deepEqual(plan.owners, ['pr', 'authoring'], source);
    assert.ok(plan.generated, source);
    assert.equal(plan.browser, false);
    assert.equal(plan.webm, false);
    assert.equal(plan.package, false);
    assert.equal(plan.website, false);
    assert.deepEqual(plan.changedTests, []);
    const selected = selectAffectedTests(plan.owners, [], available);
    for (const test of ['test/skill-metadata.test.mjs', 'test/skill-installation.test.mjs',
      'test/pr-pack.test.mjs', 'test/pr-attach.test.mjs']) {
      assert.ok(selected.includes(test), `${source}: ${test}`);
    }
    assert.ok(!selected.includes('test/cli.test.mjs'), source);
  }
});

test('Architecture grid changes retain explicit placement regression coverage', () => {
  const available = ['test/grid.test.mjs', 'test/architecture-first-draft.test.mjs', 'test/cli.test.mjs'];
  const plan = classifyPaths(['archify/renderers/architecture/grid.mjs']);
  assert.equal(plan.scope, 'core');
  assert.ok(plan.generated && plan.browser && plan.package);
  const selected = selectAffectedTests(plan.owners, [], available);
  assert.ok(selected.includes('test/grid.test.mjs'));
  assert.ok(!selected.includes('test/cli.test.mjs'));
});

test('the grid shared by ERD and Class retains both modes and their compatibility checks', () => {
  const available = ['test/erd-rendering.test.mjs', 'test/class-rendering.test.mjs', 'test/tree-rendering.test.mjs'];
  const plan = classifyPaths(['archify/renderers/erd/grid.mjs']);
  assert.equal(plan.scope, 'core');
  assert.ok(plan.owners.includes('erd') && plan.owners.includes('class'));
  assert.deepEqual(selectAffectedTests(plan.owners, [], available), available.slice(0, 2).sort());
});

test('the router shared by Architecture, ERD and Class retains all three callers', () => {
  const available = ['test/architecture-first-draft.test.mjs', 'test/erd-rendering.test.mjs',
    'test/class-rendering.test.mjs', 'test/tree-rendering.test.mjs'];
  for (const file of ['routing.mjs', 'routing-geometry.mjs', 'routing-readability.mjs', 'routing-finished.mjs']) {
    const plan = classifyPaths([`archify/renderers/architecture/${file}`]);
    assert.equal(plan.scope, 'core');
    assert.ok(plan.generated && plan.browser && plan.package);
    assert.ok(['architecture', 'erd', 'class'].every(owner => plan.owners.includes(owner)));
    assert.deepEqual(selectAffectedTests(plan.owners, [], available), available.slice(0, 3).sort());
  }
});

test('renderer changes retain cross-mode public regressions even without changing those tests', () => {
  const regressions = ['test/automatic-port-spread.test.mjs', 'test/edge-label-color.test.mjs',
    'test/label-clearance.test.mjs', 'test/vertical-edge.test.mjs', 'test/node-icons.test.mjs', 'test/route-automatic-label-proximity.test.mjs'];
  const available = [...regressions, 'test/cli.test.mjs'];
  for (const source of ['archify/renderers/dataflow/render-dataflow.mjs',
    'archify/renderers/sequence/render-sequence.mjs', 'archify/renderers/architecture/render-architecture.mjs',
    'archify/renderers/shared/automatic-labels.mjs', 'archify/renderers/shared/geometry.mjs']) {
    const plan = classifyPaths([source]);
    assert.equal(plan.scope, 'core');
    assert.deepEqual(selectAffectedTests(plan.owners, [], available), regressions.slice().sort(), source);
  }
});

test('checked artifacts retain XML integrity and compare artifact regression coverage', () => {
  const available = ['test/generated-artifact-xml.test.mjs', 'test/architecture-delta.test.mjs'];
  for (const name of ['examples/checkout-platform-delta.html', 'docs/guide.html', 'archify/examples/rendered.html', 'docs/assets/example.svg']) {
    const plan = classifyPaths([name]);
    assert.equal(plan.scope, 'core');
    assert.ok(selectAffectedTests(plan.owners, [], available).includes('test/generated-artifact-xml.test.mjs'), name);
  }
  const delta = classifyPaths(['examples/checkout-platform-delta.html']);
  assert.ok(selectAffectedTests(delta.owners, [], available).includes('test/architecture-delta.test.mjs'));
});

test('site artifact inputs trigger website builds and generated SVG checks', () => {
  for (const file of ['archify/examples/production-deployment.architecture.json', 'archify/assets/template.html',
    'viewer/focus.js', 'archify/renderers/workflow/render-workflow.mjs', 'docs/cases/life/renting.sequence.json',
    'docs/cases/explainer/tls-first-visit.archify.md', 'website/src/data/published-cases.mjs', 'website/scripts/stage-public.mjs']) {
    const plan = classifyPaths([file]);
    assert.ok(plan.website, file);
    const suite = 'test/generated-artifact-xml.test.mjs';
    assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, [suite]), [suite], file);
  }
});

test('generated site outputs retain proof and handoff consumer checks', () => {
  const available = ['test/gallery.test.mjs', 'test/generated-artifact-xml.test.mjs'];
  const plan = classifyPaths(['website/src/data/gallery-presentation.mjs']);
  assert.deepEqual(plan.browserTests, ['test/visual-check.test.mjs']);
  assert.deepEqual(classifyPaths(['archify/examples/agent-run.lifecycle.json']).browserTests, plan.browserTests);
  assert.equal(plan.scope, 'core');
  assert.equal(plan.website, true);
  assert.deepEqual(selectAffectedTests(plan.owners, [], available), available.slice().sort());
  assert.ok(!classifyPaths(['docs/assets/ordinary.png']).owners.includes('site'));
});

test('unknown and delivery/build/fixture changes conservatively require every gate', () => {
  for (const paths of [[], ['unknown.txt'], ['scripts/ci-scope.mjs'], ['pnpm-lock.yaml'], ['.github/workflows/ci.yml'], ['archify/bin/archify.mjs'], ['archify/renderers/shared/atomic-output.mjs'], ['test/fixtures/input.json'], ['test/helpers.mjs']]) {
    const plan = classifyPaths(paths);
    assert.equal(plan.scope, 'full', `${paths}`);
    for (const gate of ['generated', 'browser', 'webm', 'package', 'windows', 'manifest', 'website']) assert.equal(plan[gate], true, `${paths}: ${gate}`);
  }
});

test('package archive resolver changes select their consumers without unrelated gates', () => {
  const available = ['test/package-archive.test.mjs', 'test/skill-installation.test.mjs',
    'test/cursor-onboarding.test.mjs', 'test/release-package-gates.test.mjs', 'test/workflow-compiler.test.mjs'];
  const plan = classifyPaths(['scripts/package-archive.mjs']);
  assert.equal(plan.scope, 'core');
  assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, available), available.slice(0, 4).sort());
  assert.equal(plan.windows, true);
  for (const gate of ['generated', 'browser', 'webm', 'package', 'website', 'manifest', 'compatibility']) assert.equal(plan[gate], false, gate);
  const testOnly = classifyPaths(['test/package-archive.test.mjs']);
  assert.deepEqual(selectAffectedTests(testOnly.owners, testOnly.changedTests, available), [available[0]]);
  assert.equal(testOnly.windows, false);
  assert.equal(testOnly.website, false);
  const mixed = classifyPaths(['scripts/package-archive.mjs', 'archify/bin/archify.mjs']);
  assert.equal(mixed.scope, 'full');
});

test('both DSH acceptance jobs build and supply their own candidate', () => {
  const dsh = parse(fs.readFileSync(new URL('../.github/workflows/dsh.yml', import.meta.url), 'utf8'));
  for (const event of ['pull_request', 'push']) {
    for (const file of ['package-archive.mjs', 'build-zip.sh', 'write-deterministic-zip.mjs']) {
      assert.ok(dsh.on[event].paths.includes(`scripts/${file}`), event);
    }
  }
  for (const job of ['distribution-acceptance', 'adapter-release']) {
    const step = dsh.jobs[job].steps.find(step => step.run?.includes('distribution-acceptance.mjs'));
    assert.equal(step.shell, 'bash');
    assert.match(step.run, /scripts\/build-zip\.sh ("\$RUNNER_TEMP\/archify\.zip")\s+node .*distribution-acceptance\.mjs --archive \1/);
  }
});

test('new changed tests run, deleted tests do not, and invalid selectors fail', () => {
  const changed = ['test/new-behavior.test.mjs', 'test/deleted.test.mjs'];
  const plan = classifyPaths(changed);
  assert.equal(plan.scope, 'core');
  const available = ['test/new-behavior.test.mjs', 'test/workflow-compiler.test.mjs', 'test/update-notifier.test.mjs'];
  assert.deepEqual(selectAffectedTests([], plan.changedTests, available), ['test/new-behavior.test.mjs']);
  assert.deepEqual(selectAffectedTests(['workflow'], changed, available), ['test/new-behavior.test.mjs', 'test/workflow-compiler.test.mjs']);
  assert.throws(() => selectAffectedTests(['unknown'], [], available));
  assert.throws(() => selectAffectedTests([], ['../outside.test.mjs'], available));
});

test('missing or unavailable dev comparisons run every push gate and fail PR classification', () => {
  const fail = () => { throw new Error('base not found'); };
  const exhaustive = comparisonPlan({ event: 'workflow_dispatch' });
  const push = { event: 'push', ref: 'refs/heads/dev' };
  const pr = { event: 'pull_request', baseRef: 'dev' };
  for (const base of [undefined, 'bad', '0'.repeat(40), 'a'.repeat(40)]) {
    assert.deepEqual(comparisonPlan({ ...push, base }, fail), exhaustive);
    assert.throws(() => comparisonPlan({ ...pr, base }, fail), /invalid PR base|base not found/);
  }
  const typeChange = comparisonPlan({ ...pr, base: 'a'.repeat(40) },
    () => 'T\0archify/explainer/reader.js\0');
  assert.equal(typeChange.scope, 'full');
  assert.equal(typeChange.webm, true);
});

test('a verified dev push selects the same gates as a dev PR for the complete diff', () => {
  for (const paths of [
    [], ['README.md'], ['website/src/pages/index.astro'], ['website/astro.config.mjs'],
    ['archify/story/story-pptx.mjs'], ['archify/modules/code-analysis/bin/task.mjs'],
    ['.github/workflows/ci.yml'], ['unknown.txt'], ['test/core-smoke.test.mjs', 'test/cli-delivery-lock.test.mjs'],
    ['archify/bin/archify.mjs', 'website/src/pages/index.astro'],
  ]) {
    const push = comparisonPlan({ event: 'push', ref: 'refs/heads/dev', base: 'a'.repeat(40) },
      () => paths.map(name => `M\0${name}\0`).join(''));
    assert.deepEqual(push, devPr(...paths), paths.join(', '));
  }
});

test('a superseding dev push compares against the last successful run or falls back to full CI', t => {
  const probe = workflow.jobs.scope.steps.find(step => step.id === 'dev-base');
  assert.equal(probe.if, "github.event_name == 'push' && github.ref == 'refs/heads/dev'");
  assert.equal(probe.env.CI_BASE_SHA, '${{ github.event.before }}');
  assert.equal(probe.env.GH_TOKEN, '${{ github.token }}');
  assert.deepEqual(workflow.jobs.scope.permissions, { contents: 'read', actions: 'read' });
  const classify = workflow.jobs.scope.steps.find(step => step.id === 'classify');
  assert.equal(classify.env.CI_BASE_SHA, '${{ github.event.pull_request.base.sha || steps.dev-base.outputs.sha }}');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dev-base-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const output = path.join(dir, 'output');
  const before = 'a'.repeat(40);
  const verified = 'b'.repeat(40);
  const stubs = `
    timeout() {
      [[ "$1" == 15 ]] || return 1
      shift
      "$@"
    }
    gh() {
      [[ "$1" == api && "$2" == "repos/example/repo/actions/workflows/ci.yml/runs?branch=dev&event=push&status=success&per_page=1" && "$3" == --jq && "$4" == '.workflow_runs[0].head_sha' ]] || return 1
      [[ "$FAIL" != api ]] || return 1
      echo "$RESULT"
    }
    git() { [[ "$*" == "fetch --no-tags --depth=1 origin $RESULT" && "$FAIL" != fetch ]]; }
  `;
  for (const [base, result, fail, expected] of [
    [before, verified, '', `sha=${verified}\n`], [before, verified, 'fetch', ''], [before, verified, 'api', ''],
    [before, '', '', ''], [before, 'malformed', '', ''], [before, '0'.repeat(40), '', ''],
    ['', verified, '', ''], ['0'.repeat(40), verified, '', ''],
  ]) {
    fs.writeFileSync(output, '');
    execFileSync('bash', ['-eo', 'pipefail', '-c', stubs + probe.run], {
      env: { ...process.env, CI_BASE_SHA: base, GITHUB_OUTPUT: output, RESULT: result, FAIL: fail,
        GITHUB_API_URL: 'https://example.invalid', GITHUB_REPOSITORY: 'example/repo' },
    });
    assert.equal(fs.readFileSync(output, 'utf8'), expected);
  }
});

test('real Git comparison retains rename source ownership and detects added tests', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-scope-'));
  try {
    const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
    const devComparison = base => comparisonPlan({ event: 'pull_request', baseRef: 'dev', base }, git);
    git(['init', '-q']); git(['config', 'user.name', 'Test']); git(['config', 'user.email', 'test@example.invalid']);
    fs.writeFileSync(path.join(root, 'runtime.js'), 'runtime');
    git(['add', '.']); git(['commit', '-qm', 'base']);
    const base = git(['rev-parse', 'HEAD']).trim();
    git(['mv', 'runtime.js', 'README.md']); git(['commit', '-qm', 'rename']);
    assert.equal(devComparison(base).scope, 'full');
    const renamed = git(['rev-parse', 'HEAD']).trim();
    fs.mkdirSync(path.join(root, 'test')); fs.writeFileSync(path.join(root, 'test/new.test.mjs'), '// new');
    const browser = 'test/i18n-browser.test.mjs';
    fs.writeFileSync(path.join(root, browser), '// browser');
    git(['add', '.']); git(['commit', '-qm', 'new tests']);
    const added = git(['rev-parse', 'HEAD']).trim();
    fs.writeFileSync(path.join(root, browser), '// modified browser');
    git(['add', '.']); git(['commit', '-qm', 'modify browser test']);
    const modified = git(['rev-parse', 'HEAD']).trim();
    assert.deepEqual(devComparison(added).browserTests, [browser]);
    git(['mv', browser, 'test/desktop-reader-browser.test.mjs']);
    git(['commit', '-qm', 'rename browser test']);
    assert.equal(devComparison(modified).scope, 'full');
    const moved = git(['rev-parse', 'HEAD']).trim();
    git(['rm', 'test/desktop-reader-browser.test.mjs']);
    git(['commit', '-qm', 'delete browser test']);
    assert.equal(devComparison(moved).scope, 'full');
    assert.deepEqual(comparisonPlan({ event: 'push', ref: 'refs/heads/dev', base: renamed }, git).changedTests, ['test/new.test.mjs']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('required jobs fail when classification fails or returns an unknown scope', () => {
  for (const name of ['test', 'canonical-test', 'zip-freshness', 'published-update-manifest', 'package-smoke', 'windows-test-portability']) {
    const step = workflow.jobs[name].steps.find(step => step.name === 'Require successful scope checks');
    assert.ok(step, name);
    for (const [result, scope, status] of [['success', 'docs', 0], ['failure', 'docs', 1], ['success', 'core', 0], ['success', 'full', 0], ['failure', 'core', 1], ['success', '', 1], ['success', 'unknown', 1]]) {
      const run = spawnSync('bash', ['-e', '-c', step.run], {
        env: {
          ...process.env,
          SCOPE_RESULT: result,
          CI_SCOPE: scope,
          CI_CODE_ANALYSIS: 'false',
          RUN_WINDOWS: 'true',
          RUN_MANIFEST: 'true',
          CI_COMPATIBILITY: scope === 'docs' ? 'false' : 'true',
          RUN_PACKAGE: scope === 'full' ? 'true' : 'false',
          ZIP_RESULT: 'success',
          EXPECTED_ARCHIVE_SHA: 'a'.repeat(40),
          ARCHIVE_SHA: scope === 'full' ? 'a'.repeat(40) : '',
          ARCHIVE_SHA256: scope === 'full' ? 'b'.repeat(64) : '',
        },
      });
      assert.equal(run.status, status, `${name}: ${result}/${scope}`);
    }
  }
  const fetch = workflow.jobs.scope.steps.find(step => step.name === 'Fetch PR comparison base');
  assert.ok(fetch.run.includes('--depth=1') && fetch.run.includes('--no-tags'));
  assert.equal(fetch.if, "github.event_name == 'pull_request'");
});

test('package smoke requires a bound candidate only when packaging is selected', () => {
  assert.deepEqual(workflow.jobs['package-smoke'].needs, ['scope', 'zip-freshness']);
  const producerGuard = workflow.jobs['zip-freshness'].steps[0];
  assert.equal(producerGuard.env.RUN_PACKAGE, '${{ needs.scope.outputs.package }}');
  for (const [scope, flag] of [['core', ''], ['core', 'unexpected'], ['full', 'false'], ['docs', 'true']]) {
    const result = spawnSync('bash', ['-e', '-c', producerGuard.run], {
      env: { ...process.env, SCOPE_RESULT: 'success', CI_SCOPE: scope, RUN_PACKAGE: flag, CI_CODE_ANALYSIS: 'false' },
    });
    assert.equal(result.status, 1, `${scope}/${flag}`);
  }
  const guard = workflow.jobs['package-smoke'].steps.find(step => step.name === 'Require successful scope checks');
  const sha = 'a'.repeat(40);
  const digest = 'b'.repeat(64);
  for (const [overrides, expected] of [
    [{}, 0],
    [{ CI_CODE_ANALYSIS: 'true', RUN_PACKAGE: 'true', ARCHIVE_SHA: sha, ARCHIVE_SHA256: digest }, 0],
    [{ CI_CODE_ANALYSIS: 'true' }, 1],
    [{ RUN_PACKAGE: 'true', ARCHIVE_SHA: sha, ARCHIVE_SHA256: digest }, 0],
    [{ ZIP_RESULT: 'failure' }, 1],
    [{ ZIP_RESULT: 'skipped' }, 1],
    [{ RUN_PACKAGE: 'true' }, 1],
    [{ RUN_PACKAGE: 'true', ARCHIVE_SHA: 'c'.repeat(40), ARCHIVE_SHA256: digest }, 1],
    [{ RUN_PACKAGE: 'true', ARCHIVE_SHA: sha, ARCHIVE_SHA256: digest.toUpperCase() }, 1],
    [{ RUN_PACKAGE: 'true', ARCHIVE_SHA: sha, ARCHIVE_SHA256: 'short' }, 1],
  ]) {
    const run = spawnSync('bash', ['-e', '-c', guard.run], {
      env: {
        ...process.env,
        SCOPE_RESULT: 'success',
        CI_SCOPE: 'core',
        CI_CODE_ANALYSIS: 'false',
        RUN_PACKAGE: 'false',
        ZIP_RESULT: 'success',
        EXPECTED_ARCHIVE_SHA: sha,
        ARCHIVE_SHA: '',
        ARCHIVE_SHA256: '',
        ...overrides,
      },
    });
    assert.equal(run.status, expected, JSON.stringify(overrides));
  }
  for (const step of workflow.jobs['package-smoke'].steps) {
    if (step.uses === 'actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093'
      || step.name === 'Verify candidate archive SHA-256 before extraction'
      || step.name === 'Extract packaged skill'
      || step.name === 'Validate packaged skill without installing dependencies') {
      assert.ok(step.if.startsWith("needs.scope.outputs.package == 'true'"), step.name || step.uses);
    }
  }
});

test('local affected checks use committed and dirty paths and reject ambiguous or empty selections', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-local-affected-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const scripts = ['run-affected-tests.mjs', 'ci-scope.mjs', 'browser-test-inventory.mjs',
    'run-tests.mjs', 'test-runner-options.mjs'].map(name => `scripts/${name}`);
  for (const file of [...scripts, 'archify/renderers/shared/path-semantics.mjs']) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(new URL(`../${file}`, import.meta.url), target);
  }
  const manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.scripts['test:changed'], 'node scripts/run-affected-tests.mjs --local');
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.name', 'Test']);
  git(['config', 'user.email', 'test@example.invalid']);
  git(['config', 'commit.gpgsign', 'false']);
  const tests = ['committed', 'staged', 'unstaged suite', 'untracked'];
  const fixture = name => path.join(root, 'test', `${name}.test.mjs`);
  const receipt = path.join(root, '.git', 'executed-tests');
  const browserReceipt = path.join(root, '.git', 'executed-browser-tests');
  const writeSuite = name => fs.writeFileSync(fixture(name), `
    import fs from 'node:fs';
    import test from 'node:test';
    test(${JSON.stringify(name)}, () => fs.appendFileSync(${JSON.stringify(receipt)}, ${JSON.stringify(name + '\n')}));
  `);
  const executed = () => fs.readFileSync(receipt, 'utf8').split('\n').filter(Boolean).sort();
  fs.mkdirSync(path.join(root, 'test'));
  for (const name of [...tests.slice(0, -1), 'browser-gate', 'explainer-render']) writeSuite(name);
  fs.writeFileSync(fixture('unrelated'), 'throw new Error("unrelated suite ran");');
  fs.writeFileSync(path.join(root, 'scripts', 'check-release-identity.mjs'), 'console.log("checked release identity");');
  fs.writeFileSync(path.join(root, 'scripts', 'run-browser-tests.mjs'), `
    import fs from 'node:fs';
    fs.writeFileSync(${JSON.stringify(browserReceipt)}, JSON.stringify(process.argv.slice(2)));
  `);
  git(['add', '.']);
  git(['commit', '-qm', 'base']);
  git(['branch', 'fixture-base']);

  const { NODE_TEST_CONTEXT, CI_TEST_OWNERS, CI_CHANGED_TESTS, ...env } = process.env;
  const runner = (args, extra = {}) => spawnSync(process.execPath, ['scripts/run-affected-tests.mjs', ...args],
    { cwd: root, encoding: 'utf8', env: { ...env, ...extra } });
  const local = (...args) => runner(['--local', ...args]);
  assert.equal(runner([]).status, 1);
  const clean = local();
  assert.equal(clean.status, 1);
  assert.match(clean.stderr, /No changed files/);
  for (const source of ['server.json', 'llms.txt']) {
    fs.writeFileSync(path.join(root, source), 'changed identity');
    const check = local();
    assert.equal(check.status, 0, check.stderr);
    assert.match(check.stdout, /checked release identity/, source);
    fs.unlinkSync(path.join(root, source));
  }
  assert.equal(local('--base=--help').status, 1);
  const ci = runner([], { CI_CHANGED_TESTS: '["test/committed.test.mjs"]' });
  assert.equal(ci.status, 0, ci.stderr);
  assert.deepEqual(executed(), ['committed']);
  fs.writeFileSync(receipt, '');
  const ownerOnly = runner([], { CI_TEST_OWNERS: '["explainer"]' });
  assert.equal(ownerOnly.status, 0, ownerOnly.stderr);
  assert.deepEqual(executed(), ['explainer-render']);
  fs.writeFileSync(receipt, '');
  fs.appendFileSync(fixture('committed'), '// branch change\n');
  git(['add', '.']);
  git(['commit', '-qm', 'change test on branch']);
  const committed = local('--base=fixture-base');
  assert.equal(committed.status, 0, committed.stderr);
  assert.deepEqual(executed(), ['committed']);
  assert.doesNotMatch(committed.stdout, /core smoke/);

  fs.appendFileSync(fixture('staged'), '// index change\n');
  git(['add', 'test/staged.test.mjs']);
  fs.appendFileSync(fixture('unstaged suite'), '// worktree change\n');
  writeSuite('untracked');
  fs.writeFileSync(receipt, '');
  const dirty = local('--base=fixture-base');
  assert.equal(dirty.status, 0, dirty.stderr);
  assert.deepEqual(executed(), tests.slice().sort());

  fs.writeFileSync(path.join(root, 'README.md'), 'documentation');
  fs.writeFileSync(path.join(root, 'unknown.txt'), 'unclassified input');
  const unknown = local();
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /require broader verification \(1 total\):\n  - unknown\.txt\nUse /);
  assert.match(unknown.stderr, /test:focus.*test:full/);
  const unknownPaths = Array.from({ length: 10 }, (_, index) => `unknown-${index}.txt`);
  for (const file of unknownPaths) fs.writeFileSync(path.join(root, file), 'unclassified input');
  const manyUnknown = local();
  assert.equal(manyUnknown.status, 1);
  assert.match(manyUnknown.stderr, /require broader verification \(11 total\)/);
  assert.deepEqual(manyUnknown.stderr.split('\n').filter(line => line.startsWith('  - ')),
    unknownPaths.slice(0, 8).map(file => `  - ${file}`));
  assert.match(manyUnknown.stderr, /\.\.\. and 3 more/);
  fs.unlinkSync(path.join(root, 'README.md'));
  fs.unlinkSync(path.join(root, 'unknown.txt'));
  for (const file of unknownPaths) fs.unlinkSync(path.join(root, file));
  fs.unlinkSync(fixture('staged'));
  const deleted = local();
  assert.equal(deleted.status, 1);
  assert.match(deleted.stderr, /Cannot narrow tests/);

  git(['restore', '--source=HEAD', '--staged', '--worktree', '--', 'test/staged.test.mjs', 'test/unstaged suite.test.mjs']);
  fs.unlinkSync(fixture('untracked'));
  fs.mkdirSync(path.join(root, 'website'));
  fs.writeFileSync(path.join(root, 'website', 'content.md'), 'unowned by root Node suites');
  const websiteOnly = local();
  assert.equal(websiteOnly.status, 1);
  assert.match(websiteOnly.stderr, /No runnable local checks/);
  fs.unlinkSync(path.join(root, 'website', 'content.md'));
  fs.mkdirSync(path.join(root, 'archify', 'explainer'));
  fs.writeFileSync(path.join(root, 'archify', 'explainer', 'reader.js'), 'explainer source edit');
  fs.writeFileSync(receipt, '');
  const explainer = local();
  assert.equal(explainer.status, 0, explainer.stderr);
  assert.deepEqual(executed(), ['explainer-render']);
  assert.deepEqual(JSON.parse(fs.readFileSync(browserReceipt, 'utf8')),
    ['test/explainer-browser.test.mjs', 'test/explainer-embeds-browser.test.mjs']);
  assert.match(explainer.stdout, /CI also selects core smoke, package/);
  fs.unlinkSync(path.join(root, 'archify', 'explainer', 'reader.js'));
  writeSuite('i18n-browser');
  fs.writeFileSync(receipt, '');
  const browserOnly = local();
  assert.equal(browserOnly.status, 0, browserOnly.stderr);
  assert.deepEqual(executed(), []);
  assert.deepEqual(JSON.parse(fs.readFileSync(browserReceipt, 'utf8')), ['test/i18n-browser.test.mjs']);
  fs.unlinkSync(fixture('i18n-browser'));

  // Dispatcher-only edits select Story browser checks without requiring FFmpeg.
  fs.mkdirSync(path.join(root, 'archify', 'bin', 'cli'), { recursive: true });
  fs.writeFileSync(path.join(root, 'archify', 'bin', 'cli', 'dispatch.mjs'), 'dispatcher edit');
  fs.writeFileSync(receipt, '');
  fs.writeFileSync(browserReceipt, '[]');
  const dispatcherEdit = local();
  assert.equal(dispatcherEdit.status, 0, dispatcherEdit.stderr);
  assert.ok(JSON.parse(fs.readFileSync(browserReceipt, 'utf8')).includes('test/story-browser.test.mjs'));
  fs.unlinkSync(path.join(root, 'archify', 'bin', 'cli', 'dispatch.mjs'));
});

for (const [job, gate, variable] of [
  ['windows-test-portability', 'windows', 'RUN_WINDOWS'],
  ['published-update-manifest', 'manifest', 'RUN_MANIFEST'],
]) {
  test(`${job} validates its scope flag when selected`, () => {
    const lane = workflow.jobs[job];
    if (gate === 'windows') assert.equal(lane.if, "needs.scope.outputs.windows == 'true'");
    else assert.equal(lane.if, `always() && !cancelled() && !(needs.scope.result == 'success' && needs.scope.outputs.${gate} == 'false' `
      + "&& (needs.scope.outputs.scope == 'docs' || needs.scope.outputs.scope == 'core'))");
    const guard = lane.steps.find(step => step.name === 'Require successful scope checks');
    assert.equal(guard.env[variable], '${{ needs.scope.outputs.' + gate + ' }}');
    for (const flag of ['', 'false', 'true']) {
      const run = spawnSync('bash', ['-e', '-c', guard.run], {
        env: { ...process.env, SCOPE_RESULT: 'success', CI_SCOPE: 'full', [variable]: flag, CI_CODE_ANALYSIS: 'false' },
      });
      assert.equal(run.status, flag === 'true' ? 0 : 1, `full scope with ${gate}=${JSON.stringify(flag)}`);
    }
  });
}

test('six root shards cover the discovered inventory once and separate priority suites', () => {
  const inventory = fs.readdirSync(path.join(repoRoot, 'test')).filter(file => file.endsWith('.test.mjs'))
    .sort().map(file => path.join('test', file));
  const shards = [];
  for (let index = 1; index <= 6; index++) {
    const result = spawnSync(process.execPath, ['scripts/run-tests.mjs', `--shard=${index}/6`, '--list'], {
      cwd: repoRoot, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    shards.push(result.stdout.trim().split('\n'));
  }
  assert.deepEqual(shards.flat().sort(), inventory, 'every discovered root suite runs exactly once');
  assert.equal(new Set(shards.flat()).size, inventory.length, 'no duplicate shard assignments');
  for (const group of [
    ['architecture-dense-crossings', 'architecture-route-regressions', 'visual-check', 'cli', 'architecture-delta', 'story'],
    ['architecture-layers', 'architecture-layers-frames', 'architecture-layers-routing',
      'architecture-dense-crossings', 'architecture-delta', 'architecture-compare-recovery'],
    ['finalize', 'action-mirror-bundle', 'cli-delivery-lock'],
  ]) {
    const owners = group.map(name => shards.findIndex(files => files.includes(path.join('test', `${name}.test.mjs`))));
    assert.ok(owners.every(index => index >= 0), group.join(', '));
    assert.equal(new Set(owners).size, group.length, group.join(', '));
  }
});

test('two analysis shards cover the module exactly once and share native builds', () => {
  const root = path.join(repoRoot, 'archify', 'modules', 'code-analysis');
  const inventory = fs.readdirSync(path.join(root, 'test')).filter(file => file.endsWith('.test.mjs'))
    .sort().map(file => path.join('test', file));
  const step = workflow.jobs['full-regression'].steps.find(step => step.name === 'Code Analysis module suite');
  const shards = [1, 2].map(index => {
    const [node, ...args] = step.run.replace('${{ matrix.module-shard }}', String(index)).split(' ');
    assert.equal(node, 'node');
    const result = spawnSync(process.execPath, [...args, '--list'], {
      cwd: path.join(repoRoot, step['working-directory']), encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split('\n');
  });
  assert.deepEqual(shards.flat().sort(), inventory);
  assert.equal(new Set(shards.flat()).size, inventory.length);
  for (const pair of [['extract-self', 'external-workflow'], ['output-recovery', 'pull-request']]) {
    const owners = pair.map(name => shards.findIndex(files => files.includes(path.join('test', name + '.test.mjs'))));
    assert.deepEqual(owners.sort(), [0, 1], pair.join(', '));
  }
  const native = ['go-calls', 'go-module', 'comparability', 'duplicate-languages', 'rust-calls'];
  assert.ok(native.every(name => shards[1].includes(path.join('test', name + '.test.mjs'))),
    'shard 2 shares Go and Rust builds while shard 1 verifies generated parsers');
  for (const balanced of ['self-check', 'java-semantic']) {
    assert.ok(shards[1].includes(path.join('test', balanced + '.test.mjs')),
      `${balanced} moves to shard 2 to balance extract-self on shard 1`);
  }
});

test('shardFirst preserves Array and Set ordering with opt-in snake filling and a modulo default', () => {
  const repoRoot = process.cwd();
  const testFiles = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => path.join('test', `${name}.test.mjs`));
  const priority = ['d', 'b', 'a', 'c'].map(name => path.join('test', `${name}.test.mjs`));
  for (const [shardFirst, expected, moduloExpected] of [
    [priority, [['d', 'c', 'e'], ['b', 'a', 'f']], [['d', 'a', 'e'], ['b', 'c', 'f']]],
    [new Set(priority), [['a', 'd', 'e'], ['b', 'c', 'f']], [['a', 'c', 'e'], ['b', 'd', 'f']]],
  ]) {
    for (const [snakeShards, assignments] of [[false, moduloExpected], [true, expected]]) {
      for (let index = 1; index <= 2; index++) {
        const options = testRunnerOptions([`--shard=${index}/2`, '--list'], {
          repoRoot, testFiles, allowShards: true, shardFirst, snakeShards,
        });
        assert.deepEqual(options.files, assignments[index - 1].map(name => path.join('test', `${name}.test.mjs`)));
      }
    }
  }
});

test('canonical Node cannot pass full CI with failed, cancelled or skipped regression shards', () => {
  const step = workflow.jobs['canonical-test'].steps.find(step => step.name === 'Require complete regression shards');
  assert.equal(step.if, undefined, 'every canonical check must validate its complete regression dependency');
  assert.equal(step.env.REGRESSION_RESULT, '${{ needs.full-regression.result }}');
  assert.equal(step.env.CI_SCOPE, '${{ needs.scope.outputs.scope }}');
  assert.equal(step.env.CI_CODE_ANALYSIS, '${{ needs.scope.outputs.codeAnalysis }}');
  for (const scope of ['full', 'core', 'docs', '', 'unknown']) {
    for (const result of ['success', 'failure', 'cancelled', 'skipped', '']) {
      const expected = scope === 'full' ? result === 'success' : ['core', 'docs'].includes(scope) && result === 'skipped';
      const run = spawnSync('bash', ['-e', '-c', step.run], {
        env: { ...process.env, CI_SCOPE: scope, REGRESSION_RESULT: result, CI_CODE_ANALYSIS: 'false' },
      });
      assert.equal(run.status, expected ? 0 : 1, `${scope}/${result}`);
    }
  }
  for (const result of ['success', 'failure', 'cancelled', 'skipped', '']) {
    const run = spawnSync('bash', ['-e', '-c', step.run], {
      env: { ...process.env, CI_SCOPE: 'core', REGRESSION_RESULT: result, CI_CODE_ANALYSIS: 'true' },
    });
    assert.equal(run.status, result === 'success' ? 0 : 1, `codeAnalysis/${result}`);
  }
});

function devPr(...paths) {
  return comparisonPlan({ event: 'pull_request', baseRef: 'dev', base: 'a'.repeat(40) },
    () => paths.map(name => `M\0${name}\0`).join(''));
}

test('browser jobs scale with the owned selection and retain full and Atlas coverage', () => {
  assert.deepEqual(comparisonPlan({ event: 'workflow_dispatch' }).browserShards, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(devPr('viewer/css/01-theme.css').browserShards, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(devPr('archify/modules/code-analysis/overlay/client/atlas.js').browserShards, [1, 2, 3, 4]);
  const files = browserTestFiles.filter(file => file !== 'story-browser.test.mjs').map(file => `test/${file}`);
  for (const [size, jobs] of [[1, 1], [4, 1], [5, 2], [6, 2], [7, 3], [9, 3], [10, 4], [20, 4]]) {
    const plan = devPr(...files.slice(0, size), 'test/story-browser.test.mjs');
    assert.equal(plan.browserProfile, 'changed');
    assert.equal(plan.browserTests.length, size);
    assert.deepEqual(plan.browserShards, [1, 2, 3, 4].slice(0, jobs));
  }
});

test('dev PRs decide Node, native package, Windows and Cloudflare runners independently', () => {
  for (const name of ['README.md', 'website/src/pages/index.astro', 'archify/renderers/workflow/render-workflow.mjs',
    'archify/modules/code-analysis/extract/py/parser.mjs', 'archify/modules/code-analysis/overlay/inject.mjs',
    'archify/explainer/reader.css', 'unknown.txt']) {
    const plan = devPr(name);
    for (const key of ['nodeMatrix', 'nativePackage', 'windows', 'cloudflare']) assert.equal(plan[key], false, `${name}: ${key}`);
  }
  for (const path of ['package.json', 'pnpm-lock.yaml', 'archify/package.json', 'test/core-smoke.test.mjs']) {
    const plan = devPr('README.md', path);
    assert.ok(plan.nodeMatrix && plan.compatibility, path);
  }
  for (const path of ['archify/renderers/shared/path-semantics.mjs', 'archify/bin/cli/delivery-paths.mjs',
    'archify/bin/preview.mjs', 'archify/bin/visual-check-transaction.mjs',
    'test/cli-delivery-lock.test.mjs', 'scripts/run-windows-path-tests.mjs', 'scripts/windows-path-fixtures.ps1']) {
    const plan = devPr(path);
    assert.ok(plan.nativePackage && plan.windows, path);
  }
  for (const path of ['archify/modules/code-analysis/extract/ts/snapshot-host.mjs',
    'archify/modules/code-analysis/test/ts-snapshot.test.mjs',
    'archify/modules/code-analysis/test/calls.test.mjs']) {
    for (const plan of [
      devPr(path),
      comparisonPlan({ event: 'push', ref: 'refs/heads/dev', base: 'a'.repeat(40) }, () => `M\0${path}\0`),
    ]) {
      assert.ok(plan.codeAnalysis && plan.package && plan.nativePackage, path);
      assert.equal(plan.windows, false, path);
    }
  }
  for (const path of ['archify/modules/code-analysis/extract/java/SourceBindings.java', 'benchmarks/java-binding-probe/compare.mjs',
    'archify/renderers/shared/svg-output.mjs',
    'archify/bin/cli/explainer-input.mjs',
    'archify/modules/code-analysis/test/task-command-shell.test.mjs', 'archify/modules/code-analysis/lib/task-command.mjs',
    'scripts/ci-scope.mjs', '.github/workflows/ci.yml', '.github/workflows/nightly.yml', '.github/workflows/release.yml']) {
    assert.equal(devPr(path).windows, true, path);
  }
  const website = devPr('website/src/pages/index.astro');
  assert.ok(website.website && !website.cloudflare);
  const verify = workflow.jobs['website-verify'];
  assert.equal(verify.needs, 'scope');
  assert.equal(verify.if, "needs.scope.outputs.website == 'true'");
  assert.equal(verify.strategy.matrix.target, workflow.jobs.website.strategy.matrix.target);
  assert.deepEqual(verify.strategy.matrix.include, [{ target: 'pages', shard: 'checks' }]);
  assert.deepEqual(verify.strategy.matrix.exclude, [{
    target: 'cloudflare',
    shard: "${{ needs.scope.outputs.cloudflareFull == 'false' && 2 || 0 }}",
  }]);
  assert.equal(workflow.jobs.website.if, "always() && !cancelled() && needs.scope.outputs.website == 'true'");
  for (const path of ['website/scripts/check-cloudflare-output.mjs', 'website/scripts/site-target.mjs',
    'website/astro.config.mjs', 'website/test/deployment-target.test.mjs', '.github/workflows/ci.yml']) {
    const plan = devPr(path);
    assert.ok(plan.website && plan.cloudflare, path);
    assert.equal(plan.cloudflareFull, false, path);
  }
  assert.equal(comparisonPlan({ event: 'push', ref: 'refs/heads/main' }).cloudflareFull, true);
  for (const paths of [[], ['unknown.txt'], ['test/fixtures/input.json', 'README.md']]) {
    const plan = devPr(...paths);
    assert.equal(plan.scope, 'full');
    assert.equal(plan.browserProfile, 'full');
    assert.ok(plan.generated && plan.browser && plan.webm && plan.package && plan.compatibility);
  }
});

test('renderer families select registered Chrome suites and preserve shared and changed callers', () => {
  const families = {
    architecture: 'architecture-reading-size-browser', workflow: 'workflow-edge-label-contrast-browser',
    sequence: 'sequence-header-clearance', dataflow: 'dataflow-label-visibility-browser',
    lifecycle: 'lifecycle-note-contrast-browser', erd: 'semantic-passport-move-browser',
    class: 'class-motion-browser', tree: 'tree-branches-browser', timeline: 'tree-timeline-showcase-layout',
    waterfall: 'desktop-reader-browser',
  };
  const source = mode => `archify/renderers/${mode}/render-${mode}.mjs`;
  for (const [mode, suite] of Object.entries(families)) {
    const plan = devPr(source(mode), 'CHANGELOG.md');
    assert.equal(plan.scope, 'core');
    assert.ok(plan.browser && plan.generated && plan.package && plan.compatibility);
    assert.equal(plan.browserProfile, 'changed');
    for (const name of [suite, 'packaged-examples-browser', 'visual-check', 'reader-layout-browser']) {
      assert.ok(plan.browserTests.includes(`test/${name}.test.mjs`), `${mode}: ${name}`);
    }
    assert.ok(plan.browserTests.every(name => browserTestFiles.includes(name.slice(5))), mode);
    assert.equal(new Set(plan.browserTests).size, plan.browserTests.length);
    assert.ok(!plan.browserTests.some(name => name.startsWith('test/code-analysis-')), mode);
    assert.equal(plan.browserTests.includes('test/explainer-browser.test.mjs'), false, mode);
    assert.equal(plan.browserTests.includes('test/explainer-embeds-browser.test.mjs'),
      ['architecture', 'workflow', 'sequence'].includes(mode), mode);
    assert.equal(plan.browserTests.includes('test/story-browser.test.mjs'), mode === 'workflow', mode);
  }
  const workflowWithStoryMedia = devPr(source('workflow'), 'test/story-browser.test.mjs');
  assert.equal(workflowWithStoryMedia.webm, true);
  assert.equal(workflowWithStoryMedia.browserTests.includes('test/story-browser.test.mjs'), false);
  const mixed = devPr(source('workflow'), source('sequence'), 'test/i18n-browser.test.mjs');
  for (const name of ['workflow-edge-label-contrast-browser', 'sequence-note-export-browser', 'viewer-camera-browser', 'i18n-browser']) {
    assert.ok(mixed.browserTests.includes(`test/${name}.test.mjs`));
  }
  assert.ok(!mixed.browserTests.includes('test/tree-branches-browser.test.mjs'));
  const routing = devPr('archify/renderers/architecture/routing.mjs');
  assert.ok(routing.browserTests.includes('test/class-motion-browser.test.mjs'));
  assert.ok(routing.browserTests.includes('test/semantic-passport-move-browser.test.mjs'));
  for (const shared of ['viewer/focus.js', 'archify/renderers/shared/geometry.mjs', 'archify/renderers/unknown/a.mjs',
    'test/new-browser.test.mjs', 'unknown.txt']) {
    const plan = devPr(source('workflow'), shared);
    assert.equal(plan.browserProfile, 'full', shared);
    assert.ok(plan.browser, shared);
  }
});

test('CLI dispatch covers command families and maintenance stays local to its commands', () => {
  const inventory = fs.readdirSync(path.join(repoRoot, 'test')).map(name => `test/${name}`);
  for (const command of ['dispatch', 'maintenance-commands']) {
    const plan = devPr(`archify/bin/cli/${command}.mjs`);
    assert.equal(plan.scope, 'core');
    assert.ok(plan.compatibility && plan.package);
    assert.equal(plan.website, command === 'dispatch');
    const selected = selectAffectedTests(plan.owners, [], inventory);
    for (const name of ['cli', 'cli-delivery', 'cli-validation', 'cli-runner', 'guide', 'brand-marks', 'workflow-migration']) {
      assert.ok(selected.includes(`test/${name}.test.mjs`), name);
    }
    if (command === 'dispatch') {
      for (const name of ['cli-delivery-lock', 'finalize', 'code-analysis', 'explainer-cli', 'story',
        'svg-export-publication', 'output-path', 'architecture-compare-recovery']) {
        assert.ok(selected.includes(`test/${name}.test.mjs`), name);
      }
      assert.ok(plan.browserTests.includes('test/finalize-browser.test.mjs'));
      assert.ok(plan.browserTests.includes('test/explainer-browser.test.mjs'));
      assert.ok(plan.browserTests.includes('test/explainer-embeds-browser.test.mjs'));
    }
  }
  for (const path of ['archify/bin/cli/delivery-transaction.mjs', 'archify/bin/cli/runtime.mjs',
    'archify/importers/unknown.mjs']) assert.equal(devPr(path).scope, 'full');
});

test('only ordinary dev PRs reuse results, dev pushes and scheduled Nightly only seed', () => {
  const scope = workflow.jobs.scope;
  assert.equal(scope.outputs.testCache, '${{ steps.classify.outputs.testCache }}');
  assert.equal(scope.steps.find(step => step.id === 'classify').env.CI_CHECKOUT_REF, '${{ inputs.ref }}');
  const dev = 'refs/heads/dev';
  const main = 'refs/heads/main';
  const pr = { event: 'pull_request', baseRef: 'dev' };
  assert.equal(testCacheMode(pr), 'reuse');
  assert.equal(testCacheMode({ event: 'push', ref: dev }), 'seed');
  assert.equal(testCacheMode({ event: 'schedule', ref: main, checkoutRef: dev }), 'seed');
  for (const context of [
    { ...pr, fullCi: true }, { ...pr, baseRef: 'main' }, { ...pr, baseRef: 'feature' }, { ...pr, baseRef: 'Dev' },
    { event: 'push', ref: main }, { event: 'push', ref: 'refs/tags/v1.0.0' },
    { event: 'workflow_dispatch', ref: main, checkoutRef: dev }, { event: 'workflow_call', ref: dev },
    { event: 'schedule', ref: main }, { event: 'schedule', ref: dev, checkoutRef: dev }, {},
  ]) assert.equal(testCacheMode(context), 'off', JSON.stringify(context));
});

test('only root shards and core tests can restore or publish the same scoped Node cache key', () => {
  const pin = '55cc8345863c7cc4c66a329aec7e433d2d1c52a9';
  const directory = '${{ runner.temp }}/archify-test-cache-ci';
  const enabled = "${{ (needs.scope.outputs.testCache == 'reuse' || needs.scope.outputs.testCache == 'seed') && '1' || '' }}";
  const expected = {
    'full-regression': {
      gate: "!matrix.module-shard && matrix.shard != 'affected'",
      key: 'shard-${{ matrix.shard }}',
      commands: ['node scripts/run-tests.mjs --shard=${{ matrix.shard }}/6'],
    },
    'canonical-test': {
      gate: "env.CI_RUN_CORE == 'true'",
      key: 'core',
      commands: ['pnpm test', 'pnpm run test:affected'],
    },
  };
  for (const [name, job] of Object.entries(workflow.jobs)) {
    // The affected matrix entry runs the same core steps as canonical-test.
    // Count and validate those once, separately from the six root shards.
    const steps = (job.steps ?? []).filter(step =>
      name !== 'full-regression' || !step.if?.startsWith(expected['canonical-test'].gate));
    const actions = steps.filter(step => step.with?.path === directory);
    const consumers = steps.filter(step => Object.keys(step.env ?? {}).some(key => key.startsWith('ARCHIFY_TEST_CACHE')));
    if (!Object.hasOwn(expected, name)) {
      assert.deepEqual(actions, [], name);
      assert.deepEqual(consumers, [], name);
      continue;
    }
    const { gate, key, commands } = expected[name];
    const prefix = 'archify-node-test-cache-v1-${{ runner.os }}-node22-' + key + "-${{ hashFiles('package.json', 'pnpm-lock.yaml') }}-";
    const seed = `${gate} && needs.scope.outputs.testCache == 'seed'`;
    const restore = actions[0];
    const save = actions.at(-1);
    assert.equal(restore.uses, `actions/cache@${pin}`);
    assert.equal(save.uses, `actions/cache/save@${pin}`);
    assert.equal(restore.if, `${gate} && needs.scope.outputs.testCache == 'reuse'`);
    assert.equal(restore.with.key, prefix + '${{ github.run_id }}');
    assert.equal(restore.with['restore-keys'].trim(), prefix);
    const harden = steps.find(step => step.name === 'Ensure Node test cache permissions');
    if (name === 'canonical-test') {
      assert.deepEqual(actions.map(step => step.uses), [`actions/cache@${pin}`, `actions/cache/restore@${pin}`, `actions/cache/save@${pin}`]);
      const seedRestore = actions[1];
      assert.equal(seedRestore.if, seed);
      assert.deepEqual(seedRestore.with, restore.with);
      assert.equal(harden.if, `${gate} && (needs.scope.outputs.testCache == 'reuse' || needs.scope.outputs.testCache == 'seed')`);
      const mark = steps.find(step => step.name === 'Snapshot prior core cache entries');
      const probe = steps.find(step => step.id === 'core-seed');
      assert.equal(mark.if, seed);
      assert.equal(probe.if, seed);
      assert.ok(steps.indexOf(seedRestore) < steps.indexOf(harden) && steps.indexOf(harden) < steps.indexOf(mark));
      assert.ok(steps.indexOf(mark) < steps.indexOf(consumers[0]));
      assert.ok(steps.indexOf(consumers.at(-1)) < steps.indexOf(probe) && steps.indexOf(probe) < steps.indexOf(save));
      assert.equal(save.if, `${gate} && steps.core-seed.outputs.ready == 'true'`);
    } else {
      assert.deepEqual(actions.map(step => step.uses), [`actions/cache@${pin}`, `actions/cache/save@${pin}`]);
      const fresh = steps.find(step => step.name === 'Create empty Node test cache');
      assert.equal(harden.if, restore.if);
      assert.equal(fresh.if, seed);
      assert.ok(steps.indexOf(restore) < steps.indexOf(harden));
      assert.ok(steps.indexOf(fresh) < steps.indexOf(consumers[0]));
      assert.equal(save.if, seed);
    }
    assert.deepEqual(save.with, { path: directory, key: restore.with.key });
    assert.deepEqual(consumers.map(step => step.run), commands);
    for (const step of consumers) {
      assert.ok(step.if.startsWith(gate), step.run);
      assert.ok(steps.indexOf(harden) < steps.indexOf(step));
      assert.ok(steps.indexOf(step) < steps.indexOf(save), 'publish only after the cold tests succeed');
      assert.equal(step.env.ARCHIFY_TEST_CACHE, enabled);
      assert.equal(step.env.ARCHIFY_TEST_CACHE_CI, enabled);
      assert.equal(step.env.ARCHIFY_TEST_CACHE_WRITE_ONLY, "${{ needs.scope.outputs.testCache == 'seed' && '1' || '' }}");
      assert.equal(step.env.ARCHIFY_TEST_CACHE_DIR, directory);
    }
  }
});

test('non-runtime governance, tooling and packaged docs avoid full CI while keeping owning checks', () => {
  for (const file of [
    'tools/contributor-cards/card.mjs',
    'journal/research-2026-12.md',
    'integrations/github-action/README.md',
  ]) {
    const plan = devPr(file);
    assert.equal(plan.scope, 'docs', file);
    assert.equal(plan.compatibility, false, file);
    for (const gate of ['generated', 'browser', 'webm', 'package', 'windows', 'manifest', 'website']) {
      assert.equal(plan[gate], false, `${file}: ${gate}`);
    }
  }
  const tuning = devPr('.agents/skills/archify-tuning/scripts/lib.mjs');
  assert.equal(tuning.scope, 'core');
  assert.deepEqual(tuning.owners, ['review-skill']);
  assert.equal(tuning.browser, true);
  assert.equal(tuning.browserProfile, 'changed');
  assert.deepEqual(tuning.browserTests, ['test/archify-tuning.test.mjs']);
  assert.deepEqual(tuning.browserShards, [1]);
  assert.deepEqual(tuning.changedTests, []);
  assert.equal(tuning.compatibility, false);
  for (const gate of ['generated', 'webm', 'package', 'windows', 'manifest', 'website']) {
    assert.equal(tuning[gate], false, `archify-tuning: ${gate}`);
  }
  const tuningWithTest = devPr('.agents/skills/archify-tuning/SKILL.md', 'test/archify-tuning.test.mjs');
  assert.equal(tuningWithTest.browserProfile, 'changed');
  assert.deepEqual(tuningWithTest.browserTests, ['test/archify-tuning.test.mjs']);
  assert.deepEqual(tuningWithTest.changedTests, ['test/browser-gate.test.mjs']);
  const tuningMixed = devPr('.agents/skills/archify-tuning/SKILL.md', 'README.md');
  assert.equal(tuningMixed.browser, true);
  assert.equal(tuningMixed.browserProfile, 'full');
  const issue = devPr('.github/ISSUE_TEMPLATE/showcase.yml');
  assert.equal(issue.scope, 'core');
  assert.deepEqual(issue.owners, ['policy']);
  assert.ok(issue.changedTests.includes('test/intake-diagram-types.test.mjs'));
  assert.equal(issue.compatibility, false);
  const roadmap = devPr('ROADMAP.md');
  assert.equal(roadmap.scope, 'core');
  assert.deepEqual(roadmap.owners, ['release-identity']);
  assert.equal(roadmap.compatibility, false);
  const design = devPr('DESIGN.md');
  assert.equal(design.scope, 'core');
  assert.ok(design.changedTests.includes('test/reach-share-card.test.mjs'));
  assert.equal(design.compatibility, false);
  const community = devPr('community/packages/demo.json');
  assert.equal(community.scope, 'core');
  assert.equal(community.website, true);
  assert.equal(community.browser, false);
  assert.ok(community.changedTests.includes('test/community-packages.test.mjs'));
  assert.equal(community.compatibility, false);
  for (const packagedDoc of [
    'archify/schemas/README.md',
    'archify/locales/README.md',
    'archify/renderers/shared/atomic-output.md',
  ]) {
    const plan = devPr(packagedDoc);
    assert.equal(plan.scope, 'core', packagedDoc);
    assert.equal(plan.package, true, packagedDoc);
    assert.equal(plan.compatibility, false, packagedDoc);
    for (const gate of ['generated', 'browser', 'webm', 'windows', 'manifest', 'website']) {
      assert.equal(plan[gate], false, `${packagedDoc}: ${gate}`);
    }
  }
  for (const bench of ['benchmarks/diagram-quality/comparison.mjs', 'benchmarks/ordinary-model-floor/benchmark.mjs']) {
    assert.equal(devPr(bench).scope, 'full', bench);
  }
  assert.equal(devPr('journal/research-2026-12.mjs').scope, 'full');
});

test('non-runtime docs routes do not mask mixed full inputs', () => {
  assert.equal(devPr('tools/contributor-cards/card.mjs', 'unknown.txt').scope, 'full');
});

test('cold cache setup rejects old directories and symlinks, restore repairs private modes', {
  skip: process.platform === 'win32',
}, t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-cache-setup-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const base = path.join(temp, 'archify-test-cache-ci');
  const nested = path.join(base, 'namespace');
  const entry = path.join(nested, 'record.json');
  const output = path.join(temp, 'output');
  const mode = file => fs.statSync(file).mode & 0o777;
  for (const name of ['full-regression', 'canonical-test']) {
    const run = label => spawnSync('bash', ['-eo', 'pipefail', '-c',
      workflow.jobs[name].steps.find(step => step.name === label).run], {
      env: { ...process.env, RUNNER_TEMP: temp, GITHUB_OUTPUT: output },
    }).status;
    const harden = 'Ensure Node test cache permissions';
    if (name === 'full-regression') {
      const create = 'Create empty Node test cache';
      assert.equal(run(create), 0);
      assert.equal(mode(base), 0o700);
      assert.notEqual(run(create), 0);
      fs.mkdirSync(nested);
      fs.writeFileSync(entry, '{}');
      for (const file of [base, nested, entry]) fs.chmodSync(file, 0o777);
      assert.equal(run(harden), 0);
      assert.deepEqual([base, nested, entry].map(mode), [0o700, 0o700, 0o600]);
      fs.rmSync(base, { recursive: true });
      fs.symlinkSync(temp, base);
      assert.notEqual(run(create), 0);
      assert.notEqual(run(harden), 0);
      fs.unlinkSync(base);
    } else {
      // Core seed creates private dir on cache miss, snapshots restored entries,
      // and publishes only when a cold test writes or refreshes at least one entry.
      assert.equal(run(harden), 0);
      assert.equal(mode(base), 0o700);
      assert.equal(run('Snapshot prior core cache entries'), 0);
      assert.equal(run('Check for cacheable core results'), 0);
      assert.equal(fs.existsSync(output), false, 'empty seeds must not shadow a useful archive');
      fs.mkdirSync(nested);
      fs.writeFileSync(entry, '{"timestamp":1}');
      assert.equal(run('Snapshot prior core cache entries'), 0);
      assert.equal(run('Check for cacheable core results'), 0);
      assert.equal(fs.existsSync(output), false, 'unchanged restored seeds must not trigger a redundant upload');
      fs.writeFileSync(entry, '{"timestamp":2}');
      assert.equal(run('Check for cacheable core results'), 0);
      assert.equal(fs.readFileSync(output, 'utf8'), 'ready=true\n');
      fs.unlinkSync(output);
      for (const file of [base, nested, entry]) fs.chmodSync(file, 0o777);
      assert.equal(run(harden), 0);
      assert.deepEqual([base, nested, entry].map(mode), [0o700, 0o700, 0o600]);
      fs.rmSync(base, { recursive: true });
      fs.symlinkSync(temp, base);
      assert.notEqual(run(harden), 0);
      fs.unlinkSync(base);
    }
  }
});

test('upstream admission is limited to changed architecture pairs on PRs', () => {
  const context = { event: 'pull_request', base: 'a'.repeat(40), fullCi: true };
  const unrelated = ['viewer/template.source.html', 'archify/renderers/shared/cli.mjs',
    'docs/cases/demo.architecture.visual-check.json', 'docs/cases/life/demo.architecture.json'];
  const git = args => {
    assert(args.includes('--diff-filter=AMT') && args.includes('--no-renames'));
    return [...unrelated, 'docs/cases/a.architecture.json', 'docs/cases/a.architecture.evidence.json',
      'docs/cases/b.architecture.evidence.json', 'docs/cases/c.architecture.json'].join('\0');
  };
  assert.deepEqual(changedCases(context, git), ['a', 'b', 'c']);
  assert.deepEqual(changedCases(context, () => unrelated.join('\0')), []);
  assert.deepEqual(changedCases({ ...context, event: 'push' }, git), []);
  assert.equal(workflow.jobs['case-admission'].if, "github.event_name == 'pull_request' && needs.scope.outputs.caseAdmission != '[]'");
  const baseCheckout = workflow.jobs['case-admission'].steps.find(step => step.with?.path === '.admission-base');
  assert.equal(baseCheckout?.with?.ref, '${{ github.event.pull_request.base.sha }}');
  const admitStep = workflow.jobs['case-admission'].steps.find(step => step.name === 'Verify changed cases against pinned GitHub objects');
  assert.match(admitStep.run, /node \.admission-base\/scripts\/case-evidence\.mjs --admit --cases-dir docs\/cases/);
  assert.ok(workflow.jobs['canonical-test'].needs.includes('case-admission'));
  const admissionGate = workflow.jobs['canonical-test'].steps.find(step => step.name === 'Require changed case admission');
  assert.ok(admissionGate);
  const runGate = (casesJson, result) => spawnSync('bash', ['-eo', 'pipefail', '-c', admissionGate.run], {
    env: { ...process.env, CASE_ADMISSION: casesJson, CASE_ADMISSION_RESULT: result },
  }).status;
  assert.equal(runGate('[]', 'skipped'), 0);
  assert.equal(runGate('["mco-runtime"]', 'success'), 0);
  assert.notEqual(runGate('["mco-runtime"]', 'failure'), 0);
  assert.notEqual(runGate('["mco-runtime"]', 'skipped'), 0);
  assert.notEqual(runGate('[]', 'failure'), 0);
  assert.notEqual(runGate('', 'skipped'), 0);
});
