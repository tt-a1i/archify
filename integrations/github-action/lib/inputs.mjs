import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { BAKE_PRESETS, BAKE_THEMES } from '../../../archify/renderers/shared/svg-bake.mjs';
import { validatePortablePath } from '../../../archify/renderers/shared/portable-path.mjs';

// Only errors with action-authored messages may cross the runner's log boundary.
export class ActionError extends Error {}

export function relativePath(name, value) {
  try {
    const file = validatePortablePath(value.replace(/^\.\//, ''), { profile: 'output' });
    if (!/\p{Cf}/u.test(file) && !file.split('/').some(part => part.toLowerCase() === '.git')) return file;
  } catch { /* Do not echo an untrusted path. */ }
  throw new ActionError(`Invalid ${name}. Use a workspace-relative path without traversal or .git segments.`);
}

// Also check intermediate components, including dangling links. Git snapshots
// use literal tree names instead and never follow the working tree.
export function workspacePath(root, relative) {
  let target = root;
  for (const part of relative.split('/')) {
    target = path.join(target, part);
    if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new ActionError('Symbolic links are not allowed in input or artifact paths.');
    }
  }
  return target;
}

export function readEvent(file) {
  if (!file) return {};
  try {
    const stat = fs.lstatSync(file);
    if (stat.isFile() && stat.size <= 25 * 1024 * 1024) {
      const event = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (event && typeof event === 'object' && !Array.isArray(event)) return event;
    }
  } catch { /* Never print event contents or the parser's input excerpt. */ }
  throw new ActionError('Invalid GITHUB_EVENT_PATH. Expected a readable GitHub event JSON file.');
}

function previewUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !/[?#(),\s\\]/.test(value)) {
      return url.href.replace(/\/$/, '');
    }
  } catch { /* Report only the option name. */ }
  throw new ActionError('Invalid preview-base-url. Use an HTTPS directory URL without credentials, query or fragment.');
}

export function inputs(argv, env) {
  const names = ['mode', 'base-diagram', 'head-diagram', 'diagram-path', 'base-ref', 'head-ref',
    'analysis-path', 'language', 'theme', 'preset', 'artifact-dir', 'preview-base-url', 'comment-id',
    'comment-pr', 'publish-pr-artifacts', 'fail-on-drift'];
  let args;
  try {
    const options = Object.fromEntries(names.map(name => [name, { type: 'string' }]));
    ({ values: args } = parseArgs({ args: argv, options: { ...options, 'dry-run': { type: 'boolean' } } }));
  } catch {
    throw new ActionError('Invalid arguments. Use --dry-run and --<input> <value>. Supply tokens only via the environment.');
  }
  const get = (name, fallback = '') => args[name] ?? (env[`INPUT_${name.toUpperCase().replaceAll('-', '_')}`] || fallback);
  const choice = (name, values, fallback = values[0]) => {
    const value = get(name, fallback);
    if (!values.includes(value)) throw new ActionError(`Invalid ${name}. Choose ${values.join(', ')}.`);
    return value;
  };
  const diagram = name => get(name) ? relativePath(name, get(name)) : '';
  const mode = choice('mode', ['auto', 'compare', 'code-analysis']);
  const language = choice('language', ['ts', 'py', 'java', 'kotlin']);
  const base = diagram('base-diagram'), head = diagram('head-diagram'), tracked = diagram('diagram-path');
  const scope = get('analysis-path', mode === 'code-analysis' ? '.' : '').replace(/(.)\/$/, '$1');
  const commentId = get('comment-id', 'architecture');
  if (!/^[\w.-]{1,64}$/.test(commentId) || commentId.includes('--')) throw new ActionError('Invalid comment-id.');
  if (Boolean(base) !== Boolean(head) || (base && (tracked || mode === 'code-analysis'))) {
    throw new ActionError('Use base-diagram and head-diagram together in compare or auto mode, separately from diagram-path.');
  }
  if (mode === 'compare' && scope) throw new ActionError('Use auto mode to combine compare with analysis-path.');
  if (mode === 'code-analysis' && tracked && language !== 'ts') {
    throw new ActionError('Diagram-based component drift requires language ts.');
  }
  for (const ref of [get('base-ref'), get('head-ref')]) {
    if (ref && (!/^[A-Za-z0-9_][\w./-]*(?:[~^]\d*)*$/.test(ref) || ref.includes('..') || ref.includes('//'))) {
      throw new ActionError('Invalid Git ref. Use a commit ID, local ref name or HEAD ancestry.');
    }
  }
  return {
    root: fs.realpathSync(env.GITHUB_WORKSPACE || process.cwd()),
    pullRequest: env.GITHUB_EVENT_NAME === 'pull_request',
    mode, base, head, tracked, baseRef: get('base-ref'), headRef: get('head-ref'),
    scope: scope && scope !== '.' ? relativePath('analysis-path', scope) : scope,
    language,
    preset: choice('preset', BAKE_PRESETS, 'classic'), theme: choice('theme', ['both', ...BAKE_THEMES]),
    artifactDir: relativePath('artifact-dir', get('artifact-dir', '.archify-action').replace(/\/$/, '')),
    preview: previewUrl(get('preview-base-url')), commentId, marker: `<!-- archify-action-report:${commentId} -->`,
    comment: choice('comment-pr', ['true', 'false']) === 'true' && !args['dry-run'],
    publishPrArtifacts: choice('publish-pr-artifacts', ['auto', 'true', 'false']),
    dryRun: Boolean(args['dry-run']),
    strict: choice('fail-on-drift', ['false', 'true']) === 'true',
  };
}
