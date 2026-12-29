import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';

const workflow = parse(fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));
const cloudflare = workflow.jobs['deploy-cloudflare'];

test('Cloudflare deployment is opt-in, stable-main-only, and waits for the existing publication gates', () => {
  assert.match(cloudflare.if, /github\.event_name == 'push'/);
  assert.match(cloudflare.if, /github\.ref == 'refs\/heads\/main'/);
  assert.match(cloudflare.if, /vars\.CLOUDFLARE_PAGES_PROJECT != ''/);
  assert.deepEqual(cloudflare.needs, workflow.jobs['deploy-pages'].needs);
  assert.deepEqual(cloudflare.permissions, { contents: 'read' });
  assert.equal(cloudflare.concurrency['cancel-in-progress'], false);
});

test('Cloudflare publishes only the checked artifact at the current main SHA', () => {
  const steps = cloudflare.steps;
  const download = steps.find(step => step.uses?.startsWith('actions/download-artifact@'));
  const gate = steps.find(step => step.id === 'deployment-head');
  const deployment = steps.find(step => step.id === 'deployment');
  assert.equal(download.with.name, 'website-cloudflare-dist');
  assert.equal(download.with.path, 'website/dist-cloudflare');
  assert.ok(steps.indexOf(gate) > steps.indexOf(download));
  assert.ok(steps.indexOf(deployment) > steps.indexOf(gate));
  assert.equal(deployment.if, "steps.deployment-head.outputs.current == 'true'");
  assert.match(deployment.with.command, /^pages deploy website\/dist-cloudflare /);
  assert.match(deployment.with.command, /--branch=main --commit-hash=\$\{\{ github.sha \}\}/);
  assert.equal(deployment.with.apiToken, '${{ secrets.CLOUDFLARE_API_TOKEN }}');
  assert.match(deployment.with.wranglerVersion, /^\d+\.\d+\.\d+$/);
  assert.ok(!steps.some(step => /\b(?:pnpm|npm) (?:run build|install|ci)/.test(step.run ?? '')), 'deployment must not rebuild');
  const verify = workflow.jobs['website-verify'];
  const [build, validate] = verify.steps.filter(step => step.env?.ARCHIFY_SITE_TARGET === 'cloudflare');
  assert.equal(build.if, "matrix.target == 'cloudflare'");
  assert.equal(build.run, 'pnpm run build');
  assert.equal(validate.run, 'node scripts/check-cloudflare-output.mjs && node --test test/deployment-target.test.mjs');
  const browser = verify.steps.find(step => step.env?.ARCHIFY_SITE_ROOT?.endsWith('/website/dist-cloudflare'));
  assert.equal(browser.if, build.if);
  assert.equal(browser.env.ARCHIFY_SITE_BASE, '');
  assert.equal(browser.env.ARCHIFY_SITE_INTEGRATION, '1');
  assert.equal(browser.env.CLOUDFLARE_FULL, '${{ needs.scope.outputs.cloudflareFull }}');
  assert.match(browser.run, /pnpm run test:browser --shard=\$\{\{ matrix\.shard \}\}\/2/);
  assert.match(browser.run, /\.\.\/test\/site-language-continuity\.test\.mjs test\/agent-diagrams-browser\.test\.mjs/);
  assert.deepEqual(verify.strategy.matrix.exclude, [{
    target: 'cloudflare',
    shard: "${{ needs.scope.outputs.cloudflareFull == 'false' && 2 || 0 }}",
  }]);
  assert.equal(verify.if, "needs.scope.outputs.website == 'true'");
  assert.equal(workflow.jobs.website.strategy.matrix.target,
    `\${{ fromJSON(needs.scope.outputs.cloudflare == 'false' && '["pages"]' || '["pages","cloudflare"]') }}`);
  const upload = verify.steps.find(step => step.with?.name === download.with.name);
  assert.equal(upload.if, "matrix.target == 'cloudflare' && matrix.shard == 1");
  assert.equal(validate.if, upload.if);
  assert.ok(verify.steps.indexOf(validate) < verify.steps.indexOf(browser));
  assert.ok(verify.steps.indexOf(browser) < verify.steps.indexOf(upload));
  assert.equal(upload.with.path, download.with.path);
  assert.equal(upload.with['if-no-files-found'], 'error');
});

test('both deployments require successful shards testing identical website files', t => {
  assert.ok(cloudflare.needs.includes('website'));
  const gate = workflow.jobs.website;
  assert.deepEqual(gate.needs, ['scope', 'website-verify']);
  const step = gate.steps.find(step => step.env?.VERIFY_RESULT);
  assert.equal(step.env.VERIFY_RESULT, '${{ needs.website-verify.result }}');
  assert.equal(step.env.TARGET, '${{ matrix.target }}');
  assert.equal(step.env.CLOUDFLARE_FULL, '${{ needs.scope.outputs.cloudflareFull }}');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-website-gate-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const run = (target, result = 'success', cloudflareFull = 'true') => spawnSync('bash', ['-e', '-c', step.run], {
    cwd, env: { ...process.env, TARGET: target, VERIFY_RESULT: result, CLOUDFLARE_FULL: cloudflareFull },
  }).status;
  const write = (shard, content) => fs.writeFileSync(path.join(cwd, `${shard}.sha256`), content);
  write(1, 'build A');
  assert.equal(run('cloudflare', 'success', 'false'), 0, 'ordinary dev runs check shard 1 only for Cloudflare');
  assert.notEqual(run('cloudflare', 'success', ''), 0, 'missing cloudflareFull fails closed to requiring both shards');
  assert.notEqual(run('cloudflare', 'success', 'true'), 0, 'exhaustive runs require both Cloudflare shards');
  write(2, 'build B');
  assert.notEqual(run('cloudflare', 'success', 'true'), 0);
  write(2, 'build A');
  assert.equal(run('cloudflare', 'success', 'true'), 0);
  assert.notEqual(run('pages'), 0);
  write('checks', 'build B');
  assert.notEqual(run('pages'), 0);
  write('checks', 'build A');
  assert.equal(run('pages'), 0);
  for (const result of ['failure', 'skipped', 'cancelled', '']) assert.notEqual(run('pages', result), 0);
});

test('Cloudflare marks only the current main commit as deployable', t => {
  const gate = cloudflare.steps.find(step => step.id === 'deployment-head');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-deployment-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const output = path.join(root, 'output');
  const script = `gh() {
    [[ "$1" == api && "$2" == repos/example/project/git/ref/heads/main && "$3" == --jq && "$4" == .object.sha ]] || return 1
    echo "$MAIN_SHA"
  }
  ${gate.run}`;
  for (const [main, expected] of [['candidate', 'true'], ['newer', 'false']]) {
    fs.writeFileSync(output, '');
    const run = spawnSync('bash', ['-e', '-c', script], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_REPOSITORY: 'example/project', GITHUB_SHA: 'candidate', MAIN_SHA: main, GITHUB_OUTPUT: output },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(fs.readFileSync(output, 'utf8').trim(), `current=${expected}`);
  }
});

test('Cloudflare destination rejects invalid values without evaluating them as shell code', () => {
  const step = cloudflare.steps.find(step => step.name === 'Validate Cloudflare destination');
  assert.ok(!step.run.includes('${{'));
  const run = project => spawnSync('bash', ['-c', step.run], {
    env: { ...process.env, CLOUDFLARE_PAGES_PROJECT: project, CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32) },
  });
  assert.equal(run('archify').status, 0);
  for (const value of ['', '--help', 'archify --branch=dev', '$(exit 0)', 'a\nb']) {
    assert.notEqual(run(value).status, 0, value);
  }
});

test('main deploys tolerate skipped ancestors but require every direct gate to succeed', () => {
  for (const job of [workflow.jobs['deploy-pages'], cloudflare]) {
    // A status function replaces the implicit success() over all ancestors.
    const conditions = job.if.split(/\s*&&\s*/);
    assert.deepEqual(conditions.sort(), [
      "github.event_name == 'push'", "github.ref == 'refs/heads/main'", '!cancelled()',
      ...job.needs.map(name => `needs.${name}.result == 'success'`),
      ...(job === cloudflare ? ["vars.CLOUDFLARE_PAGES_PROJECT != ''"] : []),
    ].sort());
  }
});

test('both live feeds must converge on the exact checked manifest after deployment', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-feed-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const file = 'docs/skill-updates/archify/stable.json';
  fs.mkdirSync(path.join(cwd, path.dirname(file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), '{"version":"3.5.0","digest":"expected"}\n');
  for (const [job, base] of [[workflow.jobs['deploy-pages'], 'https://tt-a1i.github.io/archify'], [cloudflare, 'https://archify.si']]) {
    const verify = job.steps.at(-1);
    assert.equal(job.steps.at(-2).id, 'deployment');
    assert.equal(verify.if, "steps.deployment-head.outputs.current == 'true'");
    assert.equal(verify.env.MANIFEST_URL, base + '/skill-updates/archify/stable.json');
    const run = mode => spawnSync('bash', ['-e', '-c', `
      attempt=0
      sleep() { :; }
      curl() {
        [[ "\${@: -1}" == "$MANIFEST_URL" ]] || return 9
        attempt=$((attempt + 1))
        if [[ "$MODE" == offline ]]; then return 22; fi
        if [[ "$MODE" == converge && "$attempt" -gt 1 ]]; then cat ${file}
        else echo '{"version":"3.5.0","digest":"wrong"}'; fi
      }
      ${verify.run}`], { cwd, env: { ...process.env, ...verify.env, MODE: mode, GITHUB_SHA: "test" }, encoding: 'utf8' });
    assert.equal(run('converge').status, 0);
    for (const mode of ['mismatch', 'offline']) assert.equal(run(mode).status, 1);
  }
});
