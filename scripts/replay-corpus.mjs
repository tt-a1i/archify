#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { TYPES } from '../archify/bin/cli/runtime.mjs';
import { containedBy, sameEntry, sameLocation } from '../archify/renderers/shared/path-semantics.mjs';
import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';
import { readabilityMetrics } from '../archify/renderers/shared/readability-cost.mjs';
import { extractCanonicalSvg } from '../archify/renderers/shared/svg-bake.mjs';

import { ARCHITECTURE_TEXT_FLOOR, LIFECYCLE_TEXT_FLOOR, MIN_PROJECTED_NODE_TEXT_PX } from '../archify/renderers/shared/desktop-readability.mjs';
import { minimumRenderedTextWidth } from '../archify/renderers/shared/text-fit.mjs';
import { mapCases } from './eval-workers.mjs';
import { baselineCache } from './replay-cache.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const help = `Usage: node scripts/replay-corpus.mjs [options]

Compare deterministic diagram output between two Archify revisions or directories.

Options:
  --base <ref|dir>       Baseline Git ref or directory (default: origin/dev)
  --candidate <ref|dir>  Candidate Git ref or directory (default: .)
  --corpus <path>        JSON file or directory; repeat for multiple inputs
                         (default: examples/ and archify/examples/)
  --types <csv>          Comma-separated diagram_type filter
  --limit <N>            Replay at most the first N discovered JSON files
  --repo-root <dir>      Source checkout forwarded to render/finalize evidence checks
  --browser-check        Use finalize and its browser validation chain
  --json <path>          Write the complete JSON report
  --markdown <path>      Write a PR-ready Markdown report
  --allow-diffs          Allow differences except errors and readability regressions
  --help                 Show this help

Without --browser-check, replay uses render plus check-render-output.mjs and
needs no browser. External inputs appear as corpus-N/<relative path> in reports.
With --allow-diffs, delivery loss, readability defects (including cards under
the width floor and a later entry point) and crossing increases above both 3
and 25% fail. Coverage, quadrant occupancy, aspect, card fill and relative
minimum card width are descriptive. ARCHIFY_JOBS limits concurrent children (1–32). Set
ARCHIFY_REPLAY_CACHE to relocate the baseline render cache.
Use ./ or an absolute path for a directory. Refs run in temporary worktrees.
`;

export function parseArgs(args) {
  const options = {
    base: 'origin/dev', candidate: '.', corpus: [], types: null, limit: null,
    evidenceRepoRoot: null, browserCheck: false, json: null, markdown: null, allowDiffs: false, help: false,
  };
  const values = new Map([
    ['--base', 'base'], ['--candidate', 'candidate'], ['--corpus', 'corpus'],
    ['--types', 'types'], ['--limit', 'limit'], ['--repo-root', 'evidenceRepoRoot'],
    ['--json', 'json'], ['--markdown', 'markdown'],
  ]);
  for (let index = 0; index < args.length; index++) {
    const [flag, inline] = args[index].split(/=(.*)/s, 2);
    if (inline !== undefined && ['--help', '--browser-check', '--allow-diffs'].includes(flag)) {
      throw new Error(`${flag} does not take a value`);
    }
    if (flag === '--help') { options.help = true; continue; }
    if (flag === '--browser-check') { options.browserCheck = true; continue; }
    if (flag === '--allow-diffs') { options.allowDiffs = true; continue; }
    const key = values.get(flag);
    if (!key || (inline === undefined && index + 1 >= args.length)) throw new Error(`Unknown option or missing value: ${args[index]}`);
    const value = inline ?? args[++index];
    if (!value || (inline === undefined && value.startsWith('--'))) throw new Error(`Missing value for ${flag}`);
    if (key === 'corpus') options.corpus.push(value);
    else options[key] = value;
  }
  if (options.types !== null) {
    options.types = options.types.split(',').map(type => type.trim()).filter(Boolean);
    if (!options.types.length) throw new Error('--types must name at least one diagram type');
    const unknown = options.types.filter(type => !TYPES.has(type));
    if (unknown.length) throw new Error(`Unknown diagram type(s): ${unknown.join(', ')}. Expected: ${[...TYPES].join(', ')}`);
    options.types = [...new Set(options.types)].sort();
  }
  if (options.limit !== null) {
    if (!/^\d+$/.test(options.limit) || !Number.isSafeInteger(Number(options.limit))) throw new Error('--limit must be a non-negative integer');
    options.limit = Number(options.limit);
  }
  return options;
}

function jsonFiles(target) {
  const stat = fs.statSync(target);
  if (stat.isFile()) return path.extname(target).toLowerCase() === '.json' ? [target] : [];
  if (!stat.isDirectory()) throw new Error(`Corpus path is not a file or directory: ${target}`);
  const files = [];
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => compareText(a.name, b.name))) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.json') files.push(file);
    }
  };
  walk(target);
  return files;
}

export function discoverCorpus(corpus, { types = null, limit = null, repoRoot = repositoryRoot } = {}) {
  const targets = corpus.length ? corpus : ['examples', 'archify/examples'].map(name => path.join(repoRoot, name));
  const displayPaths = new Map();
  for (const [index, target] of targets.entries()) {
    const absolute = path.resolve(target);
    for (const file of jsonFiles(absolute)) {
      if (displayPaths.has(file)) continue;
      const external = containedBy(repoRoot, file).status !== 'match';
      const display = external
        ? `corpus-${index + 1}/${path.relative(absolute, file) || path.basename(file)}`
        : path.relative(repoRoot, file);
      displayPaths.set(file, display.split(path.sep).join('/'));
    }
  }
  const files = [...displayPaths.keys()].sort((a, b) => compareText(displayPaths.get(a), displayPaths.get(b)));
  const selected = limit === null ? files : files.slice(0, limit);
  const inputs = [];
  const skipped = [];
  for (const file of selected) {
    let diagram;
    try { diagram = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) { skipped.push({ path: file, reason: `invalid-json: ${error.message}` }); continue; }
    const type = diagram?.diagram_type;
    if (typeof type !== 'string' || !TYPES.has(type)) {
      skipped.push({ path: file, reason: 'not-a-diagram: missing or unknown diagram_type' });
      continue;
    }
    if (types && !types.includes(type)) {
      skipped.push({ path: file, reason: `type-filter: ${type}` });
      continue;
    }
    inputs.push({ path: file, type });
  }
  return { discovered: files.length, inputs, skipped, displayPaths };
}

function git(args, cwd = repositoryRoot) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  if (result.error || result.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${result.error?.message || result.stderr.trim() || `exit ${result.status}`}`);
  }
  return result.stdout.trim();
}

function directorySource(value) {
  const directory = path.resolve(value);
  if (!fs.existsSync(directory)) {
    if (path.win32.isAbsolute(value) || /^\.{1,2}(?:[/\\]|$)/.test(value) || value.includes('\\') || value.endsWith('/')) {
      throw new Error(`Directory does not exist: ${value}`);
    }
    return null; // Names such as origin/dev are valid Git refs.
  }
  if (!fs.statSync(directory).isDirectory() || !fs.existsSync(path.join(directory, 'archify/bin/archify.mjs'))) {
    throw new Error(`Directory does not contain archify/bin/archify.mjs: ${directory}`);
  }
  return { requested: value, kind: 'directory', root: fs.realpathSync(directory) };
}

function refSource(value, temporaryRoot, label, cwd) {
  if (value.startsWith('-')) throw new Error(`Invalid ${label} Git ref: ${value}`);
  let commit;
  try { commit = git(['rev-parse', '--verify', '--end-of-options', `${value}^{commit}`], cwd); }
  catch (error) { throw new Error(`Cannot resolve ${label} Git ref "${value}": ${error.message}`); }
  const root = path.join(temporaryRoot, `${label}-worktree`);
  try {
    git(['worktree', 'add', '--detach', '--', root, commit], cwd);
  } catch (error) {
    // A failing post-checkout hook can leave a registered worktree behind.
    // Asking Git also handles checkouts whose directory has already disappeared.
    if (isRegisteredWorktree(root, cwd)) removeWorktree(root, cwd);
    throw error;
  }
  return { requested: value, kind: 'ref', commit, root };
}

export function resolveSource(value, temporaryRoot, label = 'source', cwd = repositoryRoot) {
  const directory = directorySource(value);
  if (directory) return { ...directory, cleanup: () => {} };
  if (!temporaryRoot) throw new Error(`A temporary directory is required for Git ref "${value}"`);
  const source = refSource(value, temporaryRoot, label, cwd);
  return { ...source, cleanup: () => removeWorktree(source.root, cwd) };
}

function isRegisteredWorktree(root, cwd) {
  return git(['worktree', 'list', '--porcelain', '-z'], cwd).split('\0')
    .some(field => field.startsWith('worktree ') && sameLocation(root, field.slice(9)).status === 'match');
}

function removeWorktree(root, cwd) {
  const args = ['worktree', 'remove', '--force', '--', root];
  try { git(args, cwd); }
  catch {
    // Windows may briefly retain handles after a child exits. Remove only our
    // checkout, then let Git forget its registration if it still exists.
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    if (isRegisteredWorktree(root, cwd)) git(args, cwd);
  }
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function parseJson(text, description) {
  try { return JSON.parse(text.trim()); }
  catch { throw new Error(`${description} did not return valid JSON`); }
}

function parseVerdict(text, description, exitCode) {
  const receipt = parseJson(text, description);
  if (receipt?.ok !== (exitCode === 0)) {
    throw new Error(`${description} did not return a verdict matching exit code ${exitCode}`);
  }
  return receipt;
}

function diagnosticCodes(receipt) {
  const codes = new Set();
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'diagnostics' && Array.isArray(entry)) {
        for (const diagnostic of entry) if (typeof diagnostic?.code === 'string') codes.add(diagnostic.code);
      }
      if (key === 'issues' && Array.isArray(entry)) {
        for (const issue of entry) if (typeof issue?.code === 'string') codes.add(issue.code);
      }
      if (key === 'checks' && Array.isArray(entry)) {
        for (const check of entry) if (check?.ok === false && typeof check.name === 'string') codes.add(`check/${check.name}`);
      }
      visit(entry);
    }
  };
  visit(receipt);
  return [...codes].sort();
}

function qualityMetrics(receipt) {
  const composition = receipt?.composition;
  const metrics = Object.fromEntries(Object.entries(composition?.metrics ?? {})
    .filter(([, value]) => value === null || ['number', 'string', 'boolean'].includes(typeof value))
    .sort(([a], [b]) => compareText(a, b)));
  if (composition?.nativeDiagrams?.length) {
    metrics.nativeDiagrams = Object.fromEntries(composition.nativeDiagrams
      .map(child => [child.id, qualityMetrics(child.receipt)])
      .sort(([a], [b]) => compareText(a, b)));
  }
  return metrics;
}

async function runChild(args, root, directory, index, signal) {
  signal?.throwIfAborted();
  const cache = path.join(directory, `${index}-update-cache`);
  const child = spawn(process.execPath, args, {
    cwd: root, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TMPDIR: directory, TMP: directory, TEMP: directory,
      ARCHIFY_UPDATE_CACHE_DIRECTORY: cache, ARCHIFY_DIAGNOSTIC_FORMAT: 'json', ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
  let stopTimer;
  let captureError;
  function terminate() {
    if (!child.pid) return;
    if (process.platform === 'win32') {
      // The CLI can have its own renderer, checker or Chrome subprocess.
      const taskkill = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      const stop = spawnSync(taskkill, ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
      if (stop.status !== 0) child.kill();
    } else {
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (error) { if (error.code !== 'ESRCH') captureError ??= error; }
    }
  }
  // Give a running command time to release its browser and locks before
  // stopping the process tree. A stalled revision must not block Ctrl-C.
  const interrupt = () => { stopTimer = setTimeout(terminate, 3000); };
  signal?.addEventListener('abort', interrupt, { once: true });
  function capture(stream, name) {
    const chunks = [];
    let bytes = 0;
    stream.on('error', error => { captureError ??= error; terminate(); });
    stream.on('data', chunk => {
      if (captureError) return;
      bytes += chunk.length;
      if (bytes > 64 * 1024 * 1024) {
        captureError = new Error(`${name} exceeded the 64 MiB replay capture limit`);
        terminate();
      } else chunks.push(chunk);
    });
    return chunks;
  }
  const stdout = capture(child.stdout, 'stdout');
  const stderr = capture(child.stderr, 'stderr');
  try {
    const [status, exitSignal] = await once(child, 'close');
    signal?.throwIfAborted();
    if (captureError) throw captureError;
    if (exitSignal) throw new Error(`Terminated by signal ${exitSignal}`);
    return { status, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') };
  } finally {
    clearTimeout(stopTimer);
    signal?.removeEventListener('abort', interrupt);
  }
}

// Measure the rendered title and detail line boxes, including wrapped
// baselines. The step counter and icon are alongside the text stack.
function cardMetrics(svg, type) {
  const floor = { architecture: ARCHITECTURE_TEXT_FLOOR, lifecycle: LIFECYCLE_TEXT_FLOOR }[type];
  let cardOverflow = 0, smallText = 0;
  const ratios = [];
  for (const card of svg.split(' data-node-card=""').slice(1)) {
    const height = Number(card.match(/<rect\b[^>]*\bheight="([^"]+)"/)?.[1]);
    if (!(height > 0)) continue;
    const rect = card.match(/<rect\b[^>]*>/)?.[0];
    const origin = Number(rect?.match(/\by="([^"]+)"/)?.[1]);
    let top = Infinity, bottom = -Infinity;
    for (const [, attrs, body] of card.matchAll(/<text\b([^>]*\bdata-card-width="[^"]+"[^>]*)>(.*?)<\/text>/gs)) {
      if (attrs.includes('data-node-step')) continue;
      const font = Number(attrs.match(/font-size="([^"]+)"/)?.[1]);
      if (floor && font < (attrs.includes('data-node-label') ? floor.title : floor.detail)) smallText++;
      const limit = Number(attrs.match(/data-card-width="([^"]+)"/)?.[1]);
      const length = Number(attrs.match(/textLength="([^"]+)"/)?.[1]);
      const lines = [...body.matchAll(/<tspan\b[^>]*>(.*?)<\/tspan>/gs)].map(m => m[1]);
      const tooWide = line => minimumRenderedTextWidth(line.replace(/&(?:amp|lt|gt|quot|apos|#39);/g, 'x'), font) > limit + 1;
      if (Number.isFinite(length) ? length > limit : (lines.length ? lines : [body]).some(tooWide)) cardOverflow++;
      let y = Number(attrs.match(/\by="([^"]+)"/)?.[1]);
      const offsets = [...body.matchAll(/<tspan\b[^>]*\bdy="([^"]+)"/g)];
      for (const offset of offsets.length ? offsets : [[null, 0]]) {
        y += Number(offset[1]);
        top = Math.min(top, y - 0.8 * font);
        bottom = Math.max(bottom, y + 0.2 * font);
      }
    }
    if (top < origin - 1 || bottom > origin + height + 1) cardOverflow++;
    if (bottom > top) ratios.push((bottom - top) / height);
  }
  return { cardOverflow, smallText, cardFill: ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : null };
}

export function visualMetrics(svg, diagram) {
  const { nodes, viewBox } = layoutReportFromSvg(svg, diagram.diagram_type);
  if (!viewBox?.every(n => n > 0)) return null;
  const [w, h] = viewBox;
  const boxes = nodes.filter(n => Number.isFinite(n.x));
  const coverage = boxes.reduce((sum, b) => sum + b.width * b.height, 0) / (w * h);
  let overlaps = 0;
  for (const [index, a] of boxes.entries()) {
    for (const b of boxes.slice(index + 1)) {
      if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) overlaps++;
    }
  }
  return { coverage, aspect: w / h, overlaps, ...cardMetrics(svg, diagram.diagram_type), ...readabilityMetrics(svg, diagram, boxes, w, h) };
}

// Compare each delivered diagram independently. Allow small shifts as
// breakpoints change, but never average a regression away across a corpus.
export function visualRegressions(before, after) {
  if (!before) return [];
  if (!after) return ['missing-metrics'];
  const worse = [];
  for (const key of ['strips', 'narrowCards', 'overlaps', 'smallText', 'cardOverflow', 'labelCanvasOverflowIssues',
    'labelRouteClearanceIssues', 'desktopReadabilityIssues', 'arrowheadCollisions', 'arrowheadMasks', 'frameTitleMasks', 'laneErrors', 'stageErrors', 'reversals']) {
    if (after[key] > (before[key] ?? 0)) worse.push(key);
  }
  if (after.startLag - before.startLag > 0.1) worse.push('startLag');
  if (after.maxLines > Math.max(4, before.maxLines)) worse.push('maxLines');
  if (after.minRatio !== null && after.minRatio < 2 && after.minRatio < before.minRatio) worse.push('minRatio');
  const font = after.minProjectedNodeTextPx;
  if (font != null && font < MIN_PROJECTED_NODE_TEXT_PX && font < (before.minProjectedNodeTextPx ?? Infinity)) {
    worse.push('minProjectedNodeTextPx');
  }
  const count = metrics => metrics.rawCrossings ?? metrics.properCrossings ?? metrics.crossings;
  const previous = count(before);
  if (count(after) > previous + Math.max(3, previous * 0.25)) worse.push('crossings');
  for (const [id, child] of Object.entries(before.nativeDiagrams ?? {})) {
    for (const defect of visualRegressions(child, after.nativeDiagrams?.[id])) worse.push(id + '/' + defect);
  }
  return worse;
}

function artifactHashes(output, input) {
  if (!fs.existsSync(output)) return { htmlSha256: null, svgSha256: null };
  const html = fs.readFileSync(output);
  let svg;
  if (input.type !== 'explainer') {
    try { svg = extractCanonicalSvg(html.toString('utf8')); }
    catch { /* The checker can reject an artifact without a canonical SVG. */ }
  }
  return {
    htmlSha256: sha256(html), svgSha256: svg ? sha256(svg) : null,
    visual: svg ? visualMetrics(svg, JSON.parse(fs.readFileSync(input.path, 'utf8'))) : null,
  };
}

async function replaySide(source, input, outputRoot, { browserCheck, evidenceRepoRoot = null }, index, signal) {
  const started = performance.now();
  const directory = path.join(outputRoot, `${index}-${source.kind}`);
  fs.mkdirSync(directory, { recursive: true });
  const output = path.join(directory, 'diagram.html');
  const cli = path.join(source.root, 'archify/bin/archify.mjs');
  const repoRootArgs = evidenceRepoRoot ? ['--repo-root', evidenceRepoRoot] : [];
  const result = {
    exitCode: null, htmlSha256: null, svgSha256: null, diagnosticCodes: [], metrics: {}, durationMs: 0,
  };
  try {
    signal?.throwIfAborted();
    if (browserCheck) {
      // Stage an isolated copy of non-explainer inputs so finalize's source-range
      // auto-repair cannot rewrite the caller's corpus or contaminate candidate.
      // Explainers resolve sibling local assets relative to the draft directory
      // and do not undergo in-place source-range rewrites.
      const stagedInput = input.type === 'explainer' ? input.path : path.join(directory, 'input.json');
      if (stagedInput !== input.path) fs.copyFileSync(input.path, stagedInput);
      const receiptPath = path.join(directory, 'finalize.json');
      const child = await runChild([cli, 'finalize', input.type, stagedInput, output, '--browser-check', '--json', '--receipt', receiptPath,
        '--out-dir', directory, '--no-update-notice', ...repoRootArgs], source.root, directory, index, signal);
      result.exitCode = child.status;
      const summary = parseVerdict(child.stdout, 'finalize --json', child.status);
      const receipt = fs.existsSync(receiptPath)
        ? parseVerdict(fs.readFileSync(receiptPath, 'utf8'), 'finalize receipt', child.status)
        : null;
      result.diagnosticCodes = diagnosticCodes([receipt, summary]);
      result.metrics = qualityMetrics(receipt?.stages?.check?.receipt ?? receipt?.stages?.deliver?.receipt?.checker);
      if (child.status === 0) {
        if (!receipt) throw new Error('finalize succeeded without a receipt');
        if (summary.gates?.['browser-check'] !== 'pass' || receipt.stages?.['browser-check']?.status !== 'pass') {
          throw new Error('finalize succeeded without a passing browser check');
        }
      } else {
        result.stage = summary.failedStage ?? receipt?.failedStage ?? summary.stage ?? 'finalize';
        if (summary.status === 'skipped') throw new Error(`finalize skipped a required check: ${result.diagnosticCodes.join(', ')}`);
        const runtimeError = result.diagnosticCodes.find(code => [
          'finalize/runtime', 'finalize/invalid-stage-receipt', 'finalize/stage-failure',
          'viewer/browser-check-runtime', 'viewer/chrome-startup-timeout', 'viewer/temp-cleanup-incomplete',
          'artifact/check-output-limit',
        ].includes(code));
        if (runtimeError) throw new Error(`finalize could not complete ${result.stage}: ${runtimeError}`);
      }
    } else {
      const rendered = await runChild([cli, 'render', input.type, input.path, output, ...repoRootArgs], source.root, directory, index, signal);
      result.exitCode = rendered.status;
      let renderReceipt = null;
      if (rendered.status !== 0) {
        renderReceipt = parseVerdict(rendered.stderr, 'render diagnostics', rendered.status);
      } else if (rendered.stderr.trim()) {
        // Structured warning receipts remain tracked, while plain-text stderr
        // warnings from a successful render must not abort checker verification.
        try { renderReceipt = parseVerdict(rendered.stderr, 'render diagnostics', rendered.status); }
        catch { renderReceipt = null; }
      }
      result.diagnosticCodes = diagnosticCodes(renderReceipt);
      if (rendered.status !== 0) {
        result.stage = 'render';
      } else if (!fs.existsSync(output)) {
        throw new Error('render succeeded without an HTML artifact');
      } else {
        const checker = path.join(source.root, 'archify/scripts/check-render-output.mjs');
        const checked = await runChild([checker, output, '--json'], source.root, directory, index, signal);
        result.exitCode = checked.status;
        const receipt = parseVerdict(checked.stdout.trim() || checked.stderr, 'check-render-output', checked.status);
        if (!Array.isArray(receipt.checks) || !receipt.checks.length) {
          throw new Error('check-render-output did not return any checks');
        }
        if (checked.status !== 0) {
          result.stage = 'check';
          if (!diagnosticCodes(receipt).length) throw new Error('check-render-output rejected the artifact without a diagnostic');
        }
        result.diagnosticCodes = diagnosticCodes([renderReceipt, receipt]);
        result.metrics = qualityMetrics(receipt);
      }
    }
    if (result.exitCode !== 0 && !result.diagnosticCodes.length) {
      throw new Error(`${result.stage} exited unsuccessfully without a diagnostic`);
    }
    Object.assign(result, artifactHashes(output, input));
    if (result.exitCode === 0 && !result.htmlSha256) throw new Error('successful replay has no HTML artifact');
    if (result.exitCode === 0 && input.type !== 'explainer' && !result.svgSha256) {
      throw new Error('successful render has no extractable canonical SVG');
    }
  } catch (error) {
    signal?.throwIfAborted();
    result.error = error.message;
  }
  result.durationMs = Number((performance.now() - started).toFixed(3));
  return result;
}

function compareResults(base, candidate) {
  if (base.error || candidate.error) return { status: 'error', changes: [] };
  const fields = base.exitCode === 0 && candidate.exitCode === 0
    ? ['exitCode', 'htmlSha256', 'svgSha256', 'diagnosticCodes', 'metrics']
    : base.exitCode !== 0 && candidate.exitCode !== 0
      ? ['exitCode', 'stage', 'diagnosticCodes', 'htmlSha256', 'svgSha256', 'metrics']
      : ['exitCode'];
  const changes = fields.filter(field => !isDeepStrictEqual(base[field], candidate[field]));
  const regressions = [];
  if (base.exitCode === 0) {
    if (candidate.exitCode !== 0) regressions.push('delivery');
    else regressions.push(...visualRegressions(base.visual, candidate.visual), ...visualRegressions(base.metrics, candidate.metrics));
  }
  if (regressions.length) changes.push(...regressions.map(key => 'visual/' + key));
  const status = changes.length ? 'changed'
    : base.exitCode === 0 && candidate.exitCode === 0 ? 'identical' : 'identical-rejection';
  return { status, changes };
}

function publicSource(source) {
  return { requested: source.requested, kind: source.kind, root: source.root, ...(source.commit ? { commit: source.commit } : {}) };
}

function checkReportPaths(options, corpus) {
  const outputs = [options.json, options.markdown].filter(Boolean).map(file => path.resolve(file));
  for (const target of outputs) fs.mkdirSync(path.dirname(target), { recursive: true });
  if (outputs.length === 2 && sameLocation(...outputs).status !== 'different') {
    throw new Error('JSON and Markdown reports need distinct paths');
  }
  for (const target of outputs.filter(file => fs.existsSync(file))) {
    for (const file of corpus.displayPaths.keys()) {
      if (sameEntry(target, file).status === 'match') throw new Error(`Report would overwrite corpus input: ${file}`);
    }
  }
}

function markdownText(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('|', '&#124;').replaceAll('`', '&#96;').replace(/[\r\n]/g, ' ');
}

export function renderMarkdown(report) {
  const { summary, base, candidate, results } = report;
  const lines = [
    '# Corpus replay comparison', '',
    `- Base: <code>${markdownText(base.requested)}</code>${base.commit ? ` (${base.commit})` : ''}`,
    `- Candidate: <code>${markdownText(candidate.requested)}</code>${candidate.commit ? ` (${candidate.commit})` : ''}`,
    `- Mode: \`${report.options.browserCheck ? 'finalize/browser-check' : 'render/check'}\``,
    `- Result: **${summary.identical} identical**, ${summary.identicalRejection} identical rejections, ${summary.changed} changed, ${summary.error} errors; ${summary.skipped} skipped of ${summary.discovered} discovered JSON files.`,
    `- Render + check duration: base ${summary.baseDurationMs} ms, candidate ${summary.candidateDurationMs} ms (${summary.durationDeltaMs >= 0 ? '+' : ''}${summary.durationDeltaMs} ms).`, '',
    '## Differences', '',
  ];
  const differences = results.filter(result => result.status === 'changed' || result.status === 'error');
  if (!differences.length) lines.push('No output, metric, exit-code or diagnostic differences.');
  else {
    lines.push('| Input | Type | Result | Changes | Base ms | Candidate ms | Delta ms |', '| --- | --- | --- | --- | ---: | ---: | ---: |');
    for (const result of differences) {
      const delta = Number((result.candidate.durationMs - result.base.durationMs).toFixed(3));
      const changes = result.changes.join(', ') || result.base.error || result.candidate.error;
      lines.push(`| <code>${markdownText(result.input)}</code> | ${result.diagramType} | ${result.status} | ${markdownText(changes)} | ${result.base.durationMs} | ${result.candidate.durationMs} | ${delta >= 0 ? '+' : ''}${delta} |`);
    }
  }
  lines.push('', '## Largest duration changes', '',
    '| Input | Base ms | Candidate ms | Delta ms |', '| --- | ---: | ---: | ---: |');
  const timings = results.map(result => ({ ...result, delta: result.candidate.durationMs - result.base.durationMs }))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || compareText(a.input, b.input)).slice(0, 5);
  for (const result of timings) lines.push(`| <code>${markdownText(result.input)}</code> | ${result.base.durationMs} | ${result.candidate.durationMs} | ${result.delta >= 0 ? '+' : ''}${result.delta.toFixed(3)} |`);
  lines.push('');
  return lines.join('\n');
}

export async function runReplay(options, { repoRoot = repositoryRoot, signal } = {}) {
  if (options.help) return { report: null, exitCode: 0 };
  let evidenceRepoRoot = null;
  if (options.evidenceRepoRoot) {
    const resolved = path.resolve(options.evidenceRepoRoot);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`--repo-root directory does not exist: ${options.evidenceRepoRoot}`);
    }
    evidenceRepoRoot = fs.realpathSync(resolved);
  }
  const corpus = discoverCorpus(options.corpus, { ...options, repoRoot });
  if (!corpus.inputs.length) throw new Error('No diagram inputs to replay');
  const temporaryRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'archify-replay-'));
  const sources = [];
  try {
    for (const [label, value] of [['base', options.base], ['candidate', options.candidate]]) {
      sources.push(resolveSource(value, temporaryRoot, label, repoRoot));
    }
    const outputRoot = path.join(temporaryRoot, 'outputs');
    const sideOptions = { browserCheck: options.browserCheck, evidenceRepoRoot };
    let evidence = null;
    if (evidenceRepoRoot) {
      try { evidence = [evidenceRepoRoot, git(['rev-parse', 'HEAD'], evidenceRepoRoot)]; }
      catch { /* Unversioned evidence must be rechecked. */ }
    }
    const cache = !options.browserCheck && (!evidenceRepoRoot || evidence)
      ? baselineCache(sources[0].root, evidence, options.cacheDirectory) : (_, run) => run();
    const results = await mapCases(corpus.inputs, async (input, index) => {
      signal?.throwIfAborted();
      const base = await cache(input, () => replaySide(sources[0], input, outputRoot, sideOptions, `${index}-base`, signal));
      signal?.throwIfAborted();
      const candidate = await replaySide(sources[1], input, outputRoot, sideOptions, `${index}-candidate`, signal);
      signal?.throwIfAborted();
      return {
        input: corpus.displayPaths.get(input.path),
        diagramType: input.type, ...compareResults(base, candidate), base, candidate,
      };
    }, options.browserCheck ? 2 : 6);
    const count = status => results.filter(result => result.status === status).length;
    const baseDurationMs = Number(results.reduce((total, result) => total + result.base.durationMs, 0).toFixed(3));
    const candidateDurationMs = Number(results.reduce((total, result) => total + result.candidate.durationMs, 0).toFixed(3));
    const summary = {
      discovered: corpus.discovered, compared: results.length, skipped: corpus.skipped.length,
      identical: count('identical'), identicalRejection: count('identical-rejection'),
      changed: count('changed'), error: count('error'), baseDurationMs, candidateDurationMs,
      durationDeltaMs: Number((candidateDurationMs - baseDurationMs).toFixed(3)),
    };
    const report = {
      schemaVersion: 1,
      base: publicSource(sources[0]), candidate: publicSource(sources[1]),
      options: { browserCheck: options.browserCheck, types: options.types, limit: options.limit, repoRoot: evidenceRepoRoot },
      summary, skipped: corpus.skipped.map(entry => ({ ...entry, path: corpus.displayPaths.get(entry.path) })), results,
    };
    checkReportPaths(options, corpus);
    if (options.json) fs.writeFileSync(options.json, `${JSON.stringify(report, null, 2)}\n`);
    if (options.markdown) fs.writeFileSync(options.markdown, renderMarkdown(report));
    const failed = summary.error || (options.allowDiffs
      ? results.some(row => row.changes.some(change => change.startsWith('visual/'))) : summary.changed);
    return { report, exitCode: failed ? 1 : 0 };
  } finally {
    let cleanupFailure;
    for (const source of sources) {
      try { source.cleanup(); }
      catch (error) { cleanupFailure ??= error; }
    }
    try {
      fs.rmSync(temporaryRoot, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) { cleanupFailure ??= error; }
    if (cleanupFailure) throw cleanupFailure;
  }
}

export async function main(args = process.argv.slice(2)) {
  const controller = new AbortController();
  let interruptedBy;
  const interrupt = signal => {
    interruptedBy ??= signal;
    controller.abort(new Error(`Interrupted by ${signal}`));
  };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    const options = parseArgs(args);
    if (options.help) { process.stdout.write(help); return 0; }
    const { report, exitCode } = await runReplay(options, { signal: controller.signal });
    const summary = report.summary;
    console.log(`Corpus replay: ${summary.identical} identical, ${summary.identicalRejection} identical rejections, ${summary.changed} changed, ${summary.error} errors, ${summary.skipped} skipped.`);
    console.log(`Delivered: ${report.results.filter(row => !row.candidate.error && row.candidate.exitCode === 0).length}/${summary.compared}, ${report.results.filter(row => row.base.cached).length} cached baselines (original durations).`);
    console.log(`Duration: base ${summary.baseDurationMs} ms, candidate ${summary.candidateDurationMs} ms (${summary.durationDeltaMs >= 0 ? '+' : ''}${summary.durationDeltaMs} ms).`);
    const regressed = report.results.filter(row => row.changes.some(c => c.startsWith('visual/')));
    if (regressed.length) console.error(`Readability regressions in ${regressed.length} diagrams.`);
    return exitCode;
  } catch (error) {
    console.error(`replay-corpus: ${error.message}`);
    if (error === controller.signal.reason) return interruptedBy === 'SIGINT' ? 130 : 143;
    return 1;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

if (process.argv[1] && sameEntry(fileURLToPath(import.meta.url), process.argv[1]).status === 'match') {
  process.exitCode = await main();
}
