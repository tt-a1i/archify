import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeAutomaticLabels } from '../archify/renderers/shared/automatic-labels.mjs';
import { arrowheadTriangle, maskCoversArrowhead } from '../archify/renderers/shared/arrowhead.mjs';
import { rectsOverlap, segmentRectClearanceWithin } from '../archify/renderers/shared/geometry.mjs';

function narrowSlot(vertical = false) {
  const rotatePoint = ([x, y]) => vertical ? [y, x] : [x, y];
  const rotateRect = rect => vertical
    ? { x: rect.y, y: rect.x, width: rect.height, height: rect.width } : rect;
  const plate = rotateRect({ x: 174.5, y: 241, width: 66, height: 16 });
  const label = { ...plate, lx: plate.x + plate.width / 2, ly: plate.y + 10,
    relation: {}, relationIndex: 0, label: 'Payload' };
  return {
    labels: [label],
    routes: [
      { relationIndex: 0, points: [[156, 262], [259, 262]].map(rotatePoint) },
      { relationIndex: 1, points: [[236, 186], [236, 346]].map(rotatePoint) },
    ],
    components: [44, 259].map(x => rotateRect({ x, y: 186, width: 112, height: 160 })),
    titles: [], viewBox: [500, 500], maxOwnRouteDistance: 36,
  };
}

for (const vertical of [false, true]) {
  test(`an automatic label finds a narrow ${vertical ? 'vertical' : 'horizontal'} slot between fixed sample points`, () => {
    const scene = narrowSlot(vertical);
    const before = structuredClone(scene);
    const [placed] = placeAutomaticLabels(scene);
    assert.equal(scene.components.some(rect => rectsOverlap(placed, rect, 2)), false);
    const [start, end] = scene.routes[1].points;
    assert.ok(segmentRectClearanceWithin({ start, end }, placed, 4) >= 4,
      'the complete label plate must clear the other relationship');
    const [ownStart, ownEnd] = scene.routes[0].points;
    assert.ok(segmentRectClearanceWithin({ start: ownStart, end: ownEnd }, placed, 36) <= 36);
    assert.equal(placed.label, scene.labels[0].label);
    assert.deepEqual(scene, before, 'placement cannot mutate routes, components or authored labels');
  });
}

test('a pinned label keeps its position even when a nearby free slot exists', () => {
  for (const pin of [{ labelAt: [207.5, 251] }, { labelDx: 0 }, { labelDy: 0 }, { labelSegment: 0 }]) {
    const scene = narrowSlot();
    scene.labels[0].relation = pin;
    assert.equal(placeAutomaticLabels(scene)[0], scene.labels[0]);
  }
});

test('a blocked label can use a slot vacated by a later automatic label', () => {
  const scene = {
    labels: [
      { relation: {}, relationIndex: 0, label: 'Range',
        x: 300.85, y: 221, width: 46.3, height: 16, lx: 324, ly: 231 },
      { relation: {}, relationIndex: 1, label: 'Result',
        x: 337.5, y: 206, width: 61, height: 16, lx: 368, ly: 216 },
    ],
    routes: [
      { relationIndex: 0, points: [[324, 242], [324, 186]] },
      { relationIndex: 1, points: [[306, 186], [306, 227], [430, 227], [430, 560], [333, 560], [333, 584]] },
    ],
    components: [128, 242].map(y => ({ x: 259, y, width: 112, height: 58 })),
    titles: [], viewBox: [853, 740], maxOwnRouteDistance: 36,
  };
  const before = structuredClone(scene);
  const placed = placeAutomaticLabels(scene);
  for (const label of placed) {
    assert.equal(scene.components.some(rect => rectsOverlap(label, rect, 2)), false);
    assert.equal(placed.some(other => other !== label && rectsOverlap(label, other, 2)), false);
    for (const route of scene.routes.filter(route => route.relationIndex !== label.relationIndex)) {
      for (let i = 1; i < route.points.length; i++) {
        assert.ok(segmentRectClearanceWithin({ start: route.points[i - 1], end: route.points[i] }, label, 4) >= 4,
          'the full plate must clear unrelated routes after the later label moves');
      }
    }
  }
  assert.deepEqual(placed.map(label => label.label), ['Range', 'Result']);
  assert.deepEqual(scene, before);
  assert.deepEqual(placeAutomaticLabels({ ...scene, labels: placed }), placed,
    'resolved labels must not keep moving on another placement pass');
});

test('a complete label can move outside a close reciprocal pair without extra endpoint padding', () => {
  const scene = {
    labels: [{ relation: {}, relationIndex: 0, label: '同步支付请求',
      x: 246.2, y: 64, width: 67.6, height: 14, lx: 280, ly: 74 }],
    routes: [
      { relationIndex: 0, points: [[240, 84], [320, 84]] },
      { relationIndex: 1, points: [[320, 70], [240, 70]] },
    ],
    components: [{ x: 40, y: 40, width: 200, height: 74 }, { x: 320, y: 40, width: 190, height: 74 }],
    titles: [], viewBox: [550, 200], fallbackRing: false,
  };
  const before = structuredClone(scene);
  const [placed] = placeAutomaticLabels(scene);
  assert.equal(placed.label, scene.labels[0].label);
  assert.equal(placed.width, scene.labels[0].width, 'do not shorten or shrink the label');
  assert.equal(scene.components.some(rect => rectsOverlap(placed, rect, 2)), false);
  assert.ok(segmentRectClearanceWithin({ start: [320, 70], end: [240, 70] }, placed, 4) >= 4,
    'the label must clear the reciprocal arrow instead of forcing it to detour');
  assert.deepEqual(scene, before);

  const blocked = structuredClone(scene);
  blocked.titles.push({ x: 240, y: 94, width: 80, height: 70 });
  assert.deepEqual(placeAutomaticLabels(blocked)[0], blocked.labels[0], 'retain the unresolved conflict if the outer slot is occupied');
  const pinned = structuredClone(scene);
  pinned.labels[0].relation.labelAt = [280, 74];
  assert.deepEqual(placeAutomaticLabels(pinned)[0], pinned.labels[0], 'authored label placement stays authoritative');
});

function bandScene() {
  return {
    labels: [{ x: 0, y: 0, width: 10.5, height: 8, lx: 5.25, ly: 10, relationIndex: 0, relation: {} }],
    routes: [{ relationIndex: 0, points: [[20.25, 50.5], [80.25, 50.5]] }],
    components: [], titles: [], viewBox: [110, 100],
    requiresPlacement: () => true, coversOwnShaft: () => false,
  };
}

test('band search uses the shared clearance tolerance at a fractional obstacle edge', () => {
  const scene = bandScene();
  const [label] = scene.labels;
  scene.allowsPlacement = ({ x, y }) => x === 45 && y === 46.5;
  for (const intrusion of [0, 0.00005, 0.0002]) {
    const obstacle = { x: 57.5 - intrusion, y: 46.5, width: 10, height: 8 };
    const [placed] = placeAutomaticLabels({ ...scene, components: [obstacle] });
    if (intrusion > 0.0001) assert.equal(placed, label);
    else assert.deepEqual([placed.x, placed.y], [45, 46.5]);
  }
});

test('a fractional band keeps blockers that overlap its last station after rounding', () => {
  const scene = bandScene();
  const [label] = scene.labels;
  label.width = 6.3;
  label.lx = label.width / 2;
  scene.routes[0].points = [[32.3, 50.5], [64.3, 50.5]];
  const last = { ...label, x: 85.15, y: 46.5 };
  scene.allowsPlacement = ({ x, y }) => x === last.x && y === last.y;
  const [placed] = placeAutomaticLabels(scene);
  assert.deepEqual([placed.x, placed.y], [last.x, last.y]);

  const obstacle = { x: 93.44989999999999, y: 46.5, width: 8, height: 8 };
  assert.equal(rectsOverlap(last, obstacle, 2), true);
  assert.equal(placeAutomaticLabels({ ...scene, components: [obstacle] })[0], label);
});

test('band search checks the rotated marker shape, ignores null markers and respects protected endpoints', () => {
  const scene = bandScene();
  const [label] = scene.labels;
  const marker = arrowheadTriangle([52, 53], [41, 41], 2);
  const center = { ...label, x: 45, y: 46.5 };
  const beside = { ...label, x: 40, y: 53.5 };
  assert.equal(maskCoversArrowhead(center, marker), true);
  assert.equal(rectsOverlap(beside, marker.bounds), true);
  assert.equal(maskCoversArrowhead(beside, marker), false);
  scene.arrowheads = [{ relationIndex: 0, marker }, { relationIndex: 1, marker: null }];
  scene.allowsPlacement = ({ x, y }) => (x === center.x && y === center.y) || (x === beside.x && y === beside.y);
  const [placed] = placeAutomaticLabels(scene);
  assert.deepEqual([placed.x, placed.y], [beside.x, beside.y]);

  const protectedEndpoints = new Map([[0, [{ x: 39, y: 54, width: 2, height: 2 }]]]);
  assert.equal(placeAutomaticLabels({ ...scene, protectedEndpoints })[0], label);
});

test('diagonal band search keeps a label above the bottom legend reserve', () => {
  const scene = bandScene();
  const points = [[20.25, 30.5], [80.25, 70.5]];
  scene.routes[0].points = points;
  const [unreserved] = placeAutomaticLabels(scene);
  const placementBottom = 54.25;
  assert.ok(unreserved.y + unreserved.height > placementBottom);

  const [placed] = placeAutomaticLabels({ ...scene, placementBottom });
  assert.notEqual(placed, scene.labels[0]);
  assert.ok(placed.y + placed.height <= placementBottom);
  assert.equal(segmentRectClearanceWithin({ start: points[0], end: points[1] }, placed, 0), 0);
});

test('a ranked band keeps the first equal-scoring station while reusing its row sample', () => {
  const scene = bandScene();
  scene.allowsPlacement = ({ x, y }) => x === 45 && (y === 45.5 || y === 47.5);
  const [placed] = placeAutomaticLabels(scene);
  assert.deepEqual([placed.x, placed.y, placed.lx, placed.ly], [45, 45.5, 50.25, 55.5]);
});

test('an unranked band skips a pinned neighbor and keeps the first clear station', () => {
  const scene = bandScene();
  scene.coversOwnShaft = undefined;
  scene.searchBand = true;
  const pinned = { ...scene.labels[0], x: 45, y: 46.5, lx: 50.25, ly: 56.5,
    relationIndex: 1, relation: { labelAt: [50.25, 56.5] } };
  scene.labels.push(pinned);
  scene.allowsPlacement = ({ x, y }) => x === 45 && (y === 46.5 || y === 57.5);
  const [placed, neighbor] = placeAutomaticLabels(scene);
  assert.deepEqual([placed.x, placed.y], [45, 57.5]);
  assert.equal(neighbor, pinned);
});

test('band search stays within the shared probe budget across crowded labels and skips non-improving diagonal scans', () => {
  const scene = bandScene();
  const late = { ...scene.labels[0], height: 200 };
  const blocked = Array.from({ length: 6 }, (_, index) => ({ ...late, relationIndex: index + 1 }));
  const lateSegment = { start: [3000, 850], end: [4100, 850] };
  let policyChecks = 0;
  const results = placeAutomaticLabels({
    ...scene,
    labels: [...blocked, late],
    routes: [...blocked.map(({ relationIndex }) => ({ relationIndex, points: [[200, 850], [1600, 850]] })),
      { relationIndex: 0, points: [lateSegment.start, lateSegment.end] }],
    components: [{ x: 0, y: 0, width: 2300, height: 2000 }],
    viewBox: [4300, 2000],
    allowsPlacement: () => {
      policyChecks += 1;
      return true;
    },
  });
  assert.ok(policyChecks <= 100_000, `policyChecks=${policyChecks}`);
  const finalLate = results.at(-1);
  if (finalLate !== late) {
    assert.ok(finalLate.x >= 2302);
    assert.ok(segmentRectClearanceWithin(lateSegment, finalLate, late.height * 3) <= late.height * 3);
  }

  let obstacleReads = 0;
  const offRoute = Array.from({ length: 150 }, (_, index) => ({
    get x() { obstacleReads += 1; return 900 + (index % 15) * 40; },
    y: 40 + Math.floor(index / 15) * 40, width: 24, height: 18,
  }));
  const diagonal = bandScene();
  diagonal.routes[0].points = [[20, 30], [120, 90]];
  diagonal.components = offRoute;
  diagonal.viewBox = [1600, 900];
  placeAutomaticLabels(diagonal);
  assert.ok(obstacleReads < 20_000, `expected non-improving diagonal stations to skip obstacle scans, got ${obstacleReads}`);
});
