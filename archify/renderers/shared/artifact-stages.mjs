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
  ['scripts/check-render-output.mjs', '41be31e74f2a8075256fcc133f80bc6ae2c4c191490d9ac0b9f10bd858cd3add'],
  ['renderers/architecture/render-architecture.mjs', 'b7bc6c8284691ce5515e46eb64fed1eede3a5ab7c10162df3bb76851bb6b194f'],
  ['renderers/class/render-class.mjs', '4a06fc566e89fe7b079a8d5140405f51df82f62fcd63954b82490fd9e6575bbb'],
  ['renderers/dataflow/render-dataflow.mjs', 'f576b535c7b1acad627ba480425f8334d3846a462d632f4cab4ce5036dbe1a1f'],
  ['renderers/erd/render-erd.mjs', '13ef5f660154794a70284f1308fd4b55642e735175899050d5d7828caaa131d4'],
  ['renderers/explainer/render-explainer.mjs', '1134db8370d3660293caf49ae62a0455590992e0e2622583e65eece1e9034ef2'],
  ['renderers/lifecycle/render-lifecycle.mjs', '33c822596fdafceb346383d121677e4150be2fb9443f818589c147818279a4a3'],
  ['renderers/sequence/render-sequence.mjs', '518d3ef70d29b2c54b9deee65b96081865b2e3d942dce51585a3a8abe4933097'],
  ['renderers/timeline/render-timeline.mjs', 'bfc9dc61e48bc7eee80ac7f215a55f20c03cbd1072fc7fb4990e0ee43c9408ed'],
  ['renderers/tree/render-tree.mjs', '30bfb73cbd804e28bd29f5824398142b9dd7c2a7a0e19be6e2c983ce8828cc26'],
  ['renderers/waterfall/render-waterfall.mjs', 'a391684b5957a1e7a955a522bf4d294179d730f92494d5838bffcf2de3a9eccb'],
  ['renderers/workflow/render-workflow.mjs', '273a7315a878dd0c2eb2b299a1c0b8fcc4498ba8045cd98a1d901dc260ee6236'],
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
