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
  ['renderers/architecture/render-architecture.mjs', '751aea88ac519d9c653e2df0a4cd91f835be670667c1bb0105a90c781dd46c2d'],
  ['renderers/class/render-class.mjs', 'c4bb98d7ce65d187aba5c87346e2c5ca8052c167459454272857a2d7444e9413'],
  ['renderers/dataflow/render-dataflow.mjs', 'a830d8032faa0d0b87cba9ee040a62e8b770679868a38c5e63291f08acaa4e3f'],
  ['renderers/erd/render-erd.mjs', 'd00c834c4b92ce42acb66895397ff70a563b33b91d749d2a45c9c85b9012ebe1'],
  ['renderers/explainer/render-explainer.mjs', '1134db8370d3660293caf49ae62a0455590992e0e2622583e65eece1e9034ef2'],
  ['renderers/lifecycle/render-lifecycle.mjs', '101519174b3c82c2925d6a8a8aed4a62ac5147a8fc4427acc8054414c4631140'],
  ['renderers/sequence/render-sequence.mjs', '82f03991f0a3e7f2bbcba0a4469acc6d9c1fbf185b65d964f59c4e85fec56125'],
  ['renderers/timeline/render-timeline.mjs', '374e69816ba9940d50c3541c18e678e87cfc8442a6426f68038537c6c0ffb20b'],
  ['renderers/tree/render-tree.mjs', '7b84bc14278840525536cb8aeb6787bfd1276423abae01b55ede3a236ffa1131'],
  ['renderers/waterfall/render-waterfall.mjs', '4da27a121823900b05d5f79fe2505694f72c24ceda207ae9eb4af36dd1c7ddde'],
  ['renderers/workflow/render-workflow.mjs', 'f323f331256fd35e2de7f69c86dcd3347e4022b9703d90cdaf4a82394410c5af'],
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
