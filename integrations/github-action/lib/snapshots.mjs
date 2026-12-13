import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { matcher } from '../../../archify/modules/code-analysis/core/index.mjs';
import { sameEntry } from '../../../archify/renderers/shared/path-semantics.mjs';
import { ActionError, relativePath, workspacePath } from './inputs.mjs';

const sha = /^[a-f0-9]{40}$/;
const maxDiagramBytes = 16 * 1024 * 1024;

// Pass neither workflow credentials nor preloads, Git overrides or writable
// GitHub command files to Git, the CLI, or any renderer it starts.
export function childOptions(cwd) {
  const env = { ARCHIFY_UPDATE_CHECK_DISABLED: '1', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0' };
  for (const key of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'LANG']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return { cwd, env, encoding: 'utf8', stdio: 'pipe', timeout: 120_000, maxBuffer: maxDiagramBytes, windowsHide: true };
}

function git(root, ...args) {
  try {
    const bytes = execFileSync('git', ['--no-replace-objects', '--literal-pathspecs', ...args],
      { ...childOptions(root), encoding: 'buffer' });
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new ActionError(`Git ${args[0]} failed. Check the refs and paths, and use actions/checkout with fetch-depth: 0.`);
  }
}

function revisions({ root, baseRef, headRef, pullRequest }, event) {
  if (sameEntry(git(root, 'rev-parse', '--show-toplevel').trimEnd(), root).status !== 'match') {
    throw new ActionError('GITHUB_WORKSPACE must be the repository root.');
  }
  function resolve(ref, eventSha, fallback) {
    if (!ref && eventSha != null && (typeof eventSha !== 'string' || !sha.test(eventSha))) {
      throw new ActionError('Invalid commit SHA in GitHub event.');
    }
    const value = ref || eventSha || fallback;
    const id = git(root, 'rev-parse', '--verify', '--end-of-options', `${value}^{commit}`).trim();
    if (!sha.test(id)) throw new ActionError('Expected a full commit ID.');
    return id;
  }
  const pr = event.pull_request;
  if ((pullRequest || pr) && ((!headRef && !pr?.head?.sha) || (!baseRef && !pr?.base?.sha))) {
    throw new ActionError('Missing base or head commit SHA in pull request event. Supply base-ref and head-ref.');
  }
  const head = resolve(headRef, pr?.head?.sha ?? event.after, 'HEAD');
  let base = resolve(baseRef, pr?.base?.sha ?? event.before, `${head}^`);
  if (!baseRef && pr?.base?.sha) base = git(root, 'merge-base', base, head).trim();
  return { base, head };
}

function changedFiles(root, { base, head }) {
  const fields = git(root, 'diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z',
    '-M50%', '-l1000', base, head, '--').split('\0');
  const files = [];
  for (let i = 0; fields[i];) {
    const status = fields[i++][0];
    const from = fields[i++], to = status === 'R' ? fields[i++] : from;
    files.push({ basePath: status === 'A' ? '' : from, headPath: status === 'D' ? '' : to });
  }
  return files;
}

function treeMode(root, commit, name) {
  return git(root, 'ls-tree', '-z', '--full-tree', commit, '--', name).split(' ', 1)[0];
}

function snapshot(root, name, commit, target) {
  let bytes;
  if (commit) {
    const mode = treeMode(root, commit, name);
    if (!mode) return null;
    if (!/^100(644|755)$/.test(mode)) throw new ActionError('A tracked diagram must be a regular Git blob.');
    bytes = git(root, 'show', '--no-textconv', `${commit}:${name}`);
  } else {
    const file = workspacePath(root, name);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > maxDiagramBytes) throw new ActionError('Expected a local diagram file of at most 16 MiB.');
    bytes = fs.readFileSync(file);
  }
  // Object-valued brands request a network capture, even during validation.
  // Only bundled marks are allowed when processing untrusted PR snapshots.
  let diagram;
  try { diagram = JSON.parse(bytes); } catch { /* CLI owns JSON diagnostics. */ }
  if (Array.isArray(diagram?.components) && diagram.components.some(node => node?.brand && typeof node.brand === 'object')) {
    throw new ActionError('Remote brand capture is disabled. Choose a bundled brand ID.');
  }
  fs.writeFileSync(target, bytes, { flag: 'wx' });
  return target;
}

const defaults = JSON.parse(fs.readFileSync(new URL('../../../archify/modules/code-analysis/config/defaults.json', import.meta.url)));

function analysisScope({ root, scope, language }, pins, temp) {
  if (language === 'ts' && scope !== '.') {
    const parts = scope.split('/');
    const configs = parts.flatMap((_, i) => ['tsconfig.json', 'jsconfig.json']
      .map(name => [...parts.slice(0, i), name].join('/')));
    // A scoped Git tree drops ancestor configs. Keep their original layout
    // on both pins and restrict source selection inside the analyzer instead.
    if (Object.values(pins).some(pin => git(root, 'ls-tree', '-z', pin, '--', ...configs))) {
      const prefix = scope.replace(/[*?{}]/g, '\\$&');
      const scoped = patterns => patterns.map(pattern => `${prefix}/${pattern}`);
      const file = path.join(temp, 'scope.json');
      fs.writeFileSync(file, JSON.stringify({ include: scoped(defaults.include), exclude: scoped(defaults.exclude) }));
      return ['--scope', '.', '--config', file];
    }
  }
  return ['--scope', scope];
}

async function changedSourceCount({ root, scope, language }, files, pins) {
  if (!scope) return 0;
  if (scope !== '.' && !Object.values(pins).some(pin => treeMode(root, pin, scope) === '040000')) {
    throw new ActionError('analysis-path must be a directory in at least one selected commit.');
  }
  // Use the same include/exclude globs and language detector as prepare.
  // Only the allowlisted bundled adapters can be selected by the workflow.
  const { detect } = await import(`../../../archify/modules/code-analysis/extract/${language}/index.mjs`);
  const include = matcher(defaults.include), exclude = matcher(defaults.exclude);
  const selected = name => {
    const file = scope === '.' ? name : name.startsWith(`${scope}/`) ? name.slice(scope.length + 1) : '';
    return include(file) && !exclude(file) && detect(root, defaults, [file]);
  };
  return files.filter(file => selected(file.basePath) || selected(file.headPath)).length;
}

export async function prepareInputs(config, event, temp) {
  const { root, mode, base, head, tracked, scope, language } = config;
  const discover = !base && !tracked && mode !== 'code-analysis';
  const pins = !base || scope ? revisions(config, event) : null;
  const files = discover || scope ? changedFiles(root, pins) : [];
  const discovered = name => name.endsWith('.architecture.json') ? name : '';
  const pairs = discover ? files
    .map(({ basePath, headPath }) => ({ basePath: discovered(basePath), headPath: discovered(headPath) }))
    .filter(pair => pair.basePath || pair.headPath)
    : [{ basePath: base || tracked, headPath: head || tracked }];
  if (pairs.length > 10) throw new ActionError('More than ten diagrams changed. Select a diagram-path explicitly.');
  if (!pairs.length && mode === 'compare') throw new ActionError('No diagrams found. Provide diagram-path or two explicit files.');

  const diagrams = [];
  let ir;
  if (mode !== 'code-analysis') {
    for (const pair of pairs) {
      const index = diagrams.length;
      const freeze = (side, file) => file && snapshot(root, relativePath('diagram', file),
        base ? null : pins[side], path.join(temp, `${side}-${index}.json`));
      const before = freeze('base', pair.basePath), after = freeze('head', pair.headPath);
      if (!before && !after) throw new ActionError('diagram-path is missing from both commits.');
      diagrams.push({ basePath: before ? pair.basePath : null, headPath: after ? pair.headPath : null, before, after });
      if (tracked || base) ir = after;
    }
  }

  const changedSources = await changedSourceCount(config, files, pins);
  if (mode === 'code-analysis' && tracked) {
    ir = snapshot(root, tracked, pins.head, path.join(temp, 'analysis.json'));
    if (!ir) throw new ActionError('diagram-path is missing from the analysis head.');
  }
  const scopeArgs = changedSources ? analysisScope(config, pins, temp) : null;
  return { pins, diagrams, changedSources, scopeArgs, ir: language === 'ts' ? ir : null };
}
