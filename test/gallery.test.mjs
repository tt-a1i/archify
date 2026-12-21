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

test('generated proof gallery matches its sources, receipts, and subprocess output', () => {
  fs.mkdirSync(generatedRoot);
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
    const artifact = path.join(generatedRoot, entry.artifact);
    const source = path.join(generatedRoot, entry.input);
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
    assert.deepEqual(fs.readFileSync(source), fs.readFileSync(path.join(skillRoot, 'examples', path.basename(source))));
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

  const replay = path.join(tmp, 'subprocess');
  fs.mkdirSync(replay);
  execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'build-gallery.mjs'), replay], {
    env: { ...process.env, ARCHIFY_CLI_SUBPROCESS: '1' },
  });
  for (const relative of [
    'gallery/manifest.json',
    ...manifest.entries.flatMap((entry) => [entry.artifact, entry.input]),
  ]) {
    const fresh = path.join(generatedRoot, relative);
    const checked = path.join(replay, relative);
    assert.ok(fs.existsSync(checked), `${relative}: subprocess output missing`);
    assert.ok(fs.readFileSync(fresh).equals(fs.readFileSync(checked)),
      `${relative}: inline and subprocess builds differ`);
  }
});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
