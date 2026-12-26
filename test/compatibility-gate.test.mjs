import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from 'yaml';
import { JSCPD_VERSION } from '../archify/modules/code-analysis/evaluate/index.mjs';
import { classifyPaths, comparisonPlan } from '../scripts/ci-scope.mjs';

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

test('CLI changes retain canonical smoke coverage independently of the optional compatibility matrix', () => {
  for (const name of ['website/src/pages/index.astro', 'docs/start.html', 'test/notifier.test.mjs', 'README.md']) {
    assert.equal(classifyPaths([name]).compatibility, false, name);
    assert.equal(classifyPaths([name, 'archify/bin/archify.mjs']).compatibility, true, name);
  }
  for (const name of ['test/core-smoke.test.mjs', 'test/helpers/cli.mjs', 'archify/explainer/reader.js', 'package.json']) {
    assert.equal(classifyPaths([name]).compatibility, true, name);
  }
  assert.equal(ci.jobs.test.if, "needs.scope.outputs.nodeMatrix == 'true'");
  assert.ok(ci.jobs.test.steps.every(step => !step.if), 'selected runtimes must actually run the smoke');
});

test('generated checks have one explicit entrypoint separate from core feedback', () => {
  const checks = manifest.scripts['test:generated'];
  for (const required of ['check:viewer', 'check:brand-marks', 'check:validators', 'check:release-identity', 'test/golden.mjs']) assert.ok(checks.includes(required));
});

test('all maintained Node check names remain and publication uses exhaustive verification', () => {
  assert.deepEqual(ci.jobs.test.strategy.matrix['node-version'], [18, 20, 24]);
  assert.equal(ci.jobs.test.needs, 'scope', 'short compatibility checks must not wait for complete regression');
  const canonical = ci.jobs['canonical-test'];
  for (const id of ['canonical-test', 'webm-decode', 'webm-artifact', 'zip-freshness', 'published-update-manifest']) {
    assert.equal(ci.jobs[id].strategy, undefined, `${id} must keep a single stable check name`);
  }
  assert.equal(canonical.name, 'test (22)');
  assert.deepEqual(canonical.needs, ['scope', 'full-regression', 'case-admission']);
  const packages = ci.jobs['package-smoke'];
  assert.equal(packages.strategy.matrix.os,
    `\${{ fromJSON(needs.scope.outputs.nativePackage == 'false' && '["ubuntu-latest"]' || '["ubuntu-latest","macos-latest","windows-latest"]') }}`);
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
  assert.ok(canonical.steps.some(step => step.with?.['node-version'] === '22.23.5'));
  const full = ci.jobs['full-regression'];
  assert.equal(full.if, "needs.scope.outputs.scope == 'full' || needs.scope.outputs.codeAnalysis == 'true'");
  assert.equal(full.strategy['fail-fast'], false);
  const selection = full.strategy.matrix.include.match(/^\$\{\{ fromJSON\(needs\.scope\.outputs\.codeAnalysis == 'true' && '([^']+)' \|\| '([^']+)'\) \}\}$/);
  const analysis = [1, 2].map(index => ({ shard: `analysis-${index}`, 'module-shard': index }));
  assert.deepEqual(JSON.parse(selection[1]), [{ shard: 'affected' }, ...analysis]);
  assert.deepEqual(JSON.parse(selection[2]), [...[1, 2, 3, 4, 5, 6].map(shard => ({ shard })), ...analysis]);
  assert.ok(full.steps.some(step => step.with?.['node-version'] === '22.23.5'));
  const rootSuite = full.steps.find(step => step.run === 'node scripts/run-tests.mjs --shard=${{ matrix.shard }}/6');
  assert.equal(rootSuite?.if, "!matrix.module-shard && matrix.shard != 'affected'");
  const generated = full.steps.find(step => step.run === 'pnpm run test:generated');
  assert.equal(generated.if, 'matrix.shard == 5', 'complete generated checks run once inside a regression shard');
  const hermes = full.steps.find(step => step.run === 'node --test integrations/hermes-agent/test/plugin-contract.test.mjs');
  assert.equal(hermes.if, generated.if);
  const moduleSuite = full.steps.find(step => step.name === 'Code Analysis module suite');
  assert.equal(moduleSuite.if, 'matrix.module-shard');
  assert.equal(moduleSuite.run, 'node ../../../scripts/run-code-analysis-tests.mjs --shard=${{ matrix.module-shard }}/2');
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
  for (const name of ['deploy-pages', 'deploy-cloudflare']) {
    assert.ok(ci.jobs[name].needs.includes('test'));
    assert.ok(ci.jobs[name].needs.includes('canonical-test'));
  }
  assert.ok(ci.jobs.test.steps.some(step => step.run === 'pnpm run test:compat'));
  assert.equal(ci.jobs.scope.outputs.codeAnalysis, '${{ steps.classify.outputs.codeAnalysis }}');
  assert.equal(ci.jobs['full-regression'].needs, 'scope');
  assert.ok(release.jobs.release.steps.some(step => step.run === 'pnpm run test:full'));
  assert.ok(!release.jobs.release.steps.some(step => step.run === 'pnpm test'));
});

test('isolated Code Analysis starts the same core checks in parallel and aggregates them exactly once', () => {
  const regression = ci.jobs['full-regression'];
  const canonical = ci.jobs['canonical-test'];
  assert.equal(regression.env.CI_RUN_CORE, "${{ matrix.shard == 'affected' }}");
  assert.equal(canonical.env.CI_RUN_CORE,
    "${{ needs.scope.outputs.scope == 'core' && needs.scope.outputs.codeAnalysis == 'false' }}");
  const core = "env.CI_RUN_CORE == 'true'";
  const coreSteps = job => job.steps.filter(step => step.if?.startsWith(core));
  const shared = coreSteps(regression);
  assert.deepEqual(shared, coreSteps(canonical).slice(-shared.length));
  assert.deepEqual(shared.filter(step => step.run?.startsWith('pnpm')).map(step => [step.run, step.if]), [
    ['pnpm test', core + " && needs.scope.outputs.compatibility == 'true'"],
    ['pnpm run test:generated', core + " && needs.scope.outputs.generated == 'true'"],
    ['pnpm run test:affected', core],
  ]);
  const affected = shared.find(step => step.run === 'pnpm run test:affected');
  assert.equal(affected.env.CI_TEST_OWNERS, '${{ needs.scope.outputs.owners }}');
  assert.equal(affected.env.CI_CHANGED_TESTS, '${{ needs.scope.outputs.changedTests }}');
  for (const job of [canonical, regression]) {
    const nonCore = job.steps.filter(step => !shared.includes(step) && !step.if?.startsWith(core));
    assert.deepEqual(nonCore.filter(step => step.run === 'pnpm run test:generated').map(step => step.if),
      job === regression ? ['matrix.shard == 5'] : []);
    assert.ok(!nonCore.some(step => ['pnpm test', 'pnpm run test:affected'].includes(step.run)));
  }
  for (const step of canonical.steps.filter(step => step.uses || step.name === 'Install renderer dependencies')) {
    if (/^actions\/cache(?:\/(?:restore|save))?@/.test(step.uses)) {
      assert.ok(step.if.startsWith(core + ' && '), 'aggregation must not touch the test cache');
    } else {
      assert.equal(step.if, core, 'aggregation must not bootstrap another runtime');
    }
  }
});

test('dev branch protection has four stable checks even if optional jobs skip or classification fails', () => {
  const checks = ['canonical-test', 'webm-artifact', 'zip-freshness', 'package-smoke'].map(id => {
    const job = ci.jobs[id];
    assert.equal(job.if, 'always() && !cancelled()', id);
    return (job.name ?? id).replace('${{ matrix.os }}', 'ubuntu-latest');
  });
  assert.deepEqual(checks, ['test (22)', 'webm-artifact', 'zip-freshness', 'package smoke (ubuntu-latest)']);
  const guide = fs.readFileSync(new URL('../CONTRIBUTING.md', import.meta.url), 'utf8');
  for (const name of checks) assert.ok(guide.includes('`' + name + '`'), name);
});

test('only PR revisions, labels and fresh dev pushes can supersede running CI', () => {
  assert.deepEqual(ci.on.push.branches, ['main', 'dev']);
  assert.deepEqual(ci.on.pull_request.types, ['opened', 'synchronize', 'reopened', 'labeled', 'unlabeled']);
  const push = "github.event_name == 'push' && github.ref == 'refs/heads/dev' && github.run_attempt == 1";
  assert.equal(ci.concurrency.group,
    `ci-\${{ github.event.pull_request.number || (${push} && 'push-dev') || github.run_id }}`);
  assert.equal(ci.concurrency['cancel-in-progress'],
    `\${{ github.event_name == 'pull_request' || (${push}) }}`);
});

test('a dev PR selecting every optional platform still cannot supply main compatibility checks', () => {
  const plan = comparisonPlan({ event: 'pull_request', baseRef: 'dev', base: 'a'.repeat(40) },
    () => 'M\0test/core-smoke.test.mjs\0M\0test/cli-delivery-lock.test.mjs\0');
  assert.ok(plan.nodeMatrix && plan.nativePackage);
  assert.equal(plan.scope, 'core');
  assert.equal(ci.jobs.test.name,
    "${{ ((github.event_name == 'pull_request' && github.base_ref != 'main') || (github.event_name == 'push' && github.ref == 'refs/heads/dev')) && 'compatibility' || 'test' }} (${{ matrix.node-version }})");
});

test('non-dev PRs, main pushes, full-ci, manual, nightly and release events force the complete matrix even for prose', () => {
  const nightly = parse(fs.readFileSync(new URL('../.github/workflows/nightly.yml', import.meta.url), 'utf8'));
  const verifyDev = nightly.jobs['verify-dev'];
  assert.deepEqual(nightly.on.schedule, [{ cron: '0 19 * * *' }]);
  assert.ok('workflow_dispatch' in nightly.on && 'workflow_dispatch' in ci.on);
  assert.deepEqual(nightly.permissions, {});
  assert.equal(verifyDev.uses, undefined);
  assert.equal(verifyDev.if, undefined);
  assert.deepEqual(verifyDev.permissions, { actions: 'write' });
  assert.equal(verifyDev['timeout-minutes'], 5);
  assert.equal(verifyDev.env.GH_TOKEN, '${{ github.token }}');
  assert.equal(verifyDev.env.GH_REPO, '${{ github.repository }}');
  assert.equal(verifyDev.steps.length, 1);
  assert.equal(verifyDev.steps[0].uses, undefined);
  assert.match(verifyDev.steps[0].run, /^gh workflow run ci\.yml --ref dev$/m);
  assert.equal(ci.on.workflow_call.inputs.ref.type, 'string');
  const scope = ci.jobs.scope;
  const classify = scope.steps.find(step => step.id === 'classify');
  assert.equal(classify.env.CI_EVENT_NAME, '${{ github.event_name }}');
  assert.equal(classify.env.CI_BASE_REF, '${{ github.base_ref }}');
  assert.equal(classify.env.CI_FULL, "${{ contains(github.event.pull_request.labels.*.name, 'full-ci') }}");
  assert.equal(classify.env.CI_REF, '${{ github.ref }}');
  for (const key of ['nodeMatrix', 'nativePackage', 'cloudflare', 'cloudflareFull', 'windows', 'browser', 'website', 'package', 'webm']) {
    assert.equal(scope.outputs[key], '${{ steps.classify.outputs.' + key + ' }}');
  }
  assert.equal(scope.steps.find(step => step.id === 'checkout').with.ref, '${{ inputs.ref || github.sha }}');
  assert.equal(scope.outputs.sha, '${{ steps.checkout.outputs.commit }}');
  for (const [name, job] of Object.entries(ci.jobs)) {
    if (name === 'scope' || name.startsWith('deploy-')) continue;
    for (const step of job.steps.filter(step => step.uses?.startsWith('actions/checkout@'))) {
      const expected = name === 'case-admission' && step.with?.path === '.admission-base'
        ? '${{ github.event.pull_request.base.sha }}'
        : '${{ needs.scope.outputs.sha }}';
      assert.equal(step.with.ref, expected, name);
    }
  }
  for (const trigger of [
    { event: 'push', ref: 'refs/heads/main' }, { event: 'pull_request', baseRef: 'main' },
    { event: 'pull_request', baseRef: 'feature/stack' }, { event: 'pull_request' },
    { event: 'pull_request', baseRef: 'dev', fullCi: true }, { event: 'workflow_dispatch' },
    { event: 'schedule' }, { event: 'push', ref: 'refs/tags/v1.0.0' }, { event: 'workflow_call' },
  ]) {
    const plan = comparisonPlan({ ...trigger, base: 'a'.repeat(40) }, () => 'M\0README.md\0');
    assert.equal(plan.scope, 'full', JSON.stringify(trigger));
    assert.equal(plan.codeAnalysis, false, 'must include root and module shards');
    for (const flag of ['nodeMatrix', 'compatibility', 'browser', 'webm', 'generated', 'package', 'nativePackage',
      'windows', 'website', 'cloudflare', 'cloudflareFull', 'manifest']) assert.equal(plan[flag], true, `${JSON.stringify(trigger)}: ${flag}`);
    assert.equal(plan.browserProfile, 'full');
    assert.equal(plan.webmProfile, 'full');
  }
});
