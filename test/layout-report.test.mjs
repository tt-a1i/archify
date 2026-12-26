import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';
import { prepareStageSvg } from '../archify/story/component-stage.mjs';

test('layout and Story recover shape bounds and both grouped and standalone SVG routes', () => {
  const rawSvg = `<svg viewBox="10,20 300,160">
    <g data-node-id="a" data-node-label="A &amp; B"><circle cx="40" cy="60" r="10"/></g>
    <g data-node-id="b" data-node-kind="decision"><polygon points="120,40 150,60 120,80 90,60"/></g>
    <g data-node-id="c"><rect x="200" y="40" width="80" height="40"/></g>
    <g data-edge-from="a" data-edge-to="b" data-edge-id="ab" data-edge-label="Go &amp; see">
      <g><path d="M50 60H90" data-composition-points="50,60;90,60"/></g>
    </g>
    <path data-composition-edge-from="b" data-composition-edge-to="c" data-composition-edge-id="bc"
      d="M150 60H200" data-composition-points="150,60;200,60"/>
  </svg>`;
  const view = { id: 'main', type: 'workflow' };
  const layout = layoutReportFromSvg(rawSvg, view.type);
  const stage = prepareStageSvg({ rawSvg, view });
  assert.deepEqual(layout.viewBox, [300, 160]);
  assert.deepEqual(layout.nodes, [
    { id: 'a', label: 'A & B', x: 30, y: 50, width: 20, height: 20 },
    { id: 'b', label: 'b', kind: 'decision', x: 90, y: 40, width: 60, height: 40 },
    { id: 'c', label: 'c', x: 200, y: 40, width: 80, height: 40 },
  ]);
  assert.deepEqual(layout.edges, [
    { id: 'ab', from: 'a', to: 'b', label: 'Go & see', points: [[50, 60], [90, 60]] },
    { id: 'bc', from: 'b', to: 'c', points: [[150, 60], [200, 60]] },
  ]);
  assert.deepEqual(stage.viewBox, [10, 20, ...layout.viewBox]);
  assert.deepEqual(stage.nodes, layout.nodes);
  assert.deepEqual(stage.edges, layout.edges);
});

test('separate SVG labels follow their own route ids regardless of paint order', () => {
  const rawSvg = `<svg viewBox="0 0 100 100">
    <g data-edge-id="first" data-edge-from="a" data-edge-to="b" data-edge-label="before"/>
    <path data-edge-id="first" data-edge-from="a" data-edge-to="b" data-composition-points="0,0;50,0"/>
    <g data-edge-id="second" data-edge-from="a" data-edge-to="b" data-composition-points="0,10;50,10"/>
    <g data-edge-id="second" data-edge-from="a" data-edge-to="b" data-edge-label="after"/>
    <path data-composition-points="0,20;50,20"/>
  </svg>`;
  const stage = prepareStageSvg({ rawSvg, view: { id: 'main', type: 'workflow' } });
  assert.deepEqual(stage.edges, [
    { id: 'first', from: 'a', to: 'b', label: 'before', points: [[0, 0], [50, 0]] },
    { id: 'second', from: 'a', to: 'b', label: 'after', points: [[0, 10], [50, 10]] },
  ]);
});
