#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { sameEntry } from '../archify/renderers/shared/path-semantics.mjs';
import { browserTestFiles, storyMediaBrowserTest } from './browser-test-inventory.mjs';
import { classifyPaths } from './ci-scope.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

// Keep prefix families and their differently named consumers in one registry.
// Strings are exact suite names without the .test.mjs suffix.
// test/run-affected-tests.test.mjs accounts for full-only and dedicated CI suites.
const shared = [
  'gallery', 'generated-artifact-xml',
  /^(geometry|spatial-grid|svg-path-(?:analysis|checker)|layout-(?:rules|report)|engineering-profile|legend-contract|render-|renderer-(?:diagnostic|import)|route-|authored-|spread-|text-|base-input-|v1-|brand-|semantic-legend|automatic-port-spread|edge-label-color|label-clearance|vertical-edge|node-icons|change-marks)/,
  'automatic-label-slots', 'crossing-broad-phase', 'joint-repairs', 'return-link', 'path-boundary-contract',
];
// These cross-mode suites have different fixture inventories.
const fiveModeChecks = ['degraded', 'preset-tryon', 'repair-receipt'];
const translationChecks = ['layout-json-pipe', 'new-type-translations'];
const modeChecks = {
  architecture: [...fiveModeChecks, 'grid', 'endpoint-side-repair', 'feedback-links', 'action-mirror-bundle'],
  workflow: [...fiveModeChecks, 'renderer-atomic-write'],
  sequence: fiveModeChecks,
  dataflow: [...fiveModeChecks, 'endpoint-side-repair', 'vertical-extent-repair'],
  lifecycle: fiveModeChecks,
  erd: ['layout-json-pipe'],
  class: translationChecks,
  tree: translationChecks,
  timeline: translationChecks,
  waterfall: translationChecks,
  canvas: ['svg-bake', 'excalidraw-export'],
};
const renderers = Object.fromEntries(Object.entries(modeChecks).map(([mode, checks]) =>
  [mode, [new RegExp(`^${mode}-`), ...shared, ...checks]]));
const maintenance = [/^(cli(?:-|$)|guide$|brand-|workflow-migration)/];
const githubAction = ['github-action', 'action-mirror-bundle', 'path-boundary-contract'];
const delivery = [
  /^(delivery-|finalize(?:-|$)|preview(?:-|$)|visual-check$|artifact-receipt|render-output|output-path$)/,
  'atomic-output-recovery', 'candidate-replacement', 'chrome-pipe-transport', 'meta-output-contract',
  'native-output-path', 'open-artifact', 'path-boundary-contract', 'path-semantics', 'portable-path',
  'repair-receipt', 'sidecar-path-length', 'temp-cleanup', 'validate-next-action',
  'update-contract', 'update-notice', 'update-notifier',
];
const evidence = [
  'draft-recall', 'repository-commit-object', 'repository-directory-evidence', 'repository-dispatch',
  'repository-evidence', 'repository-evidence-fixture-cleanup', 'repository-evidence-partial-clone',
  'repository-evidence-replacement', 'repository-evidence-types', 'repository-markdown-lines',
];
const testsByOwner = {
  ...renderers,
  renderer: [...new Set(Object.values(renderers).flat()), 'adaptive-reader-layout', 'repository-evidence-types'],
  maintenance,
  mcp: ['mcp-server'],
  'github-action': githubAction,
  'npm-homebrew': ['npm-homebrew-bundle'],
  cli: [...maintenance, ...delivery, ...evidence, /-cli$|^(story(?:-|$)|pr-|code-analysis(?:-|$)|svg-export-publication|canvas-)/,
    'architecture-compare-recovery', 'excalidraw-export', 'mcp-server', 'start'],
  viewer: [/^(viewer-|reader-|desktop-|semantic-|finder|focus|intent-|crossover-|animation|export-|motion-|offline-|i18n|relationship-|share-|reach-|presentation|story-)/,
    'adaptive-reader-layout', 'excalidraw-export', 'feedback-links', 'generate-viewer', 'joint-layout-contract', 'layout-report',
    'new-type-translations', 'preset-tryon', 'repository-language-metadata', 'return-link', 'update-notice'],
  'viewer-artifacts': ['gallery', 'generated-artifact-xml', 'readme-showcase', 'architecture-delta'],
  atlas: ['code-analysis', 'action-mirror-bundle'],
  'code-analysis': [/^code-analysis/, 'finalize', 'repository-directory-evidence', ...githubAction, 'start'],
  authoring: [/^(authoring-|skill-|diagram-guide|delivery-contract|workflow-semantic-contract|ordinary-model-floor|guide|gallery)/,
    'adaptive-reader-layout', 'plugin-manifest'],
  site: ['gallery', 'readme-showcase', 'crossing-broad-phase', 'excalidraw-export', 'story-pptx',
    'generated-artifact-xml', 'cloudflare-output', 'cloudflare-deployment-workflow'],
  artifact: ['generated-artifact-xml', 'case-evidence', 'real-repository-proof'],
  delta: ['architecture-delta'],
  pr: ['checks-touched', /^(pr-|svg-bake|svg-export-|change-marks|export-svg)/, 'github-artifacts', ...githubAction, 'excalidraw-export', 'return-link'],
  schema: [/^(generate-validators|base-input-|v1-|workflow-migration|schema-)/, 'degraded', 'meta-output-contract',
    'new-type-translations', 'repair-receipt', 'return-link', 'feedback-links'],
  readme: ['readme-showcase', 'readme-support', 'cursor-onboarding', 'llms-txt', 'skill-metadata', 'preview-contract',
    'community-proof-intake', 'real-repository-proof', 'release-identity', 'docs-contract'],
  llms: ['llms-txt'],
  locales: ['i18n', 'erd-i18n', 'new-type-translations', 'architecture-delta-translations', 'action-mirror-bundle'],
  'release-identity': ['release-identity'],
  explainer: [/^explainer-/, 'feedback-links'],
  changelog: ['release-identity'],
  'dsh-docs': [],
  policy: ['community-proof-intake'],
  'readme-assets': ['readme-showcase'],
  'corpus-replay': ['replay-corpus'],
  'cross-tool-benchmark': ['cross-tool-benchmark'],
  'review-skill': ['skill-metadata', 'skill-installation'],
  'release-docs': ['release-docs-contract'],
  'compatibility-gate': ['compatibility-gate', 'ci-scope', 'run-affected-tests', 'browser-gate', 'ffmpeg-diagnostics'],
  'explainer-privacy': ['explainer-privacy-trim', 'explainer-check'],
  'explainer-examples': ['explainer-layout'],
  'start-metrics': [],
  'svg-semantics': ['drilldown-navigation', 'settled-flow'],
  'diagram-semantics': ['explainer-validation', 'passport-explanation', 'relationship-permalink',
    'reference-bundle-repairs', 'repository-evidence-types'],
  'package-archive': ['package-archive', 'skill-installation', 'cursor-onboarding', 'release-package-gates',
    'clean-skill-staging', 'stable-update-manifest'],
  'plugin-manifest': ['plugin-manifest'],
};

export function selectAffectedTests(owners, changed, available) {
  if (!Array.isArray(owners) || !Array.isArray(changed)) throw new Error('CI test selection must contain arrays');
  if (owners.some(owner => typeof owner !== 'string' || !Object.hasOwn(testsByOwner, owner))) throw new Error('Unknown CI test owner');
  if (changed.some(name => !/^test\/[^/]+\.test\.mjs$/.test(name))) throw new Error('Invalid changed test path');
  // An added suite always selects itself. Also verify that future source edits
  // will select it, even when this change does not touch the selector.
  const checkInventory = changed.some(file =>
    file !== 'test/browser-gate.test.mjs' && !browserTestFiles.includes(path.basename(file)));
  return available.filter(file => {
    if (changed.includes(file) || (checkInventory && file === 'test/run-affected-tests.test.mjs')) return true;
    const name = path.basename(file, '.test.mjs');
    return owners.some(owner => {
      if (owner === 'explainer' && browserTestFiles.includes(path.basename(file))) return false;
      return testsByOwner[owner].some(rule => typeof rule === 'string' ? rule === name : rule.test(name));
    });
  }).sort();
}

function fullScopeGuidance(paths) {
  const limit = 8;
  const shown = paths.slice(0, limit).map(file => `  - ${file}`).join('\n');
  const remaining = paths.length - limit;
  return `The following paths require broader verification (${paths.length} total):\n${shown}`
    + (remaining > 0 ? `\n  ... and ${remaining} more` : '')
    + '\nUse test:focus for a specific check or test:full for the complete Node suite.';
}

function testInventory() {
  return fs.readdirSync(path.join(root, 'test'))
    .filter(name => name.endsWith('.test.mjs')).map(name => `test/${name}`);
}

async function localPlan(args) {
  if (args.length > 1 || (args.length && !/^--base=.+$/.test(args[0]))) {
    throw new Error('Use pnpm run test:changed --base=<ref> to include committed changes.');
  }
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const paths = new Set();
  const add = (status, file) => {
    if (!/^[ AM?]+$/.test(status)) {
      throw new Error(`Cannot narrow tests for ${file} with Git status ${status.trim()}. Review the change and use test:focus or test:full.`);
    }
    paths.add(file);
  };
  if (args.length) {
    const ref = args[0].slice('--base='.length);
    let base;
    try {
      const commit = git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim();
      base = git(['merge-base', commit, 'HEAD']).trim();
    } catch {
      throw new Error(`Cannot find a common commit for '${ref}' and HEAD. Check the ref or fetch its history.`);
    }
    const entries = git(['diff', '--no-renames', '--name-status', '-z', base, 'HEAD', '--']).split('\0');
    for (let index = 0; index < entries.length - 1; index += 2) add(entries[index], entries[index + 1]);
  }
  const dirty = git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  for (const entry of dirty.split('\0').filter(Boolean)) add(entry.slice(0, 2), entry.slice(3));
  if (!paths.size) throw new Error('No changed files. Use pnpm test for the core smoke or supply --base=<ref> for a committed branch.');
  // Only local helper edits use the reverse graph. Keep graph-selected suites
  // separate from actual changed paths so CI's mixed-source guards stay strict
  // while helpers shared across Code Analysis and ordinary suites still run.
  const helpers = [...paths].filter(file => /^test\/helpers\/[^/]+\.mjs$/.test(file));
  const graphSelected = [];
  if (helpers.length) {
    const { selectTestsByDepGraph } = await import('./test-dep-graph.mjs');
    const selection = selectTestsByDepGraph(helpers, testInventory());
    if (selection.mode === 'full' || !selection.files.length) throw new Error(fullScopeGuidance(helpers));
    for (const helper of helpers) paths.delete(helper);
    graphSelected.push(...selection.files);
  }
  const fullPaths = [];
  const plan = paths.size
    ? classifyPaths([...paths], file => fullPaths.push(file))
    : {
      scope: 'core', codeAnalysis: false, browserProfile: 'changed', browserTests: [],
      webmProfile: 'full', owners: [], changedTests: [], generated: false, browser: false,
      webm: false, package: false, windows: false, manifest: false, website: false, compatibility: false,
    };
  if (plan.scope === 'full') {
    throw new Error(fullScopeGuidance(fullPaths));
  }
  const maintainedBrowserSet = new Set(browserTestFiles.map(file => `test/${file}`));
  const graphBrowserFiles = graphSelected.filter(file => maintainedBrowserSet.has(file));
  const graphNodeFiles = graphSelected.filter(file => !maintainedBrowserSet.has(file));
  const browserFiles = [...new Set([
    ...plan.browserTests,
    ...browserTestFiles.map(file => `test/${file}`).filter(file => paths.has(file)),
    ...graphBrowserFiles,
  ])];
  // The Chrome runner validates exact files itself. CI still exercises its
  // whole inventory contract, including unregistered browser suites.
  const baseChangedTests = plan.browserProfile === 'changed' && !paths.has('test/browser-gate.test.mjs')
    ? plan.changedTests.filter(file => file !== 'test/browser-gate.test.mjs') : plan.changedTests;
  const changedTests = [...new Set([...baseChangedTests, ...graphNodeFiles])];
  const codeAnalysisTests = [...paths]
    .filter(file => /^archify\/modules\/code-analysis\/test\/[^/]+\.test\.mjs$/.test(file))
    .sort();
  return { ...plan, changedTests, browserFiles, codeAnalysisTests };
}

if (process.argv[1] && sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  const args = process.argv.slice(2);
  const local = args[0] === '--local';
  let plan;
  if (local) {
    try {
      plan = await localPlan(args.slice(1));
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  }
  const { CI_TEST_OWNERS, CI_CHANGED_TESTS } = process.env;
  if (!local && (args.length || (!CI_TEST_OWNERS && !CI_CHANGED_TESTS))) {
    throw new Error('Use pnpm run test:changed for local changes. The CI runner needs its scope outputs.');
  }
  const available = testInventory()
    .filter(file => !plan?.browserFiles.includes(file));
  const owners = plan?.owners ?? JSON.parse(CI_TEST_OWNERS || '[]');
  const files = selectAffectedTests(owners, plan?.changedTests ?? JSON.parse(CI_CHANGED_TESTS || '[]'), available);
  let checks = 0;
  const run = (args, env = process.env) => {
    checks++;
    const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.signal || result.status !== 0) process.exit(result.status || 1);
  };
  if (owners.some(owner => ['readme', 'changelog', 'plugin-manifest', 'release-identity'].includes(owner))) run(['scripts/check-release-identity.mjs']);
  if (owners.includes('readme')) {
    // This consumer reads the README directly; the other cases need an Astro build.
    run(['--test', '--test-name-pattern=README entry points', 'website/test/agent-diagrams.test.mjs']);
    run(['--test', '--test-name-pattern=READMEs', 'test/automatic-port-spread.test.mjs',
      'test/reach-share-card.test.mjs', 'test/route-share-card.test.mjs']);
    run(['--test', '--test-name-pattern=README install tables', 'integrations/hermes-agent/test/plugin-contract.test.mjs']);
  }
  if (owners.some(owner => ['readme', 'dsh-docs'].includes(owner))) {
    run(['--test', 'integrations/deepseek-harness/test/docs-contract.test.mjs']);
  }
  if (owners.includes('atlas')) {
    run(['--test', ...['atlas', 'client-assets', 'source-panel'].map(name =>
      `archify/modules/code-analysis/test/${name}.test.mjs`)]);
  }
  if (plan?.codeAnalysisTests?.length) {
    run(['--test', ...plan.codeAnalysisTests]);
  }
  if (owners.includes('package-archive')) run(['--test', 'website/test/skill-distribution.test.mjs']);
  if (owners.includes('start-metrics')) run(['--test', 'website/test/start-metrics.test.mjs']);
  if (files.length) run(['scripts/run-tests.mjs', ...files]);
  if (plan) {
    const story = `test/${storyMediaBrowserTest}`;
    const storyViaWebm = plan.browserFiles.includes(story) && plan.webm && plan.webmProfile !== 'viewer';
    const browser = storyViaWebm ? plan.browserFiles.filter(file => file !== story) : plan.browserFiles;
    if (browser.length) run(['scripts/run-browser-tests.mjs', ...browser], {
      ...process.env, CI_BROWSER_PROFILE: 'full', CI_STORY_BROWSER_OWNER: 'browser',
    });
    if (storyViaWebm) run(['test/webm-artifact.smoke.mjs', 'story']);
    if (!checks) {
      console.error('No runnable local checks for these paths. Use the applicable checks under Choose evidence by impact in CONTRIBUTING.md.');
      process.exit(1);
    }
    const extra = ['generated', 'browser', 'webm', 'package', 'windows', 'manifest', 'website']
      .filter(gate => plan[gate] && !(gate === 'browser' && plan.browserProfile === 'changed') &&
        !(gate === 'webm' && plan.webmProfile === 'story' && storyViaWebm));
    if (plan.codeAnalysis) extra.unshift('code-analysis module shards');
    if (plan.scope === 'core' && plan.compatibility) extra.unshift('core smoke');
    if (extra.length) console.log(`CI also selects ${extra.join(', ')}.`);
  } else if (!checks) {
    console.log('No owned regression suites selected.');
  }
}
