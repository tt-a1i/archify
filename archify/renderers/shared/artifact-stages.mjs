import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const checkerPath = path.join(root, 'scripts/check-render-output.mjs');

// Installed tools can be replaced in place, including by scripts with top-level
// side effects. Check bytes BEFORE import. Update the corresponding SHA-256
// after reviewing changes to an entry point (covered by cli-runner.test.mjs).
const entryHashes = new Map([
  ['scripts/check-render-output.mjs', '702d1391ff03b1602891eb6a46d4473797595fc470570258b0192b994ae0b195'],
  ['renderers/architecture/render-architecture.mjs', '5255a1b11cfd7491ff81cd12784b4ee331c5a32a5462887ca1ab190a4daecacf'],
  ['renderers/class/render-class.mjs', '9e4539ceef324a48e90f49a29b8451d995739123126ce2580f5f3a53b1eeb871'],
  ['renderers/dataflow/render-dataflow.mjs', '411b21763852d2c910a940a8a974c5d9e5cb372c5b801569a2fe43d33d756466'],
  ['renderers/erd/render-erd.mjs', '4a291b8755eac0ecdf055b94b53093e482475f9b8ce920286f192dafdc53d505'],
  ['renderers/explainer/render-explainer.mjs', '1134db8370d3660293caf49ae62a0455590992e0e2622583e65eece1e9034ef2'],
  ['renderers/lifecycle/render-lifecycle.mjs', 'bed73dab33b6343d02925b5bd5f12f933f54fa495b622eeba19f2f6eaf7c28c9'],
  ['renderers/sequence/render-sequence.mjs', '5af1b03cdd5f5dd75ab7533b79ca6bf813e3fd964aa68d8b32522080615290a5'],
  ['renderers/timeline/render-timeline.mjs', 'b9b1e2c7a843f36673f52bdb32704549755b3e3045157a73358c81601583e5f4'],
  ['renderers/tree/render-tree.mjs', 'c9fe84b545c4f2a09c6746a1910d595b448881fe1268ed27d911d331e9a17d81'],
  ['renderers/waterfall/render-waterfall.mjs', '4da27a121823900b05d5f79fe2505694f72c24ceda207ae9eb4af36dd1c7ddde'],
  ['renderers/workflow/render-workflow.mjs', 'efd49547384f9c5c3a86c728ab22ac94cb091c8e9d9cb92330b3c08b9c218528'],
].map(([relative, hash]) => [path.join(root, relative), hash]));

export function isBundledStage(script) {
  const expected = entryHashes.get(script);
  if (!expected) return false;
  try {
    // path-contract-allow: lexical-capability -- Only the exact bundled spelling qualifies, even a symlink to identical bytes must use the subprocess.
    return fs.realpathSync.native(script) === script && fs.statSync(script).isFile()
      && createHash('sha256').update(fs.readFileSync(script)).digest('hex') === expected;
  } catch {
    return false;
  }
}

export function canInlineStage(script, env) {
  // Native renderers also import the HTML checker for layout and repair probes.
  return !env.NODE_OPTIONS && !env.ARCHIFY_CHECK_MAX_BUFFER && env.ARCHIFY_CLI_SUBPROCESS !== '1'
    && !process.execArgv.some(arg => /^(--import|--require|-r|--(experimental-)?loader)(=|$)/.test(arg))
    && isBundledStage(checkerPath) && (script === checkerPath || isBundledStage(script));
}

export async function runInlineStage([script, ...args], { env, cwd, maxBuffer }) {
  // A partially installed dependency graph still needs Node's standalone
  // loader diagnostics. Never retry a renderer once it has started writing.
  const entry = await import(pathToFileURL(script).href).catch(() => null);
  if (!entry) return null;
  const result = script === checkerPath
    ? entry.checkRenderOutputFile(args[0])
    : await render(entry.renderFile, [process.execPath, script, ...args], env, cwd);
  if (maxBuffer && Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr) > maxBuffer) {
    // For a read-only checker let the real pipe supply the OS-specific
    // truncation, status, signal and received byte count.
    if (script === checkerPath) return null;
    return {
      status: 1, stdout: '', stderr: '',
      error: Object.assign(new Error(`spawnSync ${process.execPath} ENOBUFS`), { code: 'ENOBUFS' }),
    };
  }
  return result;
}

async function render(renderFile, argv, env, cwd) {
  const { withRendererContext, rendererContext } = await import('./renderer-context.mjs');
  const { withIsolatedDiagnosticRecording, rendererFailure, formatDiagnostics } = await import('./diagnostics.mjs');
  const json = env.ARCHIFY_DIAGNOSTIC_FORMAT === 'json';
  const result = { status: 0, stdout: '', stderr: '' };
  const stream = name => ({ write(text) { result[name] += text; } });
  return withRendererContext({
    argv, env, cwd: () => cwd, stdout: stream('stdout'), stderr: stream('stderr'),
  }, () => withIsolatedDiagnosticRecording(async () => {
    try {
      await renderFile();
      result.status = rendererContext().exitCode ?? 0;
    } catch (error) {
      result.status = 1;
      if (json) result.stderr += JSON.stringify(rendererFailure(error)) + '\n';
      else if (error.archifyDiagnostics?.length) result.stderr += formatDiagnostics(error.message, error.archifyDiagnostics) + '\n';
      else result.stderr += `${error.stack || error}\n`;
    }
    return result;
  }, { capture: json }));
}
