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
  ['scripts/check-render-output.mjs', '3435c53afd9785240dec4e74c0bbf941d8255164f876ea3ad7236cc197326783'],
  ['renderers/architecture/render-architecture.mjs', '5bd9e52f6dd8b55e81f8f376b3ed7fba8cff7d2aaa438500c0c99378d1e32736'],
  ['renderers/class/render-class.mjs', '167933397e6888e075a97ed1068ef910bc85984ace6f2563134b943b49ed29f6'],
  ['renderers/dataflow/render-dataflow.mjs', 'a830d8032faa0d0b87cba9ee040a62e8b770679868a38c5e63291f08acaa4e3f'],
  ['renderers/erd/render-erd.mjs', 'd00c834c4b92ce42acb66895397ff70a563b33b91d749d2a45c9c85b9012ebe1'],
  ['renderers/explainer/render-explainer.mjs', '1134db8370d3660293caf49ae62a0455590992e0e2622583e65eece1e9034ef2'],
  ['renderers/lifecycle/render-lifecycle.mjs', '045a3b24fd04dec2a7213603c79d7e569bcfdfdbf7fbcf4104a2b14435f8323b'],
  ['renderers/sequence/render-sequence.mjs', '7c50e5406b871955b4a3f55f12de0bc5a927977b386927e769bf12781e85af32'],
  ['renderers/timeline/render-timeline.mjs', 'b9b1e2c7a843f36673f52bdb32704549755b3e3045157a73358c81601583e5f4'],
  ['renderers/tree/render-tree.mjs', '46b8caeb8a3d22e2f9814829965f1f890972089c10117c97bd2344f822142b33'],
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
