import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginPath = path.join(repoRoot, '.claude-plugin', 'plugin.json');
const marketplacePath = path.join(repoRoot, '.claude-plugin', 'marketplace.json');
const packageJsonPath = path.join(repoRoot, 'archify', 'package.json');

const CANONICAL_SITE = 'https://archify.si';
const CANONICAL_REPO = 'https://github.com/tt-a1i/archify';
const CANONICAL_AUTHOR_URL = 'https://github.com/tt-a1i';

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return { raw, data: JSON.parse(raw) };
}

function resolveContainedRelativeDir(relPath, label) {
  assert.equal(typeof relPath, 'string', `${label} must be a string`);
  assert.match(relPath, /^\.\/[^/]+$/, `${label} must be a clean top-level relative path: ${relPath}`);
  assert.ok(!relPath.includes('..'), `${label} must not traverse parent directories: ${relPath}`);
  const resolved = path.resolve(repoRoot, relPath);
  const relative = path.relative(repoRoot, resolved);
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative), `${label} escapes repo root: ${relPath}`);
  assert.ok(fs.statSync(resolved).isDirectory(), `${label} must exist as a directory: ${relPath}`);
  return resolved;
}

test('Claude Code plugin manifest is valid, canonical, and tracks archify/package.json', () => {
  const { raw, data: plugin } = readJson(pluginPath);
  const { data: pkg } = readJson(packageJsonPath);

  assert.equal(typeof plugin, 'object');
  assert.ok(plugin !== null && !Array.isArray(plugin));
  assert.equal(plugin.$schema, 'https://json.schemastore.org/claude-code-plugin-manifest.json');
  assert.equal(plugin.name, 'archify');
  assert.equal(plugin.version, pkg.version);
  assert.equal(plugin.license, pkg.license);
  assert.equal(plugin.license, 'Apache-2.0');
  assert.equal(typeof plugin.description, 'string');
  assert.ok(plugin.description.trim().length >= 40, 'plugin description should be meaningful');
  assert.deepEqual(plugin.author, { name: 'tt-a1i', url: CANONICAL_AUTHOR_URL });
  assert.equal(plugin.homepage, CANONICAL_SITE);
  assert.equal(plugin.repository, CANONICAL_REPO);
  assert.ok(Array.isArray(plugin.keywords) && plugin.keywords.length > 0);
  assert.equal(new Set(plugin.keywords).size, plugin.keywords.length, 'plugin keywords must be unique');
  assert.doesNotMatch(raw, /tt-a1i\.github\.io/i);
});

test('Claude Code plugin manifest exposes valid archify and archify-pr skill directories', () => {
  const { data: plugin } = readJson(pluginPath);
  assert.ok(Array.isArray(plugin.skills), 'plugin.skills must be an array');
  assert.deepEqual(plugin.skills, ['./archify', './archify-pr']);
  assert.equal(new Set(plugin.skills).size, plugin.skills.length, 'plugin skills must be unique');

  for (const relSkillPath of plugin.skills) {
    const skillDir = resolveContainedRelativeDir(relSkillPath, `plugin skill ${relSkillPath}`);
    const skillMdPath = path.join(skillDir, 'SKILL.md');
    assert.ok(fs.statSync(skillMdPath).isFile(), `missing SKILL.md in ${relSkillPath}`);
    const source = fs.readFileSync(skillMdPath, 'utf8');
    const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    assert.ok(frontmatter, `missing YAML frontmatter in ${relSkillPath}/SKILL.md`);
    const metadata = parse(frontmatter[1]);
    assert.equal(metadata.name, path.basename(relSkillPath));
    assert.equal(metadata.license, 'Apache-2.0');
  }
});

test('Claude Code marketplace manifest is valid, canonical, and consistent with plugin.json', () => {
  const { raw, data: marketplace } = readJson(marketplacePath);
  const { data: plugin } = readJson(pluginPath);
  const { data: pkg } = readJson(packageJsonPath);

  assert.equal(typeof marketplace, 'object');
  assert.ok(marketplace !== null && !Array.isArray(marketplace));
  assert.equal(marketplace.$schema, 'https://json.schemastore.org/claude-code-marketplace.json');
  assert.equal(marketplace.name, 'archify');
  assert.deepEqual(marketplace.owner, { name: 'tt-a1i', url: CANONICAL_AUTHOR_URL });
  assert.equal(typeof marketplace.metadata?.description, 'string');
  assert.ok(marketplace.metadata.description.trim().length >= 20);
  assert.ok(Array.isArray(marketplace.plugins) && marketplace.plugins.length === 1);
  assert.doesNotMatch(raw, /tt-a1i\.github\.io/i);

  const names = marketplace.plugins.map(entry => entry.name);
  assert.equal(new Set(names).size, names.length, 'marketplace plugin names must be unique');

  const [entry] = marketplace.plugins;
  assert.equal(entry.name, plugin.name);
  assert.equal(entry.source, './');
  assert.equal(entry.description, plugin.description);
  assert.equal(entry.homepage, CANONICAL_SITE);
  assert.equal(entry.repository, CANONICAL_REPO);
  assert.equal(entry.license, 'Apache-2.0');
  assert.equal(typeof entry.category, 'string');
  assert.ok(entry.category.trim().length > 0);
  assert.deepEqual(entry.keywords, plugin.keywords);
  if (Object.hasOwn(entry, 'version')) {
    assert.equal(entry.version, pkg.version);
  }
});
