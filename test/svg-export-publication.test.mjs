import { runCliInProcess } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { withoutCardRepairs } from '../archify/renderers/shared/diagnostics.mjs';
import { exportSvgArtifacts } from '../archify/renderers/shared/svg-export.mjs';

const example = fileURLToPath(new URL('../archify/examples/payment-platform.tree.json', import.meta.url));
const source = fs.readFileSync(example);
const priorLight = 'previous light SVG';
const priorDark = 'previous dark SVG';

function canCreateFileSymlinks() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-svg-symlink-'));
  try {
    const target = path.join(dir, 'source');
    fs.writeFileSync(target, '');
    fs.symlinkSync(target, path.join(dir, 'link'), 'file');
    return true;
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(error.code)) throw error;
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const FILE_SYMLINKS = canCreateFileSymlinks();

async function withOutput(run) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'archify-svg-publication-')));
  try {
    const input = path.join(dir, 'source.json');
    const output = path.join(dir, 'diagram');
    fs.writeFileSync(input, source);
    await run({ dir, input, output, light: `${output}-light.svg`, dark: `${output}-dark.svg` });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function runCli(...args) {
  const result = await runCliInProcess([...args, '--json'], { env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } });
  assert.ifError(result.error);
  assert.ok(result.stdout, result.stderr);
  return { status: result.status, receipt: JSON.parse(result.stdout) };
}

function exportCli(input, output, ...options) {
  return runCli('export-svg', 'tree', input, output, ...options);
}

test('export-svg and PR build keep repairs applicable to their Sequence SVGs', () => withOutput(async ({ dir, input, output }) => {
  const detail = '保留完整的請求內容與稽核條件，供日後重新對帳並核對服務紀錄。';
  const sequence = {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'Query details', output: 'query.html', column_fit: 'spread', quality_profile: 'showcase' },
    participants: [
      { id: 'api', type: 'backend', label: 'Résumé API', sublabel: detail },
      { id: 'db', type: 'database', label: 'DB', sublabel: detail },
    ],
    messages: [{ id: 'request', label: 'Query', y: 190, from: 'api', to: 'db' }],
  };
  const manifest = path.join(dir, 'pack.json');
  const packOutput = path.join(dir, 'pack');
  fs.writeFileSync(manifest, JSON.stringify({
    schema_version: 1, kind: 'pr-pack', title: 'Audit query',
    summary: 'The API records a query with audit details.',
    views: [{ id: 'flow', title: 'Audit query', type: 'sequence', input: path.basename(input), caption: 'API query and audit detail.' }],
  }));
  const writeSequence = () => fs.writeFileSync(input, JSON.stringify(sequence));
  const overflowCode = 'sequence/participant-sublabel-overflow';
  writeSequence();

  const native = await runCli('validate', 'sequence', input);
  assert.equal(native.status, 1);
  const [primary, sibling] = native.receipt.diagnostics.filter(({ code }) => code === overflowCode);
  assert.equal(primary.evidence.verifiedRepair.kind, 'optional-card-backed-sublabel');
  assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);

  const surfaces = [
    { args: ['export-svg', 'sequence', input, output, '--theme', 'light'], svg: `${output}.svg` },
    { args: ['pr', 'build', manifest, '--out-dir', packOutput], svg: path.join(packOutput, 'views/flow-light.svg') },
  ];
  for (const { args } of surfaces) {
    const { status, receipt } = await runCli(...args);
    assert.equal(status, 1, JSON.stringify(receipt));
    const overflows = receipt.diagnostics.filter(({ code }) => code === overflowCode);
    assert.deepEqual(overflows.map(({ subject }) => subject.path), ['/participants/0/sublabel', '/participants/1/sublabel']);
    for (const { subject, evidence, supportedFixes } of overflows) {
      assert.equal(subject.input, input);
      for (const field of ['verifiedRepair', 'verifiedRepairAt', 'verifiedRepairIndex']) {
        assert.equal(evidence[field], undefined);
      }
      assert.doesNotMatch(supportedFixes.join(' '), /\bcards?\b|verifiedRepair/u);
      assert.ok(supportedFixes.includes('shorten the participant sublabel while preserving its role or protocol'));
    }
  }

  sequence.cards = 'oops';
  writeSequence();
  for (const { args } of surfaces) {
    const { status, receipt } = await runCli(...args);
    assert.equal(status, 1, JSON.stringify(receipt));
    const [issue] = receipt.diagnostics;
    assert.equal(issue.code, 'schema/type');
    assert.equal(issue.subject.input, input);
    assert.equal(issue.subject.path, '/cards');
    assert.deepEqual(issue.supportedFixes, ['use "array" at /cards']);
  }

  delete sequence.cards;
  for (const participant of sequence.participants) participant.sublabel = 'Audit details';
  writeSequence();
  for (const { args, svg } of surfaces) {
    const { status, receipt } = await runCli(...args);
    assert.equal(status, 0, JSON.stringify(receipt));
    assert.match(fs.readFileSync(svg, 'utf8'), /Audit details/u);
  }
}));

test('export-svg preserves schema advice that names a property containing card wording', () => withOutput(async ({ input, output }) => {
  const tree = JSON.parse(source);
  tree['in a card'] = true;
  fs.writeFileSync(input, JSON.stringify(tree));
  const { status, receipt } = await exportCli(input, output);
  assert.equal(status, 1, JSON.stringify(receipt));
  const issue = receipt.diagnostics.find(({ code }) => code === 'schema/additionalProperties');
  assert.deepEqual(issue?.supportedFixes, ['remove unsupported property "in a card"']);

  const translated = JSON.parse(source);
  translated.meta.translations = { 'bad or in a card': 123 };
  fs.writeFileSync(input, JSON.stringify(translated));
  const schemaSummary = await exportCli(input, output);
  assert.equal(schemaSummary.status, 1);
  assert.match(schemaSummary.receipt.error, /\/meta\/translations\/bad or in a card must be string/u);
}));

test('export-svg preserves Lifecycle wording and condition advice when it removes the card alternative', () => withOutput(async ({ input, output }) => {
  const condition = 'Only proceed when the request is confirmed and the worker owns the active lease. ';
  const lifecycle = {
    schema_version: 3, diagram_type: 'lifecycle',
    meta: { title: 'Transition note diagnostics', output: 'lifecycle.html', quality_profile: 'showcase' },
    mainPath: ['ready', 'done'],
    states: [{ id: 'ready', type: 'start', label: 'Ready' }, { id: 'done', type: 'success', label: 'Done' }],
    transitions: [{ from: 'ready', to: 'done', label: 'go', note: condition.repeat(5) }],
  };
  fs.writeFileSync(input, JSON.stringify(lifecycle));
  const native = await runCli('validate', 'lifecycle', input);
  const nativeIssue = native.receipt.diagnostics.find(({ code }) => code === 'lifecycle/too-wide');
  assert.match(nativeIssue.supportedFixes.join(' '), /\bcard\b/u);

  const { status, receipt } = await runCli('export-svg', 'lifecycle', input, output);
  assert.equal(status, 1, JSON.stringify(receipt));
  const issue = receipt.diagnostics.find(({ code }) => code === 'lifecycle/too-wide');
  assert.ok(issue, JSON.stringify(receipt));
  const combined = issue.supportedFixes.join(' ');
  assert.match(combined, /preserve every condition/iu);
  assert.match(combined, /shorten wording/iu);
  assert.doesNotMatch(combined, /\bcards?\b/iu);
}));

test('SVG repair filtering treats quoted operands and pointer tails as literal text', () => {
  const pointerFix = 'rename the field at /meta/translations/in a card';
  const quotedFix = 'review node "open; in a card"';
  const [issue] = withoutCardRepairs([{
    code: 'workflow/label-overflow',
    message: 'Relationship 0 connects type "order_service" to itself — describe the self-reference as a member type or in a card.',
    supportedFixes: [
      pointerFix, quotedFix + '; move secondary detail into a card.',
      'If secondary detail belongs in a card, apply the suggested edit.',
    ],
  }], 'the exported SVG');
  assert.equal(issue.message, 'Relationship 0 connects type "order_service" to itself — describe the self-reference as a member type.');
  assert.deepEqual(issue.supportedFixes, [pointerFix, quotedFix + '.']);
});

test('export-svg removes card-only remedies from Class self-reference error messages', () => withOutput(async ({ input, output }) => {
  const payments = JSON.parse(fs.readFileSync(new URL('../archify/examples/payments.class.json', import.meta.url), 'utf8'));
  payments.relationships.push({ id: 'self', from: 'order_service', to: 'order_service', kind: 'association' });
  fs.writeFileSync(input, JSON.stringify(payments));
  const { status, receipt } = await runCli('export-svg', 'class', input, output);
  assert.equal(status, 1, JSON.stringify(receipt));
  assert.match(receipt.error, /as a member type/u);
  assert.doesNotMatch(receipt.error, /\bcards?\b/iu);
  assert.match(receipt.diagnostics[0].message, /as a member type/u);
  assert.doesNotMatch(receipt.diagnostics[0].message, /\bcards?\b/iu);
  assert.deepEqual(receipt.diagnostics[0].supportedFixes, []);
}));

test('export-svg retains the Sequence self-call and its label in both themes', () => withOutput(async ({ input, output, light, dark }) => {
  const sequence = {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'Self message', output: 'self.html' },
    participants: [{ id: 'api', type: 'backend', label: 'API' }, { id: 'db', type: 'database', label: 'DB' }],
    messages: [{ id: 'loop', label: 'Validate', y: 180, from: 'api', to: 'api' }],
  };
  fs.writeFileSync(input, JSON.stringify(sequence));
  const { status, receipt } = await runCli('export-svg', 'sequence', input, output);
  assert.equal(status, 0, JSON.stringify(receipt));
  for (const file of [light, dark]) {
    const svg = fs.readFileSync(file, 'utf8');
    assert.match(svg, />Validate<\/text>/);
    const loop = svg.match(/<path [^>]*data-composition-edge-id="loop"[^>]*>/)?.[0];
    assert.ok(loop, 'the exported SVG keeps the self-call path');
    assert.match(loop, /data-composition-edge-from="api" data-composition-edge-to="api"/);
    assert.match(loop, /marker-end="url\(#/);
  }
}));

function assertOutputError(result, code) {
  assert.equal(result.status, 1, JSON.stringify(result.receipt));
  assert.equal(result.receipt.ok, false);
  assert.equal(result.receipt.stage, 'output');
  assert.equal(result.receipt.diagnostics[0].code, code);
  assert.doesNotMatch(JSON.stringify(result.receipt), /Story (?:SVG )?output/);
}

test('export-svg rejects a dark output that aliases the diagram input', { skip: !FILE_SYMLINKS }, () => withOutput(async ({ input, output, light, dark }) => {
  fs.writeFileSync(light, priorLight);
  fs.symlinkSync(input, dark, 'file');
  assertOutputError(await exportCli(input, output), 'output/input-alias');
  assert.deepEqual(fs.readFileSync(input), source);
  assert.equal(fs.readFileSync(light, 'utf8'), priorLight);
  assert.equal(fs.readlinkSync(dark), input);
}));

test('export-svg rejects a dark output that aliases the light output', { skip: !FILE_SYMLINKS }, () => withOutput(async ({ input, output, light, dark }) => {
  fs.writeFileSync(light, priorLight);
  fs.symlinkSync(light, dark, 'file');
  assertOutputError(await exportCli(input, output), 'output/target-alias');
  assert.equal(fs.readFileSync(light, 'utf8'), priorLight);
  assert.equal(fs.readlinkSync(dark), light);
}));

test('export-svg preserves the prior light output when dark is a directory', () => withOutput(async ({ input, output, light, dark }) => {
  fs.writeFileSync(light, priorLight);
  fs.mkdirSync(dark);
  const result = await exportCli(input, output);
  assertOutputError(result, 'export/svg-publication');
  assert.match(result.receipt.error, /SVG output cannot be published/);
  assert.equal(result.receipt.diagnostics[0].evidence.restoration, 'complete');
  assert.equal(fs.readFileSync(light, 'utf8'), priorLight);
  assert.ok(fs.statSync(dark).isDirectory());
  assertOutputError(await exportCli(input, dark, '--theme', 'dark'), 'export/output-publication');
}));

test('a failure after publishing light restores both SVGs and removes temporary files', () => withOutput(async ({ dir, input, output, light, dark }) => {
  for (const [file, content] of [[light, priorLight], [dark, priorDark]]) {
    fs.writeFileSync(file, content);
    fs.chmodSync(file, 0o640);
  }
  const originalLink = fs.linkSync;
  const originalMkdtemp = fs.mkdtempSync;
  let lightDuringFailure, recoveryDirectory;
  fs.linkSync = (from, to) => {
    if (to === dark && lightDuringFailure === undefined) {
      lightDuringFailure = fs.readFileSync(light, 'utf8');
      throw Object.assign(new Error('injected dark publication failure'), { code: 'EIO' });
    }
    return originalLink(from, to);
  };
  fs.mkdtempSync = (prefix, options) => {
    const created = originalMkdtemp(prefix, options);
    if (path.basename(prefix) === 'archify-story-recovery-') recoveryDirectory = created;
    return created;
  };
  try {
    await assert.rejects(exportSvgArtifacts({ type: 'tree', input, output }), error => {
      assert.equal(error.code, 'export/svg-publication');
      assert.equal(error.diagnostics[0].evidence.restoration, 'complete');
      assert.equal(error.diagnostics[0].evidence.cause[0].code, 'export/output-publication');
      assert.doesNotMatch(JSON.stringify(error.diagnostics), /Story (?:SVG )?output/);
      return true;
    });
  } finally {
    fs.linkSync = originalLink;
    fs.mkdtempSync = originalMkdtemp;
  }
  assert.match(lightDuringFailure, /<svg/, 'light was already replaced when dark failed');
  for (const [file, content] of [[light, priorLight], [dark, priorDark]]) {
    assert.equal(fs.readFileSync(file, 'utf8'), content);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o640);
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['diagram-dark.svg', 'diagram-light.svg', 'source.json']);
  assert.ok(recoveryDirectory);
  assert.equal(fs.existsSync(recoveryDirectory), false);
}));

test('export-svg fails baking and Camo validation before stage files or backups are created', () => withOutput(async ({ dir, input, output, light, dark }) => {
  fs.writeFileSync(light, priorLight);
  fs.writeFileSync(dark, priorDark);
  const mkdtemp = fs.mkdtempSync;
  const open = fs.openSync;
  const publicationPaths = [];
  fs.mkdtempSync = (prefix, options) => {
    if (path.basename(prefix) === 'archify-story-recovery-') publicationPaths.push(prefix);
    return mkdtemp(prefix, options);
  };
  fs.openSync = (file, ...options) => {
    if (path.basename(file).startsWith('.archify-story-')) publicationPaths.push(file);
    return open(file, ...options);
  };
  try {
    const args = { type: 'tree', input, output };
    await assert.rejects(exportSvgArtifacts({ ...args, html: '<svg viewBox="0 0 invalid 50"></svg>' }), error => {
      assert.match(error.message, /canonical SVG needs a finite viewBox/);
      assert.notEqual(error.code, 'export/svg-publication');
      assert.notEqual(error.stage, 'output');
      return true;
    });
    await assert.rejects(exportSvgArtifacts({ ...args, html: '<svg viewBox="0 0 50 50"><script></script></svg>' }), { stage: 'camo' });
    assert.deepEqual(publicationPaths, []);
    assert.equal(fs.readFileSync(light, 'utf8'), priorLight);
    assert.equal(fs.readFileSync(dark, 'utf8'), priorDark);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['diagram-dark.svg', 'diagram-light.svg', 'source.json']);
  } finally {
    fs.mkdtempSync = mkdtemp;
    fs.openSync = open;
  }
}));

test('single-theme output cannot alias the diagram input', { skip: !FILE_SYMLINKS }, () => withOutput(async ({ input, light }) => {
  fs.symlinkSync(input, light, 'file');
  assertOutputError(await exportCli(input, light, '--theme', 'light'), 'output/input-alias');
  assert.deepEqual(fs.readFileSync(input), source);
  assert.equal(fs.readlinkSync(light), input);
}));

test('successful two-theme receipts match the published files', () => withOutput(async ({ input, output, light, dark }) => {
  const { status, receipt } = await exportCli(input, output);
  assert.equal(status, 0, JSON.stringify(receipt));
  assert.equal(receipt.ok, true);
  assert.deepEqual(receipt.outputs.map(({ theme, path: file }) => [theme, file]), [['light', light], ['dark', dark]]);
  for (const entry of receipt.outputs) {
    const content = fs.readFileSync(entry.path);
    assert.equal(entry.bytes, content.length);
    assert.equal(entry.sha256, createHash('sha256').update(content).digest('hex'));
  }
}));
