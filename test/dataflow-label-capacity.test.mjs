import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileDataflow } from '../archify/renderers/dataflow/dataflow-compiler.mjs';
import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';
import { withRendererContext } from '../archify/renderers/shared/renderer-context.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { repairLabelRoutes } from '../archify/renderers/dataflow/joint-label-routing.mjs';
import { flowLabelSize, wrapBlockedFlowLabels } from '../archify/renderers/dataflow/label-capacity.mjs';
import { placeDetachedLabels } from '../archify/renderers/dataflow/label-ownership.mjs';
import { rectsOverlap, segmentRectClearanceWithin } from '../archify/renderers/shared/geometry.mjs';

function fixture(text = '保存 / 复制结果') {
  const relation = { id: 'output', label: text };
  const size = flowLabelSize(relation);
  return {
    labels: [{ relation, relationIndex: 0, label: text, ...size, lx: 251, ly: 203,
      x: 251 - size.width / 2, y: 192 }],
    routes: [
      { relationIndex: 0, points: [[201, 213], [301, 213]] },
      { relationIndex: 1, points: [[280, 257], [280, 50]] },
      { relationIndex: 2, points: [[42, 161], [279.5, 161]] },
    ],
    components: [{ x: 89, y: 184, width: 112, height: 58 }, { x: 301, y: 184, width: 118, height: 58 }],
    titles: [], viewBox: [468, 355], placementBottom: 281,
  };
}

for (const text of ['保存 / 复制结果', 'save / copy result', '👩‍💻 / e\u0301 result']) {
  test(`a blocked label stays beside its own arrow with complete two-line text: ${text}`, () => {
    const scene = fixture(text), before = structuredClone(scene);
    const [label] = wrapBlockedFlowLabels(scene);
    assert.equal(label.lines?.length, 2);
    assert.equal(label.lines.join(''), text, 'every character must survive wrapping');
    assert.ok(label.width < scene.labels[0].width);
    assert.ok(label.x >= 209 && label.x + label.width <= 293, 'plate stays within the arrow span');
    const [start, end] = scene.routes[0].points;
    assert.ok(segmentRectClearanceWithin({ start, end }, label, 6) <= 6, 'label stays next to its own line');
    for (const route of scene.routes) for (let i = 1; i < route.points.length; i++) {
      assert.ok(segmentRectClearanceWithin({ start: route.points[i - 1], end: route.points[i] }, label, 4) >= 4 - 0.0001);
    }
    assert.ok(scene.components.every(node => !rectsOverlap(label, node, 2)));
    assert.deepEqual(scene, before, 'input and routes remain unchanged');
    assert.deepEqual(wrapBlockedFlowLabels(scene), [label], 'placement is deterministic');
    const boundaries = new Set([...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(x => x.index));
    assert.ok(boundaries.has(label.lines[0].length), 'never split an emoji or combining sequence');
  });
}

test('automatic reflow preserves classified captions on a fixed canvas or at a pinned position', () => {
  const flow = { from: 'a', to: 'b', label: 'OK', classification: 'Private', labelAt: [180, 119] };
  const dataflow = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Approval', quality_profile: 'showcase', viewBox: [600, 420] },
    stages: [{ label: 'Input' }, { label: 'Output' }],
    nodes: [
      { id: 'a', type: 'backend', label: 'Source', stage: 0, row: 0 },
      { id: 'b', type: 'backend', label: 'Target', stage: 1, row: 0 },
    ],
    flows: [flow],
  };
  const render = flag => withRendererContext({ env: { ARCHIFY_AUTOMATIC_REFLOW: flag } }, () => compileDataflow({ dataflow }));
  function caption(flag) {
    const svg = render(flag);
    const checked = checkRenderOutputHtml(svg);
    assert.equal(checked.ok, true, JSON.stringify(checked.composition.issues));
    const markup = svg.match(/<g data-detail="context" [^>]*data-edge-from="a"[^>]*>[\s\S]*?<\/g>/)[0];
    assert.match(markup, />Private<\/text>/);
    if (flow.labelAt) assert.match(markup, /<text x="180" y="119"[^>]*>OK<\/text>/);
    const [, x, y, width, height] = markup.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/).map(Number);
    const mask = { x, y, width, height };
    for (const node of layoutReportFromSvg(svg, 'dataflow').nodes) assert.ok(!rectsOverlap(node, mask), node.id);
    return mask;
  }
  assert.deepEqual(caption('1'), caption('0'));
  delete flow.labelAt;
  assert.deepEqual(caption('1'), caption('0'));
  delete dataflow.meta.viewBox;
  assert.ok(caption('1').width > caption('0').width, 'an automatic plate can still grow');
  flow.labelAt = [180, 119];
  assert.deepEqual(caption('1'), caption('0'));
});

test('valid plates and authored label controls retain their exact geometry', () => {
  const valid = fixture('save');
  assert.deepEqual(wrapBlockedFlowLabels(valid), valid.labels);
  for (const key of ['labelAt', 'labelDx', 'labelDy', 'labelSegment']) {
    const scene = fixture(); scene.labels[0].relation[key] = key === 'labelAt' ? [251, 203] : 0;
    assert.deepEqual(wrapBlockedFlowLabels(scene), scene.labels);
  }
});

test('classification retains its own full row and an unavailable slot remains a failure', () => {
  const classified = fixture(); classified.labels[0].relation.classification = 'private';
  Object.assign(classified.labels[0], flowLabelSize(classified.labels[0].relation));
  const [result] = wrapBlockedFlowLabels(classified);
  assert.equal(result.height, 38);
  assert.equal(result.relation.classification, 'private');
  assert.equal(result.lines.join(''), classified.labels[0].label);
  const blocked = fixture(); blocked.components.push({ x: 205, y: 0, width: 92, height: 300 });
  assert.deepEqual(wrapBlockedFlowLabels(blocked), blocked.labels, 'do not silently clip or drop text when capacity is exhausted');
});

test('a short caption can approach a vertical arrow above a crossing without shrinking', () => {
  const relation = { from: 'session', to: 'reader', label: 'Read' };
  const label = { relation, label: relation.label, ...flowLabelSize(relation), x: 258, y: 307, lx: 275, ly: 318 };
  const own = [[306, 356], [306, 300]], peer = [[530, 332], [100, 332]];
  const routes = new Map([
    [relation, { points: own, stroke: 1.4, rect: label }],
    [{ from: 'source', to: 'sink' }, { points: peer, stroke: 1.4 }],
  ]);
  const [moved] = placeDetachedLabels(new Set([relation]), routes, [], [label], [640, 480]);
  const gap = ([start, end]) => segmentRectClearanceWithin({ start, end }, moved, Infinity);
  assert.ok(gap(own) < gap(peer) && gap(own) >= 4);
  assert.equal(moved.y, label.y);
  assert.equal(moved.width, label.width);
});

test('a classified label moves closer to its own fixed route in both Full and Read', () => {
  const relation = { from: 'source', to: 'detail', label: 'Details', classification: 'Internal' };
  const size = flowLabelSize(relation);
  const label = { relation, relationIndex: 0, ...size, x: 100, y: 38, lx: 100 + size.width / 2, ly: 49 };
  const routes = [
    { relation, relationIndex: 0, points: [[100, 100], [250, 100]] },
    { relation: { from: 'source', to: 'summary' }, relationIndex: 1, points: [[100, 90], [175, 90], [175, 20], [250, 20]] },
  ];
  const scene = {
    labels: [label], routes, nodes: [], titles: [], frames: [], viewBox: [350, 200], placementBottom: 180,
    sideFor: () => ({ fromSide: 'right', toSide: 'left' }),
  };
  const before = structuredClone(routes);
  const result = repairLabelRoutes(scene);
  assert.deepEqual(result.routes, before);
  const distance = (route, rect) => Math.min(...route.points.slice(1).map((end, i) =>
    segmentRectClearanceWithin({ start: route.points[i], end }, rect, Infinity)));
  for (const mask of [size, flowLabelSize({ ...relation, classification: '' })]) {
    const plate = rect => ({ ...mask, x: rect.lx - mask.width / 2, y: rect.y });
    const original = plate(label), moved = plate(result.labels[0]);
    assert.ok(distance(routes[1], original) < distance(routes[0], original));
    assert.ok(distance(routes[0], moved) < distance(routes[0], original));
    assert.ok(distance(routes[0], moved) < distance(routes[1], moved));
  }
  // Lowering the sibling rail leaves a slot that works for Full alone.
  // Read loses the bottom row and would still point to the sibling.
  const narrow = { ...scene, viewBox: [250, 150], placementBottom: 100,
    routes: [routes[0], { ...routes[1], points: [[100, 90], [175, 90], [175, 60], [250, 60]] }] };
  assert.deepEqual(repairLabelRoutes(narrow).labels, [label]);
  relation.labelAt = [label.lx, label.ly];
  assert.deepEqual(repairLabelRoutes(scene).labels, [label]);
});
