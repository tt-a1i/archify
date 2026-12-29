import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'parse5';
import { annotateArchitectureSideSvg, buildDeltaSvg, compareArchitecture, extractArchitectureSvg } from '../archify/delta/architecture-delta.mjs';

test('Delta prefers source boundary ids and annotates each side of a rename on legacy SVGs', () => {
  const diagram = label => ({
    schema_version: 1, diagram_type: 'architecture', components: [{ id: 'api' }],
    boundaries: [{ id: 'edge-vpc', kind: 'region', label, wraps: ['api'] }],
  });
  const receipt = compareArchitecture(diagram('Old & west'), diagram('New'));
  const svg = (label, withId) => {
    const attrs = withId ? 'data-boundary-id="edge-vpc"' : `data-composition-frame-kind="region" data-composition-frame-label="${label}"`;
    return `<svg viewBox="0 0 400 300">
        <rect data-graph-role="structural-frame" ${attrs} x="10" y="10" width="300" height="200"/>
        <g data-graph-role="structural-frame-label" ${attrs}><text>${label}</text></g>
      </svg>`;
  };
  for (const withId of [false, true]) {
    const base = svg('Old &amp; west', withId);
    const head = svg('New', withId);
    for (const [markup, states] of [
      [annotateArchitectureSideSvg(base, receipt, 'base'), ['changed']],
      [annotateArchitectureSideSvg(head, receipt, 'head'), ['changed']],
      [buildDeltaSvg(base, head, receipt), ['moved-from', 'changed']],
    ]) {
      for (const tag of ['rect', 'text']) {
        const targets = markup.match(new RegExp(`<${tag}\\b[^>]*data-delta-boundary-key="edge-vpc"[^>]*>`, 'g')) || [];
        assert.deepEqual(targets.map(target => target.match(/data-delta-state="([^"]+)"/)?.[1]), states);
        for (const target of targets) assert.equal(target.match(/data-boundary-id="edge-vpc"/g)?.length, 1);
      }
    }
  }
});

test('Delta fails closed on ambiguous legacy labels and never lets id-tagged boundaries hijack unlabeled peers', () => {
  const base = {
    schema_version: 1, diagram_type: 'architecture',
    components: [{ id: 'a' }, { id: 'b' }],
    boundaries: [
      { id: 'aa', kind: 'region', label: 'App', wraps: ['a'] },
      { kind: 'region', label: 'App', wraps: ['b'] },
    ],
  };
  const head = structuredClone(base);
  head.boundaries[0].label = 'Renamed';
  const receipt = compareArchitecture(base, head);

  // Legacy SVG without data-boundary-id has two unlabeled "App" frames: must fail closed.
  const legacyBase = `<svg viewBox="0 0 400 300">
    <rect data-graph-role="structural-frame" data-composition-frame-kind="region" data-composition-frame-label="App" x="10" y="10" width="120" height="80"/>
    <rect data-graph-role="structural-frame" data-composition-frame-kind="region" data-composition-frame-label="App" x="150" y="10" width="120" height="80"/>
  </svg>`;
  assert.throws(
    () => annotateArchitectureSideSvg(legacyBase, receipt, 'base'),
    error => error.code === 'delta/boundary-key-ambiguous',
  );

  // Mixed SVG where aa carries data-boundary-id and peer is unlabeled: only aa is annotated.
  const mixedBase = `<svg viewBox="0 0 400 300">
    <rect data-graph-role="structural-frame" data-composition-frame-kind="region" data-composition-frame-label="App" data-boundary-id="aa" x="10" y="10" width="120" height="80"/>
    <g data-graph-role="structural-frame-label" data-composition-frame-kind="region" data-composition-frame-label="App" data-boundary-id="aa"><text>App</text></g>
    <rect data-graph-role="structural-frame" data-composition-frame-kind="region" data-composition-frame-label="App" x="150" y="10" width="120" height="80"/>
    <g data-graph-role="structural-frame-label" data-composition-frame-kind="region" data-composition-frame-label="App"><text>App</text></g>
  </svg>`;
  const annotated = annotateArchitectureSideSvg(mixedBase, receipt, 'base');
  assert.equal((annotated.match(/data-delta-boundary-key="aa"/g) || []).length, 2);
  assert.equal((annotated.match(/data-delta-state="changed"/g) || []).length, 2);
});

test('Delta scans balanced nested <g> badges inside structural-frame-label without corrupting SVG DOM', () => {
  const diagram = label => ({
    schema_version: 1, diagram_type: 'architecture', components: [{ id: 'a' }],
    boundaries: [{ id: 'app', kind: 'region', label, wraps: ['a'], change: 'modified' }],
  });
  const receipt = compareArchitecture(diagram('Foo'), diagram('Bar'));
  const svg = label => `<svg viewBox="0 0 400 300">
        <!-- Boundaries (behind everything) -->
        <rect data-graph-role="structural-frame" data-composition-frame-kind="region" data-composition-frame-label="${label}" data-boundary-id="app" x="10" y="10" width="200" height="120"/>
        <g data-graph-role="structural-frame-label" data-composition-frame-kind="region" data-composition-frame-label="${label}" data-boundary-id="app">
          <rect data-graph-role="structural-frame-label-mask" x="16" y="12" width="60" height="20"/>
          <text>${label}</text>
          <g class="change-badge"><circle cx="90" cy="22" r="8"/><text>~</text></g>
        </g>
        <!-- Components -->
        <g data-node-id="a"><rect x="40" y="50" width="80" height="40"/></g>
      </svg>`;
  const delta = buildDeltaSvg(svg('Foo'), svg('Bar'), receipt);
  assert.equal((delta.match(/<g\b/g) || []).length, (delta.match(/<\/g>/g) || []).length);
  const doc = parse(delta);
  const walk = (node, ancestors = []) => {
    if (node.nodeName === 'g') {
      const attrs = Object.fromEntries((node.attrs || []).map(a => [a.name, a.value]));
      if (attrs['data-node-id']) {
        assert.ok(
          !ancestors.includes('structural-frame-label'),
          `node ${attrs['data-node-id']} must not be nested inside structural-frame-label`,
        );
      }
      ancestors = [...ancestors, attrs['data-graph-role'] || ''];
    }
    for (const child of node.childNodes || []) walk(child, ancestors);
  };
  walk(doc);
});

test('extractArchitectureSvg accepts a data-layout-choice attribute before viewBox', () => {
  const svg = '<svg data-layout-choice="%7B%22strategy%22%3A%22balanced%22%7D" viewBox="0 0 800 500" role="img"><g><rect x="0" y="0" width="10" height="10"/></g></svg>';
  const html = `<!doctype html><html><body>${svg}</body></html>`;

  assert.equal(extractArchitectureSvg(html), svg);
});

test('extractArchitectureSvg keeps matching ordinary architecture SVGs', () => {
  const svg = '<svg viewBox="0 0 640 400" role="img"><g/></svg>';

  assert.equal(extractArchitectureSvg(`<html><body>${svg}</body></html>`), svg);
});

test('extractArchitectureSvg ignores data-role and data-viewBox decoys before the primary SVG', () => {
  const decoy = '<svg data-role="img" data-viewBox="0 0 800 500"><g id="decoy"/></svg>';
  const svg = '<svg data-layout-choice="%7B%22strategy%22%3A%22balanced%22%7D" viewBox="0 0 800 500" role="img"><g id="primary"/></svg>';

  assert.equal(extractArchitectureSvg(`<html><body>${decoy}${svg}</body></html>`), svg);
});

test('extractArchitectureSvg rejects an SVG with only data-role and data-viewBox markers', () => {
  const decoy = '<svg data-role="img" data-viewBox="0 0 800 500"><g/></svg>';

  assert.throws(
    () => extractArchitectureSvg(`<html><body>${decoy}</body></html>`),
    (error) => error.code === 'delta/svg-missing',
  );
});
