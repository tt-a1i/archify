import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

test('showcase intake requires reproducible proof, redaction, and explicit publication permission', () => {
  const template = read('.github/ISSUE_TEMPLATE/showcase.yml');

  const parsed = parse(template);
  const fieldsById = new Map(parsed.body.filter((item) => item.id).map((item) => [item.id, item]));
  for (const id of [
    'diagram_type',
    'archify_version',
    'agent',
    'model',
    'prompt',
    'source_json',
    'artifact',
    'validation_receipt',
    'visual_review',
    'sensitive_data',
    'sharing_rights',
    'public_permission',
  ]) {
    assert.ok(fieldsById.has(id), id);
  }
  for (const id of ['sensitive_data', 'sharing_rights', 'public_permission']) {
    const field = fieldsById.get(id);
    assert.equal(field.type, 'checkboxes', `${id}: expected checkboxes`);
    assert.ok(field.attributes?.options?.length > 0, `${id}: expected checkbox options`);
    for (const option of field.attributes.options) {
      assert.equal(option.required, true, `${id}: option "${option.label}" must be required: true`);
    }
  }
  assert.match(template, /access tokens/i);
  assert.match(template, /personal or customer data/i);
  assert.match(template, /repository, documentation, gallery, and project website/i);

  const submissionUrl = 'https://github.com/tt-a1i/archify/issues/new?template=showcase.yml';
  for (const readme of ['README.md', 'README_EN.md', 'README_ZH.md', 'README_JA.md']) {
    assert.match(read(readme), new RegExp(submissionUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${readme}: direct showcase link`);
  }
});

test('bug intake captures a minimal deterministic reproduction before visual diagnosis', () => {
  const template = read('.github/ISSUE_TEMPLATE/bug-report.yml');
  const parsed = parse(template);
  const fieldsById = new Map(parsed.body.filter((item) => item.id).map((item) => [item.id, item]));

  for (const id of [
    'archify_version',
    'install_method',
    'diagram_type',
    'command',
    'minimal_json',
    'validation_receipt',
    'expected',
    'actual',
    'visual_evidence',
    'environment',
    'sensitive_data',
  ]) {
    assert.ok(fieldsById.has(id), id);
  }
  for (const id of ['archify_version', 'install_method', 'diagram_type', 'command', 'expected', 'actual', 'environment']) {
    assert.equal(fieldsById.get(id).validations?.required, true, `${id}: must remain required`);
  }
  for (const id of ['minimal_json', 'validation_receipt']) {
    assert.equal(fieldsById.get(id).validations?.required, false, `${id}: must be optional for non-diagram reports`);
    assert.match(fieldsById.get(id).attributes?.description || '', /does not apply|no receipt/i, `${id}: explain non-diagram reports`);
  }
  assert.ok(
    template.indexOf('id: validation_receipt') < template.indexOf('id: visual_evidence'),
    'deterministic evidence should be requested before visual evidence',
  );
  const evidenceField = fieldsById.get('visual_evidence');
  assert.equal(evidenceField.type, 'upload');
  assert.equal(evidenceField.validations?.required, false);
  const evidenceBlock = template.slice(
    template.indexOf('id: visual_evidence'),
    template.indexOf('id: environment'),
  );
  assert.match(evidenceBlock, /screenshots or recordings/i);
  assert.match(evidenceBlock, /Reproducible steps above may be enough/i);
  assert.doesNotMatch(evidenceBlock, /Required for visual problems/i);
  assert.doesNotMatch(evidenceBlock, /accept:/);
});

test('documentation CI installs repository dependencies when the policy owner runs this suite', () => {
  const ci = parse(read('.github/workflows/ci.yml'));
  const steps = ci.jobs.scope.steps;
  const setupPnpm = steps.find((step) => step.uses === './.github/actions/setup-pnpm');
  const install = steps.find((step) => step.name === 'Install documentation check dependencies');
  assert.ok(setupPnpm, 'setup-pnpm step must exist in scope job');
  assert.ok(install, 'Install documentation check dependencies step must exist in scope job');
  for (const step of [setupPnpm, install]) {
    assert.match(step.if || '', /contains\(fromJSON\(steps\.classify\.outputs\.owners\),\s*'policy'\)/, 'policy owner must install yaml dependency');
  }
});

test('contributor and pull-request guides keep proof changes reproducible and stability-first', () => {
  const contributing = read('CONTRIBUTING.md');
  const pullRequest = read('.github/PULL_REQUEST_TEMPLATE.md');

  for (const required of [
    '.github/ISSUE_TEMPLATE/showcase.yml',
    '.github/ISSUE_TEMPLATE/bug-report.yml',
    'pnpm test',
    'node scripts/build-gallery.mjs docs',
    'Do not include secrets',
    'Agent-first',
    'diagnostics[]',
    'Start from the latest `dev`',
    'tracked-only, symlink-safe',
    'is **skipped**, not passed',
  ]) {
    assert.match(contributing, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), required);
  }
  assert.match(
    contributing,
    /(?:^|\n)scripts\/build-zip\.sh \/tmp\/archify-contrib\.zip(?:\n|$)/,
    'the archive builder must be documented as an executable shell script',
  );
  assert.doesNotMatch(
    contributing,
    /\bnode\s+scripts\/build-zip\.sh\b/,
    'the shell archive builder must not be documented as a Node.js command',
  );
  for (const required of [
    'Stability impact',
    'Tests run',
    'Generated artifacts',
    'Visual evidence',
    'Evidence provided:',
    'Automated or browser checks:',
    'Perceptual visual review: passed / failed / skipped / Not applicable',
  ]) {
    assert.match(pullRequest, new RegExp(required), required);
  }
  assert.match(contributing, /enough evidence to evaluate whether the intended user value was achieved/i);
  assert.match(contributing, /screenshots, recordings, or reproducible steps/i);
  assert.match(contributing, /same input/i);
  assert.match(contributing, /automated or browser evidence separately from perceptual review/i);
  assert.match(contributing, /docs\/evidence\//);
  assert.match(pullRequest, /screenshots, recordings, or reproducible steps/i);
  assert.match(pullRequest, /automated or browser evidence separately from perceptual review/i);
  assert.doesNotMatch(contributing, /must reach `passed` before final review or merge/i);
  assert.doesNotMatch(pullRequest, /must reach `passed` before final review or merge/i);
});

test('docs/evidence rejects new binary media assets outside the retained product-feature set', () => {
  const binaryEvidencePattern = /\.(?:png|jpe?g|gif|webp|mp4|webm|mov|avi|zip)$/i;
  const retainedProductEvidence = new Set([
    'docs/evidence/class-bus-routing/bus-with-dependency-after-dark.png',
    'docs/evidence/class-bus-routing/bus-with-dependency-after-light.png',
    'docs/evidence/class-bus-routing/bus-with-dependency-before-dark.png',
    'docs/evidence/class-bus-routing/bus-with-dependency-before-light.png',
    'docs/evidence/class-bus-routing/first-draft-shapes-after-dark.png',
    'docs/evidence/class-bus-routing/first-draft-shapes-after-light.png',
    'docs/evidence/class-bus-routing/first-draft-shapes-before-dark.png',
    'docs/evidence/class-bus-routing/first-draft-shapes-before-light.png',
    'docs/evidence/class-bus-routing/interleaved-after-dark.png',
    'docs/evidence/class-bus-routing/interleaved-after-light.png',
    'docs/evidence/class-bus-routing/interleaved-before-dark.png',
    'docs/evidence/class-bus-routing/interleaved-before-light.png',
    'docs/evidence/hosted-viewer-badges/after.1440x900.light.png',
    'docs/evidence/hosted-viewer-badges/before.1440x900.light.png',
    'docs/evidence/hosted-viewer-badges/presets/blueprint-after.1440x900.light.png',
    'docs/evidence/hosted-viewer-badges/presets/blueprint-before.1440x900.light.png',
    'docs/evidence/hosted-viewer-badges/presets/signal-flow-after.1440x900.light.png',
    'docs/evidence/hosted-viewer-badges/presets/signal-flow-before.1440x900.light.png',
    'docs/evidence/node-icons/after.1440x900.dark.png',
    'docs/evidence/node-icons/after.1440x900.light.png',
    'docs/evidence/node-icons/before.1440x900.dark.png',
    'docs/evidence/node-icons/before.1440x900.light.png',
  ]);
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'docs/evidence'], {
    cwd: repoRoot, encoding: 'utf8',
  }).split('\0').filter(Boolean);
  const disallowed = tracked.filter(
    file => binaryEvidencePattern.test(file) && !retainedProductEvidence.has(file),
  );
  assert.deepEqual(
    disallowed,
    [],
    `Do not commit new binary media into docs/evidence/ (use PR attachments or CI artifacts instead): ${disallowed.join(', ')}`,
  );
});
