import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { validateCase, verifyCase } from '../scripts/case-evidence.mjs';
import { buildCases, renderedCases } from '../scripts/build-gallery.mjs';
import { fixture } from './helpers/repository-evidence-fixture.mjs';
import { siteArtifact } from './helpers/site-artifacts.mjs';
import { runFast } from './helpers/cli.mjs';

test('published architecture inventory and offline snapshots agree in both directions', () => {
  const cases = new URL('../docs/cases/', import.meta.url);
  const inputs = renderedCases.filter(entry => entry.render === 'architecture').map(entry => path.basename(entry.input));
  const files = fs.readdirSync(cases);
  assert.deepEqual(files.filter(name => name.endsWith('.architecture.json')).sort(), inputs.sort());
  assert.deepEqual(files.filter(name => name.endsWith('.architecture.evidence.json')).sort(),
    inputs.map(name => name.replace(/\.json$/, '.evidence.json')));
  for (const name of inputs) {
    const bytes = fs.readFileSync(new URL(name, cases));
    const snapshot = JSON.parse(fs.readFileSync(new URL(name.replace(/\.json$/, '.evidence.json'), cases)));
    validateCase(bytes, snapshot);
  }
});

test('snapshots bind exact bytes and verified citations but confer no CLI trust', async t => {
  const { root, input } = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bytes = fs.readFileSync(input);
  const snapshot = verifyCase(bytes, root);
  validateCase(bytes, snapshot);
  assert.throws(() => validateCase(Buffer.concat([bytes, Buffer.from('\n')]), snapshot), /inputSha256/);
  for (const change of [
    item => item.evidence.repository.revision = '0'.repeat(40),
    item => Object.values(item.evidence.nodes)[0][0].href = 'https://example.org/',
    item => Object.values(item.evidence.nodes)[0][0].line++,
    item => item.evidence.referenceCount++,
    item => item.policyVersion++,
    item => item.warnings.push({}),
    item => item.html = 'unexpected',
  ]) {
    const copy = structuredClone(snapshot);
    change(copy);
    assert.throws(() => validateCase(bytes, copy));
  }
  fs.writeFileSync(input.replace(/\.json$/, '.evidence.json'), JSON.stringify(snapshot));
  for (const command of ['render', 'validate', 'deliver', 'finalize']) {
    const output = path.join(root, command + '.html');
    const args = [command, 'architecture', input];
    if (command !== 'validate') args.push(output);
    const result = await runFast(args);
    assert.equal(result.status, 1, command);
    assert.match(result.stderr + result.stdout, /Pass --repo-root/, command);
    assert(!fs.existsSync(output));
  }
  const entry = { input: 'cases/diagram.architecture.json', artifact: 'cases/diagram.architecture.html', render: 'architecture' };
  fs.mkdirSync(path.join(root, 'cases'));
  fs.copyFileSync(input, path.join(root, entry.input));
  fs.mkdirSync(path.join(root, 'docs/cases'), { recursive: true });
  await assert.rejects(buildCases(root, root, [entry], { tracked: null }), /ENOENT.*evidence.json/);
  assert(!fs.existsSync(path.join(root, entry.artifact)));

  // Verify isolated gitEnv bypasses global url.*.insteadOf rewrites during admission.
  const badGitConfig = path.join(root, 'rewrite.gitconfig');
  fs.writeFileSync(badGitConfig, '[url "https://mirror.invalid/"]\n\tinsteadOf = git@github.com:\n\tinsteadOf = https://github.com/\n');
  assert.throws(() => verifyCase(bytes, root, { gitEnv: { ...process.env, GIT_CONFIG_GLOBAL: badGitConfig } }), /origin/i);
  const isolated = verifyCase(bytes, root, {
    gitEnv: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
  });
  assert.deepEqual(isolated, snapshot);
});

test('siteArtifact renders published architecture cases through buildCases', () => {
  const htmlPath = siteArtifact('cases/mco-runtime.architecture.html');
  assert.ok(fs.existsSync(htmlPath));
  assert.match(fs.readFileSync(htmlPath, 'utf8'), /MCO Runtime Architecture/);
});
