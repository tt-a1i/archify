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
  ['scripts/check-render-output.mjs', '94e3bc9c1cede95e350f5b5c91575a0ab9741b5a6685e011db1b59e5eae65ec0'],
  ['renderers/architecture/render-architecture.mjs', '8ac97dce54377fe033645e5cac8d127b9eb01bfbede8fae07bafbdd93b9dab46'],
  ['renderers/class/render-class.mjs', 'e6535d34fd96a4aaea6538c4aeb9c99c3fded2a809c38868b2b71d5d1b3be091'],
  ['renderers/dataflow/render-dataflow.mjs', 'bf29a636a9e41208f735e3093ce4c0000dc4b5d051372372ae464d0a076aab8e'],
  ['renderers/erd/render-erd.mjs', '020ef5b41085d65a102960c501e9c91a312ce8309e679469a088537ae52dc409'],
  ['renderers/explainer/render-explainer.mjs', '1134db8370d3660293caf49ae62a0455590992e0e2622583e65eece1e9034ef2'],
  ['renderers/lifecycle/render-lifecycle.mjs', '007509eed239c4120a90d8c495a7f67c3dd24157d7164b2fc7efbb4592160a47'],
  ['renderers/sequence/render-sequence.mjs', 'f437c1db29c827b820d6014872d8d23025a322c80ee63256c542fdf56ebbc1ba'],
  ['renderers/timeline/render-timeline.mjs', 'bfc9dc61e48bc7eee80ac7f215a55f20c03cbd1072fc7fb4990e0ee43c9408ed'],
  ['renderers/tree/render-tree.mjs', 'e004229931dc814ed1f03a1c597a830c3931c85abedf5eb48eb9902e1bded72b'],
  ['renderers/waterfall/render-waterfall.mjs', 'a391684b5957a1e7a955a522bf4d294179d730f92494d5838bffcf2de3a9eccb'],
  ['renderers/workflow/render-workflow.mjs', '4b65be73d697c56e3dd3484a7cf9cfc4b7aee0bc6e44dda5ab26085e373fdee6'],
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
