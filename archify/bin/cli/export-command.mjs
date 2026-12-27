import path from 'node:path';
import {
  cliConsole,
  cliCwd,
  diagnostic,
  extractQualityArgs,
  extractRepoRootArgs,
  rejectCliArgument,
  rendererEnv,
  reportArtifactFailure,
  usage,
} from './runtime.mjs';

export async function commandExport(args, exportExcalidraw) {
  const qualityArgs = extractQualityArgs(args);
  const repoArgs = extractRepoRootArgs(qualityArgs.rest);
  const excalidraw = Boolean(exportExcalidraw);
  const command = excalidraw ? 'export-excalidraw' : 'export-svg';
  const positional = [];
  const options = {};
  let json = false;
  const rest = repoArgs.rest;
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    const option = arg.split('=', 1)[0];
    if (arg === '--json') json = true;
    else if (!excalidraw && arg === '--animate-flow') options.animateFlow = true;
    else if (option === '--theme' || option === '--preset' || (excalidraw && option === '--style')) {
      const value = arg === option ? rest[++index] : arg.slice(option.length + 1);
      if (arg === option && (value === undefined || value.startsWith('--'))) {
        rejectCliArgument(`${option} requires a value.`, { code: 'cli/missing-option-value', subject: { command, option } });
      }
      options[option.slice(2)] = value;
    } else if (arg.startsWith('--')) {
      rejectCliArgument(`Unknown ${command} option "${arg}".`, { code: 'cli/unsupported-option', subject: { command, option: arg } });
    } else positional.push(arg);
  }
  const { EXPORT_TYPES, exportSvgArtifacts, SvgExportError } = await import('../../renderers/shared/svg-export.mjs');
  const { NATIVE_DIAGRAM_TYPES } = await import('../../renderers/shared/diagram-types.mjs');
  const typeList = excalidraw ? NATIVE_DIAGRAM_TYPES : EXPORT_TYPES;
  const artifact = excalidraw && positional.length === 2 && !typeList.includes(positional[0]) && positional[0] !== 'canvas';
  const [type, source, target] = artifact ? [undefined, ...positional] : positional;
  if ((!artifact && !type) || !source || !target || positional.length > 3) {
    const expected = excalidraw ? '<type> <input.json> <output.excalidraw> or <artifact.html> <output.excalidraw>' : '<type> <input.json> <output.svg|stem>';
    rejectCliArgument(`${command} expects ${expected}.\n\n${usage()}`, { code: 'cli/invalid-arguments', subject: { command } });
  }
  if (type === 'canvas' && repoArgs.repoRoot) {
    rejectCliArgument('--repo-root is not supported for canvas diagrams.', {
      code: 'cli/unsupported-option',
      subject: { command, option: '--repo-root', type },
      supportedFixes: ['remove --repo-root for canvas'],
    });
  }
  const input = path.resolve(cliCwd(), source);
  const output = path.resolve(cliCwd(), target);
  const exportArtifact = exportExcalidraw ?? exportSvgArtifacts;
  try {
    const receipt = await exportArtifact({
      type, input, output, ...options, env: rendererEnv(qualityArgs.quality, repoArgs.repoRoot),
    });
    if (json) cliConsole().log(JSON.stringify(receipt, null, 2));
    else for (const entry of receipt.outputs) cliConsole().log(entry.path);
  } catch (error) {
    if (!(error instanceof SvgExportError)) throw error;
    const diagnostics = error.diagnostics.length
      ? error.diagnostics
      : [diagnostic({ code: error.code || 'export/failed', message: error.message, subject: { command, type } })];
    reportArtifactFailure({
      command, json, stage: error.stage || 'export', type, input, output,
      error: error.message, diagnostics, status: error.stage === 'arguments' ? 2 : 1,
    });
  }
}
