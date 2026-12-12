import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canInlineStage, checkerPath, runInlineStage } from '../../archify/renderers/shared/artifact-stages.mjs';
import { prepareCli, runCli } from '../../archify/bin/cli/dispatch.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const skillRoot = path.resolve(__dirname, '..', '..', 'archify');
export const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-cli-'));
export const cli = path.join(skillRoot, 'bin/archify.mjs');

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
test.afterEach(() => {
  fs.rmSync(path.join(tmp, '.archify-delivery-lock.json'), { force: true });
});

export function run(args, options = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    ...options,
    cwd: options.cwd || skillRoot,
  });
}

const inlineCommands = new Set(['render', 'validate', 'inspect', 'deliver', 'compare', 'check', 'guide', 'help', '-h', '--help']);

function inlineCwd(options, env) {
  if (process.env.ARCHIFY_TEST_CLI_RUNNER === 'spawn'
    || Object.keys(options).some(key => key !== 'cwd' && key !== 'env')
    || env.ARCHIFY_TEST_OPEN_LOG || env.ARCHIFY_CHECK_MAX_BUFFER || env.ARCHIFY_CLI_SUBPROCESS === '1'
    || (options.env && env.NODE_OPTIONS)
    || ['PATH', 'TMPDIR', 'TEMP', 'TMP', 'TZ'].some(key => env[key] !== undefined && env[key] !== process.env[key])) return null;
  if (!options.cwd) return process.cwd();
  try {
    // POSIX getcwd() reports the physical directory, including for /var on macOS.
    if (!fs.statSync(options.cwd).isDirectory()) return null;
    return process.platform === 'win32' ? path.resolve(options.cwd) : fs.realpathSync.native(options.cwd);
  } catch {
    // Let spawnSync report an inaccessible working directory.
    return null;
  }
}

function captured({ status, stdout, stderr }) {
  return { status, signal: null, stdout, stderr, output: [null, stdout, stderr], error: undefined };
}

export async function runCliInProcess(args, options = {}) {
  const env = { ...(options.env || process.env) };
  const cwd = inlineCwd(options, env);
  // Ordinary delivery tests run offline in both modes. Update and opener
  // tests use run() directly.
  if (args[0] === 'deliver' && !args.includes('--open')) env.ARCHIFY_UPDATE_CHECK_DISABLED ??= '1';
  const fallback = () => run(args, { cwd: process.cwd(), ...options, env });
  if (!cwd || args.includes('--open')) return fallback();
  if (!inlineCommands.has(args[0]) || env.NODE_OPTIONS) {
    // Keep the existing parser-only fast path, including subcommand help.
    const prepared = await prepareCli(args, { cwd, env });
    return prepared.kind === 'operation' ? fallback() : captured(prepared);
  }
  return captured(await runCli(args, { cwd, env, capture: true }));
}

export async function runFast(args, options = {}) {
  return runCliInProcess(args, { cwd: skillRoot, ...options });
}

export async function renderFixture(mode, input, output) {
  const renderer = path.join(skillRoot, `renderers/${mode}/render-${mode}.mjs`);
  const result = await runRendererInProcess([renderer, input, output]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

export async function runRendererInProcess([script, ...args], options = {}) {
  const env = { ...(options.env || process.env) };
  const cwd = inlineCwd(options, env);
  const fileCheck = script === checkerPath;
  if (cwd && (!fileCheck || (args[0] && !args[0].startsWith('-')))
      && canInlineStage(script, env)) {
    const input = fileCheck ? [path.resolve(cwd, args[0]), ...args.slice(1)] : args;
    const result = await runInlineStage([script, ...input], { cwd, env });
    if (result) return captured(result);
  }
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', ...options });
}

export function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function deliverySidecarPath(file, suffix) {
  let artifact = path.resolve(file);
  try {
    artifact = fs.realpathSync.native(artifact);
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    try {
      artifact = path.join(fs.realpathSync.native(path.dirname(artifact)), path.basename(artifact));
    } catch (directoryError) {
      if (directoryError.code !== 'ENOENT' && directoryError.code !== 'ENOTDIR') throw directoryError;
    }
  }
  return artifact.replace(/\.html?$/i, suffix);
}

export function deliveryProvenancePath(file) {
  return deliverySidecarPath(file, '.delivery.json');
}

export function deliveryPendingPath(file) {
  return deliverySidecarPath(file, '.delivery-pending.json');
}

export function assertCheckFailureReceipt(receipt, file, codePattern) {
  assert.equal(receipt.ok, false);
  assert.equal(receipt.file, path.resolve(file));
  assert.ok(Array.isArray(receipt.diagnostics));
  assert.match(receipt.diagnostics[0].code, codePattern);
}

export function makeFakeOpeners(name, { exitCode = 0 } = {}) {
  const bin = path.join(tmp, name);
  const log = path.join(bin, 'open-log.json');
  fs.mkdirSync(bin, { recursive: true });
  const source = `#!/usr/bin/env node
const fs = require('node:fs');
const target = process.argv[process.argv.length - 1];
fs.writeFileSync(process.env.ARCHIFY_TEST_OPEN_LOG, JSON.stringify({
  argv: process.argv.slice(2),
  target,
  existed: fs.existsSync(target),
}));
process.exit(${exitCode});
`;
  for (const command of ['open', 'xdg-open']) {
    const executable = path.join(bin, command);
    fs.writeFileSync(executable, source);
    fs.chmodSync(executable, 0o755);
  }
  return {
    log,
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH || ''}`,
      ARCHIFY_TEST_OPEN_LOG: log,
    },
  };
}
