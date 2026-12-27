import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { prepareCli, runCli } from '../../archify/bin/cli/dispatch.mjs';
import { captured, inlineCwd, skillRoot, tmp } from './renderer.mjs';

export { renderFixture, runRendererInProcess, skillRoot, successfulStdout, tmp } from './renderer.mjs';
export const cli = path.join(skillRoot, 'bin/archify.mjs');

const cliMaxBuffer = 64 * 1024 * 1024;

export function run(args, options = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    maxBuffer: cliMaxBuffer,
    ...options,
    cwd: options.cwd || skillRoot,
  });
}

const inlineCommands = new Set(['render', 'validate', 'inspect', 'deliver', 'compare', 'patch', 'migrate', 'story', 'export-svg', 'check', 'guide', 'help', '-h', '--help']);

export async function runCliInProcess(args, options = {}) {
  const env = { ...(options.env || process.env) };
  const cwd = inlineCwd(options, env);
  // Ordinary delivery tests run offline in both modes. Update and opener
  // tests use run() directly.
  if (args[0] === 'deliver' && !args.includes('--open')) env.ARCHIFY_UPDATE_CHECK_DISABLED ??= '1';
  const fallback = () => run(args, { cwd: process.cwd(), ...options, env });
  if (!cwd || args.includes('--open') || (args[0] === 'story' && args.includes('video'))) return fallback();
  const maxBuffer = options.maxBuffer ?? cliMaxBuffer;
  // PR attachment, policy discovery and custom Git environments need real processes.
  const localPr = args[0] === 'pr' && ['build', 'validate'].includes(args[1]) && !options.env;
  const brandLookup = args[0] === 'brands' && !args.includes('capture');
  if ((!inlineCommands.has(args[0]) && !localPr && !brandLookup) || env.NODE_OPTIONS) {
    // Keep the existing parser-only fast path, including subcommand help.
    const prepared = await prepareCli(args, { cwd, env });
    return prepared.kind === 'operation' ? fallback() : captured(prepared, maxBuffer);
  }
  return captured(await runCli(args, { cwd, env, capture: true }), maxBuffer);
}

export async function runFast(args, options = {}) {
  return runCliInProcess(args, { cwd: skillRoot, ...options });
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
