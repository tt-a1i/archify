import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from 'yaml';
import { JSCPD_VERSION } from '../archify/modules/code-analysis/lib/duplicates.mjs';
import { classifyPaths } from '../scripts/ci-scope.mjs';

const manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const ci = parse(fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));
const release = parse(fs.readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8'));

test('default and compatibility share the real public CLI core while full discovers every suite', () => {
  assert.equal(manifest.scripts.test, 'pnpm run test:core');
  assert.equal(manifest.scripts['test:compat'], 'pnpm run test:core');
  assert.match(manifest.scripts['test:core'], /core-smoke\.test\.mjs/);
  assert.match(manifest.scripts['test:full'], /test:generated/);
  assert.match(manifest.scripts['test:full'], /archify\/modules\/code-analysis test && node scripts\/run-tests\.mjs$/);
  assert.ok(!manifest.scripts['test:core'].includes('golden'));
});

test('changes to the CLI or its smoke run across Node versions while independent edits run their own suites', () => {
  for (const name of ['website/src/pages/index.astro', 'docs/start.html', 'test/notifier.test.mjs', 'README.md']) {
    assert.equal(classifyPaths([name]).compatibility, false, name);
    assert.equal(classifyPaths([name, 'archify/bin/archify.mjs']).compatibility, true, name);
  }
  for (const name of ['test/core-smoke.test.mjs', 'test/helpers/cli.mjs', 'archify/explainer/reader.js', 'package.json']) {
    assert.equal(classifyPaths([name]).compatibility, true, name);
  }
  const lanes = ci.jobs.test.steps.filter(step => step.uses || step.name !== 'Require successful scope checks');
  assert.ok(lanes.every(step => step.if === "needs.scope.outputs.compatibility == 'true'"));
});

test('generated checks have one explicit entrypoint separate from core feedback', () => {
  const checks = manifest.scripts['test:generated'];
  for (const required of ['check:viewer', 'check:brand-marks', 'check:validators', 'check:release-identity', 'test/golden.mjs']) assert.ok(checks.includes(required));
});

test('all maintained Node check names remain and publication uses exhaustive verification', () => {
  assert.deepEqual(ci.jobs.test.strategy.matrix['node-version'], [18, 20, 24]);
  assert.equal(ci.jobs.test.name, undefined);
  assert.equal(ci.jobs.test.needs, 'scope', 'short compatibility checks must not wait for complete regression');
  const canonical = ci.jobs['canonical-test'];
  for (const id of ['canonical-test', 'webm-decode', 'webm-artifact', 'zip-freshness', 'published-update-manifest']) {
    assert.equal(ci.jobs[id].strategy, undefined, `${id} must keep a single stable check name`);
  }
  assert.equal(canonical.name, 'test (22)');
  assert.deepEqual(canonical.needs, ['scope', 'full-regression']);
  const packages = ci.jobs['package-smoke'];
  assert.deepEqual(packages.strategy.matrix.os, ['ubuntu-latest', 'macos-latest', 'windows-latest']);
  const dependencySteps = packages.steps.filter(step => step.uses?.endsWith('/setup-pnpm') || step.name === 'Install repository test dependencies');
  assert.equal(dependencySteps.length, 2);
  for (const step of dependencySteps) {
    assert.equal(step.if, "needs.scope.outputs.scope == 'full' || needs.scope.outputs.codeAnalysis == 'true' || (needs.scope.outputs.windows == 'true' && runner.os != 'Linux')");
  }
  const nativeSdk = packages.steps.find(step => step.name === 'Verify JS/TS project selection, resolution and calls');
  assert.equal(nativeSdk.if, "(needs.scope.outputs.scope == 'full' || needs.scope.outputs.codeAnalysis == 'true') && runner.os != 'Linux'");
  assert.ok(nativeSdk.run.includes('test/ts-official-projects.test.mjs'));
  const boundaries = packages.steps.find(step => step.name === 'Compare official engines at supported version boundaries');
  assert.equal(boundaries.if, "(needs.scope.outputs.scope == 'full' || needs.scope.outputs.codeAnalysis == 'true') && runner.os == 'Linux'");
  assert.match(boundaries.run, /for version in 5\.6\.3 6\.0\.3/);
  assert.ok(canonical.steps.some(step => step.with?.['node-version'] === 22));
  const full = ci.jobs['full-regression'];
  assert.equal(full.if, "needs.scope.outputs.scope == 'full' || needs.scope.outputs.codeAnalysis == 'true'");
  assert.equal(full.strategy['fail-fast'], false);
  assert.equal(full.strategy.matrix.include,
    "${{ fromJSON(needs.scope.outputs.codeAnalysis == 'true' && '[{\"shard\":\"analysis-1\",\"module-shard\":1},{\"shard\":\"analysis-2\",\"module-shard\":2}]' || '[{\"shard\":1},{\"shard\":2},{\"shard\":3},{\"shard\":4},{\"shard\":\"analysis-1\",\"module-shard\":1},{\"shard\":\"analysis-2\",\"module-shard\":2}]') }}");
  assert.ok(full.steps.some(step => step.with?.['node-version'] === 22));
  const rootSuite = full.steps.find(step => step.run === 'node scripts/run-tests.mjs --shard=${{ matrix.shard }}/4');
  assert.equal(rootSuite?.if, '!matrix.module-shard');
  const generated = full.steps.find(step => step.run === 'pnpm run test:generated');
  assert.equal(generated.if, 'matrix.shard == 2', 'complete generated checks run once inside a regression shard');
  const hermes = full.steps.find(step => step.run === 'node --test integrations/hermes-agent/test/plugin-contract.test.mjs');
  assert.equal(hermes.if, 'matrix.shard == 2');
  const moduleSuite = full.steps.find(step => step.name === 'Code Analysis module suite');
  assert.equal(moduleSuite.if, 'matrix.module-shard');
  assert.equal(moduleSuite.run, 'node --test --test-shard=${{ matrix.module-shard }}/2 test/*.test.mjs');
  assert.equal(moduleSuite['working-directory'], 'archify/modules/code-analysis');
  const python = full.steps.find(step => step.run === 'pnpm run check:python');
  assert.equal(python.if, 'matrix.module-shard == 1');
  assert.equal(python['working-directory'], moduleSuite['working-directory']);
  const vendor = full.steps.find(step => step.run === 'pnpm run check:vendor');
  assert.equal(vendor?.if, 'matrix.module-shard == 1', 'vendored parser bundles must match their pinned packages');
  assert.equal(vendor['working-directory'], moduleSuite['working-directory']);
  const duplicateTool = full.steps.find(step => step.name === 'Install Code Analysis duplicate detector');
  assert.equal(duplicateTool?.if, moduleSuite.if, 'the real clone detector is installed in the shard that runs its integration tests');
  assert.ok(duplicateTool.run.includes(`jscpd@${JSCPD_VERSION}`), 'CI must use the detector version accepted by the adapter');
  assert.equal(moduleSuite.env.ARCHIFY_TEST_JSCPD, '${{ runner.temp }}/archify-jscpd/node_modules/.bin/jscpd',
    'real duplicate and six-language integration tests must execute instead of silently skipping in CI');
  assert.equal(full.steps.filter(step => step.run === 'pnpm run test:generated').length, 1);
  const coreGenerated = canonical.steps.find(step => step.run === 'pnpm run test:generated');
  assert.equal(coreGenerated.if, "needs.scope.outputs.scope == 'core' && needs.scope.outputs.generated == 'true'");
  for (const step of canonical.steps.filter(step => step.uses || step.name === 'Install renderer dependencies')) {
    assert.equal(step.if, "needs.scope.outputs.scope == 'core'", 'full aggregation must not bootstrap another runtime');
  }
  for (const name of ['deploy-pages', 'deploy-cloudflare']) {
    assert.ok(ci.jobs[name].needs.includes('test'));
    assert.ok(ci.jobs[name].needs.includes('canonical-test'));
  }
  assert.ok(ci.jobs.test.steps.some(step => step.run === 'pnpm run test:compat'));
  assert.equal(ci.jobs.scope.outputs.codeAnalysis, '${{ steps.classify.outputs.codeAnalysis }}');
  assert.equal(ci.jobs['canonical-test'].steps.find(step => step.name === 'Core public CLI contracts').if,
    "needs.scope.outputs.scope == 'core' && needs.scope.outputs.compatibility == 'true'");
  assert.equal(ci.jobs['full-regression'].needs, 'scope');
  assert.ok(release.jobs.release.steps.some(step => step.run === 'pnpm run test:full'));
  assert.ok(!release.jobs.release.steps.some(step => step.run === 'pnpm test'));
});
