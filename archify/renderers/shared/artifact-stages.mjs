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
  ['scripts/check-render-output.mjs', '0ea2d1644440cf26cd4580307148913b1f0bb11ac9bc008965f624fad424cdaf'],
  ['renderers/architecture/render-architecture.mjs', 'f21fd9af7b9def0250dab7e11ae63ca55b58e6e59725ee6d2b4a9135c967a411'],
  ['renderers/class/render-class.mjs', 'ee975e6bdc74ee92a0ebef91e18e8a89870e7be33bb3c1f7368648c0ea950db2'],
  ['renderers/dataflow/render-dataflow.mjs', 'c72fbf97038530bd4edb4003bf23fa1b0a2441b983e6c74a2ba0c90045b2ab17'],
  ['renderers/erd/render-erd.mjs', 'b4f00d8ccfc2c90314690ea72e3e8be9cdfbf21bcbd8ac8c43c8283b0ec8a51a'],
  ['renderers/explainer/render-explainer.mjs', '1134db8370d3660293caf49ae62a0455590992e0e2622583e65eece1e9034ef2'],
  ['renderers/lifecycle/render-lifecycle.mjs', '287bd622f3c6b02ce14748ff995ee7cb2a930fcfe3575da53ddf19074da09d5d'],
  ['renderers/sequence/render-sequence.mjs', 'f437c1db29c827b820d6014872d8d23025a322c80ee63256c542fdf56ebbc1ba'],
  ['renderers/timeline/render-timeline.mjs', 'ae7c5ed9146e729dd56fe99aec37875bc306cdf42ef8ca049c45b1e8c91fbdbb'],
  ['renderers/tree/render-tree.mjs', 'fa62f50b8467932d8a9138df4b6a8ef91c067364deb2bc76850b01fe789cc519'],
  ['renderers/waterfall/render-waterfall.mjs', 'bc243d871243db4d0298d7a1d98ad5eaad60a6f05f17daf6d8fd2b27876eb72a'],
  ['renderers/workflow/render-workflow.mjs', 'ed21c1f9929c2bdab3c53c0d8b2081142c393bcd6c306bbc6cf8d1492782b258'],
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

async function render(renderFile, argv, env, cwd, glyphWidths) {
  const { withRendererContext, rendererContext } = await import('./renderer-context.mjs');
  const { withIsolatedDiagnosticRecording, rendererFailure, formatDiagnostics } = await import('./diagnostics.mjs');
  const json = env.ARCHIFY_DIAGNOSTIC_FORMAT === 'json';
  const result = { status: 0, stdout: '', stderr: '' };
  const stream = name => ({ write(text) { result[name] += text; } });
  return withRendererContext({
    argv, env, glyphWidths, cwd: () => cwd, stdout: stream('stdout'), stderr: stream('stderr'),
  }, () => withIsolatedDiagnosticRecording(async () => {
    try {
      await renderFile();
      result.status = rendererContext().exitCode ?? 0;
    } catch (error) {
      // Retry only a failed text layout. Re-read and validate the entire
      // candidate in an isolated context and retain the original failure
      // if the browser is unavailable or the measured layout still fails.
      const probe = rendererContext().measurement;
      if (probe && !glyphWidths && error.archifyDiagnostics?.some(d => /overflow|too-long|too-wide|label|text/.test(d.code))) {
        const { measureGlyphs } = await import('./glyph-fit.mjs');
        const widths = await measureGlyphs(probe, env).catch(() => null);
        if (widths) {
          const retry = await render(renderFile, argv, env, cwd, widths);
          if (retry.status === 0) return retry;
        }
      }
      result.status = 1;
      if (json) result.stderr += JSON.stringify(rendererFailure(error)) + '\n';
      else if (error.archifyDiagnostics?.length) result.stderr += formatDiagnostics(error.message, error.archifyDiagnostics) + '\n';
      else result.stderr += `${error.stack || error}\n`;
    }
    return result;
  }, { capture: json }));
}
