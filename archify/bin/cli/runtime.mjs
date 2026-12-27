import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_DIAGRAM_TYPES } from '../../renderers/shared/diagram-types.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const skillRoot = path.resolve(__dirname, '..', '..');

export const TYPES = new Set(ALL_DIAGRAM_TYPES);

function artifactIdentity(artifact) {
  return { sha256: createHash('sha256').update(artifact).digest('hex'), bytes: artifact.byteLength };
}

const COMMAND_USAGE = {
  start: '<repo-root> [--ir <architecture.json>] [--locale en|zh-CN|zh-TW] [--out <dir>] [--pr <URL-or-number> [--repository OWNER/REPO] [--scope path] | --base <commit> --head <commit> [--scope path]] [--language ts|py|java|kotlin|go|rust|c|cpp] [--map file] [--config file] [--baseline file] [--quality standard|showcase]',
  'code-analysis': [
    'prepare <repo-root> --out <dir> [--ir <architecture.json>] [--locale en|zh-CN|zh-TW] [--language ts|py|java|kotlin|go|rust|c|cpp] [--map file] [--config file] [--baseline file] [--quality standard|showcase] [--pr <URL-or-number> [--repository OWNER/REPO] [--scope path] | --base <commit> --head <commit> [--scope path]]',
    'serve <repo-root> --out <dir> [--ir <architecture.json>] [--locale en|zh-CN|zh-TW] [--language ts|py|java|kotlin|go|rust|c|cpp] [--map file] [--config file] [--baseline file] [--quality standard|showcase] [--pr <URL-or-number> [--repository OWNER/REPO] [--scope path] | --base <commit> --head <commit> [--scope path]]',
    'check <repo-root> [--language ts|py|java|kotlin|go|rust|c|cpp] [--config file] [--ir <architecture.json> [--map file]] [--baseline file] [--compare findings.json] [--out dir] [--fail-on error|warning|info|never] [--new-only] [--update-baseline | --accept id | --revoke id] [--reason text] [--json]',
    'verify-change <analysis-dir> --task <task.json> [--checks <checks.json> | --checks-template]',
    'drift <git-repo> --base <full-sha> --head <full-sha> --ir <architecture.json> --out <new-directory> [--map file] [--config file] [--from-report <original-drift.json>] [--locale en|zh-CN|zh-TW] [--json]',
    'verify-drift <original-drift.json> --task <task.json> --after <follow-up-drift.json> [--checks <checks.json> | --checks-template]',
    'import-review <github-pr-url> --out report.json [--author login] [--json]',
    'task <analysis-dir> --finding <id> [--finding <id> …] [--root <repo-root> [--require-valid]] [--command <cmd> …] [--format md|json] [--out file] [--json]',
    'task [<analysis-dir>] --question <text> --entry <file> --root <repo-root> [--function <name>] [--context <translation-unit>] [--format md|json] [--out file] [--json]',
    'task --question <text> --entry <file> --base-root <base> --root <head> [--config file] [--format md|json] [--out file] [--json]',
    'task --verify <task.json> --root <repo-root> [--require-valid] [--format md|json] [--out file] [--json]',
  ],
  story: [
    'scan <native.html> [--json]',
    'draft <native.html> <brief.json> [--json]',
    'attach <native.html> <brief.json> <enhanced.html> [--json] [--repo-root path]',
    'validate <choreography.json> [--repo-root path] [--quality standard|showcase] [--json]',
    'svg <choreography.json> <output.svg|stem> [--theme both|light|dark] [--preset name] [--still] [--repo-root path] [--json]',
    'stage <choreography.json> <output.html> [--theme light|dark] [--preset name] [--repo-root path] [--json]',
    'video <choreography.json> <output.mp4|output.webm> [--format mp4|webm] [--fps 1..120] [--start seconds] [--seconds duration] [--theme light|dark] [--preset name] [--repo-root path] [--json]',
    'pptx <story.json|choreography.json> <output.pptx> [--theme light|dark] [--preset name] [--repo-root path] [--json]',
    'pptx <native.html> <brief.json|plan.json> <output.pptx> [--theme light|dark] [--preset name] [--repo-root path] [--json]',
  ],
  render: '<type> <input.json> [output.html] [--quality standard|showcase] [--repo-root path]',
  compare: 'architecture <base.json> <head.json> [output.html] [--receipt path] [--no-embed-snapshots] [--json] [--quality standard|showcase] [--repo-root path]',
  deliver: '<type> <input.json> [output.html] [--json] [--open] [--no-update-notice] [--quality standard|showcase] [--repo-root path]',
  patch: 'explainer <artifact.html> <panel-id> <replacement-file> <output.html> [--json] [--quality standard|showcase] [--repo-root path]',
  finalize: '<type> <input.json> <output.html> [--json] [--browser-check] [--no-update-notice] [--receipt path] [--out-dir <dir>] [--quality standard|showcase] [--repo-root path] [--candidate-sha256 hex]',
  preview: '<type> <input.json> [output.html] [--no-open] [--quality standard|showcase] [--repo-root path]',
  validate: '<type> <input.json> [--json [--with-layout]] [--layout-json [--layout-format v1|v2]] [--quality standard|showcase] [--repo-root path]',
  'export-svg': '<type> <input.json> <output.svg|stem> [--theme both|light|dark] [--preset name] [--animate-flow] [--json] [--quality standard|showcase] [--repo-root path]',
  pr: ['preflight [--repo-root path] [--base ref] [--head ref] [--init dir] [--mode ask|on-demand|proactive] [--target body|comment] [--global-rules path] [--json]', 'validate <manifest.json> [--repo-root path] [--json]', 'build <manifest.json> --out-dir <dir> [--repo-root path] [--platform github|gitlab|generic] [--no-html] [--animate-flow] [--quality standard|showcase] [--json]', 'attach <pr-number-or-url|gitlab-mr-url> --manifest <build-receipt.json> [--target body|comment] [--repo owner/name] [--pr-artifacts|--no-pr-artifacts] [--allow-stale] [--dry-run] [--json]'],
  changes: '--base <sha> --head <sha> [--first-parent] [--json]',
  migrate: 'workflow <old.json> <new.json> --to-schema 2 [--output portable.html] [--json] [--repo-root path]',
  inspect: ['architecture <input.json>', '<native-type> --repo-root path --question text [--cover text] [--out-dir dir] [--json]', '--session file --resolve term-or-path:start-end [--resolve ...] [--json]'],
  draft: ['<type> --repo-root path --brief text-or-file [--scope dir] [--terms text] [--entry symbol-or-path ...] [--out-dir dir]', '--session file --expand dir [--offset n]', '--session file --expand symbol-or-path:start-end ...'],
  build: ['--session file --answers answers.json [--out-dir dir]', '--session file --patch patch.json [--out-dir dir]'],
  check: '<output.html> [--json] [--require-provenance]',
  'browser-check': '<output.html> [--json|--summary] [--require-provenance] [--out-dir <dir>]',
  'visual-check': '<output.html> [--json|--summary] [--require-provenance] [--out-dir <dir>]',
  guide: '[scenario or question] [--json] [--lang en|zh] | --draft <native-type> [--json]',
  brands: ['[name, alias, domain, or category] [--json]', 'capture <url> [--json]'],
  examples: '',
  doctor: '',
  demo: '[output-directory]',
};

function usage() {
  const commands = Object.entries(COMMAND_USAGE).flatMap(([command, forms]) =>
    (Array.isArray(forms) ? forms : [forms]).map(form => `  archify ${command}${form ? ` ${form}` : ''}`));
  return `Usage:
${commands.join('\n')}
  (start and code-analysis require --ir when using --map.)
  (For task, --format json selects the task body. --json prints only the receipt.
   Single-entry questions outside JS/TS need matching saved analysis.
   Use --context for C/C++ headers. --base-root captures both roots afresh.)
  (finalize --out-dir relocates browser-check and default finalize receipts; HTML and its delivery receipt stay at the requested output path)

Types:
  architecture, workflow, sequence, dataflow, lifecycle, erd, tree, class, timeline, waterfall, canvas, explainer
  Repository draft and inspect --question accept the ten native diagram types.
  Use inspect architecture <input.json> to inspect an existing layout.
  For layout JSON outside architecture, use validate <native-type> <input.json> --layout-json.

Explainer writing checks (validate, deliver, finalize, patch):
  --writing warn|strict|off (default: warn)
`;
}

const invocationStorage = new AsyncLocalStorage();

class CliExit extends Error {
  constructor(status) {
    super(`CLI exited with status ${status}.`);
    this.status = status;
  }
}

function withCliContext(context, callback) {
  return invocationStorage.run(context, callback);
}

function cliContext() {
  return invocationStorage.getStore();
}

function cliConsole() {
  return cliContext()?.console || console;
}

function cliStdout() {
  return cliContext()?.stdout || process.stdout;
}

function cliStderr() {
  return cliContext()?.stderr || process.stderr;
}

function cliEnv() {
  return cliContext()?.env || process.env;
}

function cliCwd() {
  return cliContext()?.cwd || process.cwd();
}

function setCliExitCode(code) {
  if (cliContext()) cliContext().exitCode = code;
  else process.exitCode = code;
}

function fail(message, code = 2) {
  cliConsole().error(message);
  throw new CliExit(code);
}

function rejectCliArgument(message, details = {}) {
  const error = new Error(message);
  error.archifyArgument = {
    code: details.code || 'cli/invalid-arguments',
    subject: details.subject || {},
    evidence: details.evidence || {},
    supportedFixes: details.supportedFixes || ['correct the command arguments and retry'],
  };
  throw error;
}

function rendererPath(type) {
  if (!TYPES.has(type)) {
    rejectCliArgument(`Unknown diagram type "${type}". Expected one of: ${[...TYPES].join(', ')}`, {
      code: 'cli/unknown-diagram-type',
      subject: { type },
      evidence: { supportedTypes: [...TYPES] },
      supportedFixes: [`use one of: ${[...TYPES].join(', ')}`],
    });
  }
  return path.join(skillRoot, 'renderers', type, `render-${type}.mjs`);
}

// Default capture ceiling for piped child output. spawnSync's own default
// is 1 MiB, which is below what a dense diagram's checker receipt reaches.
const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024;

// Keep the event loop responsive to the caller's shutdown signal while a
// renderer runs. Stages stay in the CLI's POSIX process group so job-control
// signals (e.g. `kill -KILL %1`) and supervisors (MCP, preview) reap the whole
// tree atomically, while catchable signals/timeouts reap tracked descendants.
const shutdownSignals = ['SIGINT', 'SIGTERM', 'SIGHUP'];

function collectDescendants(rootPid, target = new Set()) {
  if (!rootPid || process.platform === 'win32') return target;
  target.add(rootPid);
  const result = spawnSync('ps', ['-e', '-o', 'pid=', '-o', 'ppid='], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
  });
  if (result.status !== 0 || !result.stdout) return target;
  const childrenByParent = new Map();
  for (const line of result.stdout.split('\n')) {
    const match = line.trim().match(/^(\d+)\s+(\d+)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    if (!childrenByParent.has(ppid)) childrenByParent.set(ppid, []);
    childrenByParent.get(ppid).push(pid);
  }
  const visited = new Set([rootPid]);
  const queue = [rootPid];
  while (queue.length) {
    const current = queue.shift();
    for (const next of childrenByParent.get(current) || []) {
      if (visited.has(next)) continue;
      visited.add(next);
      target.add(next);
      queue.push(next);
    }
  }
  return target;
}

function signalPid(pid, signal) {
  try { process.kill(pid, signal); } catch {}
}

function killTree(child, signal, trackedPids = null) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const killed = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      stdio: 'ignore', windowsHide: true, timeout: 5000,
    });
    if (killed.status !== 0) child.kill('SIGKILL');
    return;
  }
  const pids = trackedPids || new Set();
  const childAlive = child.exitCode === null && child.signalCode === null;
  if (childAlive) collectDescendants(child.pid, pids);
  // Signal leaves before parents so a dying stage cannot reparent grandchildren
  // out of the snapshot before they receive the signal.
  for (const pid of [...pids].reverse()) {
    if (pid === child.pid && !childAlive) continue;
    signalPid(pid, signal);
  }
}

function childConfig(options) {
  return {
    cwd: options.cwd || cliCwd(),
    stdio: options.stdio || 'inherit',
    maxBuffer: options.maxBuffer ?? DEFAULT_MAX_BUFFER,
    env: mergeStageEnv(cliEnv(), options.env),
  };
}

// A truncated receipt cannot be successful even if the child exited zero.
function checkedResult(result) {
  if (result.error && result.status === 0) {
    result.archifyRawStatus = result.status;
    result.status = 1;
  }
  return result;
}

// The Action mirror consumes this result synchronously, as do wrappers
// that intercept spawnSync. Ordinary CLI invocations use runNodeStage.
function runNode(args, options = {}) {
  return checkedResult(spawnSync(process.execPath, args, {
    ...childConfig(options), encoding: 'utf8', timeout: options.timeout,
  }));
}

export async function runNodeStage(args, options = {}) {
  const { signal = cliContext()?.signal, timeout = cliContext()?.timeout } = options;
  const failure = code => Object.assign(new Error(`spawn ${process.execPath} ${code}`), { code });
  if (signal?.aborted) return { status: 1, error: failure('ABORT_ERR'), stdout: '', stderr: '' };

  if (spawnSync.name !== 'spawnSync') return runNode(args, { ...options, timeout });
  const config = childConfig(options);
  // Keep stages inside the caller's POSIX process group so job-control kills
  // (`kill -KILL %1`) and supervisors (MCP, preview) reach the whole tree, while
  // trackedPids ensures catchable signals and timeouts also reap grandchildren.
  const trackedPids = process.platform === 'win32' ? null : new Set();
  const child = spawn(process.execPath, args, { ...config, detached: false });
  const output = { stdout: [], stderr: [] };
  let error;
  let escalation;
  let shutdown;
  const forceStop = () => killTree(child, 'SIGKILL', trackedPids);
  function stop(code) {
    if (error) return;
    error = failure(code);
    killTree(child, 'SIGTERM', trackedPids);
    if (process.platform !== 'win32') escalation = setTimeout(forceStop, 500);
  }
  const abort = () => stop('ABORT_ERR');
  const interrupt = name => {
    shutdown ??= name;
    abort();
  };
  const timer = timeout > 0 ? setTimeout(() => stop('ETIMEDOUT'), timeout) : undefined;
  signal?.addEventListener('abort', abort, { once: true });
  for (const name of shutdownSignals) process.on(name, interrupt);
  process.on('exit', forceStop);

  let bytes = 0;
  child.stdin?.end();
  for (const name of ['stdout', 'stderr']) {
    child[name]?.on('data', chunk => {
      if (error) return;
      bytes += chunk.length;
      output[name].push(chunk);
      if (bytes > config.maxBuffer) stop('ENOBUFS');
    });
  }
  child.on('error', cause => { error ??= cause; });
  const result = await new Promise(resolve => child.once('close', (status, signal) => resolve({ status, signal })));
  clearTimeout(timer);
  clearTimeout(escalation);
  // The leader can exit on TERM while a grandchild with closed pipes ignores it.
  if (escalation) forceStop();
  signal?.removeEventListener('abort', abort);
  for (const name of shutdownSignals) process.off(name, interrupt);
  process.off('exit', forceStop);
  if (shutdown && !process.listenerCount(shutdown)) process.kill(process.pid, shutdown);
  if (error) result.error = error;
  for (const name of ['stdout', 'stderr']) result[name] = Buffer.concat(output[name]).toString('utf8');
  return checkedResult(result);
}

function mergeStageEnv(base, overrides) {
  if (!overrides) return { ...base };
  const merged = { ...base };
  if (process.platform === 'win32') {
    const overrideLower = new Set(Object.keys(overrides).map(k => k.toLowerCase()));
    for (const key of Object.keys(merged)) {
      if (overrideLower.has(key.toLowerCase())) delete merged[key];
    }
  }
  return { ...merged, ...overrides };
}

export async function runArtifactStage(args, options = {}) {
  const env = mergeStageEnv(cliEnv(), options.env);
  const cwd = options.cwd || cliCwd();
  // An imported CLI may be hosted by a wrapper that intercepts child processes.
  if (options.signal || options.timeout || cliContext()?.signal || cliContext()?.timeout
      || cliContext()?.subprocess || spawnSync.name !== 'spawnSync'
      || (options.maxBuffer !== undefined && options.maxBuffer !== DEFAULT_MAX_BUFFER)) {
    return runNodeStage(args, options);
  }
  let stages;
  try {
    stages = await import('../../renderers/shared/artifact-stages.mjs');
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    return runNodeStage(args, options);
  }
  if (!stages.canInlineStage(args[0], env)) return runNodeStage(args, options);
  const piped = options.stdio === 'pipe';
  const result = await stages.runInlineStage(args, {
    env, cwd, maxBuffer: piped ? options.maxBuffer ?? DEFAULT_MAX_BUFFER : undefined,
  });
  if (!result) return runNodeStage(args, options);
  if (!piped) {
    if (result.stderr) cliStderr().write(result.stderr);
    if (result.stdout) cliStdout().write(result.stdout);
  }
  return result;
}

// The artifact checker prints its whole receipt on stdout; a dense,
// warning-heavy diagram can grow that receipt past spawnSync's 1 MiB
// default, which kills the child before it reports a verdict. Deliver,
// validate, migrate, compare, and check share this explicit limit so one
// environment knob moves them together.
function artifactCheckMaxBuffer() {
  const raw = cliEnv().ARCHIFY_CHECK_MAX_BUFFER;
  if (raw === undefined || raw === '') return DEFAULT_MAX_BUFFER;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && Math.floor(parsed) >= 1 ? Math.floor(parsed) : DEFAULT_MAX_BUFFER;
}

// A checker terminated while streaming its output never judged the
// artifact; its truncated stdout must not be reinterpreted as a verdict.
function checkerOutputLimitDiagnostics(check, limitBytes) {
  if (check.error?.code !== 'ENOBUFS') return null;
  const receivedBytes = Buffer.byteLength(check.stdout || '', 'utf8');
  return [diagnostic({
    code: 'artifact/check-output-limit',
    message: `The artifact checker exceeded the ${limitBytes} byte output buffer and was terminated before reporting a verdict (${receivedBytes} stdout bytes received); the artifact was not judged.`,
    subject: { check: 'render_output' },
    evidence: {
      systemCode: check.error.code,
      ...(check.signal ? { signal: check.signal } : {}),
      status: check.archifyRawStatus ?? check.status ?? null,
      limitBytes,
      receivedBytes,
    },
    supportedFixes: [
      'set ARCHIFY_CHECK_MAX_BUFFER to a much larger limit (for example 1073741824) and re-run',
    ],
  })];
}

function extractQualityArgs(args) {
  const rest = [];
  let quality;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--quality') {
      quality = args[index + 1];
      if (!quality || quality.startsWith('--')) rejectCliArgument('--quality requires standard or showcase.', {
        code: 'cli/missing-option-value',
        subject: { option: '--quality' },
        supportedFixes: ['provide --quality standard or --quality showcase'],
      });
      index += 1;
      continue;
    }
    if (arg.startsWith('--quality=')) {
      quality = arg.slice('--quality='.length);
      if (!quality) rejectCliArgument('--quality requires standard or showcase.', {
        code: 'cli/missing-option-value',
        subject: { option: '--quality' },
        supportedFixes: ['provide --quality standard or --quality showcase'],
      });
      continue;
    }
    rest.push(arg);
  }
  if (quality !== undefined && !['standard', 'showcase'].includes(quality)) {
    rejectCliArgument(`Unknown quality profile "${quality}". Expected standard or showcase.`, {
      code: 'cli/invalid-option-value',
      subject: { option: '--quality' },
      evidence: { value: quality, supportedValues: ['standard', 'showcase'] },
      supportedFixes: ['use --quality standard or --quality showcase'],
    });
  }
  return { rest, quality };
}

function extractRepoRootArgs(args) {
  const rest = [];
  let repoRoot;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--repo-root') {
      repoRoot = args[index + 1];
      if (!repoRoot || repoRoot.startsWith('--')) rejectCliArgument('--repo-root requires a repository path.', {
        code: 'cli/missing-option-value',
        subject: { option: '--repo-root' },
        supportedFixes: ['provide one repository path after --repo-root'],
      });
      index += 1;
      continue;
    }
    if (arg.startsWith('--repo-root=')) {
      repoRoot = arg.slice('--repo-root='.length);
      if (!repoRoot) rejectCliArgument('--repo-root requires a repository path.', {
        code: 'cli/missing-option-value',
        subject: { option: '--repo-root' },
        supportedFixes: ['provide one repository path after --repo-root'],
      });
      continue;
    }
    rest.push(arg);
  }
  return { rest, repoRoot: repoRoot ? path.resolve(cliCwd(), repoRoot) : undefined };
}

function extractOutDirArgs(args, { structured = false } = {}) {
  const missingValue = () => {
    const message = '--out-dir requires a directory path.';
    if (structured) rejectCliArgument(message, {
      code: 'cli/missing-option-value',
      subject: { option: '--out-dir' },
      supportedFixes: ['provide a directory path after --out-dir'],
    });
    fail(message);
  };
  const rest = [];
  let outDir;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--out-dir') {
      outDir = args[index + 1];
      if (!outDir || outDir.startsWith('--')) missingValue();
      index += 1;
      continue;
    }
    if (arg.startsWith('--out-dir=')) {
      outDir = arg.slice('--out-dir='.length);
      if (!outDir) missingValue();
      continue;
    }
    rest.push(arg);
  }
  return { rest, outDir };
}

function extractExplainerWritingArgs(args) {
  const rest=[];
  let writingMode;
  for(let index=0;index<args.length;index++) {
    const argument=args[index];
    if(argument==='--writing' || argument.startsWith('--writing=')) {
      const value=argument==='--writing' ? args[++index] : argument.slice('--writing='.length);
      if(writingMode!==undefined || !['warn','strict','off'].includes(value)) rejectCliArgument('--writing requires one of warn, strict or off.', {
        code:'cli/invalid-arguments',subject:{option:'--writing'},supportedFixes:['Use --writing warn, --writing strict or --writing off once.'],
      });
      writingMode=value;
    } else rest.push(argument);
  }
  if(writingMode!==undefined && rest.find(argument=>!argument.startsWith('--'))!=='explainer') rejectCliArgument('--writing is supported for explainer documents only.', {
    code:'cli/unsupported-option',subject:{option:'--writing'},supportedFixes:['Remove --writing or use an explainer document.'],
  });
  return {rest,writingMode};
}

function rendererEnv(quality, repoRoot, diagnosticJson = false) {
  return {
    ...(quality ? { ARCHIFY_QUALITY_PROFILE: quality } : {}),
    ...(repoRoot ? { ARCHIFY_REPO_ROOT: repoRoot } : {}),
    // The JSON diagnostic channel requires stderr to carry exactly one
    // receipt. Node runtime warnings (e.g. experimental proxy-agent notes on
    // newer runtimes) would otherwise precede the payload and make the
    // parent's receipt parse fail closed as internal/unclassified.
    ...(diagnosticJson ? { ARCHIFY_DIAGNOSTIC_FORMAT: 'json', NODE_NO_WARNINGS: '1' } : {}),
  };
}

function diagnostic({ code, message, subject = {}, evidence = {}, supportedFixes = [], severity = 'error' }) {
  return {
    code,
    severity,
    message,
    subject,
    evidence,
    supportedFixes,
  };
}

function inputDiagnostic(error, inputPath) {
  const isSyntax = error instanceof SyntaxError;
  return diagnostic({
    code: isSyntax ? 'input/json-parse' : 'input/read',
    message: isSyntax
      ? `Input JSON could not be parsed: ${error.message}`
      : `Input could not be read: ${error.message}`,
    subject: { input: inputPath },
    evidence: {
      ...(error?.code ? { systemCode: error.code } : {}),
      reason: error.message,
    },
    supportedFixes: [isSyntax
      ? 'repair the JSON syntax and run validation again'
      : 'provide one readable JSON input file'],
  });
}

function rendererFailure(result) {
  if (result.error) {
    return {
      error: 'Renderer process could not start.',
      diagnostics: [diagnostic({
        code: 'internal/renderer-process',
        message: 'Renderer process could not start.',
        evidence: { reason: result.error.message },
      })],
    };
  }
  try {
    const payload = JSON.parse((result.stderr || '').trim());
    if (payload?.ok === false && Array.isArray(payload.diagnostics) && payload.diagnostics.length) {
      return {
        error: payload.error || payload.diagnostics[0].message,
        diagnostics: payload.diagnostics,
      };
    }
  } catch {
    // The diagnostic boundary is intentionally fail-closed. Never copy a raw
    // Node stack into a machine receipt when a renderer exits unexpectedly.
  }
  return {
    error: 'Renderer failed before emitting a structured diagnostic.',
    diagnostics: [diagnostic({
      code: 'internal/unclassified',
      message: 'Renderer failed before emitting a structured diagnostic.',
      evidence: { exitCode: result.status ?? 1 },
    })],
  };
}

function rendererWarnings(stderr) {
  if (!stderr) return [];
  try {
    const payload = JSON.parse(stderr);
    if (payload?.schemaVersion === 1 && payload.ok === true && payload.source === 'renderer'
      && Array.isArray(payload.diagnostics) && payload.diagnostics.every(entry => entry?.severity === 'warning')) {
      return payload.diagnostics;
    }
  } catch {
    // Preserve ordinary stderr from successful renderers.
  }
  cliStderr().write(stderr);
  return [];
}

const COMPOSITION_CHECKS = new Set([
  'label_route_clearance',
  'relationship_crossings',
  'relationship_corridors',
  'container_border_runs',
  'route_rhythm',
]);

const CHECK_FIXES = {
  single_svg: ['remove additional SVG roots so the artifact contains exactly one diagram SVG'],
  finite_svg: ['replace non-finite coordinates before rendering again'],
  orthogonal_arrows: ['use renderer-supported orthogonal routing controls'],
  legend_clearance: ['move the route or enlarge the viewBox so relationships do not enter the legend'],
  dom_inspection_budget: ['reduce repeated <selectedcontent> targets or deeply populated <option> subtrees so the full DOM can be verified'],
};

const COMPOSITION_FIXES = {
  'composition/proper-crossing': ['if authored via/route/channelX/channelY controls exist and are not required by the user, remove them to let the renderer re-plan; otherwise preserve that intent and adjust route/via or channel coordinates so unrelated relationships use separate corridors'],
  'composition/ambiguous-corridor': ['if authored via/route/channelX/channelY controls exist and are not required by the user, remove them to let the renderer re-plan; otherwise preserve that intent and adjust route/via or channel coordinates so unrelated relationships do not visually merge'],
  'composition/container-border-run': ['if authored via/route/channelX/channelY controls exist and are not required by the user, remove them to let the renderer re-plan; otherwise preserve that intent and route across the frame perpendicularly through a clear opening'],
  'composition/label-route-clearance': ['if authored labelAt/labelDx/labelDy/labelSegment controls exist and are not required by the user, remove them to let the renderer re-plan; otherwise preserve that intent and adjust labelAt, labelDx, labelDy, labelSegment, message y, or the other relationship route'],
  'composition/label-canvas-containment': ['if authored labelAt/labelDx/labelDy/labelSegment controls exist and are not required by the user, remove them to let the renderer re-plan; otherwise preserve that intent and adjust labelAt, labelDx, labelDy, or labelSegment so the label rect stays inside the viewBox, or enlarge meta.viewBox'],
  'composition/micro-segment': ['if authored via/route/channelX/channelY controls exist and are not required by the user, remove them to let the renderer re-plan; otherwise preserve that intent and move the route/channel/via point so every visible segment is at least 8px'],
  'composition/short-interior-segment': ['if authored via/route/channelX/channelY controls exist and are not required by the user, remove them to let the renderer re-plan; otherwise preserve that intent and move the route/channel/via point so every interior turn has at least 16px'],
};

const ZERO_PIXEL_WORKFLOW_FIXES = {
  'composition/proper-crossing': ['order independent branches consistently across lanes so their edges do not cross (keep normal steps out of exception lanes)'],
  'composition/ambiguous-corridor': ['separate unrelated handoffs into different columns or reorder independent steps within their lanes'],
};

function isZeroPixelWorkflow(type, specification) {
  if (type !== 'workflow' || !specification) return false;
  try {
    const doc = typeof specification === 'string' || Buffer.isBuffer(specification)
      ? JSON.parse(specification.toString('utf8'))
      : specification;
    return Array.isArray(doc?.edges) && !doc.edges.some(edge => (
      Array.isArray(edge?.via)
      || edge?.channelX !== undefined
      || edge?.channelY !== undefined
    ));
  } catch {
    return false;
  }
}

function checkerDiagnostics(checker, { type, specification } = {}) {
  if (checker?.family === 'explainer' && checker.diagnostics?.some(entry => entry.severity === 'error')) return checker.diagnostics.filter(entry => entry.severity === 'error').map(entry => diagnostic(entry));
  const zeroPixelWorkflow = isZeroPixelWorkflow(type, specification);
  const diagnostics = [];
  for (const issue of checker?.composition?.issues || []) {
    if (issue.severity !== 'error') continue;
    const { severity, code, relationship, nodeId, ...evidence } = issue;
    diagnostics.push(diagnostic({
      code,
      severity,
      message: `Final artifact failed ${code}.`,
      subject: relationship ? { relationship } : { check: 'composition', ...(nodeId ? { nodeId } : {}) },
      evidence,
      supportedFixes: compositionFixes(issue, { zeroPixelWorkflow }),
    }));
  }
  for (const check of checker?.checks || []) {
    if (check.ok || COMPOSITION_CHECKS.has(check.name)) continue;
    if (check.name === 'svg_path_data' || check.name === 'dom_inspection_budget' || check.name === 'svg_serialization_budget') {
      const expectedCodes = check.name === 'dom_inspection_budget'
        ? ['artifact/dom-budget']
        : check.name === 'svg_serialization_budget'
          ? ['artifact/svg-serialization-budget']
          : ['artifact/svg-path-malformed', 'artifact/svg-path-unsupported'];
      const forwarded = (checker.diagnostics || []).filter(item => (
        item?.severity === 'error' && expectedCodes.includes(item.code)
      ));
      if (forwarded.length) {
        diagnostics.push(...forwarded.map(item => diagnostic(item)));
        continue;
      }
    }
    diagnostics.push(diagnostic({
      code: `artifact/${check.name.replaceAll('_', '-')}`,
      message: (check.details || []).find(Boolean) || `Final artifact failed ${check.name}.`,
      subject: { check: check.name },
      evidence: { details: check.details || [] },
      supportedFixes: CHECK_FIXES[check.name] || [],
    }));
  }
  return diagnostics.length ? diagnostics : [diagnostic({
    code: 'artifact/check-failed',
    message: 'Final artifact check failed without a classified diagnostic.',
    subject: { check: 'unknown' },
    evidence: {},
  })];
}

function compositionFixes(issue, { zeroPixelWorkflow = false } = {}) {
  if (issue.code === 'composition/viewport-height') return [String(issue.detail || '').replace(/^\[[^\]]+\]\s*/, '')];
  if (issue.code === 'composition/crossing-analysis-budget') return issue.supportedFixes || [];
  if (zeroPixelWorkflow && Object.hasOwn(ZERO_PIXEL_WORKFLOW_FIXES, issue.code)) return ZERO_PIXEL_WORKFLOW_FIXES[issue.code];
  if (issue.code !== 'composition/desktop-readability') return COMPOSITION_FIXES[issue.code] || [];
  const sourceFontPx = Number(issue.sourceFontPx);
  const actualBudgetPx = Number(issue.availableDiagramWidth);
  const hardFloorPx = Number(issue.minimumProjectedFontPx);
  const viewBoxWidth = Number(issue.viewBoxWidth);
  const preserveIntent = 'Preserve the semantic text and any supplied coordinates, routes, sides, channels, and labels.';
  const readerCap = issue.budgetBasis === 'recognized-declared-wide'
    ? ` The declared Reader reports a ${issue.budgetLimit} limit and ${actualBudgetPx}px actual diagram budget; do not assume an uncapped viewport.`
    : '';
  if (![sourceFontPx, actualBudgetPx, hardFloorPx, viewBoxWidth].every(Number.isFinite)
    || actualBudgetPx <= 0 || hardFloorPx <= 0 || viewBoxWidth <= 0) {
    return [`${preserveIntent} Repair the measured source font, desktop budget, or complete viewBox width; position-only label controls do not change projected text size.`];
  }
  if (sourceFontPx < hardFloorPx) {
    return [`${preserveIntent} The diagnosed ${sourceFontPx}px source text is below the ${hardFloorPx}px hard floor even at scale 1, so use a renderer-supported semantic text-size setting or renderer-level fix. Position-only label controls cannot repair its projection.${readerCap}`];
  }
  const maximumViewBoxWidth = Math.floor((sourceFontPx * actualBudgetPx) / hardFloorPx);
  return [`${preserveIntent} Compactly reflow automatic spacing and empty corridors so the complete viewBox width is at most ${maximumViewBoxWidth}px (current ${viewBoxWidth}px; ${sourceFontPx}px source text at ${actualBudgetPx}px desktop budget). If supplied geometry fixes that width, use a renderer-supported semantic text-size setting or renderer-level fix instead. Position-only label controls cannot repair its projection.${readerCap}`];
}

function formatDiagnostics(error, diagnostics = []) {
  if (!diagnostics.length) return error;
  return [
    error,
    ...diagnostics.map((entry) => {
      const fix = entry.supportedFixes?.length ? ` Fix: ${entry.supportedFixes.join('; ')}.` : '';
      return `[${entry.code}] ${entry.message}${fix}`;
    }),
  ].join('\n');
}

function exitFrom(result) {
  if (result.error) fail(result.error.message, 1);
  throw new CliExit(result.status ?? 1);
}

function reportArtifactFailure({ command, json, stage, type, input, output, error, diagnostics = [], status = 1, checker, receiptId, provenance, update }) {
  const receipt = {
    schemaVersion: 1,
    ok: false,
    command,
    ...(receiptId ? { receiptId } : {}),
    stage,
    type,
    input,
    ...(output === undefined ? {} : { output }),
    error,
    diagnostics,
    ...(provenance ? { provenance } : {}),
    ...(checker ? { checker } : {}),
    ...(update ? { update } : {}),
  };
  if (json) cliConsole().log(JSON.stringify(receipt, null, 2));
  else {
    cliConsole().error(formatDiagnostics(error, diagnostics));
    if (update?.noticeRequired) cliConsole().log(update.noticeText);
  }
  setCliExitCode(status);
}

function reportArtifactArgumentFailure(command, error) {
  const details = error.archifyArgument || {};
  reportArtifactFailure({
    command,
    json: true,
    stage: 'arguments',
    error: error.message,
    diagnostics: [diagnostic({
      code: details.code || 'cli/invalid-arguments',
      message: error.message,
      subject: { command, ...(details.subject || {}) },
      evidence: details.evidence || {},
      supportedFixes: details.supportedFixes || ['correct the command arguments and retry'],
    })],
    status: 2,
  });
}

// Locale warnings for a successfully rendered candidate. Diagnostic renderers
// record them without printing text; validate/deliver disclose them before
// checking the artifact and reuse the same diagnostics in successful receipts.
async function specificationLocaleDiagnostics(type, specification) {
  let meta;
  try {
    meta = JSON.parse(String(specification)).meta;
  } catch {
    return [];
  }
  if (!meta?.locale) return [];
  const { localeDiagnostics } = await import('../../renderers/shared/i18n.mjs');
  return localeDiagnostics(type, meta);
}

function sourceEvidenceFromArtifact(artifact) {
  const html = artifact.toString('utf8');
  const match = html.match(/<script id="archify-source-evidence-data" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match) return null;
  const evidence = JSON.parse(match[1]);
  if (evidence?.verified !== true || !evidence.repository?.url || !evidence.repository?.revision || !Number.isInteger(evidence.referenceCount)) {
    throw new Error('Rendered source evidence receipt is incomplete.');
  }
  return evidence;
}

function engineeringProfileFromArtifact(artifact) {
  const match = artifact.toString('utf8').match(/<svg[^>]*\sdata-engineering-profile="([^"]+)"/);
  return match ? match[1] : null;
}

export { COMMAND_USAGE, usage, fail, rejectCliArgument, rendererPath, runNode, artifactCheckMaxBuffer, checkerOutputLimitDiagnostics, extractQualityArgs, extractRepoRootArgs, extractOutDirArgs, extractExplainerWritingArgs, rendererEnv, diagnostic, inputDiagnostic, rendererFailure, rendererWarnings, checkerDiagnostics, formatDiagnostics, exitFrom, reportArtifactFailure, reportArtifactArgumentFailure, specificationLocaleDiagnostics, artifactIdentity, sourceEvidenceFromArtifact, engineeringProfileFromArtifact, CliExit, withCliContext, cliContext, cliConsole, cliStdout, cliStderr, cliEnv, cliCwd, setCliExitCode };
