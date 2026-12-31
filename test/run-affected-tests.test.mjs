import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { browserTestFiles } from '../scripts/browser-test-inventory.mjs';
import { classifyPaths } from '../scripts/ci-scope.mjs';
import { selectAffectedTests } from '../scripts/run-affected-tests.mjs';

const inventory = fs.readdirSync(new URL('./', import.meta.url))
  .filter(name => name.endsWith('.test.mjs') && !browserTestFiles.includes(name))
  .map(name => `test/${name}`).sort();

function affected(source) {
  const plan = classifyPaths([source]);
  assert.notEqual(plan.scope, 'full', source);
  return selectAffectedTests(plan.owners, plan.changedTests, inventory);
}

test('every root Node suite has a reachable owner or a dedicated verification path', () => {
  // Exercise the classifier as well as the selector. Passing changed test paths
  // here would mask missing ownership, since they are always selected directly.
  const sources = [
    'archify/bin/cli/dispatch.mjs', 'archify/bin/cli/maintenance-commands.mjs',
    'archify/renderers/shared/geometry.mjs', 'archify/renderers/shared/svg-semantics.mjs',
    'archify/renderers/shared/diagram-semantics.mjs',
    ...['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'class', 'tree', 'timeline', 'waterfall']
      .map(mode => `archify/schemas/${mode}.schema.json`),
    'viewer/focus.js', 'archify/pr/attach.mjs', 'archify/SKILL.md', 'archify/explainer/reader.js',
    'archify/modules/code-analysis/bin/serve.mjs', 'archify/modules/code-analysis/overlay/client/atlas.js',
    'README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', '.agents/skills/archify-review/SKILL.md',
    'website/src/data/gallery-presentation.mjs', 'examples/checkout-platform-delta.html', 'llms.txt', 'docs/assets/community/qq.svg',
    'docs/cases/explainer/p99-tail-latency.archify.md', 'docs/specs/explainer/examples/diagram.md',
    'docs/artifact-install-v2-measurement.md', 'integrations/deepseek-harness/README.md',
    'scripts/package-archive.mjs', 'scripts/replay-corpus.mjs', 'benchmarks/cross-tool/evaluate-svg.mjs', '.claude-plugin/plugin.json',
    '.github/ISSUE_TEMPLATE/showcase.yml',
    'scripts/build-npm-packages.mjs', 'archify/locales/en.json',
  ];
  const owned = new Set(sources.flatMap(affected));

  // These inputs deliberately request full regression, not a product family.
  const fullOnly = {
    'repository-test-runner': 'scripts/run-tests.mjs',
    'test-dep-graph': 'scripts/test-dep-graph.mjs',
    'checkout-line-endings': '.gitattributes',
    'community-packages': 'scripts/check-community-packages.mjs',
    'contributors-svg': 'scripts/generate-contributors-svg.mjs',
    'diagram-quality-comparison': 'benchmarks/diagram-quality/comparison.mjs',
    'diagram-quality-metrics': 'benchmarks/diagram-quality/metrics.mjs',
    'diagram-quality-records': 'benchmarks/diagram-quality/records.mjs',
    'diagram-quality-score-report': 'benchmarks/diagram-quality/score-report.mjs',
    'diagram-quality-scoring': 'benchmarks/diagram-quality/scoring.mjs',
  };
  for (const source of Object.values(fullOnly)) {
    assert.ok(fs.existsSync(new URL(`../${source}`, import.meta.url)), source);
    assert.equal(classifyPaths([source]).scope, 'full', source);
  }
  // The public CLI smoke and website integration run in their own CI jobs.
  const dedicated = { 'core-smoke': 'compatibility', 'site-language-continuity': 'website' };
  for (const [suite, gate] of Object.entries(dedicated)) {
    assert.equal(classifyPaths([`test/${suite}.test.mjs`])[gate], true, suite);
  }
  const separate = Object.keys({ ...fullOnly, ...dedicated }).map(name => `test/${name}.test.mjs`).sort();
  assert.deepEqual(inventory.filter(file => !owned.has(file)), separate,
    'Add an owner in scripts/run-affected-tests.mjs or account for a dedicated gate');
});

test('a new Node suite runs the ownership check even when no production file changes', () => {
  const added = 'test/new-behavior.test.mjs';
  const check = 'test/run-affected-tests.test.mjs';
  const available = [added, check, 'test/cli.test.mjs', 'test/browser-gate.test.mjs'];
  const plan = classifyPaths([added]);
  assert.deepEqual(selectAffectedTests(plan.owners, plan.changedTests, available), [added, check]);
  const browser = classifyPaths(['test/class-motion-browser.test.mjs']);
  assert.deepEqual(selectAffectedTests(browser.owners, browser.changedTests, available), ['test/browser-gate.test.mjs']);
});

test('MCP, discovery files and GitHub Action packaging select their focused contracts', () => {
  const action = ['action-mirror-bundle', 'github-action', 'path-boundary-contract'];
  for (const [source, suites] of [
    ['archify/mcp/server.mjs', ['mcp-server']],
    ['docs/mcp.md', ['mcp-server']],
    ['server.json', ['mcp-server', 'npm-homebrew-bundle', 'release-identity']],
    ['llms.txt', ['llms-txt', 'release-identity']],
    ['scripts/build-action-mirror.mjs', action],
    ['integrations/github-action/action.yml', action],
    ['integrations/github-action/MARKETPLACE.md', action],
    ['integrations/github-action/mirror/check-html.mjs', action],
    ['integrations/github-action/mirror/adapters.mjs', action],
    ['scripts/build-npm-packages.mjs', ['npm-homebrew-bundle']],
    ['scripts/build-homebrew-formula.mjs', ['npm-homebrew-bundle']],
    ['docs/distribution-npm-homebrew.md', ['npm-homebrew-bundle']],
  ]) {
    assert.deepEqual(affected(source), suites.map(name => `test/${name}.test.mjs`), source);
  }
});

test('source changes select their cross-cutting consumers without unrelated suites', () => {
  for (const [source, names] of [
    ['viewer/export.js', ['excalidraw-export', 'generate-viewer', 'adaptive-reader-layout', 'joint-layout-contract',
      'preset-tryon', 'return-link', 'new-type-translations']],
    ['archify/bin/cli/dispatch.mjs', ['start', 'excalidraw-export', 'update-notifier', 'validate-next-action', 'mcp-server']],
    ['archify/story/story-primitives.mjs', ['story-choreography', 'story-pptx', 'pr-pack']],
    ['archify/story/story-pptx.mjs', ['story-pptx', 'story-choreography', 'mcp-server']],
    ['archify/renderers/architecture/layered-routing.mjs',
      ['architecture-layers', 'architecture-layers-frames', 'architecture-layers-routing']],
    ['archify/modules/code-analysis/bin/serve.mjs', ['start', 'github-action']],
    ['archify/modules/code-analysis/bin/analysis-session.mjs', ['github-action', 'action-mirror-bundle']],
    ['archify/modules/code-analysis/overlay/client/atlas.js', ['action-mirror-bundle']],
    ['archify/renderers/architecture/render-architecture.mjs', ['action-mirror-bundle']],
    ['archify/schemas/architecture.schema.json', ['action-mirror-bundle', 'generate-validators']],
    ['archify/renderers/shared/generated-architecture.mjs', ['action-mirror-bundle', 'generate-validators']],
    ['archify/renderers/shared/generated-validators.mjs', ['action-mirror-bundle', 'generate-validators']],
    ['archify/renderers/shared/svg-bake.mjs', ['github-action', 'excalidraw-export']],
    ['archify/shared/github-artifacts.mjs', ['github-artifacts', 'github-action', 'action-mirror-bundle']],
    ['archify/renderers/dataflow/dataflow-layout.mjs', ['endpoint-side-repair', 'vertical-extent-repair']],
    ['CONTRIBUTING.md', ['ci-scope', 'run-affected-tests']],
    ['README_KO.md', ['release-identity', 'docs-contract']],
    ['scripts/package-archive.mjs', ['stable-update-manifest', 'clean-skill-staging']],
    ['archify/locales/zh-CN.json', ['i18n', 'erd-i18n', 'new-type-translations', 'action-mirror-bundle']],
    ['.claude-plugin/plugin.json', ['plugin-manifest']],
    ['.claude-plugin/marketplace.json', ['plugin-manifest']],
    ['archify/SKILL.md', ['plugin-manifest']],
  ]) {
    const selected = affected(source);
    for (const name of names) assert.ok(selected.includes(`test/${name}.test.mjs`), `${source} must select ${name}`);
  }
  assert.ok(!affected('README_KO.md').includes('test/update-notifier.test.mjs'));
  assert.ok(!affected('viewer/export.js').includes('test/ci-scope.test.mjs'));
  assert.ok(!affected('archify/locales/zh-CN.json').some(file => /code-analysis|architecture-layers/.test(file)));
  assert.ok(!affected('archify/bin/cli/maintenance-commands.mjs').includes('test/start.test.mjs'));
});
