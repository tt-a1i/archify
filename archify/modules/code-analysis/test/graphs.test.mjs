// graphs: hand-verified module graph for the synthetic fixture, through the
// library stages (extract → graphs) the button runs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { test } from 'node:test';
import { BAUIFY_ROOT } from './helpers.mjs';
import { extractFacts, buildGraph } from '../lib/analysis.mjs';
import { buildModuleGraph } from '../graphs/module.mjs';
import { schemaErrors } from '../schemas/index.mjs';

const FIXTURE = path.join(BAUIFY_ROOT, 'test', 'fixtures', 'ts-basic');

test('graphs: the synthetic fixture folds into a hand-verified two-module graph', () => {
  const { facts, config } = extractFacts(FIXTURE, { language: 'ts' });
  const graph = buildGraph(facts, config);
  assert.deepEqual(graph.excluded, { roles: ['generated', 'test'], files: 2 });
  assert.deepEqual(graph.modules.map((m) => [m.id, m.files, m.fanIn, m.fanOut, m.instability]), [
    ['src', 1, 0, 1, 1],
    ['src-lib', 2, 1, 0, 0],
  ]);
  // src/index.mjs → helper (static + export) and lazy (dynamic): three file edges, one module edge.
  assert.deepEqual(graph.edges.map((e) => [e.from, e.to, e.weight, e.kinds]), [
    ['src', 'src-lib', 3, { dynamic: 1, eager: 2, export: 1, lazy: 1, static: 1 }],
  ]);
  assert.equal(graph.edges[0].evidence.length, 3);
  assert.deepEqual(schemaErrors('module-graph', graph), []);
  graph.modules[0].fanOut = graph.edges[0].weight;
  graph.modules[1].fanIn = 0;
  assert.deepEqual(schemaErrors('module-graph', graph).map(({ path, message }) => [path, message]), [
    ['/modules/0/fanOut', 'must match graph edge counts'],
    ['/modules/1/fanIn', 'must match graph edge counts'],
  ]);
});

test('graphs: explicit groups win over depth, and a deeper package folds into its depth-level ancestor', () => {
  const { facts } = extractFacts(FIXTURE, { language: 'ts' });
  const grouped = buildModuleGraph(facts, { modules: { groups: { everything: ['src/**'] } } });
  assert.deepEqual(grouped.modules.map((m) => m.id), ['everything']);
  assert.deepEqual(grouped.edges, []);
  const depth1 = buildModuleGraph(facts, { modules: { depth: 1 } });
  assert.deepEqual(depth1.modules.map((m) => m.id), ['src']);
});

test('graphs: module IDs reserve existing suffixes and entries use import, basename, and path order', () => {
  const suffix = key => createHash('sha256').update(key).digest('hex').slice(0, 12);
  const reserved = `foo-bar-${suffix('Foo Bar')}`;
  const files = [
    'team/main.py', 'team/index.py', 'team/z.py', 'team/cli.py', 'team/a.py',
    'Foo Bar/a.py', 'foo-bar/b.py', `${reserved}/c.py`,
    'root.py', 'root/nested.py',
  ].map(path => ({ path, role: 'source', loc: 1 }));
  const imports = [
    ['root.py', 'team/z.py'], ['root.py', 'team/z.py'], ['root.py', 'team/index.py'],
    ['root.py', 'team/cli.py'], ['root.py', 'team/a.py'], ['team/main.py', 'team/index.py'],
  ].map(([from, to], index) => ({ from, to, line: index + 1, kind: 'static', resolved: true }));
  const facts = { repository: { language: 'py' }, files, imports };
  const config = { modules: { groups: { '': 'root/**' } } };
  const graph = buildModuleGraph(facts, config);
  const expected = [
    [reserved, reserved, reserved, [`${reserved}/c.py`]],
    [`${reserved}-x`, 'Foo Bar', 'Foo Bar', ['Foo Bar/a.py']],
    [`foo-bar-${suffix('foo-bar')}`, 'foo-bar', 'foo-bar', ['foo-bar/b.py']],
    [`root-${suffix('')}`, '(root)', '', ['root/nested.py']],
    [`root-${suffix('file:root.py')}`, 'root.py', '', ['root.py']],
    ['team', 'team', 'team', ['team/z.py', 'team/cli.py', 'team/index.py']],
  ].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  assert.deepEqual(graph.modules.map(({ id, label, path, entry }) => [id, label, path, entry]), expected);
  assert.equal(graph.edges[0].from, `root-${suffix('file:root.py')}`);
  assert.equal(graph.edges[0].to, 'team');
  assert.equal(graph.edges[0].weight, 5);
  assert.equal(JSON.stringify(buildModuleGraph({ ...facts, files: [...files].reverse() }, config)), JSON.stringify(graph));
});

test('graphs: Java source-root grouping preserves the graph and visits path arrays linearly', () => {
  const root = 'src/main/java/org/example';
  const repository = { language: 'java' };
  function graphFor(size) {
    const files = Array.from({ length: size }, (_, index) => ({
      path: `${root}/${index % 2 === 0 ? 'api' : 'store'}/Class${String(index).padStart(5, '0')}.java`,
      loc: 2,
    }));
    const [{ path: from }, { path: to }] = files;
    const facts = { repository, files, packageMarkers: ['pom.xml'], imports: [{ from, to, resolved: true, kind: 'static', line: 1 }], unresolved: [] };

    // Count paths presented to array iteration, including spreads of growing
    // buckets. The operation count avoids a timing threshold for CI machines.
    const iterator = Array.prototype[Symbol.iterator];
    let pathVisits = 0;
    let graph;
    try {
      Array.prototype[Symbol.iterator] = function () {
        if (this.length > 2 && typeof this[0] === 'string' && this[0].startsWith(`${root}/`)) pathVisits += this.length;
        return iterator.call(this);
      };
      graph = buildModuleGraph(facts);
    } finally {
      Array.prototype[Symbol.iterator] = iterator;
    }

    const api = 'src-main-java-org-example-api';
    const store = 'src-main-java-org-example-store';
    assert.deepEqual(graph, {
      schema_version: 1,
      repository,
      grouping: { depth: 2, packageBoundaries: true, groups: [], java: 'packages' },
      excluded: { roles: ['generated', 'test'], files: 0 },
      modules: [
        { id: api, label: `${root}/api`, path: `${root}/api`, files: size / 2, loc: size, fanIn: 0, fanOut: 1, instability: 1, entry: [from, files[2].path, files[4].path] },
        { id: store, label: `${root}/store`, path: `${root}/store`, files: size / 2, loc: size, fanIn: 1, fanOut: 0, instability: 0, entry: [to, files[3].path, files[5].path] },
      ],
      fileModules: Object.fromEntries(files.map(({ path }, index) => [path, index % 2 === 0 ? api : store])),
      edges: [{ from: api, to: store, weight: 1, kinds: { eager: 0, static: 1 }, evidence: [{ file: from, line: 1, to }] }],
      unresolved: [],
    });
    return pathVisits;
  }

  const small = graphFor(2_000);
  const large = graphFor(8_000);
  assert.ok(large <= 4 * small + 8_000, `Path visits grew from ${small} to ${large} for 4× as many sources.`);
  assert.ok(large <= 5 * 8_000, `Expected a bounded number of visits per source, got ${large}.`);
});
