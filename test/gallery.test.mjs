import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { SCENARIO_RECIPES } from '../archify/recipes/scenarios.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const repoRoot = path.resolve(skillRoot, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-gallery-'));
const generatedRoot = path.join(tmp, 'docs');

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function normalize(text) {
  return text.replace(/\r\n?/g, '\n');
}

function attr(node, name) {
  return node?.attrs?.find((entry) => entry.name === name)?.value;
}

function findElements(root, predicate, found = []) {
  if (!root || typeof root !== 'object') return found;
  if (root.tagName && predicate(root)) found.push(root);
  for (const child of root.childNodes || []) findElements(child, predicate, found);
  return found;
}

function mainSvgAnimation(html, id) {
  const document = parse(html);
  const containers = findElements(document, (node) =>
    (attr(node, 'class') || '').split(/\s+/).includes('diagram-container'));
  const svgs = containers.flatMap((container) => findElements(container, (node) => node.tagName === 'svg'));
  assert.equal(svgs.length, 1, `${id}: expected exactly one main diagram SVG inside .diagram-container`);
  return attr(svgs[0], 'data-animation') || null;
}

test('generated proof gallery matches its sources, receipts, and checked-in artifacts', () => {
  const output = execFileSync(process.execPath, [
    path.join(repoRoot, 'scripts', 'build-gallery.mjs'),
    generatedRoot,
  ], { encoding: 'utf8' });
  assert.match(output, /gallery 16 artifacts \/ 144 checks/);

  const manifestPath = path.join(generatedRoot, 'gallery', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.archifyVersion, JSON.parse(fs.readFileSync(path.join(skillRoot, 'package.json'))).version);
  assert.equal(manifest.entryCount, 16);
  assert.equal(manifest.checkCount, 144);
  assert.deepEqual(new Set(manifest.entries.map((entry) => entry.type)), new Set([
    'architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd',
    'class', 'tree', 'timeline', 'waterfall',
  ]));
  assert.deepEqual(
    Object.fromEntries(['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'class', 'tree', 'timeline', 'waterfall'].map((type) => [
      type,
      manifest.entries.filter((entry) => entry.type === type).length,
    ])),
    { architecture: 2, workflow: 3, sequence: 2, dataflow: 2, lifecycle: 2, erd: 1, class: 1, tree: 1, timeline: 1, waterfall: 1 },
  );
  assert.deepEqual(
    new Set(manifest.entries.map((entry) => entry.id)),
    new Set(SCENARIO_RECIPES.map((recipe) => recipe.proof)),
  );

  const workflow = manifest.entries.find((entry) => entry.id === 'agent-tool-call');
  assert.equal(workflow.focus, 'planner');
  assert.ok(manifest.entries.every((entry) => !('view' in entry)));

  const deployment = manifest.entries.find((entry) => entry.id === 'deployment-ownership');
  assert.equal(deployment.engineeringProfile, 'deployment-ownership');
  assert.ok(manifest.entries.filter((entry) => entry.id !== 'deployment-ownership')
    .every((entry) => entry.engineeringProfile === null));

  for (const entry of manifest.entries) {
    const artifact = path.join(generatedRoot, entry.artifact.replace(/^gallery\//, 'gallery/'));
    const source = path.join(generatedRoot, entry.input.replace(/^gallery\//, 'gallery/'));
    assert.ok(fs.existsSync(artifact), `${entry.id}: artifact missing`);
    assert.ok(fs.existsSync(source), `${entry.id}: source missing`);
    const actualAnimation = mainSvgAnimation(fs.readFileSync(artifact, 'utf8'), entry.id);
    assert.ok(actualAnimation, `${entry.id}: proof must declare its Viewer motion capability`);
    assert.equal(entry.animation, actualAnimation, `${entry.id}: receipt must describe actual proof motion`);
    const recipes = SCENARIO_RECIPES.filter(candidate => candidate.proof === entry.id);
    assert.ok(recipes.length > 0, `${entry.id}: expected at least one recipe using this proof`);
    for (const recipe of recipes) {
      assert.equal(recipe.presentation.motion, actualAnimation, `${recipe.id} (${entry.id}): Start and Guide must describe actual proof motion`);
    }
    if (['tree', 'waterfall'].includes(entry.type)) {
      const html = fs.readFileSync(artifact, 'utf8');
      const renderedRelationships = (html.match(/data-edge-from=/g) || []).length;
      assert.ok(renderedRelationships > 0, `${entry.id}: hierarchy fixture must contain relationships`);
      assert.equal(entry.edgeCount, renderedRelationships, `${entry.id}: graph receipt must count rendered parent relationships`);
    }
    assert.equal(sha256(artifact), entry.artifactSha256, `${entry.id}: artifact digest drift`);
    assert.equal(sha256(source), entry.sourceSha256, `${entry.id}: source digest drift`);
    assert.equal(entry.checks.length, 9);
    assert.ok(entry.checks.every((check) => check.ok), `${entry.id}: validation receipt not green`);
    assert.equal(entry.composition.profile, 'showcase', `${entry.id}: expected showcase composition profile`);
    assert.equal(entry.composition.status, 'pass', `${entry.id}: showcase composition is not green`);
    assert.equal(entry.composition.metrics.properCrossings, 0, `${entry.id}: proper crossing debt remains`);
    assert.equal(entry.composition.metrics.ambiguousCorridors, 0, `${entry.id}: ambiguous corridor debt remains`);
    assert.equal(entry.composition.metrics.containerBorderRuns, 0, `${entry.id}: container border-run debt remains`);
    assert.equal(entry.composition.metrics.labelRouteClearanceIssues, 0, `${entry.id}: label-route clearance debt remains`);
    assert.equal(entry.composition.metrics.shortInteriorSegmentCount, 0, `${entry.id}: cramped interior turn remains`);
    assert.equal(entry.composition.metrics.microSegmentCount, 0, `${entry.id}: micro segment remains`);
  }

  const html = fs.readFileSync(path.join(generatedRoot, 'gallery.html'), 'utf8');
  assert.equal((html.match(/class="showcase-card/g) || []).length, 16);
  assert.match(html, /id="gallery-manifest" type="application\/json"/);
  assert.match(html, /data-src-base="gallery\/artifacts\/agent-tool-call\.workflow\.html"/);
  assert.match(html, /agent-tool-call\.workflow\.html#focus=planner/);
  assert.doesNotMatch(html, /play=1|#view=|named chapter/);
  assert.match(html, /id="proof-deployment-lifecycle"/);
  assert.match(html, /Explore focus/);
  assert.match(html, /Proof,<br><em>not promises\.<\/em>/);
  assert.match(html, /Ten lenses\. Sixteen real stories\./);
  assert.match(html, /Composition<\/span><span class="receipt-value ok" title="0 crossings · 0 border runs · 0 micro segments · 0 cramped turns">SHOWCASE · PASS/);
  assert.match(html, /Engineering profile/);
  assert.match(html, /DEPLOYMENT OWNERSHIP · PASS/);
  assert.match(html, /<link rel="stylesheet" href="assets\/site-navigation\.css">/);
  assert.match(
    fs.readFileSync(path.join(generatedRoot, 'assets/site-navigation.css'), 'utf8'),
    /\.site-nav \.nav-logo \{[^}]*min-height: 44px;/,
  );
  assert.match(html, /\.filter-button \{\s+min-height: 44px;/);
  assert.match(html, /\.card-link \{ min-height: 44px;/);
  assert.equal((html.match(/class="card-link create-link"/g) || []).length, 16);
  for (const type of ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'class', 'tree', 'timeline', 'waterfall']) {
    assert.match(html, new RegExp(`start\\.html\\?type=${type}&amp;source=gallery`), `${type}: gallery-to-start link missing`);
  }
  assert.match(html, /class="community-callout"/);
  assert.match(html, /href="https:\/\/github\.com\/tt-a1i\/archify\/issues\/new\?template=showcase\.yml"[^>]+rel="noopener noreferrer"/);
  assert.match(html, /Share a verified diagram/);
  assert.match(html, /提交已验证成品/);

  for (const relative of [
    'gallery.html',
    'assets/site-language.js',
    'assets/site-navigation.css',
    'gallery/manifest.json',
    ...manifest.entries.flatMap((entry) => [entry.artifact, entry.input]),
  ]) {
    const fresh = path.join(generatedRoot, relative);
    const checked = path.join(repoRoot, 'docs', relative);
    assert.ok(fs.existsSync(checked), `${relative}: checked-in gallery output missing`);
    assert.equal(normalize(fs.readFileSync(fresh, 'utf8')), normalize(fs.readFileSync(checked, 'utf8')),
      `${relative}: checked-in gallery output is stale; run node scripts/build-gallery.mjs`);
  }
});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
