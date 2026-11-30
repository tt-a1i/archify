import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { exportSvgArtifacts } from '../archify/renderers/shared/svg-export.mjs';

const cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url));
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

function exportCli(input, output, ...options) {
  const result = spawnSync(process.execPath, [cli, 'export-svg', 'tree', input, output, ...options, '--json'], {
    encoding: 'utf8', env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
  assert.ifError(result.error);
  assert.ok(result.stdout, result.stderr);
  return { status: result.status, receipt: JSON.parse(result.stdout) };
}

function assertOutputError(result, code) {
  assert.equal(result.status, 1, JSON.stringify(result.receipt));
  assert.equal(result.receipt.ok, false);
  assert.equal(result.receipt.stage, 'output');
  assert.equal(result.receipt.diagnostics[0].code, code);
  assert.doesNotMatch(JSON.stringify(result.receipt), /Story (?:SVG )?output/);
}

test('export-svg rejects a dark output that aliases the diagram input', { skip: !FILE_SYMLINKS }, () => withOutput(({ input, output, light, dark }) => {
  fs.writeFileSync(light, priorLight);
  fs.symlinkSync(input, dark, 'file');
  assertOutputError(exportCli(input, output), 'output/input-alias');
  assert.deepEqual(fs.readFileSync(input), source);
  assert.equal(fs.readFileSync(light, 'utf8'), priorLight);
  assert.equal(fs.readlinkSync(dark), input);
}));

test('export-svg rejects a dark output that aliases the light output', { skip: !FILE_SYMLINKS }, () => withOutput(({ input, output, light, dark }) => {
  fs.writeFileSync(light, priorLight);
  fs.symlinkSync(light, dark, 'file');
  assertOutputError(exportCli(input, output), 'output/target-alias');
  assert.equal(fs.readFileSync(light, 'utf8'), priorLight);
  assert.equal(fs.readlinkSync(dark), light);
}));

test('export-svg preserves the prior light output when dark is a directory', () => withOutput(({ input, output, light, dark }) => {
  fs.writeFileSync(light, priorLight);
  fs.mkdirSync(dark);
  const result = exportCli(input, output);
  assertOutputError(result, 'export/svg-publication');
  assert.match(result.receipt.error, /SVG output cannot be published/);
  assert.equal(result.receipt.diagnostics[0].evidence.restoration, 'complete');
  assert.equal(fs.readFileSync(light, 'utf8'), priorLight);
  assert.ok(fs.statSync(dark).isDirectory());
  assertOutputError(exportCli(input, dark, '--theme', 'dark'), 'export/output-publication');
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

test('single-theme output cannot alias the diagram input', { skip: !FILE_SYMLINKS }, () => withOutput(({ input, light }) => {
  fs.symlinkSync(input, light, 'file');
  assertOutputError(exportCli(input, light, '--theme', 'light'), 'output/input-alias');
  assert.deepEqual(fs.readFileSync(input), source);
  assert.equal(fs.readlinkSync(light), input);
}));

test('successful two-theme receipts match the published files', () => withOutput(({ input, output, light, dark }) => {
  const { status, receipt } = exportCli(input, output);
  assert.equal(status, 0, JSON.stringify(receipt));
  assert.equal(receipt.ok, true);
  assert.deepEqual(receipt.outputs.map(({ theme, path: file }) => [theme, file]), [['light', light], ['dark', dark]]);
  for (const entry of receipt.outputs) {
    const content = fs.readFileSync(entry.path);
    assert.equal(entry.bytes, content.length);
    assert.equal(entry.sha256, createHash('sha256').update(content).digest('hex'));
  }
}));
