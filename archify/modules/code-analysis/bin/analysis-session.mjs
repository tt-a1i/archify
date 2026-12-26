// Shared by the one-shot prepare command and the interactive server.
// The worker runs in a fresh directory and replaces the last analysis only on success.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DiagnosticError } from '../core/index.mjs';
import { needsOutputRecovery, outputEntry, publishAnalysisMoves, withAnalysisOutput } from '../lib/output.mjs';
import { preparePullRequest, resolveLocalPullRequest, resolvePullRequest } from '../lib/pull-request.mjs';
import { analysisStartCommand } from '../lib/task-command.mjs';
import { analysisLocale } from '../overlay/i18n.mjs';

const execute = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const archify = path.resolve(here, '../../../bin/archify.mjs');
const worker = path.join(here, 'analyze-run.mjs');

// Runs one analysis in a child process and resolves with its receipt.
// Failures come back as the worker's structured diagnostics.
export function runWorker(options, { offline = false } = {}) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(options.out, { recursive: true });
    const child = spawn(process.execPath, [worker], {
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(offline ? { env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', CARGO_NET_OFFLINE: 'true', RUSTUP_AUTO_INSTALL: '0' } } : {}),
    });
    let stdout = '', partial = '', stage = 'prepare', fatal = null;
    const tail = [];
    const recordStderr = line => {
      const stageLine = /^archify-analysis-stage=(extract|facts|graph|evaluate|overlay|write)$/.exec(line);
      if (stageLine) { stage = stageLine[1]; return; }
      if (!line.trim()) return;
      if (!fatal && /FATAL ERROR:/.test(line)) fatal = line.slice(0, 1024);
      tail.push(line.slice(0, 1024));
      if (tail.length > 3) tail.shift();
    };
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      const lines = (partial + chunk).split(/\r?\n/);
      partial = lines.pop().slice(0, 4096);
      for (const line of lines) recordStderr(line);
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      let message = null;
      try { message = JSON.parse(stdout.trim().split('\n').pop()); } catch { /* no JSON line */ }
      if (message && message.status !== 'error' && code === 0) return resolve(message);
      if (message && message.diagnostics) return reject(new DiagnosticError(message.diagnostics.map((d) => d.message).join('\n'), message.diagnostics));
      recordStderr(partial);
      const heap = Boolean(fatal && /heap out of memory|heap limit/i.test(fatal));
      const reason = fatal || tail.join(' ') || stdout.trim().slice(-1024);
      const status = signal ? `signal ${signal}` : `exit code ${code}`;
      const error = `Code Analysis worker stopped during ${stage} (${status})${reason ? ': ' + reason : ''}`;
      reject(new DiagnosticError(error, [{
        code: heap ? 'analysis/worker-heap-limit' : 'analysis/worker-exited', severity: 'error', message: error,
        subject: {}, evidence: { stage, exitCode: code, signal, ...(fatal ? { fatal } : {}) },
        supportedFixes: heap ? ['narrow the analysis include patterns in the --config file and retry'] : ['retry the analysis and report the worker failure if it persists'],
      }]));
    });
    child.stdin.end(JSON.stringify(options));
  });
}

export const USAGE = `Usage:
  archify code-analysis serve <repo-root> --out <dir> [--ir <architecture.json>] [--locale en|zh-CN|zh-TW]
                              [--pr <GitHub-URL-or-number> [--repository OWNER/REPO] [--scope path] | --base <commit> --head <commit> [--scope path]] [--language ts|py|java|kotlin|go|rust|c|cpp] [--map overlay-map.json] [--config file.json]
                              [--baseline baseline.json] [--quality standard|showcase]

Without --ir, opens a standalone workbench with Atlas and analyzes on page load.
With --ir, delivers the authored diagram and waits for a Code Analysis click.
Re-analyze runs again after source changes; --locale overrides the IR locale.
The page can request an AI optimization task for selected findings (POST /task),
checked against the current working tree.
Output: with --ir, <dir>/architecture.html (Archify's artifact, untouched); always
<dir>/analysis/{raw-facts,module-graph,findings,review,overview}.json + repo.analysis.html;
the run before is kept in <dir>/analysis.previous and compared with.`;

const usageError = message => Object.assign(new Error(message), { exitCode: 2 });

export function parseArgs(argv) {
  const [repo, ...rest] = argv;
  if (!repo || repo.startsWith('-')) throw usageError(USAGE);
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i];
    if (!['--ir', '--out', '--language', '--config', '--map', '--quality', '--baseline', '--locale', '--pr', '--repository', '--scope', '--base', '--head'].includes(key) || !rest[i + 1] || rest[i + 1].startsWith('--')) throw usageError(`Invalid option: ${key}\n${USAGE}`);
    if (['--base', '--head'].includes(key) && options[key]) throw usageError('Pass each pinned commit option once.');
    options[key] = rest[i + 1];
  }
  if (!options['--out']) throw usageError(`serve requires --out\n${USAGE}`);
  if (options['--map'] && !options['--ir']) throw usageError('--map requires --ir: mapping belongs to an authored architecture diagram.');
  if (options['--locale'] && !['en', 'zh-CN', 'zh-TW'].includes(options['--locale'])) throw usageError('--locale must be en, zh-CN, or zh-TW.');
  const base = options['--base'], head = options['--head'];
  if (Boolean(base) !== Boolean(head)) throw usageError('--base and --head must be provided together.');
  if (base && options['--pr']) throw usageError('Choose either --pr or --base with --head.');
  if (!options['--pr'] && options['--repository']) throw usageError('--repository requires --pr.');
  if (!options['--pr'] && !base && options['--scope']) throw usageError('--scope requires --pr or --base with --head. For a working tree, narrow the analysis with include patterns in a --config file instead.');
  return { repo, options };
}

export async function prepareAnalysisSession(argv, run = session => session) {
  const { repo, options } = parseArgs(argv);
  const root = path.resolve(repo), ir = options['--ir'] ? path.resolve(options['--ir']) : null, out = path.resolve(options['--out']);
  const irBytes = ir ? fs.readFileSync(ir) : null;
  const input = irBytes ? JSON.parse(irBytes.toString('utf8')) : null;
  const locale = analysisLocale(options['--locale'] || input?.meta?.locale);
  const doc = input ? { ...input, meta: { ...input.meta, locale } } : null;
  const pullRequest = options['--base']
    ? await resolveLocalPullRequest(root, options['--base'], options['--head'], options['--scope'])
    : options['--pr'] ? await resolvePullRequest(root, options['--pr'], options['--repository'], options['--scope']) : null;
  return withAnalysisOutput(out, async lock => {
    const session = await createAnalysisSession({ root, ir, out, options, irBytes, doc, locale, pullRequest });
    return run(session, lock);
  });
}

async function createAnalysisSession({ root, ir, out, options, irBytes, doc, locale, pullRequest }) {
  // 1. Archify delivers the diagram. Repository evidence is checked when the IR pins a repository.
  const delivered = ir ? path.join(out, 'architecture.html') : null;
  let evidenceArgs = [];
  if (doc?.meta?.repository) {
    const top = await execute('git', ['-C', root, 'rev-parse', '--show-toplevel']);
    evidenceArgs = ['--repo-root', top.stdout.trim()];
  }
  const quality = options['--quality'] || doc?.meta?.quality_profile || 'standard';
  if (ir) {
    // Deliver exactly the bytes captured for this session, without touching the original IR.
    const deliveryInput = path.join(out, `.analysis-input-${randomBytes(12).toString('hex')}.json`);
    fs.writeFileSync(deliveryInput, options['--locale'] ? JSON.stringify(doc) : irBytes, { flag: 'wx' });
    try {
      await execute(process.execPath, [archify, 'deliver', 'architecture', deliveryInput, delivered, '--quality', quality, ...evidenceArgs, '--json'], { maxBuffer: 16 * 1024 * 1024, ...(pullRequest?.local ? { env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } } : {}) });
    } catch (error) {
      // Archify refused the diagram. Show its receipt, not a bare "command failed": the IR needs
      // repair (validate → fix what the diagnostics point at → validate again) before it can be served.
      let receipt = null;
      try { receipt = JSON.parse(error.stdout); } catch { /* not JSON */ }
      const lines = receipt?.diagnostics?.length
        ? receipt.diagnostics.map((d) => `  - [${d.code}] ${d.message.replace(/^\[[^\]]+\]\s*/, '')}`)
        : [`  ${(receipt?.error || error.stderr || error.message).split('\n').join('\n  ')}`];
      throw new Error([
        `Archify did not deliver ${path.basename(ir)} (${receipt?.stage || 'deliver'} failed, quality "${quality}"). The diagram must pass before it can be served:`,
        ...lines.slice(0, 12),
        lines.length > 12 ? `  … ${lines.length - 12} more` : null,
        `Repair the IR, then check with:`,
        `  node ${path.relative(process.cwd(), archify)} validate architecture ${path.relative(process.cwd(), ir)} --quality ${quality}${evidenceArgs.length ? ` --repo-root ${evidenceArgs[1]}` : ''} --json`,
      ].filter(Boolean).join('\n'));
    } finally {
      fs.rmSync(deliveryInput, { force: true });
    }
  }

  const baselineFile = options['--baseline'] ? path.resolve(options['--baseline']) : path.join(out, 'baseline.json');
  const resume = { command: analysisStartCommand(archify, root, {
    ir, out, locale, language: options['--language'], quality,
    config: options['--config'] ? path.resolve(options['--config']) : null,
    map: options['--map'] ? path.resolve(options['--map']) : null,
    baseline: baselineFile, pr: options['--pr'], repository: options['--repository'], scope: options['--scope'],
    base: options['--base'], head: options['--head'],
  }), shell: process.platform === 'win32' ? 'cmd.exe' : 'POSIX sh' };
  return { root, ir, out, options, irBytes, doc, locale, delivered, baselineFile, resume, pullRequest };
}

// Callers hold the output lock for the lifetime of the comparison and publish.
export async function runSessionAnalysis({ root, ir, doc, locale, delivered, out, options, baselineFile, resume, pullRequest = null, openAnalysis = false, deferSources = false }, lock, { preparePRSources = preparePullRequest } = {}) {
  const analysisDir = path.join(out, 'analysis');
  const previousDir = path.join(out, 'analysis.previous');
  const next = path.join(lock, 'next');
  const current = outputEntry(analysisDir, { directory: true });
  const previous = outputEntry(previousDir, { directory: true });
  let capture = null;
  const offline = Boolean(pullRequest?.local);
  try {
    let language = options['--language'] || null, config = options['--config'] ? path.resolve(options['--config']) : null;
    if (pullRequest) {
      const { loadConfig, stableJson } = await import('../lib/analysis.mjs');
      const { selectAdapter } = await import('../extract/index.mjs');
      capture = await preparePRSources({ ...pullRequest, out });
      fs.mkdirSync(next);
      const cfg = loadConfig(config);
      config = path.join(next, 'captured-config.json');
      fs.writeFileSync(config, stableJson(cfg));
      if (!language) {
        try { language = selectAdapter(capture.roots.head, cfg).id; }
        catch (error) {
          if (!error.diagnostics?.some(d => d.code === 'extract/adapter-undetected')) throw error;
          language = selectAdapter(capture.roots.base, cfg).id;
        }
      }
      await runWorker({ root: capture.roots.base, out: path.join(next, 'base'), locale, language, config,
        source: capture.source('base'), openAnalysis: true, captureDriftInputs: Boolean(offline && ir && language === 'ts') }, { offline });
    }
    await runWorker({
      root: capture?.roots.head || root, ir, irSnapshot: doc, html: delivered, locale, out: next, resume, openAnalysis: !ir || openAnalysis,
      language, config, source: capture?.source('head') || null,
      pullRequest: capture ? { pr: capture.pr, scope: capture.scope, changedFiles: capture.changedFiles, manifests: capture.manifests, sourceRoot: capture.roots.head, baseSourceRoot: capture.roots.base, sourceGitRoot: capture.sourceGitRoot } : null,
      map: options['--map'] ? path.resolve(options['--map']) : null, baseline: fs.existsSync(baselineFile) ? baselineFile : null,
      previous: capture ? path.join(next, 'base/findings.json') : path.join(current ? analysisDir : previousDir, 'findings.json'),
      previousHeadDir: capture ? (current ? analysisDir : previousDir) : null,
      retainBaselines: !capture,
      deferSources: deferSources && !capture,
    }, { offline });
    // Read what the caller will return while the old pair is still in place.
    const html = fs.readFileSync(path.join(next, 'repo.analysis.html'), 'utf8');
    const overview = JSON.parse(fs.readFileSync(path.join(next, 'overview.json'), 'utf8'));
    const summary = { counts: overview.counts, coverage: overview.coverage, leads: overview.investigation.leads };
    const moves = [];
    if (current) {
      if (previous) moves.push([previousDir, path.join(lock, 'previous')]);
      moves.push([analysisDir, previousDir]);
    }
    moves.push([next, analysisDir]);
    publishAnalysisMoves(moves, lock);
    return { html, summary };
  } catch (error) {
    if (capture && !needsOutputRecovery(error)) fs.rmSync(capture.directory, { recursive: true, force: true });
    throw error;
  }
}
