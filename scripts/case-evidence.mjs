import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameEntry } from '../archify/renderers/shared/path-semantics.mjs';
import { commentOnlyWarning, verifyRepositoryEvidence } from '../archify/renderers/shared/repository-evidence.mjs';
import { repositorySourceHref, repositoryTreeHref } from '../archify/renderers/shared/repository-location.mjs';
import { claimText } from '../archify/renderers/shared/element-details.mjs';
import { validateSchema } from '../archify/renderers/shared/validator.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cases = path.join(root, 'docs/cases');

function snapshot(bytes, evidence, warnings) {
  return { schemaVersion: 1, policyVersion: 1, inputSha256: createHash('sha256').update(bytes).digest('hex'), evidence, warnings };
}

export function verifyCase(bytes, repoRoot, { gitEnv } = {}) {
  const warnings = [];
  const evidence = verifyRepositoryEvidence('architecture', JSON.parse(bytes), repoRoot, { warnings, ...(gitEnv ? { gitEnv } : {}) });
  // The verifier uses a null-prototype node map. Compare its serialized contract.
  return snapshot(bytes, JSON.parse(JSON.stringify(evidence)), warnings);
}

// Policy v1 publishes single-revision GitHub cases. Reconstruct every public
// link and binding offline. Only admission can establish Git object contents.
export function validateCase(bytes, submitted) {
  const diagram = JSON.parse(bytes);
  validateSchema('architecture', diagram);
  const { url, revision } = diagram.meta.repository;
  assert.match(url, /^https:\/\/github\.com\/[\w-]+\/[\w-][\w.-]*$/);
  assert.match(revision, /^[a-f0-9]{40}$/);
  assert.deepEqual(diagram.meta.repository, { url, revision });
  const repository = { url, revision, shortRevision: revision.slice(0, 7),
    label: url.slice('https://github.com/'.length), href: repositoryTreeHref('github', url, revision) };
  const warnings = [];
  assert(Array.isArray(submitted.warnings));
  const nodes = new Map();
  const claims = [];
  let referenceCount = 0;
  for (const [collection, field] of [['components', 'sources'], ['connections', 'citations']]) {
    for (const [index, node] of (diagram[collection] ?? []).entries()) {
      if (!node[field]?.length) continue;
      const sources = node[field].map(({ path, line, end_line: endLine, label }, sourceIndex) => {
        const segments = path.split('/');
        assert(segments[0] !== '.git' && !/[\\:\x00-\x1f]/.test(path)
          && segments.every(part => part && part !== '.' && part !== '..'), 'Invalid source path');
        assert(!endLine || endLine >= line, 'Invalid line range');
        const source = { path, ...(line && { line }), ...(endLine && { endLine }), ...(label && { label }) };
        const at = `/${collection}/${index}/${field}/${sourceIndex}`;
        if (line && submitted.warnings[warnings.length]?.subject?.path === at) {
          const subject = field === 'sources' ? { nodeId: node.id, componentId: node.id }
            : { index, ...(node.id && { edgeId: node.id }) };
          warnings.push(commentOnlyWarning(at, { diagramType: 'architecture', collection, ...subject }, source, revision));
        }
        return { ...source, href: repositorySourceHref('github', url, revision, source) };
      });
      referenceCount += sources.length;
      if (field === 'sources') {
        assert(!nodes.has(node.id), 'Duplicate component ID');
        nodes.set(node.id, sources);
      }
      if (node.detail || field === 'citations') claims.push({
        path: `/${collection}/${index}`, text: claimText(node), sources,
        ...(field === 'citations' && { edgeKey: String(index) }),
      });
    }
  }
  assert(nodes.size, 'Missing component sources');
  assert(!diagram.components.some(node => typeof node.brand === 'object'), 'Site cases require offline brand presets');
  const evidence = { schemaVersion: 1, verified: true, repository, referenceCount, nodes: Object.fromEntries(nodes), ...(claims.length && { claims }) };
  assert.deepEqual(submitted, snapshot(bytes, evidence, warnings));
  return diagram;
}

function admit(bytes, submitted) {
  const { url, revision } = submitted.evidence.repository;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-admission-'));
  const gitEnv = { ...process.env, GIT_ALLOW_PROTOCOL: 'https', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull };
  const git = (args, input) => execFileSync('git', args, {
    cwd: dir, input, encoding: 'utf8', timeout: 120000, env: gitEnv,
  });
  try {
    git(['init', '-q']);
    git(['remote', 'add', 'origin', url]);
    // Retry transport failures only. Never retry or downgrade a failed comparison.
    function fetchObjects(ids) {
      const args = ['fetch', '--quiet', '--no-tags', '--depth=1', '--no-recurse-submodules',
        '--filter=blob:none', '--stdin', 'origin'];
      try {
        git(args, ids);
      } catch {
        git(args, ids);
      }
    }
    fetchObjects(revision + '\n');
    const { nodes, claims = [] } = submitted.evidence;
    const paths = new Set([...Object.values(nodes).flat(), ...claims.flatMap(c => c.sources)].map(s => s.path));
    const ids = git(['rev-parse', ...Array.from(paths, file => revision + ':' + file)]);
    fetchObjects(ids);
    assert.deepEqual(verifyCase(bytes, dir, { gitEnv }), submitted);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function run(args) {
  let casesDir = cases;
  let customCasesDir = false;
  let rest = args;
  const mode = rest[0];
  if (mode === '--admit' && rest[1] === '--cases-dir' && rest[2]) {
    casesDir = path.resolve(rest[2]);
    customCasesDir = true;
    rest = [mode, ...rest.slice(3)];
  }
  const [, slug, option, repoRoot] = rest;
  const refresh = mode === '--refresh' && option === '--repo-root' && repoRoot && rest.length === 4;
  const all = mode === '--check' && rest.length === 1;
  assert(refresh || all || (mode === '--admit' && slug), 'Use --check, --refresh SLUG --repo-root PATH or --admit [--cases-dir DIR] SLUG ...');
  if (!customCasesDir) {
    for (const dir of [path.join(root, 'docs'), cases]) assert(fs.lstatSync(dir).isDirectory(), dir);
  } else {
    assert(fs.lstatSync(casesDir).isDirectory(), casesDir);
  }
  const slugs = all ? fs.readdirSync(casesDir).flatMap(file => file.match(/^(.*)\.architecture(?:\.evidence)?\.json$/)?.slice(1) ?? [])
    : refresh ? [slug] : rest.slice(1);
  for (const name of new Set(slugs)) {
    assert.match(name, /^[a-z0-9-]+$/);
    const prefix = path.join(casesDir, name + '.architecture');
    const file = prefix + '.evidence.json';
    const input = prefix + '.json';
    assert(fs.lstatSync(input).isFile(), input);
    const existing = fs.lstatSync(file, { throwIfNoEntry: false });
    assert(existing?.isFile() && existing.nlink === 1 || refresh && !existing, file);
    const bytes = fs.readFileSync(input);
    const submitted = refresh ? verifyCase(bytes, repoRoot) : JSON.parse(fs.readFileSync(file));
    validateCase(bytes, submitted);
    if (refresh) fs.writeFileSync(file, JSON.stringify(submitted) + '\n');
    if (mode === '--admit') admit(bytes, submitted);
    console.log(mode, name);
  }
}

if (process.argv[1] && sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') run(process.argv.slice(2));
