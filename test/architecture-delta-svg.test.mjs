import test from 'node:test';
import assert from 'node:assert/strict';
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
