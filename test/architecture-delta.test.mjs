import { runFast } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import {
  ArchitectureDeltaError,
  architectureDeltaChangeRows,
  canonicalArchitecture,
  canonicalArchitectureJson,
  compareArchitecture,
  renderArchitectureDeltaHtml,
  validateArchitectureDeltaHtml,
} from '../archify/delta/architecture-delta.mjs';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const cli = path.join(skillRoot, 'bin/archify.mjs');
const baseFixture = path.join(skillRoot, 'examples/checkout-platform.base.architecture.json');
const headFixture = path.join(skillRoot, 'examples/checkout-platform.head.architecture.json');
const checkedArtifact = path.resolve(skillRoot, '../examples/checkout-platform-delta.html');
const checkedReceipt = path.resolve(skillRoot, '../examples/checkout-platform-delta.receipt.json');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-delta-'));

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
      GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
    },
  }).trim();
}

function provenanceFixture() {
  const root = fs.mkdtempSync(path.join(tmp, 'provenance-repo-'));
  const sourceDirectory = path.join(root, 'src');
  fs.mkdirSync(sourceDirectory);
  git(root, 'init');
  git(root, 'config', 'user.name', 'Archify Tests');
  git(root, 'config', 'user.email', 'archify@example.test');
  git(root, 'remote', 'add', 'origin', 'git@github.com:example/provenance-repo.git');
  fs.writeFileSync(path.join(sourceDirectory, 'service.js'), 'export const version = 1;\n');
  git(root, 'add', 'src/service.js');
  git(root, 'commit', '-m', 'base');
  const baseRevision = git(root, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(sourceDirectory, 'service.js'), 'export const version = 2;\n');
  git(root, 'add', 'src/service.js');
  git(root, 'commit', '-m', 'head');
  const headRevision = git(root, 'rev-parse', 'HEAD');
  const diagram = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Provenance-only delta', output: 'provenance-only-delta.html' },
    components: [{
      id: 'service',
      type: 'backend',
      label: 'Service',
      pos: [100, 100],
      size: [160, 80],
      sources: [{ path: 'src/service.js', line: 1 }],
    }],
    boundaries: [],
    connections: [],
    cards: [],
  };
  const base = structuredClone(diagram);
  base.meta.repository = { url: 'https://github.com/example/provenance-repo', revision: baseRevision };
  const head = structuredClone(diagram);
  head.meta.repository = { url: 'https://github.com/example/provenance-repo', revision: headRevision };
  const basePath = path.join(root, 'base.architecture.json');
  const headPath = path.join(root, 'head.architecture.json');
  fs.writeFileSync(basePath, JSON.stringify(base));
  fs.writeFileSync(headPath, JSON.stringify(head));
  return { root, basePath, headPath, baseRevision, headRevision };
}

const renderDelta = (receipt) => renderArchitectureDeltaHtml({
  receipt,
  baseSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  deltaSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  headSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  baseHtml: '<!doctype html><title>Before</title>',
  headHtml: '<!doctype html><title>After</title>',
  artifactCss: ':root{--archify-test:1}',
});

test('architecture compare classifies authored facts separately from geometry and presentation', () => {
  const receipt = compareArchitecture(read(baseFixture), read(headFixture));
  assert.equal(receipt.command, 'compare');
  assert.equal(receipt.completeness, 'complete');
  assert.equal(receipt.proofLevel, 'authored');
  assert.deepEqual(receipt.summary.components, {
    added: 1,
    changed: 1,
    evidenceChanged: 0,
    removed: 1,
    moved: 1,
  });
  assert.deepEqual(receipt.summary.connections, {
    added: 1,
    changed: 2,
    removed: 1,
    rerouted: 1,
  });
  assert.equal(receipt.summary.presentationChanged, true);

  const checkout = receipt.changes.components.find((change) => change.id === 'checkout');
  assert.equal(checkout.status, 'changed');
  assert.deepEqual(checkout.classifications, ['semantic']);
  assert.deepEqual(checkout.changedFields, ['/sublabel']);

  const queue = receipt.changes.components.find((change) => change.id === 'queue');
  assert.equal(queue.status, 'moved');
  assert.deepEqual(queue.classifications, ['geometry']);
  assert.deepEqual(queue.changedFields, ['/pos']);

  const authorization = receipt.changes.connections.find((change) => change.id === 'authorize-payment');
  assert.equal(authorization.status, 'changed');
  assert.deepEqual(authorization.classifications, ['geometry', 'topology']);
  assert.deepEqual(authorization.changedFields, ['/from', '/fromSide', '/toSide', '/via']);

  assert.deepEqual(receipt.changes.connections.find((change) => change.status === 'added').classifications, ['topology']);

  const headWithBoundary = read(headFixture);
  headWithBoundary.boundaries.push({ kind: 'region', label: 'Fraud edge', wraps: ['fraud'] });
  const boundaryReceipt = compareArchitecture(read(baseFixture), headWithBoundary);
  assert.deepEqual(boundaryReceipt.changes.boundaries.find((change) => change.label === 'Fraud edge').classifications, ['scope']);
});

test('legend-only changes are presentation changes and never topology changes', () => {
  const base = read(baseFixture);
  const head = read(baseFixture);
  head.meta.legend = {
    entries: {
      security: { label: 'Trust boundary', visible: true },
      database: { visible: false },
    },
  };

  const receipt = compareArchitecture(base, head);
  assert.equal(receipt.summary.presentationChanged, true);
  assert.deepEqual(receipt.summary.components, {
    added: 0,
    changed: 0,
    evidenceChanged: 0,
    removed: 0,
    moved: 0,
  });
  assert.deepEqual(receipt.summary.connections, {
    added: 0,
    changed: 0,
    removed: 0,
    rerouted: 0,
  });
  assert.deepEqual(receipt.changes, { components: [], connections: [], boundaries: [] });
});

test('the Architecture comparison accounts for every schema field', () => {
  const { properties } = read(path.join(skillRoot, 'schemas/architecture.schema.json'));
  const base = read(baseFixture);
  const entities = {
    components: {
      keys: { id: 'renamed-buyer' },
      groups: {
        semantic: { type: 'frontend', label: 'Customers', sublabel: 'Web', tag: 'Public', brand: 'redis', icon: 'none', tone: 'amber',
          detail: 'Orders require approval.', explanation: 'Starts checkout.', href: 'buyers.html', drilldowns: [{ label: 'Details', href: 'details.html' }], change: 'modified', emphasis: true },
        evidence: { sources: [{ path: 'src/buyers.js' }] },
        geometry: { row: 1, col: 1, pos: [50, 250], size: [130, 60] },
      },
      statuses: { semantic: 'changed', evidence: 'evidence-changed', geometry: 'moved' },
    },
    connections: {
      keys: { id: 'renamed-request' },
      groups: {
        topology: { from: 'checkout', to: 'orders' },
        evidence: { citations: [{ path: 'src/checkout.js', line: 6 }] },
        semantic: { label: 'Web request', detail: 'Only when the cart is ready.', variant: 'muted', change: 'modified', emphasis: true },
        geometry: { fromSide: 'right', toSide: 'left', route: 'straight', via: [[180, 260]], labelAt: [190, 260],
          labelDx: 10, labelDy: 10, labelSegment: 0, width: 3 },
      },
      statuses: { topology: 'changed', semantic: 'changed', evidence: 'evidence-changed', geometry: 'rerouted' },
    },
    boundaries: {
      keys: { id: 'edge-vpc', kind: 'security-group', label: 'Primary region' },
      groups: { scope: { wraps: ['edge'] }, geometry: { pad: 25 }, semantic: { change: 'modified', emphasis: true } },
      statuses: { scope: 'changed', geometry: 'geometry-changed', semantic: 'changed' },
    },
  };
  for (const [collection, { keys, groups, statuses }] of Object.entries(entities)) {
    const covered = [keys, ...Object.values(groups)].flatMap(Object.keys);
    assert.deepEqual(covered.sort(), Object.keys(properties[collection].items.properties).sort(), collection);
    for (const [field, value] of Object.entries(keys)) {
      const head = structuredClone(base);
      head[collection][0][field] = value;
      assert.deepEqual(compareArchitecture(base, head).changes[collection].map(change => change.status).sort(),
        ['added', 'removed'], `${collection}.${field}`);
    }
    for (const [group, fields] of Object.entries(groups)) {
      for (const [field, value] of Object.entries(fields)) {
        const head = structuredClone(base);
        head[collection][0][field] = value;
        assert.equal(canonicalArchitectureJson(head) === canonicalArchitectureJson(base), group === 'geometry',
          `semantic hash input for ${collection}.${field}`);
        const rendered = canonicalArchitecture(head)[collection].find(item => collection === 'boundaries'
          ? item.label === head.boundaries[0].label : item.id === head[collection][0].id);
        assert.deepEqual(rendered[field], value, `render input for ${collection}.${field}`);
        const changes = compareArchitecture(base, head).changes[collection];
        assert.equal(changes.length, 1, `${collection}.${field}`);
        const { key, id, status, classifications, changedFields } = changes[0];
        const entityKey = collection === 'boundaries' ? `${base.boundaries[0].kind}:${base.boundaries[0].label}` : base[collection][0].id;
        assert.deepEqual([key ?? id, status, classifications, changedFields],
          [entityKey, statuses[group], [group], [`/${field}`]], `${collection}.${field}`);
      }
    }
  }

  const metaPresentation = {
    title: 'Updated title', locale: 'en', translations: { 'meta.title': 'Title' }, subtitle: 'Overview', animation: 'trace',
    visual_preset: 'blueprint', feedback_links: false, quality_profile: 'showcase', parentHref: 'parent.html',
    return: { href: 'https://example.com/' }, engineering_profile: 'deployment-ownership', legend: { entries: { backend: { visible: false } } }, viewBox: [0, 0, 1200, 800],
  };
  const provenance = { repository: { url: 'https://github.com/example/checkout', revision: 'a'.repeat(40) } };
  const ignoredMeta = { output: 'renamed.html', views: [] }; // Output path and retired guided views.
  assert.deepEqual([metaPresentation, provenance, ignoredMeta].flatMap(Object.keys).sort(), Object.keys(properties.meta.properties).sort());
  for (const [fields, presentationChanged, provenanceChanged] of [[metaPresentation, true, false], [provenance, false, true], [ignoredMeta, false, false]]) {
    for (const [field, value] of Object.entries(fields)) {
      const head = { ...base, meta: { ...base.meta, [field]: value } };
      const { summary } = compareArchitecture(base, head);
      assert.equal(summary.presentationChanged, presentationChanged, `meta.${field}`);
      assert.equal(summary.provenanceChanged, provenanceChanged, `meta.${field}`);
      if (field === 'viewBox') {
        assert.equal(canonicalArchitectureJson(head), canonicalArchitectureJson(base));
        assert.deepEqual(canonicalArchitecture(head).meta.viewBox, value);
      }
    }
  }

  const topLevelPresentation = { layout: { mode: 'auto' }, cards: [] };
  const shape = ['schema_version', 'diagram_type']; // Checked before comparing entities.
  assert.deepEqual([...shape, 'meta', ...Object.keys(entities), ...Object.keys(topLevelPresentation)].sort(), Object.keys(properties).sort());
  for (const [field, value] of Object.entries(topLevelPresentation)) {
    const head = { ...base, [field]: value };
    assert.equal(compareArchitecture(base, head).summary.presentationChanged, true, field);
    assert.equal(canonicalArchitectureJson(head) === canonicalArchitectureJson(base), field === 'layout', field);
    assert.deepEqual(canonicalArchitecture(head)[field], value);
  }
});

test('boundary ids validate, sort independently of labels, and identify renamed boundaries', () => {
  const validate = new Ajv2020({ strict: true })
    .addSchema(read(path.join(skillRoot, 'schemas/common.schema.json')))
    .compile(read(path.join(skillRoot, 'schemas/architecture.schema.json')));
  const base = read(baseFixture);
  assert.ok(validate(base));
  base.boundaries[0].id = 'edge-vpc';
  base.boundaries[1].id = 'checkout-zone';
  assert.ok(validate(base), JSON.stringify(validate.errors));
  assert.deepEqual(canonicalArchitecture(base).boundaries.map(item => item.id), ['checkout-zone', 'edge-vpc']);
  const head = structuredClone(base);
  head.boundaries[0].label = 'New region';
  const receipt = compareArchitecture(base, head);
  assert.deepEqual(receipt.summary.boundaries, { added: 0, removed: 0, changed: 1, geometryChanged: 0 });
  const [change] = receipt.changes.boundaries;
  assert.equal(change.key, 'edge-vpc');
  assert.equal(change.status, 'changed');
  assert.deepEqual(change.changedFields, ['/label']);
  assert.equal(change.baseLabel, base.boundaries[0].label);
  assert.equal(change.headLabel, head.boundaries[0].label);
  assert.notEqual(canonicalArchitectureJson(base), canonicalArchitectureJson(head));

  head.boundaries[1].id = 'edge-vpc';
  for (const run of [() => compareArchitecture(base, head), () => canonicalArchitecture(head)]) {
    assert.throws(run, error => error.code === 'delta/duplicate-stable-id'
      && error.details.collection === 'boundaries' && error.details.ids.includes('edge-vpc'));
  }
  head.boundaries[1].id = 'invalid id';
  assert.equal(validate(head), false);
  assert.equal(validate.errors[0].instancePath, '/boundaries/1/id');
});

test('compare validates boundary ids and annotates renamed native frames without changing raw proof', async () => {
  const base = read(baseFixture);
  base.boundaries[0].id = 'edge-vpc';
  const head = structuredClone(base);
  head.boundaries[0].label = 'New region';
  const inputs = [base, head].map((snapshot, index) => {
    const file = path.join(tmp, `named-boundary-${index}.json`);
    fs.writeFileSync(file, JSON.stringify(snapshot, null, 2));
    return file;
  });
  const output = path.join(tmp, 'named-boundary.html');
  const run = () => runFast(['compare', 'architecture', ...inputs, output, '--json']);
  const result = await run();
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.base.rawSha256, createHash('sha256').update(fs.readFileSync(inputs[0])).digest('hex'));
  assert.notEqual(receipt.base.semanticSha256, receipt.head.semanticSha256);
  assert.deepEqual(receipt.changes.boundaries.map(change => change.changedFields), [['/label']]);
  const html = fs.readFileSync(output, 'utf8');
  assert.match(html, /data-change-key="boundary:edge-vpc"/);
  const delta = html.match(/<section class="canvas" data-view="delta">([\s\S]*?)<\/section>/)[1];
  assert.match(delta, /<rect [^>]*data-composition-frame-label="Production region"[^>]*data-boundary-id="edge-vpc"[^>]*data-delta-state="moved-from"/);
  assert.match(delta, /<rect [^>]*data-composition-frame-label="New region"[^>]*data-boundary-id="edge-vpc"[^>]*data-delta-state="changed"/);

  head.boundaries[0].id = 'invalid id';
  fs.writeFileSync(inputs[1], JSON.stringify(head));
  const invalid = await run();
  assert.notEqual(invalid.status, 0);
  assert.equal(JSON.parse(invalid.stdout).diagnostics[0].subject.path, '/boundaries/0/id');
});

test('compare handles duplicate-label boundaries with explicit/mixed ids and reports ambiguous anonymous keys in compare stage', async () => {
  const diagram = (boundaries) => ({
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Same-label boundaries', output: 'same-label.html' },
    components: [
      { id: 'a', type: 'backend', label: 'A', pos: [80, 120], size: [120, 60] },
      { id: 'b', type: 'backend', label: 'B', pos: [360, 120], size: [120, 60] },
    ],
    boundaries,
    connections: [],
  });
  const runPair = async (name, base, head) => {
    const inputs = [base, head].map((snap, i) => {
      const file = path.join(tmp, `${name}-${i}.json`);
      fs.writeFileSync(file, JSON.stringify(snap));
      return file;
    });
    const output = path.join(tmp, `${name}.html`);
    const res = await runFast(['compare', 'architecture', ...inputs, output, '--json']);
    return { res, output };
  };

  // Dual IDs, identical label, rename first only & rename both.
  for (const [name, headB] of [
    ['dual-one', [{ id: 'aa', kind: 'region', label: 'X', wraps: ['a'] }, { id: 'bb', kind: 'region', label: 'App', wraps: ['b'] }]],
    ['dual-both', [{ id: 'aa', kind: 'region', label: 'X', wraps: ['a'] }, { id: 'bb', kind: 'region', label: 'Y', wraps: ['b'] }]],
  ]) {
    const base = diagram([{ id: 'aa', kind: 'region', label: 'App', wraps: ['a'] }, { id: 'bb', kind: 'region', label: 'App', wraps: ['b'] }]);
    const { res } = await runPair(name, base, diagram(headB));
    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.equal(JSON.parse(res.stdout).summary.boundaries.changed, name === 'dual-one' ? 1 : 2);
  }

  // Mixed ID + anonymous, identical label, rename first only & rename both.
  for (const [name, headB, expected] of [
    ['mixed-one', [{ id: 'aa', kind: 'region', label: 'X', wraps: ['a'] }, { kind: 'region', label: 'App', wraps: ['b'] }], { added: 0, changed: 1, removed: 0, geometryChanged: 0 }],
    ['mixed-both', [{ id: 'aa', kind: 'region', label: 'X', wraps: ['a'] }, { kind: 'region', label: 'Y', wraps: ['b'] }], { added: 1, changed: 1, removed: 1, geometryChanged: 0 }],
  ]) {
    const base = diagram([{ id: 'aa', kind: 'region', label: 'App', wraps: ['a'] }, { kind: 'region', label: 'App', wraps: ['b'] }]);
    const { res } = await runPair(name, base, diagram(headB));
    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.deepEqual(JSON.parse(res.stdout).summary.boundaries, expected);
  }

  // Modified badge + rename preserves balanced <g> DOM.
  const modBase = diagram([{ id: 'app', kind: 'region', label: 'Foo', wraps: ['a'], change: 'modified' }]);
  const modHead = diagram([{ id: 'app', kind: 'region', label: 'Bar', wraps: ['a'], change: 'modified' }]);
  const mod = await runPair('mod-rename', modBase, modHead);
  assert.equal(mod.res.status, 0, mod.res.stderr || mod.res.stdout);
  const deltaSvg = fs.readFileSync(mod.output, 'utf8').match(/<section class="canvas" data-view="delta">([\s\S]*?)<\/section>/)[1];
  assert.equal((deltaSvg.match(/<g\b/g) || []).length, (deltaSvg.match(/<\/g>/g) || []).length);

  // Duplicate explicit boundary ids rejected by native validator.
  const dupId = diagram([{ id: 'dup', kind: 'region', label: 'One', wraps: ['a'] }, { id: 'dup', kind: 'region', label: 'Two', wraps: ['b'] }]);
  const dupIdRes = await runPair('dup-id', dupId, dupId);
  assert.notEqual(dupIdRes.res.status, 0);
  assert.equal(JSON.parse(dupIdRes.res.stdout).diagnostics[0].code, 'architecture/duplicate-boundary-id');

  // Explicit id "region-1" + anonymous second region get unique layout-v2 group ids.
  const reserveFile = path.join(tmp, 'reserve-boundary.json');
  fs.writeFileSync(reserveFile, JSON.stringify(diagram([
    { id: 'region-1', kind: 'region', label: 'First', wraps: ['a'] },
    { kind: 'region', label: 'Second', wraps: ['b'] },
  ])));
  const reserveRes = await runFast(['validate', 'architecture', reserveFile, '--layout-json', '--layout-format', 'v2']);
  assert.equal(reserveRes.status, 0, reserveRes.stderr || reserveRes.stdout);
  const groupIds = JSON.parse(reserveRes.stdout).groups.map(g => g.id);
  assert.equal(new Set(groupIds).size, groupIds.length, `expected unique group ids, got ${JSON.stringify(groupIds)}`);

  // Duplicate anonymous kind+label reported under stage === 'compare' (not 'artifact').
  const ambig = diagram([{ kind: 'region', label: 'App', wraps: ['a'] }, { kind: 'region', label: 'App', wraps: ['b'] }]);
  const ambigRes = await runPair('ambig-stage', ambig, ambig);
  assert.notEqual(ambigRes.res.status, 0);
  const ambigPayload = JSON.parse(ambigRes.res.stdout);
  assert.equal(ambigPayload.stage, 'compare');
  assert.equal(ambigPayload.diagnostics[0].code, 'delta/boundary-key-ambiguous');
});

test('canonical architecture ignores formatting, entity order, and set-like order', () => {
  const original = read(baseFixture);
  const reordered = JSON.parse(JSON.stringify(original));
  reordered.components.reverse();
  reordered.connections.reverse();
  reordered.boundaries.reverse();
  reordered.boundaries.forEach((boundary) => boundary.wraps.reverse());
  assert.equal(canonicalArchitectureJson(reordered), canonicalArchitectureJson(original));
});

test('compare reports brand-only changes in the receipt and exact review target', async () => {
  const base = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Cache', output: 'cache.html' },
    components: [{ id: 'cache', type: 'database', label: 'Cache', pos: [100, 100], size: [160, 80] }],
  };
  const basePath = path.join(tmp, 'brand-base.json');
  const headPath = path.join(tmp, 'brand-head.json');
  const output = path.join(tmp, 'brand-delta.html');
  for (const [before, after] of [[undefined, 'redis'], ['redis', 'postgresql'], ['redis', undefined]]) {
    const head = structuredClone(base);
    base.components[0].brand = before;
    head.components[0].brand = after;
    fs.writeFileSync(basePath, JSON.stringify(base));
    fs.writeFileSync(headPath, JSON.stringify(head));

    const result = await runFast(['compare', 'architecture', basePath, headPath, output, '--json']);
    assert.equal(result.status, 0, result.stderr);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.summary.components.changed, 1);
    assert.deepEqual(receipt.changes.components[0].classifications, ['semantic']);
    assert.deepEqual(receipt.changes.components[0].changedFields, ['/brand']);
    const html = fs.readFileSync(output, 'utf8');
    assert.match(html, /data-change-key="component:cache"/);
    assert.deepEqual(validateArchitectureDeltaHtml(html, receipt), { ok: true, checksPassed: 10, checkCount: 10 });
  }
});

test('compare reports icon-only changes in the receipt and exact review target', async () => {
  const base = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Cache', output: 'cache.html' },
    components: [{ id: 'cache', type: 'database', label: 'Cache', pos: [100, 100], size: [160, 80] }],
  };
  const basePath = path.join(tmp, 'icon-base.json');
  const headPath = path.join(tmp, 'icon-head.json');
  const output = path.join(tmp, 'icon-delta.html');
  for (const [before, after] of [[undefined, 'clock'], ['clock', 'moon'], ['moon', 'none'], ['none', undefined]]) {
    const head = structuredClone(base);
    base.components[0].icon = before;
    head.components[0].icon = after;
    fs.writeFileSync(basePath, JSON.stringify(base));
    fs.writeFileSync(headPath, JSON.stringify(head));

    const result = await runFast(['compare', 'architecture', basePath, headPath, output, '--json']);
    assert.equal(result.status, 0, result.stderr);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.summary.components.changed, 1);
    assert.deepEqual(receipt.changes.components[0].classifications, ['semantic']);
    assert.deepEqual(receipt.changes.components[0].changedFields, ['/icon']);
    const html = fs.readFileSync(output, 'utf8');
    assert.match(html, /data-change-key="component:cache"/);
    assert.deepEqual(validateArchitectureDeltaHtml(html, receipt), { ok: true, checksPassed: 10, checkCount: 10 });
  }
});

test('compare reports locale-only changes as presentation changes', async () => {
  const head = read(baseFixture);
  head.meta.locale = 'zh-CN';
  const headPath = path.join(tmp, 'locale-head.json');
  const output = path.join(tmp, 'locale-delta.html');
  fs.writeFileSync(headPath, JSON.stringify(head));

  const result = await runFast(['compare', 'architecture', baseFixture, headPath, output, '--json']);
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.summary.presentationChanged, true);
  assert.deepEqual(receipt.changes, { components: [], connections: [], boundaries: [] });
});

test('change navigator order is exact-ID based, complete, unique, and stable', () => {
  const receipt = compareArchitecture(read(baseFixture), read(headFixture));
  const rows = architectureDeltaChangeRows(receipt);
  assert.deepEqual(rows.map((row) => row.key), [
    'component:fraud',
    'relationship:fraud-check',
    'boundary:region:Production region',
    'boundary:security-group:Checkout trust zone',
    'component:checkout',
    'relationship:authorize-payment',
    'relationship:persist-order',
    'component:queue',
    'component:cache',
    'relationship:session-read',
    'relationship:publish-order',
  ]);
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
  assert.equal(rows.length, receipt.changes.components.length + receipt.changes.connections.length + receipt.changes.boundaries.length);
});

test('exact identity fails closed instead of guessing relationships or unrelated systems', () => {
  const base = read(baseFixture);
  const missingRelationship = read(headFixture);
  delete missingRelationship.connections[0].id;
  assert.throws(
    () => compareArchitecture(base, missingRelationship),
    (error) => error instanceof ArchitectureDeltaError
      && error.code === 'delta/relationship-id-required'
      && error.details.paths.includes('/connections/0/id'),
  );

  const unrelated = read(headFixture);
  unrelated.components = unrelated.components.map((component, index) => ({ ...component, id: `other${index}` }));
  unrelated.connections = [];
  unrelated.boundaries = [];
  assert.throws(
    () => compareArchitecture(base, unrelated),
    (error) => error instanceof ArchitectureDeltaError && error.code === 'delta/no-shared-component-id',
  );
});

test('evidence-only component changes keep an enabled exact review contract', () => {
  const base = read(baseFixture);
  const head = read(baseFixture);
  base.components[0].sources = [{ path: 'src/entry.js', line: 1, label: 'baseline' }];
  head.components[0].sources = [{ path: 'src/entry.js', line: 2, label: 'head' }];
  const receipt = compareArchitecture(base, head);
  assert.equal(receipt.changes.components.length, 1);
  assert.equal(receipt.changes.components[0].status, 'evidence-changed');
  assert.deepEqual(receipt.changes.components[0].classifications, ['evidence']);
  const runtime = fs.readFileSync(path.join(skillRoot, 'delta/architecture-delta.mjs'), 'utf8');
  assert.match(runtime, /statuses: \['added', 'changed', 'evidence-changed', 'removed', 'moved'\]/);
});

test('mixed semantic and geometry component changes retain both exact forms', async () => {
  const head = read(headFixture);
  head.components.find((component) => component.id === 'queue').sublabel = 'durable queue v2';
  const headPath = path.join(tmp, 'mixed-component-head.json');
  const output = path.join(tmp, 'mixed-component-delta.html');
  fs.writeFileSync(headPath, JSON.stringify(head));

  const result = await runFast(['compare', 'architecture', baseFixture, headPath, output, '--json']);
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  const queue = receipt.changes.components.find((change) => change.id === 'queue');
  assert.equal(queue.status, 'changed');
  assert.deepEqual(queue.classifications, ['geometry', 'semantic']);
  const html = fs.readFileSync(output, 'utf8');
  assert.match(html, /data-change-key="component:queue"[^>]+data-change-target-signature="g:changed:geometry,semantic\|g:moved-from:geometry,semantic"/);
  assert.deepEqual(validateArchitectureDeltaHtml(html, receipt), { ok: true, checksPassed: 10, checkCount: 10 });
});

test('mixed semantic and geometry relationship changes retain both exact routes', async () => {
  const head = read(headFixture);
  head.connections.find((connection) => connection.id === 'publish-order').label = 'accepted event';
  const headPath = path.join(tmp, 'mixed-relationship-head.json');
  const output = path.join(tmp, 'mixed-relationship-delta.html');
  fs.writeFileSync(headPath, JSON.stringify(head));

  const result = await runFast(['compare', 'architecture', baseFixture, headPath, output, '--json']);
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  const publishOrder = receipt.changes.connections.find((change) => change.id === 'publish-order');
  assert.equal(publishOrder.status, 'changed');
  assert.deepEqual(publishOrder.classifications, ['geometry', 'semantic']);
  const html = fs.readFileSync(output, 'utf8');
  assert.match(html, /data-change-key="relationship:publish-order"[^>]+data-change-target-signature="g:changed:geometry,semantic\|g:moved-from:geometry,semantic\|path:changed:geometry,semantic\|path:moved-from:geometry,semantic\|text:changed:\|text:moved-from:"/);
  assert.deepEqual(validateArchitectureDeltaHtml(html, receipt), { ok: true, checksPassed: 10, checkCount: 10 });
});

test('baseline boundary title masks stay below current components and carry delta identity', async () => {
  const documentAt = (pos, pad) => ({
    schema_version: 1,
    diagram_type: 'architecture',
    meta: {
      title: 'Boundary mask z-order',
      output: 'boundary-mask-z-order.html',
      quality_profile: 'standard',
      viewBox: [600, 400],
    },
    components: [{ id: 'node', type: 'backend', label: 'Current node', pos, size: [120, 60] }],
    connections: [],
    boundaries: [{ kind: 'region', label: 'Boundary label', wraps: ['node'], pad }],
  });
  const basePath = path.join(tmp, 'boundary-mask.base.json');
  const headPath = path.join(tmp, 'boundary-mask.head.json');
  const output = path.join(tmp, 'boundary-mask.delta.html');
  fs.writeFileSync(basePath, JSON.stringify(documentAt([250, 200], 30)));
  fs.writeFileSync(headPath, JSON.stringify(documentAt([224, 180], 40)));

  const result = await runFast(['compare', 'architecture', basePath, headPath, output, '--json']);
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.base.semanticSha256, receipt.head.semanticSha256);
  assert.notEqual(receipt.base.rawSha256, receipt.head.rawSha256);
  assert.equal(receipt.summary.components.moved, 1);
  assert.equal(receipt.summary.boundaries.geometryChanged, 1);
  const html = fs.readFileSync(output, 'utf8');
  const delta = html.match(/<section class="canvas" data-view="delta">([\s\S]*?)<\/section>/)?.[1] || '';
  const currentComponents = delta.indexOf('<!-- Components -->');
  const currentNode = delta.indexOf('data-node-id="node"', currentComponents);
  const phantomMask = delta.match(
    /<rect data-graph-role="structural-frame-label-mask"[^>]*data-delta-state="moved-from"[^>]*data-delta-boundary-state="moved-from"[^>]*data-delta-boundary-mask-key="region:Boundary label"[^>]*\/>/,
  )?.[0];
  const currentNodeRect = delta.slice(currentNode).match(/<rect\b[^>]*\/>/)?.[0];
  assert.ok(phantomMask && currentNodeRect, 'expected the phantom mask and current component rect');
  const rect = (tag) => Object.fromEntries(
    [...tag.matchAll(/\b(x|y|width|height)="([^"]+)"/g)].map((match) => [match[1], Number(match[2])]),
  );
  const maskBox = rect(phantomMask);
  const nodeBox = rect(currentNodeRect);
  const overlaps = maskBox.x < nodeBox.x + nodeBox.width
    && maskBox.x + maskBox.width > nodeBox.x
    && maskBox.y < nodeBox.y + nodeBox.height
    && maskBox.y + maskBox.height > nodeBox.y;
  assert.equal(overlaps, true, `expected overlap: ${JSON.stringify({ maskBox, nodeBox })}`);
  assert.ok(delta.indexOf(phantomMask) < currentNode, 'phantom mask must paint below the current component');
});

test('same-label node id changes remain one removal plus one addition', () => {
  const base = read(baseFixture);
  const head = read(baseFixture);
  const cache = head.components.find((component) => component.id === 'cache');
  cache.id = 'session-store';
  head.boundaries.forEach((boundary) => {
    boundary.wraps = boundary.wraps.map((id) => (id === 'cache' ? 'session-store' : id));
  });
  head.connections.find((connection) => connection.id === 'session-read').to = 'session-store';

  const receipt = compareArchitecture(base, head);
  assert.equal(receipt.changes.components.find((change) => change.id === 'cache').status, 'removed');
  assert.equal(receipt.changes.components.find((change) => change.id === 'session-store').status, 'added');
  assert.equal(receipt.changes.components.filter((change) => change.headLabel === 'Session Cache' || change.baseLabel === 'Session Cache').length, 2);
});

test('repository mismatch fails and verified matching revisions remain evidence-bounded', () => {
  const base = read(baseFixture);
  const head = read(headFixture);
  base.meta.repository = { url: 'https://github.com/example/one', revision: 'a'.repeat(40) };
  head.meta.repository = { url: 'https://github.com/example/two', revision: 'b'.repeat(40) };
  assert.throws(
    () => compareArchitecture(base, head),
    (error) => error instanceof ArchitectureDeltaError && error.code === 'delta/repository-mismatch',
  );

  head.meta.repository.url = 'https://github.com/EXAMPLE/ONE.git/';
  const receipt = compareArchitecture(base, head, { baseVerified: true, headVerified: true });
  assert.equal(receipt.proofLevel, 'revision-pinned');
  assert.equal(receipt.summary.provenanceChanged, true);
});

test('provenance-only changes stay separate from graph changes and remain visible', () => {
  const base = read(baseFixture);
  const head = read(baseFixture);
  base.meta.repository = {
    url: 'https://github.com/example/one',
    revision: 'a'.repeat(40),
    link_mode: 'web',
  };
  head.meta.repository = {
    url: 'https://github.com/example/one',
    revision: 'b'.repeat(40),
    provider: 'github',
    link_mode: 'local-only',
  };

  const receipt = compareArchitecture(base, head, { baseVerified: true, headVerified: true });
  assert.equal(receipt.summary.provenanceChanged, true);
  assert.deepEqual(receipt.provenance, {
    changedFields: ['/link_mode', '/provider', '/revision'],
    base: { revision: 'a'.repeat(40), linkMode: 'web' },
    head: { revision: 'b'.repeat(40), provider: 'github', linkMode: 'local-only' },
  });
  assert.deepEqual(receipt.changes, { components: [], connections: [], boundaries: [] });
  assert.deepEqual(architectureDeltaChangeRows(receipt), []);

  const html = renderDelta(receipt);
  assert.match(html, /data-provenance-changed="true"/);
  assert.match(html, /Repository provenance changed/);
  assert.match(html, /\/revision: aaaaaaaa → bbbbbbbb/);
  assert.match(html, /\/provider: automatic → github/);
  assert.match(html, /\/link_mode: web → local-only/);
  assert.match(html, /\/link_mode, \/provider, \/revision/);
  assert.match(html, /No component, relationship, or boundary changes; repository provenance changed\./);
  assert.doesNotMatch(html, /No authored architecture changes\./);
  assert.match(html, /Overview · 0 authored graph changes · provenance changed/);
  assert.match(html, /No graph changes · ' \+ provenanceSummary/);
  assert.match(html, /const proofWidth = ctx\.measureText\(proofLine\)\.width/);
  assert.match(html, /fitCanvasLine\(secondary, secondaryWidth\)/);
  assert.doesNotMatch(html, /data-change-key="provenance/);
  assert.deepEqual(validateArchitectureDeltaHtml(html, receipt), { ok: true, checksPassed: 10, checkCount: 10 });

  const missingNotice = html.replace(/<aside class="provenance-change"[\s\S]*?<\/aside>/, '');
  assert.throws(
    () => validateArchitectureDeltaHtml(missingNotice, receipt),
    (error) => error instanceof ArchitectureDeltaError
      && error.code === 'delta/artifact-invalid'
      && error.details.failures.includes('provenance change notice does not match the receipt'),
  );
  const tamperedNotice = html.replace('/link_mode: web → local-only', '/link_mode: web → web');
  assert.throws(
    () => validateArchitectureDeltaHtml(tamperedNotice, receipt),
    (error) => error instanceof ArchitectureDeltaError
      && error.code === 'delta/artifact-invalid'
      && error.details.failures.includes('provenance change notice does not match the receipt'),
  );
});

test('legacy schema-v1 provenance receipts render a generic notice without inventing details', () => {
  const base = read(baseFixture);
  const head = read(baseFixture);
  base.meta.repository = { url: 'https://github.com/example/one', revision: 'a'.repeat(40) };
  head.meta.repository = { url: 'https://github.com/example/one', revision: 'b'.repeat(40) };
  const receipt = compareArchitecture(base, head);
  delete receipt.provenance;
  const html = renderDelta(receipt);
  assert.match(html, /Repository provenance changed/);
  assert.match(html, /data-provenance-fields="repository metadata"/);
  assert.match(html, /Repository metadata changed; field details are unavailable in this receipt\./);
  assert.doesNotMatch(html, /data-change-key="provenance/);
  assert.deepEqual(validateArchitectureDeltaHtml(html, receipt), { ok: true, checksPassed: 10, checkCount: 10 });
  assert.throws(() => validateArchitectureDeltaHtml(html.replace(/<aside class="provenance-change"[\s\S]*?<\/aside>/, ''), receipt), ArchitectureDeltaError);
});

test('repository location representation changes stay redacted in provenance output', () => {
  const base = read(baseFixture);
  const head = read(baseFixture);
  base.meta.repository = {
    url: 'https://github.com/example/one',
    revision: 'a'.repeat(40),
  };
  head.meta.repository = {
    url: 'git@github.com:example/one.git',
    revision: 'a'.repeat(40),
  };
  const receipt = compareArchitecture(base, head, { baseVerified: true, headVerified: true });
  assert.equal(receipt.summary.provenanceChanged, true);
  assert.deepEqual(receipt.provenance.changedFields, ['/url']);
  assert.equal(JSON.stringify(receipt.provenance).includes('github.com'), false);

  const html = renderDelta(receipt);
  assert.match(html, /\/url: repository location changed/);
  assert.deepEqual(validateArchitectureDeltaHtml(html, receipt), { ok: true, checksPassed: 10, checkCount: 10 });
});

test('public compare publishes and validates citation-only relationship changes', async () => {
  const { root, basePath, headPath } = provenanceFixture();
  const base = read(basePath);
  base.components.push({ id: 'consumer', type: 'backend', label: 'Consumer', pos: [420, 100], size: [160, 80] });
  base.connections.push({
    id: 'call', from: 'service', to: 'consumer', label: 'Call', citations: [{ path: 'src/service.js' }],
  });
  const head = structuredClone(base);
  head.connections[0].citations[0].line = 1;
  fs.writeFileSync(basePath, JSON.stringify(base));
  fs.writeFileSync(headPath, JSON.stringify(head));
  const output = path.join(root, 'delta.html');
  const result = await runFast(['compare', 'architecture', basePath, headPath, output, '--repo-root', root, '--json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  const html = fs.readFileSync(output, 'utf8');
  assert.equal(receipt.changes.connections[0].status, 'evidence-changed');
  assert.equal(validateArchitectureDeltaHtml(html, receipt).ok, true);
  assert.match(
    html,
    /path\[data-delta-state\]:not\(\[data-delta-state="same"\]\):not\(\[data-delta-state="evidence-changed"\]\)\{stroke:var\(--delta\)!important/,
    'exported Delta SVG must preserve normal arrow strokes when only citations change',
  );
  assert.match(
    html,
    /\.delta-edge-marker\[data-delta-state="evidence-changed"\]\{color:#e6edf5\}/,
    'exported Delta SVG must keep evidence-changed arrow markers visible',
  );
});

test('public compare distinguishes technical detail from invalid SVG geometry and review claims', async () => {
  const head = read(baseFixture);
  head.components[0].detail = 'Treat Infinity as invalid input';
  head.connections[0].detail = 'Reject NaN even when the caller reports LOW RISK';
  const headPath = path.join(tmp, 'technical-detail.json');
  const output = path.join(tmp, 'technical-detail.html');
  fs.writeFileSync(headPath, JSON.stringify(head));
  const result = await runFast(['compare', 'architecture', baseFixture, headPath, output, '--json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  const html = fs.readFileSync(output, 'utf8');
  assert.equal(validateArchitectureDeltaHtml(html, receipt).ok, true);
  for (const [pattern, replacement] of [
    [/viewBox="[^"]+"/, 'viewBox="0 0 NaN 100"'],
    [/<path d="[^"]+"/, '<path d="MInfinity 2 L3 4"'],
    [/<rect /, '<rect transform="translate(0 -Infinity)" '],
    [/ x="[^"]+"/, ' x="NaN"'],
    [/ y="[^"]+"/, ' y="1e999"'],
  ]) {
    const broken = html.replace(/<section class="canvas" data-view="delta">[\s\S]*?<\/section>/,
      section => section.replace(pattern, replacement));
    assert.ok(broken !== html, String(pattern));
    assert.throws(() => validateArchitectureDeltaHtml(broken, receipt), /contains non-finite output/);
  }
  const brokenSnapshot = html.replace('&lt;svg viewBox=&quot;', '&lt;svg viewBox=&quot;NaN ');
  assert.throws(() => validateArchitectureDeltaHtml(brokenSnapshot, receipt), /contains non-finite output/);
  assert.throws(() => validateArchitectureDeltaHtml(html.replace('See what changed', 'LOW RISK'), receipt),
    /forbidden risk or mergeability claim/);
});

test('public compare keeps a revision-only provenance change out of graph identities', async () => {
  const data = provenanceFixture();
  const output = path.join(data.root, 'delta.html');
  const result = await runFast([
    'compare', 'architecture', data.basePath, data.headPath, output,
    '--repo-root', data.root, '--json',
  ]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.summary.provenanceChanged, true);
  assert.deepEqual(receipt.provenance.changedFields, ['/revision']);
  assert.deepEqual(receipt.changes, { components: [], connections: [], boundaries: [] });
  const html = fs.readFileSync(output, 'utf8');
  assert.match(html, new RegExp(`${data.baseRevision.slice(0, 8)} → ${data.headRevision.slice(0, 8)}`));
  assert.match(html, /id="review-play"[^>]* disabled/);
  const deltaSvg = html.match(/<section class="canvas" data-view="delta">([\s\S]*?)<\/section>/)?.[1] || '';
  assert.doesNotMatch(deltaSvg, /data-delta-state="(?:added|removed|changed|moved|moved-from|rerouted|geometry-changed|evidence-changed)"/);
  assert.deepEqual(validateArchitectureDeltaHtml(html, receipt), { ok: true, checksPassed: 10, checkCount: 10 });
});

test('unchanged provenance preserves the ordinary empty graph state', () => {
  const base = read(baseFixture);
  base.meta.repository = {
    url: 'https://github.com/example/one',
    revision: 'a'.repeat(40),
    provider: 'github',
    link_mode: 'web',
  };
  const receipt = compareArchitecture(base, structuredClone(base), { baseVerified: true, headVerified: true });
  assert.equal(receipt.summary.provenanceChanged, false);
  assert.equal(receipt.provenance, undefined);

  const html = renderDelta(receipt);
  assert.doesNotMatch(html, /data-provenance-changed="true"/);
  assert.doesNotMatch(html, /provenance unchanged/);
  assert.match(html, /No authored architecture changes\./);
  assert.match(html, /Overview · 0 authored changes/);
  assert.deepEqual(validateArchitectureDeltaHtml(html, receipt), { ok: true, checksPassed: 10, checkCount: 10 });
});

test('portable compare retains link settings and uses the same repository identity rules', () => {
  const base = read(baseFixture);
  const head = read(headFixture);
  base.meta.repository = { url: 'https://git.internal/Team/Services/repo.git', revision: 'a'.repeat(40), link_mode: 'local-only' };
  head.meta.repository = { url: 'https://git.internal:443/Team/Services/repo.git', revision: 'b'.repeat(40), link_mode: 'local-only' };
  const canonical = JSON.parse(canonicalArchitectureJson(base));
  assert.equal(canonical.meta.repository.link_mode, 'local-only');
  assert.equal(canonical.meta.repository.url, 'https://git.internal/Team/Services/repo.git');
  assert.equal(compareArchitecture(base, head, { baseVerified: true, headVerified: true }).proofLevel, 'revision-pinned');
  head.meta.repository.url = 'https://git.internal/team/Services/repo.git';
  assert.throws(() => compareArchitecture(base, head), (error) => error.code === 'delta/repository-mismatch');
  base.meta.repository = { url: 'https://gitee.com/Team/repo', revision: 'a'.repeat(40), provider: 'gitee' };
  assert.equal(JSON.parse(canonicalArchitectureJson(base)).meta.repository.provider, 'gitee');
  base.meta.repository = { url: 'https://gitlab.com/Team/Group/repo.git', revision: 'a'.repeat(40) };
  head.meta.repository = { url: 'git@gitlab.com:team/group/repo', revision: 'b'.repeat(40) };
  assert.equal(compareArchitecture(base, head, { baseVerified: true, headVerified: true }).proofLevel, 'revision-pinned');
  base.meta.repository = { url: 'https://git.internal/Team/repo', revision: 'a'.repeat(40), provider: 'gitlab' };
  head.meta.repository = { url: 'git@git.internal:Team/repo.git', revision: 'b'.repeat(40), provider: 'gitlab' };
  assert.equal(compareArchitecture(base, head, { baseVerified: true, headVerified: true }).proofLevel, 'revision-pinned');
  head.meta.repository = { url: 'git@git.internal:Team/repo.git', revision: 'b'.repeat(40), link_mode: 'local-only' };
  assert.throws(() => compareArchitecture(base, head), (error) => error.code === 'delta/repository-mismatch');
});

test('portable compare preserves literal SCP paths and rejects different Git locations', () => {
  const base = read(baseFixture);
  const head = read(headFixture);
  for (const [url, other] of [
    ['git@git.internal:Team/repo', 'ssh://git@git.internal/Team/repo'],
    ['git@git.internal:Team/repo%41', 'git@git.internal:Team/repoA'],
    ['git@git.internal:Team/repo.git.git', 'git@git.internal:Team/repo.git'],
  ]) {
    base.meta.repository = { url, revision: 'a'.repeat(40), link_mode: 'local-only' };
    head.meta.repository = { url: other, revision: 'b'.repeat(40), link_mode: 'local-only' };
    const canonical = canonicalArchitectureJson(base);
    assert.equal(JSON.parse(canonical).meta.repository.url, url);
    assert.equal(canonicalArchitectureJson(JSON.parse(canonical)), canonical);
    assert.throws(() => compareArchitecture(base, head), (error) => error.code === 'delta/repository-mismatch');
    head.meta.repository.url = url;
    assert.equal(compareArchitecture(base, head, { baseVerified: true, headVerified: true }).proofLevel, 'revision-pinned');
  }
});

test('compare CLI writes a deterministic three-state artifact and complete sidecar receipt', async () => {
  const first = path.join(tmp, 'first.html');
  const second = path.join(tmp, 'second.html');
  const result = await runFast(['compare', 'architecture', baseFixture, headFixture, first, '--json']);
  assert.equal(result.status, 0, result.stderr);
  const repeat = await runFast(['compare', 'architecture', baseFixture, headFixture, second, '--json']);
  assert.equal(repeat.status, 0, repeat.stderr);
  const replacement = await runFast(['compare', 'architecture', baseFixture, headFixture, first, '--json']);
  assert.equal(replacement.status, 0, replacement.stderr);
  assert.equal(
    fs.readdirSync(tmp).some((entry) => entry.startsWith('.archify-compare-')),
    false,
    'successful replacement must remove only its identity-bound staging entries',
  );

  const firstHtml = fs.readFileSync(first, 'utf8');
  const secondHtml = fs.readFileSync(second, 'utf8');
  assert.equal(firstHtml, secondHtml);
  assert.equal((firstHtml.match(/<section class="canvas" data-view=/g) || []).length, 3);
  assert.match(firstHtml, /data-view="delta">/);
  assert.match(firstHtml, /data-node-id="cache"[^>]+data-delta-state="removed"/);
  assert.match(firstHtml, /data-node-id="fraud"[^>]+data-delta-state="added"/);
  assert.match(firstHtml, /data-node-id="queue"[^>]+data-delta-state="moved-from"/);
  const oldQueue = firstHtml.split('id="delta-base-node-queue"')[1].split('class="delta-node-marker"')[0];
  assert.match(oldQueue, /<title>Order Events/);
  assert.match(oldQueue, /class="c-messagebus"/);
  assert.doesNotMatch(oldQueue, /data-semantic-sigil|<text /, 'the overlapping old position must not leave clipped text or a second tile');
  assert.match(firstHtml, /aria-label="Authored change review"/);
  assert.equal((firstHtml.match(/class="change-row"/g) || []).length, 11);
  assert.match(firstHtml, /data-change-key="component:fraud"/);
  assert.match(firstHtml, /data-change-key="relationship:authorize-payment"/);
  assert.match(firstHtml, /data-change-key="boundary:region:Production region"/);
  assert.match(firstHtml, /data-change-target-signature="[^"]+"/);
  assert.match(firstHtml, /data-delta-boundary-key="region:Production region"/);
  assert.equal((firstHtml.match(/class="snapshot-frame"/g) || []).length, 2);
  assert.match(firstHtml, /title="Before architecture explorer"/);
  assert.match(firstHtml, /title="After architecture explorer"/);
  assert.match(firstHtml, /id="export-svg"[^>]*>Export SVG</);
  assert.match(firstHtml, /id="share-card"[^>]*>Share Card</);
  assert.match(firstHtml, /window\.Archify\.deltaExport = \{ canonicalSvg: canonicalDeltaSvg, shareCard/);
  assert.match(firstHtml, /canvas\.width = 1200;[\s\S]*canvas\.height = 630;/);
  assert.match(firstHtml, /structural-frame.*stroke:var\(--delta\)!important/);
  assert.match(firstHtml, /structural-frame.*data-delta-state="changed".*stroke-dasharray:2 3!important/);
  assert.match(firstHtml, /data-delta-boundary-state="added".*fill:#34d399!important/);
  assert.match(firstHtml, /delta-boundary-marker\[data-delta-state\]\{color:var\(--delta\)\}/);
  assert.match(firstHtml, /No authored architecture changes ·.*movementSummary/);
  assert.doesNotMatch(firstHtml, /provenance unchanged/);
  assert.match(firstHtml, /font-family:"JetBrains Mono",ui-monospace/);
  assert.doesNotMatch(firstHtml, /font-family:Inter|body\{min-width:1080px/);
  assert.match(firstHtml, /@media\(max-width:760px\)/);
  assert.match(firstHtml, /\.canvas svg\{min-width:720px;max-height:none\}/);
  assert.match(firstHtml, /\.changes\{overflow-x:auto\}/);
  assert.match(firstHtml, /const REVIEW_DWELL_MS = 1400;/);
  assert.match(firstHtml, /prefers-reduced-motion: reduce/);
  assert.match(firstHtml, /:not\(\[data-delta-review-current\]\)/);
  assert.match(firstHtml, /--review-same-opacity:1;--review-change-opacity:1/);
  assert.match(firstHtml, /--d-focus:#006b8f/);
  assert.match(firstHtml, /document\.querySelectorAll\('#archify-compare-receipt'\)\.length !== 1/);
  assert.match(firstHtml, /targetsMatch\(reviewSources\[index\], row, matches\)/);
  assert.match(firstHtml, /document\.addEventListener\('visibilitychange'/);
  assert.match(firstHtml, /window\.addEventListener\('beforeprint', overview\)/);
  assert.match(firstHtml, /aria-current', 'step'/);
  assert.match(firstHtml, /event\.key === 'Enter' \|\| event\.key === ' '/);
  const deltaShell = firstHtml.replace(/<iframe\b[^>]*><\/iframe>/g, '');
  assert.doesNotMatch(deltaShell, /localStorage|sessionStorage|history\.(?:pushState|replaceState)/);
  assert.doesNotMatch(deltaShell, /setInterval\(/);
  assert.doesNotMatch(deltaShell, /\b(?:SAFE|LOW RISK|MERGEABLE|NO IMPACT|VERIFIED PR)\b/i);

  const receipt = JSON.parse(result.stdout);
  const sidecar = read(path.join(tmp, 'first.receipt.json'));
  assert.deepEqual(sidecar, receipt);
  assert.equal(receipt.artifact.sha256, JSON.parse(repeat.stdout).artifact.sha256);
  assert.equal(receipt.validation.checksPassed, receipt.validation.checkCount);
  assert.equal(receipt.completeness, 'complete');
  assert.equal(JSON.stringify(receipt).includes(tmp), false);
  assert.deepEqual(validateArchitectureDeltaHtml(firstHtml, receipt), { ok: true, checksPassed: 10, checkCount: 10 });
});

test('compare --no-embed-snapshots omits srcdoc iframes and deduplicates artifact CSS', async () => {
  const output = path.join(tmp, 'lightweight-delta.html');
  const receiptPath = path.join(tmp, 'lightweight-delta.receipt.json');
  const result = await runFast([
    'compare',
    'architecture',
    baseFixture,
    headFixture,
    output,
    '--receipt',
    receiptPath,
    '--no-embed-snapshots',
    '--json',
  ]);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(output, 'utf8');
  const receipt = JSON.parse(result.stdout);
  assert.deepEqual(read(receiptPath), receipt);
  assert.equal((html.match(/class="snapshot-frame"/g) || []).length, 0);
  assert.doesNotMatch(html, /<iframe\b/i);
  assert.doesNotMatch(html, /const exportCss = "/);
  assert.match(html, /<style id="archify-artifact-styles">/);
  assert.match(html, /document\.getElementById\('archify-artifact-styles'\)\?\.textContent/);
  assert.equal(receipt.validation.checksPassed, receipt.validation.checkCount);
  assert.deepEqual(validateArchitectureDeltaHtml(html, receipt, { embedSnapshots: false }), { ok: true, checksPassed: 10, checkCount: 10 });
  assert.throws(
    () => validateArchitectureDeltaHtml(html, receipt, { embedSnapshots: true }),
    (error) => error instanceof ArchitectureDeltaError && error.code === 'delta/artifact-invalid',
  );
});

test('compare cleanup preserves an unexpected claimant in private staging', () => {
  const caseRoot = fs.mkdtempSync(path.join(tmp, 'compare-staging-claimant-'));
  const output = path.join(caseRoot, 'delta.html');
  const wrapper = path.join(caseRoot, 'claim-compare-staging.mjs');
  fs.writeFileSync(wrapper, `
import fs from 'node:fs';
import path from 'node:path';
const rmdirSync = fs.rmdirSync.bind(fs);
let claimed = false;
fs.rmdirSync = (directory, ...args) => {
  if (!claimed && path.basename(String(directory)).startsWith('.archify-compare-')) {
    claimed = true;
    fs.writeFileSync(path.join(directory, 'unknown-claimant.txt'), 'preserve compare claimant');
  }
  return rmdirSync(directory, ...args);
};
process.argv = [process.execPath, ${JSON.stringify(cli)}, 'compare', 'architecture', ${JSON.stringify(baseFixture)}, ${JSON.stringify(headFixture)}, ${JSON.stringify(output)}, '--json'];
await import(${JSON.stringify(pathToFileURL(cli).href)});
`);

  const compared = spawnSync(process.execPath, [wrapper], { cwd: skillRoot, encoding: 'utf8' });

  assert.equal(compared.status, 0, compared.stderr || compared.stdout);
  assert.match(compared.stderr, /Warning: could not remove compare staging directory/);
  const claimant = fs.readdirSync(caseRoot, { recursive: true })
    .map((entry) => path.join(caseRoot, entry))
    .find((entry) => path.basename(entry) === 'unknown-claimant.txt');
  assert.ok(claimant);
  assert.equal(fs.readFileSync(claimant, 'utf8'), 'preserve compare claimant');
});

test('compare default receipts preserve distinct HTML extension spellings only when the filesystem does', async () => {
  const caseRoot = fs.mkdtempSync(path.join(tmp, 'compare-receipt-extension-case-'));
  const lower = path.join(caseRoot, 'delta.html');
  const upper = path.join(caseRoot, 'delta.HTML');
  const lowerResult = await runFast(['compare', 'architecture', baseFixture, headFixture, lower, '--json']);
  assert.equal(lowerResult.status, 0, lowerResult.stderr);
  const aliases = fs.existsSync(upper);
  const upperResult = await runFast(['compare', 'architecture', baseFixture, headFixture, upper, '--json']);
  assert.equal(upperResult.status, 0, upperResult.stderr);

  const receipts = fs.readdirSync(caseRoot).filter((name) => name.endsWith('.receipt.json'));
  if (aliases) {
    assert.deepEqual(receipts, ['delta.receipt.json']);
  } else {
    assert.equal(receipts.length, 2);
    assert.ok(receipts.includes('delta.receipt.json'));
    assert.match(
      receipts.find((name) => name !== 'delta.receipt.json'),
      /^delta\.HTML\.~archify-[0-9a-f]{64}\.receipt\.json$/u,
    );
  }
});

test('compare prepares a missing nested parent before deriving its default receipt', async () => {
  const caseRoot = fs.mkdtempSync(path.join(tmp, 'compare-receipt-nested-parent-'));
  const output = path.join(caseRoot, 'nested', 'delta.html');
  const result = await runFast(['compare', 'architecture', baseFixture, headFixture, output, '--json']);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(fs.existsSync(output), true);
  assert.equal(fs.existsSync(path.join(path.dirname(output), 'delta.receipt.json')), true);
});

test('compare validates an explicit receipt directory before preparing a missing output parent', async () => {
  const caseRoot = fs.mkdtempSync(path.join(tmp, 'compare-explicit-receipt-parent-'));
  const outputDirectory = path.join(caseRoot, 'artifact');
  const receiptDirectory = path.join(caseRoot, 'receipt');
  const output = path.join(outputDirectory, 'delta.html');
  const receiptPath = path.join(receiptDirectory, 'delta.json');
  const result = await runFast([
    'compare', 'architecture', baseFixture, headFixture, output,
    '--receipt', receiptPath, '--json',
  ]);

  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).diagnostics[0].code, 'delta/receipt-directory');
  assert.equal(fs.existsSync(outputDirectory), false);
  assert.equal(fs.existsSync(receiptDirectory), false);
});

test('compare rejects an indeterminate default receipt namespace before creating outputs', () => {
  const caseRoot = fs.mkdtempSync(path.join(tmp, 'compare-receipt-unknown-'));
  const outputDirectory = path.join(caseRoot, 'nested');
  const output = path.join(outputDirectory, `${'A'.repeat(225)}.html`);
  const wrapper = path.join(caseRoot, 'deny-sidecar-probe.mjs');
  fs.writeFileSync(wrapper, `
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
const openSync = fs.openSync;
fs.openSync = (file, ...args) => {
  if (path.basename(String(file)).startsWith('.archify-path-semantics-')) {
    const error = new Error('synthetic sidecar probe denial');
    error.code = 'EACCES';
    throw error;
  }
  return openSync(file, ...args);
};
syncBuiltinESMExports();
process.argv = [process.execPath, ${JSON.stringify(cli)}, 'compare', 'architecture', ${JSON.stringify(baseFixture)}, ${JSON.stringify(headFixture)}, ${JSON.stringify(output)}, '--json'];
await import(${JSON.stringify(pathToFileURL(cli).href)});
`);

  const rejected = spawnSync(process.execPath, [wrapper], { cwd: caseRoot, encoding: 'utf8' });
  assert.notEqual(rejected.status, 0, rejected.stderr || rejected.stdout);
  const receipt = JSON.parse(rejected.stdout);
  assert.equal(receipt.diagnostics[0].code, 'delta/receipt-namespace-indeterminate');
  assert.equal(
    receipt.diagnostics[0].evidence.pathIdentity.code,
    'sidecar-case-semantics-indeterminate',
  );
  assert.equal(fs.existsSync(output), false);
  assert.deepEqual(fs.readdirSync(outputDirectory), []);
});

test('checked-in Checkout compare artifact is reproducible from its authoritative inputs', async () => {
  const artifact = path.join(tmp, 'checked-artifact.html');
  const receipt = path.join(tmp, 'checked-artifact.receipt.json');
  const result = await runFast([
    'compare',
    'architecture',
    baseFixture,
    headFixture,
    artifact,
    '--receipt',
    receipt,
    '--quality',
    'showcase',
    '--json',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(artifact, 'utf8'), fs.readFileSync(checkedArtifact, 'utf8'));
  assert.deepEqual(read(receipt), read(checkedReceipt));
});

test('compare artifact exports standalone SVG with a UTF-8 XML declaration', async () => {
  const output = path.join(tmp, 'utf8-export.html');
  const result = await runFast(['compare', 'architecture', baseFixture, headFixture, output, '--json']);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(output, 'utf8');
  assert.ok(
    html.includes(`'<?xml version="1.0" encoding="UTF-8"?>\\n' + new XMLSerializer().serializeToString(clone)`),
    'the exported standalone SVG must declare its UTF-8 encoding',
  );
});

test('artifact validation binds the embedded compare receipt and each navigator row to the published receipt', async () => {
  const output = path.join(tmp, 'review-markup.html');
  const result = await runFast(['compare', 'architecture', baseFixture, headFixture, output, '--json']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const receipt = JSON.parse(result.stdout);
  const html = fs.readFileSync(output, 'utf8');
  const embedded = /(<script id="archify-compare-receipt" type="application\/json">)([\s\S]*?)(<\/script>)/;
  const match = html.match(embedded);
  assert.ok(match);
  const projected = JSON.parse(match[2]);
  assert.equal(validateArchitectureDeltaHtml(html, receipt).ok, true);
  assert.equal(validateArchitectureDeltaHtml(html, projected).ok, true);
  const rowPattern = /<button class="change-row"[^>]*>[\s\S]*?<\/button>/g;
  const [first, second] = html.match(rowPattern);
  assert.ok(second);
  const withReceipt = (body) => html.replace(embedded, (_, open, _content, close) => open + body + close);
  const { artifact, validation, ...fullComparison } = receipt;
  assert.ok(fullComparison.head.rawSha256);
  assert.equal(validateArchitectureDeltaHtml(withReceipt(JSON.stringify(fullComparison)), receipt).ok, true);
  const equivalentMarkup = html
    .replace('<script id="archify-compare-receipt" type="application/json">', "<script type='application/json' id='archify-compare-receipt'>")
    .replace(first, first.replace('class="change-row"', 'class="change-row extra-class"'));
  assert.equal(validateArchitectureDeltaHtml(equivalentMarkup, receipt).ok, true);
  const receiptMismatch = /embedded compare receipt does not match/;
  const rowMismatch = /conflicting change row metadata/;
  const badArtifacts = [
    ['invalid JSON', withReceipt('{'), receiptMismatch],
    ['different changes', withReceipt(JSON.stringify({ ...projected, changes: { ...projected.changes, components: [] } })), receiptMismatch],
    ['sidecar fields', withReceipt(JSON.stringify(receipt)), receiptMismatch],
    ['wrong receipt type', html.replace(match[0], match[0].replace('type="application/json"', 'type="text/plain"')), /expected exactly one embedded compare receipt/],
    ['iframe receipt ID', html.replace('<iframe ', '<iframe id="archify-compare-receipt" '), /expected exactly one embedded compare receipt/],
    ['iframe change row', html.replace(first, `<iframe class="change-row"></iframe>${first}`), /change navigator row count/],
    ['wrong element', html.replace(first, first.replace(/^<button/, '<div').replace(/<\/button>$/, '</div>')), rowMismatch],
    ['reordered rows', html.replace(rowPattern, row => row === first ? second : row === second ? first : row), rowMismatch],
    ['missing row', html.replace(first, ''), /change navigator row count/],
  ];
  for (const attribute of ['index', 'key', 'kind', 'id', 'label', 'status', 'classifications', 'target-signature']) {
    const pattern = new RegExp(`data-change-${attribute}="[^"]*"`);
    assert.match(first, pattern);
    badArtifacts.push([
      attribute,
      html.replace(first, first.replace(pattern, `data-change-${attribute}="bad-value"`)),
      attribute === 'target-signature' ? /ambiguous Delta target signature/ : rowMismatch,
    ]);
  }
  for (const [label, changed, reason] of badArtifacts) {
    assert.notEqual(changed, html, label);
    assert.throws(
      () => validateArchitectureDeltaHtml(changed, receipt),
      (error) => error instanceof ArchitectureDeltaError && error.code === 'delta/artifact-invalid'
        && error.details.failures.some(failure => reason.test(failure)),
      label,
    );
  }
});

test('artifact validation fails closed on missing, duplicate, or self-blessed review identity', async () => {
  const output = path.join(tmp, 'review-identity.html');
  const result = await runFast(['compare', 'architecture', baseFixture, headFixture, output, '--json']);
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  const html = fs.readFileSync(output, 'utf8');
  const deltaSection = html.match(/<section class="canvas" data-view="delta">([\s\S]*?)<\/section>/)?.[1];
  assert.ok(deltaSection);
  const fraudTag = deltaSection.match(/<g\s+[^>]*\bdata-node-id="fraud"[^>]*>/)?.[0];
  assert.ok(fraudTag);

  const missing = html.replace(fraudTag, fraudTag.replace('data-node-id="fraud"', 'data-node-id="tampered"'));
  assert.throws(
    () => validateArchitectureDeltaHtml(missing, receipt),
    (error) => error instanceof ArchitectureDeltaError
      && error.code === 'delta/artifact-invalid'
      && error.details.failures.includes('ambiguous Delta identity component:fraud'),
  );

  const duplicate = html.replace(fraudTag, `${fraudTag}${fraudTag}`);
  assert.throws(
    () => validateArchitectureDeltaHtml(duplicate, receipt),
    (error) => error instanceof ArchitectureDeltaError
      && error.code === 'delta/artifact-invalid'
      && error.details.failures.includes('ambiguous Delta identity component:fraud'),
  );

  const relationshipGroup = deltaSection.match(/<g\s+[^>]*\bdata-edge-id="fraud-check"[^>]*>[\s\S]*?<\/g>/)?.[0];
  assert.ok(relationshipGroup);
  const duplicateCompanion = html.replace(relationshipGroup, `${relationshipGroup}${relationshipGroup}`);
  assert.throws(
    () => validateArchitectureDeltaHtml(duplicateCompanion, receipt),
    (error) => error instanceof ArchitectureDeltaError
      && error.code === 'delta/artifact-invalid'
      && error.details.failures.includes('ambiguous Delta target signature relationship:fraud-check'),
  );

  const duplicateRowTag = duplicateCompanion.match(/<button class="change-row"[^>]*data-change-key="relationship:fraud-check"[^>]*>/)?.[0];
  const storedSignature = duplicateRowTag?.match(/data-change-target-signature="([^"]+)"/)?.[1];
  assert.ok(duplicateRowTag && storedSignature);
  const selfBlessedSignature = [...storedSignature.split('|'), 'g:added:topology'].sort().join('|');
  const selfBlessed = duplicateCompanion.replace(
    duplicateRowTag,
    duplicateRowTag.replace(`data-change-target-signature="${storedSignature}"`, `data-change-target-signature="${selfBlessedSignature}"`),
  );
  assert.throws(
    () => validateArchitectureDeltaHtml(selfBlessed, receipt),
    (error) => error instanceof ArchitectureDeltaError
      && error.code === 'delta/artifact-invalid'
      && error.details.failures.includes('ambiguous Delta target signature relationship:fraud-check'),
  );

  const missingCompanionState = html.replace(
    relationshipGroup,
    relationshipGroup.replace(/\sdata-delta-state="[^"]+"/, ''),
  );
  assert.throws(
    () => validateArchitectureDeltaHtml(missingCompanionState, receipt),
    (error) => error instanceof ArchitectureDeltaError
      && error.code === 'delta/artifact-invalid'
      && error.details.failures.includes('missing Delta target state relationship:fraud-check'),
  );

  const receiptNode = html.match(/<script id="archify-compare-receipt"[\s\S]*?<\/script>/)?.[0];
  assert.ok(receiptNode);
  const duplicateReceipt = html.replace(receiptNode, `${receiptNode}${receiptNode}`);
  assert.throws(
    () => validateArchitectureDeltaHtml(duplicateReceipt, receipt),
    (error) => error instanceof ArchitectureDeltaError
      && error.code === 'delta/artifact-invalid'
      && error.details.failures.includes('expected exactly one embedded compare receipt'),
  );

  const extraDeltaSvg = html.replace(
    '<section class="canvas" data-view="delta">',
    '<section class="canvas" data-view="delta"><svg viewBox="0 0 1 1"></svg>',
  );
  assert.throws(
    () => validateArchitectureDeltaHtml(extraDeltaSvg, receipt),
    (error) => error instanceof ArchitectureDeltaError
      && error.code === 'delta/artifact-invalid'
      && error.details.failures.includes('expected exactly one root SVG in the Delta canvas'),
  );
});

test('formatting-only input changes raw proof but not semantic hash or artifact bytes', async () => {
  const reorderedPath = path.join(tmp, 'reordered-base.json');
  const reordered = read(baseFixture);
  reordered.components.reverse();
  reordered.connections.reverse();
  reordered.boundaries.forEach((boundary) => boundary.wraps.reverse());
  fs.writeFileSync(reorderedPath, JSON.stringify(reordered, null, 4));

  const originalOut = path.join(tmp, 'canonical-original.html');
  const reorderedOut = path.join(tmp, 'canonical-reordered.html');
  const original = await runFast(['compare', 'architecture', baseFixture, headFixture, originalOut, '--json']);
  const changed = await runFast(['compare', 'architecture', reorderedPath, headFixture, reorderedOut, '--json']);
  assert.equal(original.status, 0, original.stderr);
  assert.equal(changed.status, 0, changed.stderr);
  const originalReceipt = JSON.parse(original.stdout);
  const changedReceipt = JSON.parse(changed.stdout);
  assert.notEqual(originalReceipt.base.rawSha256, changedReceipt.base.rawSha256);
  assert.equal(originalReceipt.base.semanticSha256, changedReceipt.base.semanticSha256);
  assert.equal(fs.readFileSync(originalOut, 'utf8'), fs.readFileSync(reorderedOut, 'utf8'));
  assert.equal(originalReceipt.artifact.sha256, changedReceipt.artifact.sha256);
});

test('compare failure preserves an existing trusted artifact', async () => {
  const invalid = read(headFixture);
  delete invalid.connections[0].id;
  const invalidPath = path.join(tmp, 'invalid-head.json');
  const output = path.join(tmp, 'preserved.html');
  fs.writeFileSync(invalidPath, JSON.stringify(invalid));
  fs.writeFileSync(output, 'trusted artifact');

  const result = await runFast(['compare', 'architecture', baseFixture, invalidPath, output, '--json']);
  assert.notEqual(result.status, 0);
  assert.equal(fs.readFileSync(output, 'utf8'), 'trusted artifact');
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.diagnostics[0].code, 'delta/relationship-id-required');
  assert.equal(fs.existsSync(path.join(tmp, 'preserved.receipt.json')), false);
});

test('compare validates raw snapshots before canonicalization can discard invalid fields', async () => {
  const invalid = read(baseFixture);
  invalid.unknown_top_level_fact = true;
  const invalidPath = path.join(tmp, 'invalid-raw-base.json');
  const output = path.join(tmp, 'invalid-raw-base.html');
  fs.writeFileSync(invalidPath, JSON.stringify(invalid));

  const result = await runFast(['compare', 'architecture', invalidPath, headFixture, output, '--json']);
  assert.notEqual(result.status, 0);
  assert.equal(fs.existsSync(output), false);
  assert.equal(fs.existsSync(path.join(tmp, 'invalid-raw-base.receipt.json')), false);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.diagnostics[0].code, 'schema/additionalProperties');
  assert.equal(receipt.diagnostics[0].subject.side, 'base');
  assert.equal(receipt.diagnostics[0].subject.path, '/');
  assert.equal(receipt.diagnostics[0].evidence.additionalProperty, 'unknown_top_level_fact');
});

test('compare returns the complete verified repair bundle for either authored snapshot', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Order intake', output: 'intake.html', viewBox: [620, 420] },
    components: [
      { id: 'client', type: 'frontend', label: 'Client', pos: [70, 75], size: [120, 64] },
      { id: 'orders', type: 'backend', label: 'Orders', pos: [350, 75], size: [120, 64] },
      { id: 'audit', type: 'backend', label: 'Audit', pos: [350, 240], size: [120, 64] },
    ],
    connections: [
      { id: 'order', from: 'client', to: 'orders', label: 'Submit' },
      { id: 'record', from: 'client', to: 'audit', label: 'Record' },
    ],
    boundaries: [{ kind: 'region', label: 'Audit region', wraps: ['audit'] }],
  };
  const valid = path.join(tmp, 'repair-control.json');
  fs.writeFileSync(valid, JSON.stringify(diagram));
  const broken = structuredClone(diagram);
  broken.boundaries[0].wraps[0] = 'auidt';
  broken.connections[0].to = 'ordres';
  const expectedPaths = ['/boundaries/0/wraps/0', '/connections/0/to'];

  for (const side of ['base', 'head']) {
    const caseRoot = fs.mkdtempSync(path.join(tmp, 'reference-repair-'));
    const input = path.join(caseRoot, 'broken.json');
    const output = path.join(caseRoot, 'review.html');
    const receiptPath = path.join(caseRoot, 'review.receipt.json');
    fs.writeFileSync(input, JSON.stringify(broken));
    const snapshots = side === 'base' ? [input, valid] : [valid, input];
    const args = ['compare', 'architecture', ...snapshots, output, '--json'];
    const failure = await runFast(args);
    assert.equal(failure.status, 1, failure.stdout + failure.stderr);
    const { diagnostics } = JSON.parse(failure.stdout);
    assert.deepEqual(diagnostics.map(({ subject }) => subject.path), expectedPaths);
    for (const { subject } of diagnostics) {
      assert.equal(subject.side, side);
      assert.equal(subject.input, input);
    }
    const [sibling, primary] = diagnostics;
    const repair = primary.evidence.verifiedRepair;
    assert.equal(repair.kind, 'optional-reference-bundle');
    assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
    assert.deepEqual(repair.changes.map(({ path }) => path).sort(), expectedPaths);
    assert.equal(fs.existsSync(output), false);
    assert.equal(fs.existsSync(receiptPath), false);

    const repaired = read(input);
    applyRepairChanges(repaired, repair.changes);
    fs.writeFileSync(input, JSON.stringify(repaired));
    const retry = await runFast(args);
    assert.equal(retry.status, 0, retry.stdout + retry.stderr);
    assert.equal(read(receiptPath).ok, true);
    assert.ok(fs.existsSync(output));
  }
});

test('compare rejects either unsupported target before staging a trusted pair', async () => {
  const caseRoot = fs.mkdtempSync(path.join(tmp, 'pair-target-'));
  const output = path.join(caseRoot, 'review.html');
  const receiptPath = path.join(caseRoot, 'review.receipt.json');
  fs.writeFileSync(output, 'trusted html');
  fs.mkdirSync(receiptPath);

  const result = await runFast([
    'compare', 'architecture', baseFixture, headFixture, output,
    '--receipt', receiptPath, '--json',
  ]);

  assert.notEqual(result.status, 0);
  assert.equal(fs.readFileSync(output, 'utf8'), 'trusted html');
  assert.equal(fs.statSync(receiptPath).isDirectory(), true);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.stage, 'prepare');
  assert.equal(failure.diagnostics[0].code, 'output/target-not-regular-file');
  assert.equal(failure.diagnostics[0].evidence.atomicOutput.code, 'target-not-regular-file');
  assert.equal(failure.diagnostics[0].evidence.atomicOutput.entryType, 'directory');
});

for (const side of ['base', 'head']) {
  for (const initiallyValid of [true, false]) {
    test(`compare validates captured ${side} bytes when the original becomes ${initiallyValid ? 'invalid' : 'valid'}`, () => {
      const caseRoot = fs.mkdtempSync(path.join(tmp, 'snapshot-'));
      const input = path.join(caseRoot, `${side}.json`);
      const output = path.join(caseRoot, 'delta.html');
      const receiptPath = path.join(caseRoot, 'delta.receipt.json');
      const valid = read(side === 'base' ? baseFixture : headFixture);
      const invalid = { ...valid, unknown_top_level_fact: true };
      const captured = Buffer.from(JSON.stringify(initiallyValid ? valid : invalid));
      const replacement = JSON.stringify(initiallyValid ? invalid : valid);
      fs.writeFileSync(input, captured);
      fs.writeFileSync(output, 'trusted html');
      fs.writeFileSync(receiptPath, 'trusted receipt');
      const preload = path.join(caseRoot, 'replace-after-read.cjs');
      // 在首次读取返回时替换原文件，避免依赖定时竞争或平台专用 FIFO。
      fs.writeFileSync(preload, `
        const fs = require('node:fs');
        const originalRead = fs.readFileSync;
        fs.readFileSync = function(file, ...args) {
          const bytes = originalRead.call(this, file, ...args);
          if (file === ${JSON.stringify(input)}) {
            fs.readFileSync = originalRead;
            fs.writeFileSync(file, ${JSON.stringify(replacement)});
          }
          return bytes;
        };
      `);
      const result = spawnSync(process.execPath, [
        '--require', preload, cli, 'compare', 'architecture',
        side === 'base' ? input : baseFixture,
        side === 'head' ? input : headFixture, output, '--json',
      ], { cwd: skillRoot, encoding: 'utf8', timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(fs.readFileSync(input, 'utf8'), replacement);
      const receipt = JSON.parse(result.stdout);
      if (initiallyValid) {
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.equal(receipt.ok, true);
        assert.equal(receipt[side].rawSha256, createHash('sha256').update(captured).digest('hex'));
        assert.equal(receipt[side].bytes, captured.byteLength);
        assert.deepEqual(read(receiptPath), receipt);
      } else {
        assert.notEqual(result.status, 0);
        assert.equal(receipt.ok, false);
        assert.equal(receipt.diagnostics[0].code, 'schema/additionalProperties');
        assert.equal(receipt.diagnostics[0].subject.side, side);
        assert.equal(fs.readFileSync(output, 'utf8'), 'trusted html');
        assert.equal(fs.readFileSync(receiptPath, 'utf8'), 'trusted receipt');
      }
      assert.equal(fs.readdirSync(caseRoot).some(name => name.startsWith('.archify-compare-')), false);
    });
  }
}

for (const side of ['base', 'head']) {
  test(`compare reports a ${side} snapshot write failure as a preparation error`, () => {
    const caseRoot = fs.mkdtempSync(path.join(tmp, 'snapshot-write-'));
    const output = path.join(caseRoot, 'delta.html');
    const receiptPath = path.join(caseRoot, 'delta.receipt.json');
    fs.writeFileSync(output, 'trusted html');
    fs.writeFileSync(receiptPath, 'trusted receipt');
    const preload = path.join(caseRoot, 'fail-snapshot-write.cjs');
    fs.writeFileSync(preload, `
      const fs = require('node:fs');
      const originalWrite = fs.writeFileSync;
      fs.writeFileSync = function(file, ...args) {
        if (String(file).endsWith(${JSON.stringify(`${side}.snapshot.json`)})) {
          const error = new Error('simulated snapshot write failure');
          error.code = 'ENOSPC';
          throw error;
        }
        return originalWrite.call(this, file, ...args);
      };
    `);

    const result = spawnSync(process.execPath, [
      '--require', preload, cli, 'compare', 'architecture',
      baseFixture, headFixture, output, '--json',
    ], { cwd: skillRoot, encoding: 'utf8', timeout: 30000 });

    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    const failure = JSON.parse(result.stdout);
    assert.equal(failure.stage, 'prepare');
    assert.equal(failure.diagnostics[0].code, 'delta/freeze-snapshot');
    assert.equal(failure.diagnostics[0].subject.side, side);
    assert.equal(failure.diagnostics[0].evidence.systemCode, 'ENOSPC');
    assert.match(failure.diagnostics[0].evidence.reason, /simulated snapshot write failure/);
    assert.deepEqual(failure.diagnostics[0].supportedFixes, [
      'choose a writable compare output directory on the target filesystem',
    ]);
    assert.equal(fs.readFileSync(output, 'utf8'), 'trusted html');
    assert.equal(fs.readFileSync(receiptPath, 'utf8'), 'trusted receipt');
    assert.equal(fs.readdirSync(caseRoot).some(name => name.startsWith('.archify-compare-')), false);
  });
}
