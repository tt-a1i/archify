import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Writable } from 'node:stream';
import { Console } from 'node:console';
import {
  COMMAND_USAGE,
  CliExit,
  cliConsole,
  cliCwd,
  cliEnv,
  fail,
  rejectCliArgument,
  reportArtifactArgumentFailure,
  runNodeStage,
  usage,
  withCliContext,
} from './runtime.mjs';
import { commandCompare } from './compare-command.mjs';
import { commandDeliver } from './delivery-command.mjs';
import * as deliveryCapabilities from './delivery-capabilities.mjs';
import { commandExport } from './export-command.mjs';
import { commandCheck, commandPatch, commandPreview, commandRender, commandValidate } from './artifact-commands.mjs';
import { commandBrowserCheck, commandVisualCheck } from './browser-evidence.mjs';
import { commandFinalize } from './finalize-command.mjs';
import { commandBrands, commandDemo, commandExamples, commandGuide, commandMigrate } from './maintenance-commands.mjs';

const cliPath = fileURLToPath(new URL('../archify.mjs', import.meta.url));
const skillRoot = path.resolve(cliCwd(), path.dirname(cliPath), '..');

COMMAND_USAGE['export-excalidraw'] = [
  '<type> <input.json> <output.excalidraw> [--theme light|dark] [--preset name] [--style sketch] [--json] [--quality standard|showcase] [--repo-root path]',
  '<artifact.html> <output.excalidraw> [--theme light|dark] [--preset name] [--style sketch] [--json]',
];
COMMAND_USAGE.mcp = '';

function captureConsole() {
  const chunks = { stdout: [], stderr: [] };
  const stream = (name) => new Writable({
    write(chunk, encoding, callback) {
      chunks[name].push(Buffer.from(chunk).toString('utf8'));
      callback();
    },
  });
  const consoleStreams = { stdout: stream('stdout'), stderr: stream('stderr') };
  return {
    console: new Console(consoleStreams),
    stdout: consoleStreams.stdout,
    stderr: consoleStreams.stderr,
    output: () => ({ stdout: chunks.stdout.join(''), stderr: chunks.stderr.join('') }),
  };
}

function makeContext(argv, context, capture) {
  const state = {
    argv: [...argv],
    env: { ...(context.env || process.env) },
    cwd: context.cwd || process.cwd(),
    exitCode: 0,
    subprocess: context.subprocess,
    signal: context.signal,
    timeout: context.timeout,
    console: context.console || console,
  };
  for (const name of Object.keys(state.env)) {
    if (name.toUpperCase() === 'ARCHIFY_LAYOUT_REPORT_PATH') delete state.env[name];
  }
  const captured = capture && !context.console ? captureConsole() : null;
  if (captured) {
    state.console = captured.console;
    state.stdout = captured.stdout;
    state.stderr = captured.stderr;
  }
  return { state, output: captured?.output };
}

function resultFor({ state, output }) {
  return {
    kind: 'result',
    status: state.exitCode,
    ...(output ? output() : { stdout: '', stderr: '' }),
  };
}

function rejectUnsupportedInspect(args) {
  if (args[0] === 'architecture') return;
  rejectCliArgument('inspect is currently supported for architecture diagrams only.', {
    code: 'cli/unsupported-option',
    subject: { command: 'inspect', type: args[0] },
    supportedFixes: ['use an architecture diagram', args[0] === 'explainer'
      ? 'use validate explainer <input> --json to validate an explainer document'
      : 'use validate <type> <input.json> --layout-json for other diagram types'],
  });
}

async function executeCommand(command, args) {
  const soleCommandHelp = args.length === 1 && args[0] === '--help'
    && Object.hasOwn(COMMAND_USAGE, command);
  const output = cliConsole();
  switch (soleCommandHelp ? '--help' : command) {
    case undefined:
    case '-h':
    case '--help':
    case 'help':
      output.log(usage());
      return;
    case 'start': {
      if (!args.length || args[0] === '--help' || args[0] === '-h') {
        output.log(`Usage: archify start ${COMMAND_USAGE.start}`);
        return;
      }
      const { startAnalysisView } = await import('../../modules/code-analysis/bin/serve.mjs');
      const launchArgs = [...args];
      let tempOut;
      if (!launchArgs.includes('--out')) {
        const id = createHash('sha256').update(path.resolve(cliCwd(), args[0])).digest('hex').slice(0, 16);
        tempOut = fs.mkdtempSync(path.join(os.tmpdir(), `archify-${id}-`));
        launchArgs.push('--out', tempOut);
      }
      let view;
      try { view = await startAnalysisView(launchArgs); }
      catch (error) {
        output.error(error.message);
        if (tempOut) {
          try { fs.rmSync(tempOut, { recursive: true, force: true }); }
          catch (cleanup) { output.error(`Could not remove temporary output: ${cleanup.message}`); }
        }
        throw new CliExit(error.exitCode === 2 ? 2 : 1);
      }
      const { url, delivered, out } = view;
      output.log(`Archify: ${url}\n${delivered ? `Diagram: ${delivered}\nOpen the URL, then click "Code Analysis" to analyze.` : `Analysis: ${path.join(out, 'analysis/repo.analysis.html')}\nOpen the URL to analyze the repository.`} Press Ctrl+C to stop.`);
      return;
    }
    case 'code-analysis': {
      const commands = { prepare: 'prepare.mjs', serve: 'serve.mjs', check: 'check.mjs', task: 'task.mjs', 'verify-change': 'verify-change.mjs', drift: 'drift.mjs', 'verify-drift': 'verify-drift.mjs', 'import-review': 'import-review.mjs' };
      if (!commands[args[0]]) {
        output.error(`archify code-analysis commands: prepare, serve, check, task, verify-change, drift, verify-drift, import-review.\n${usage()}`);
        throw new CliExit(1);
      }
      const result = await runNodeStage([path.join(skillRoot, 'modules', 'code-analysis', 'bin', commands[args[0]]), ...args.slice(1)]);
      if (result.error) throw result.error;
      throw new CliExit(result.status ?? 1);
    }
    case 'render':
      await commandRender(args);
      return;
    case 'story':
      await (await import('../../story/cli.mjs')).commandStory(args);
      return;
    case 'compare':
      await commandCompare(args);
      return;
    case 'deliver':
      await commandDeliver(args, { capabilities: deliveryCapabilities });
      return;
    case 'patch':
      await commandPatch(args, cliPath);
      return;
    case 'finalize':
      await commandFinalize(args, cliPath);
      return;
    case 'preview':
      await commandPreview(args);
      return;
    case 'validate':
      await commandValidate(args);
      return;
    case 'export-svg':
      await commandExport(args);
      return;
    case 'export-excalidraw':
      await commandExport(args, async options => {
        const { exportExcalidrawArtifact } = await import('../../renderers/shared/excalidraw-export.mjs');
        return exportExcalidrawArtifact(options);
      });
      return;
    case 'pr':
      await (await import('../../pr/cli.mjs')).commandPr(args, { rejectCliArgument, usage });
      return;
    case 'migrate':
      await commandMigrate(args);
      return;
    case 'draft':
    case 'build':
    case 'inspect':
      if (command !== 'inspect' || args.includes('--question') || args.includes('--session')) {
        const { commandInvestigation } = await import('./investigation-command.mjs');
        return commandInvestigation(command, args);
      }
      rejectUnsupportedInspect(args);
      await commandValidate([...args, '--layout-json'], { command: 'inspect' });
      return;
    case 'check':
      await commandCheck(args);
      return;
    case 'visual-check':
      await commandVisualCheck(args);
      return;
    case 'browser-check':
      await commandBrowserCheck(args);
      return;
    case 'guide':
      await commandGuide(args);
      return;
    case 'brands':
      await commandBrands(args);
      return;
    case 'examples':
      await commandExamples(args);
      return;
    case 'doctor': {
      const unknown = args.find((arg) => arg.startsWith('--'));
      if (unknown) fail(`Unknown doctor option "${unknown}".`);
      fail(usage());
      return;
    }
    case 'demo':
      await commandDemo(args);
      return;
    case 'mcp': {
      const unknown = args.find((arg) => arg.startsWith('--'));
      if (unknown) fail(`Unknown mcp option "${unknown}".`);
      if (args.length) fail(usage());
      const { startMcpServer } = await import('../../mcp/server.mjs');
      await startMcpServer({ cwd: cliCwd(), env: { ...cliEnv() } });
      return;
    }
    default:
      fail(`Unknown command "${command}".\n\n${usage()}`);
  }
}

function operationFor(command, args, context) {
  return { kind: 'operation', execute: () => runCli([command, ...args], {
    env: { ...context.env }, cwd: context.cwd, signal: context.signal, timeout: context.timeout,
  }) };
}

async function dispatchPrepared(command, args, context) {
  if (args.length === 1 && args[0] === '--help' && Object.hasOwn(COMMAND_USAGE, command)) {
    cliConsole().log(usage());
    return;
  }
  switch (command) {
    case undefined:
    case '-h':
    case '--help':
    case 'help':
      cliConsole().log(usage());
      return;
    case 'guide':
      await commandGuide(args);
      return;
    case 'check':
      if (await commandCheck(args, { prepare: true })) return operationFor(command, args, context);
      return;
    case 'validate':
      if (await commandValidate(args, { prepare: true })) return operationFor(command, args, context);
      return;
    case 'compare':
      if (await commandCompare(args, { prepare: true })) return operationFor(command, args, context);
      return;
    case 'deliver':
      if (await commandDeliver(args, { prepare: true, capabilities: deliveryCapabilities })) return operationFor(command, args, context);
      return;
    case 'inspect':
      if (args.includes('--question') || args.includes('--session')) return operationFor(command, args, context);
      rejectUnsupportedInspect(args);
      if (await commandValidate([...args, '--layout-json'], { command: 'inspect', prepare: true })) return operationFor(command, args, context);
      return;
    case 'examples':
      if (await commandExamples(args, { prepare: true })) return operationFor(command, args, context);
      return;
    case 'doctor': {
      const unknown = args.find((arg) => arg.startsWith('--'));
      if (unknown) fail(`Unknown doctor option "${unknown}".`);
      if (args.length) fail(usage());
      return operationFor(command, args, context);
    }
    case 'mcp': {
      const unknown = args.find((arg) => arg.startsWith('--'));
      if (unknown) fail(`Unknown mcp option "${unknown}".`);
      if (args.length) fail(usage());
      return operationFor(command, args, context);
    }
    default:
      return operationFor(command, args, context);
  }
}

async function withinInvocation(argv, context, capture, callback) {
  const invocation = makeContext(argv, context, capture);
  try {
    const outcome = await withCliContext(invocation.state, () => callback(invocation));
    return outcome || resultFor(invocation);
  } catch (error) {
    if (!(error instanceof CliExit)) throw error;
    invocation.state.exitCode = error.status;
    return resultFor(invocation);
  }
}

async function reportArgumentFailure(command, args, error) {
  if (!error.archifyArgument) throw error;
  if (['validate', 'deliver', 'finalize', 'inspect', 'patch', 'export-svg', 'export-excalidraw', 'pr', 'compare'].includes(command) && args.includes('--json')) {
    reportArtifactArgumentFailure(command, error);
  } else {
    fail(error.message);
  }
}

export async function prepareCli(argv, context = {}) {
  const args = [...argv];
  const [command, ...commandArgs] = args;
  return withinInvocation([process.execPath, cliPath, ...args], context, true, async () => {
    try {
      return await dispatchPrepared(command, commandArgs, context);
    } catch (error) {
      await reportArgumentFailure(command, commandArgs, error);
    }
  });
}

export async function runCli(argv, context = {}) {
  const args = [...argv];
  const [command, ...commandArgs] = args;
  return withinInvocation([process.execPath, cliPath, ...args], context, context.capture, async () => {
    try {
      await executeCommand(command, commandArgs);
    } catch (error) {
      await reportArgumentFailure(command, commandArgs, error);
    }
  });
}
