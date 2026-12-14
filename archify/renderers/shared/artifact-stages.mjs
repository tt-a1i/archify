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
  ['scripts/check-render-output.mjs', 'ca9f5851a594033eeec0fd64f53f9b782aae423914fa1ef1571dabc316429079'],
  ['renderers/architecture/render-architecture.mjs', 'fd5e8079008477485868aab6fcab9c8a55e4a8dd8ca3455031677dd645a1ab34'],
  ['renderers/class/render-class.mjs', 'f9f7604b9b3c08da20d3a678f25a5db86410efa8b8d4cb2ba41d50803e38ae0f'],
  ['renderers/dataflow/render-dataflow.mjs', 'bf29a636a9e41208f735e3093ce4c0000dc4b5d051372372ae464d0a076aab8e'],
  ['renderers/erd/render-erd.mjs', 'cb0bd01eb21a1c85c400ed948a54231887209397c6076e5adba5c3fea05d776a'],
  ['renderers/explainer/render-explainer.mjs', '1134db8370d3660293caf49ae62a0455590992e0e2622583e65eece1e9034ef2'],
  ['renderers/lifecycle/render-lifecycle.mjs', 'a9558dbfb68aaec5f1a9145144efcb3b6c1f04abd33273a9df5fdacfc88aa908'],
  ['renderers/sequence/render-sequence.mjs', '1654a51cecac8d297deb55c6dc230afd1fb5682660e38ef916a4bc2ed52c9d23'],
  ['renderers/timeline/render-timeline.mjs', 'bfc9dc61e48bc7eee80ac7f215a55f20c03cbd1072fc7fb4990e0ee43c9408ed'],
  ['renderers/tree/render-tree.mjs', 'e004229931dc814ed1f03a1c597a830c3931c85abedf5eb48eb9902e1bded72b'],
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
