import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listFiles, snapshotTree, classifyRole, lineCount } from '../shared/files.mjs';
import { matcher } from '../shared/glob.mjs';
import { describeRepository } from '../shared/git.mjs';
import { fail } from '../shared/diagnostics.mjs';

// PHP adapter: tokenizes captured sources with the installed PHP's token_get_all
// (extract.php); Archify ships no PHP grammar.
export const id = 'php';
export const REVISION = 3;
const DEFAULT_INCLUDE = JSON.parse(fs.readFileSync(new URL('../../config/defaults.json', import.meta.url), 'utf8')).include;
const PHP_INCLUDE = ['**/*.php'];
const isPhp = file => file.endsWith('.php');

// Keep the shared defaults (and the config digest of existing receipts) stable, as C/C++ does:
// PHP sources are added only while the config keeps the default include.
const isDefaultInclude = include => include?.length === DEFAULT_INCLUDE.length && DEFAULT_INCLUDE.every((glob, index) => glob === include[index]);
const phpInclude = include => isDefaultInclude(include) ? PHP_INCLUDE : include;
// The shared source inventory used for adapter selection and coverage counts.
export const inventoryConfig = config => isDefaultInclude(config.include) ? { ...config, include: [...DEFAULT_INCLUDE, ...PHP_INCLUDE] } : config;

export const detect = (root, config, files = listFiles(root, inventoryConfig(config))) => files.some(isPhp);
export const countSources = (root, config, files = listFiles(root, inventoryConfig(config))) => files.filter(isPhp).length;
const script = fileURLToPath(new URL('./extract.php', import.meta.url));

export function extract(root, config, { onCapture } = {}) {
  const php = config.php || {};
  const constantFiles = php.constantFiles ?? [];
  if (typeof php !== 'object' || Array.isArray(php) || Object.keys(php).some(key => key !== 'constantFiles')
    || !Array.isArray(constantFiles) || !constantFiles.every(file => typeof file === 'string' && file && !file.includes('..'))) {
    fail('extract/php-config-invalid', 'PHP scope accepts php.constantFiles only: repository-relative files whose const/define declarations resolve include paths.', {
      subject: { option: 'config.php' }, supportedFixes: ['set php.constantFiles to an array of relative paths, or remove the php setting'],
    });
  }
  const include = matcher(phpInclude(config.include)), exclude = matcher(config.exclude || []);
  const selected = file => isPhp(file) && include(file) && !exclude(file)
    && !file.split('/').slice(0, -1).some((_, i, parts) => exclude(`${parts.slice(0, i + 1).join('/')}/`));
  const tree = snapshotTree(root, file => selected(file) || constantFiles.includes(file));
  const missing = constantFiles.filter(file => !tree.contents.has(file));
  if (missing.length) fail('extract/php-constant-file-missing', 'A configured php.constantFiles entry is not a file in the analyzed root.', {
    subject: { option: 'config.php.constantFiles' }, evidence: { missing }, supportedFixes: ['correct the relative path or remove the entry'],
  });
  const sources = {}, constants = {};
  for (const [file, bytes] of tree.contents) (selected(file) ? sources : constants)[file] = bytes.toString('utf8');
  const command = process.env.ARCHIFY_PHP || 'php';
  // Run from the helper's own directory so nothing in the analyzed repository's working tree is resolved.
  const result = spawnSync(command, ['-d', 'memory_limit=1024M', script], {
    cwd: path.dirname(script), input: JSON.stringify({ files: sources, constantFiles: constants }), encoding: 'utf8', timeout: 180000, maxBuffer: 512 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) fail(result.error?.code === 'ENOENT' ? 'extract/php-unavailable' : 'extract/php-failed', 'The PHP tokenizer helper could not run. PHP 8.0+ with the tokenizer extension is required.', {
    subject: { command }, evidence: { code: result.error?.code ?? null, exit: result.status, stderr: result.stderr?.trim().split('\n').slice(-8) },
    supportedFixes: ['install PHP 8.0+ and put php on PATH', 'set ARCHIFY_PHP to an installed php executable'],
  });
  let output;
  try { output = JSON.parse(result.stdout); } catch { fail('extract/php-output-invalid', 'The PHP helper returned invalid JSON.', { supportedFixes: ['report this analyzer failure'] }); }
  const parsed = new Set(Object.keys(sources));
  const constantErrors = output.parse_errors.filter(e => !parsed.has(e.path));
  if (constantErrors.length) fail('extract/php-constant-file-invalid', 'A configured php.constantFiles entry does not parse with the installed PHP, so its constants cannot resolve include paths.', {
    subject: { option: 'config.php.constantFiles' }, evidence: { errors: constantErrors }, supportedFixes: ['fix the file or remove the entry'],
  });
  onCapture?.({ coverage: 'source-only', model: 'php-tokenizer-v1', options: { php: output.version, constantFiles },
    reads: Object.entries(constants).map(([file, text]) => [`${root}/${file}`, text]) });
  return {
    schema_version: 1,
    repository: { ...describeRepository(root), language: id, adapter: `php-tokenizer@${output.version}`, adapterRevision: REVISION },
    files: [...parsed].sort().map(file => ({ path: file, sourceText: sources[file], loc: lineCount(sources[file]), role: classifyRole(file, config.roles) })),
    packageMarkers: [], imports: output.imports, symbols: [], functions: output.functions, calls: [], unresolved: output.unresolved,
    ...(output.parse_errors.length ? { parse_errors: output.parse_errors.filter(e => parsed.has(e.path)) } : {}),
  };
}
