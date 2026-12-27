import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canInlineStage, checkerPath, runInlineStage } from '../../archify/renderers/shared/artifact-stages.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const skillRoot = path.resolve(__dirname, '..', '..', 'archify');
export const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-cli-'));

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
test.afterEach(() => {
  fs.rmSync(path.join(tmp, '.archify-delivery-lock.json'), { force: true });
});

export function inlineCwd(options, env) {
  if (process.env.ARCHIFY_TEST_CLI_RUNNER === 'spawn'
    || Object.keys(options).some(key => key !== 'cwd' && key !== 'env' && key !== 'maxBuffer')
    || (options.maxBuffer !== undefined && (!Number.isSafeInteger(options.maxBuffer) || options.maxBuffer <= 0))
    || env.ARCHIFY_TEST_OPEN_LOG || env.ARCHIFY_CHECK_MAX_BUFFER || env.ARCHIFY_CLI_SUBPROCESS === '1'
    || (options.env && env.NODE_OPTIONS)
    || env.ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS || env.ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS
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

// Capacity overrides are per UTF-8 stream. Never replay a command that may
// have published files. Tests of OS pipe truncation and ENOBUFS use run().
export function captured({ status, stdout, stderr }, maxBuffer) {
  const result = { status, signal: null, stdout, stderr, error: undefined };
  for (const stream of ['stdout', 'stderr']) {
    if (Buffer.byteLength(result[stream]) <= maxBuffer) continue;
    result.status = null;
    result.error ??= Object.assign(new RangeError(`${stream} maxBuffer length exceeded`), {
      code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
    });
    // Buffer.write stops before a partial UTF-8 character.
    const prefix = Buffer.alloc(maxBuffer);
    const written = prefix.write(result[stream]);
    result[stream] = prefix.toString('utf8', 0, written);
  }
  return { ...result, output: [null, result.stdout, result.stderr] };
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
    if (result) return captured(result, options.maxBuffer ?? 1024 * 1024);
  }
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', ...options });
}

// execFileSync callers expect a nonzero exit to reject before reading artifacts.
export function successfulStdout({ error, status, signal, stdout, stderr }) {
  if (error) throw error;
  if (status !== 0) {
    throw Object.assign(new Error(stderr || stdout || `Command exited with ${signal || status}`), { status, signal, stdout, stderr });
  }
  return stdout;
}
