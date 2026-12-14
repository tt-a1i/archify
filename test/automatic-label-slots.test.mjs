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

test('the owner-side preference needs a clear mirror at least as close to its own route', () => {
  const scene = {
    labels: [{ relation: {}, relationIndex: 0, x: -1, y: 0, width: 34, height: 27 }],
    routes: [100, 55].map((x, relationIndex) => ({ relationIndex, points: [[x, 0], [x, 120]] })),
    components: [], titles: [], viewBox: [200, 120],
  };
  const [first] = placeAutomaticLabels(scene);
  assert.equal(first.x, 60, 'without the opt-in the first clear plate wins');
  const place = (x, components = []) => placeAutomaticLabels({
    ...scene, components, preferClearOwnerSide: true,
    routes: [...scene.routes, { relationIndex: 2, points: [[x, 0], [x, 120]] }],
  })[0];
  assert.deepEqual(place(145), first, 'both sides are closer to other routes');
  assert.deepEqual(place(146, [{ x: 110, y: 50, width: 10, height: 10 }]), first, 'the mirror is blocked');
  assert.deepEqual(place(146), { ...first, x: 106, lx: 123 }, 'an equal gap on the opposite side is sufficient');
});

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

test('a clear slot beside a route and a frame survives whole-row pruning', () => {
  // The only permitted slot is exactly four pixels from the other shaft
  // and two from the border, up to the shared clearance tolerance.
  const scene = bandScene();
  scene.clearanceBorders = [{ start: [0, 56.5], end: [110, 56.5] }];
  for (const intrusion of [0.00005, 0.0002]) {
    const x = 41 + intrusion;
    scene.routes[1] = { relationIndex: 1, points: [[x, 0], [x, 100]] };
    const search = pureBandChecks => {
      let checks = 0;
      const [placed] = placeAutomaticLabels({
        ...scene, pureBandChecks,
        allowsPlacement: rect => {
          checks++;
          return rect.x === 45 && rect.y === 46.5;
        },
      });
      return { placed, checks };
    };
    const full = search(false);
    const pruned = search(true);
    assert.deepEqual(pruned.placed, full.placed);
    assert.equal(pruned.placed === scene.labels[0], intrusion > 0.0001);
    assert.ok(pruned.checks < full.checks);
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
  const beside = { ...label, x: 38, y: 53.5 };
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

function shortDiagonalBandScene() {
  const scene = bandScene();
  scene.labels[0] = { ...scene.labels[0], width: 11.5, lx: 5.75 };
  scene.routes[0].points = [[60, 60], [63, 64]];
  scene.viewBox = [110, 120];
  return scene;
}

test('a diagonal band ranks the actual plate centers when projected distances tie', () => {
  const scene = shortDiagonalBandScene();
  const first = [64.55, 51.4];
  const closer = [46.95, 64.6];
  const distanceSquared = ([x, y]) => (x + 5.75 - 61.5) ** 2 + (y + 4 - 62) ** 2;
  assert.ok(distanceSquared(closer) < distanceSquared(first));

  scene.allowsPlacement = ({ x, y }) => (x === first[0] && y === first[1])
    || (x === closer[0] && y === closer[1]);
  const [placed] = placeAutomaticLabels(scene);
  assert.deepEqual([placed.x, placed.y], closer);
});

test('a diagonal band tests shaft, stroke and frame policies before rejecting a distant plate', () => {
  const scene = shortDiagonalBandScene();
  const [label] = scene.labels;
  const calls = [];
  const isDistantPlate = ({ x, y }) => Math.abs(x - 46.85) < 1e-12 && Math.abs(y - 97.8) < 1e-12;
  const check = name => rect => {
    if (isDistantPlate(rect)) calls.push(name);
    return false;
  };
  scene.allowsPlacement = rect => {
    if (!isDistantPlate(rect)) return false;
    calls.push('allowsPlacement');
    return true;
  };
  scene.coversOwnShaft = check('coversOwnShaft');
  scene.coversRouteStroke = check('coversRouteStroke');
  scene.coversFrame = check('coversFrame');

  assert.equal(placeAutomaticLabels(scene)[0], label);
  assert.deepEqual(calls, ['allowsPlacement', 'coversOwnShaft', 'coversRouteStroke', 'coversFrame']);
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

test('shaft repair leaves an unpinned label outside canMove at its original coordinates', () => {
  const scene = bandScene();
  const moving = scene.labels[0];
  const fixed = { ...moving, relationIndex: 1, relation: {} };
  scene.labels.push(fixed);
  scene.routes.push({ relationIndex: 1, points: [[20, 80], [80, 80]] });
  scene.canMove = label => label.relation === moving.relation;
  scene.repairOwnership = true;
  scene.preferShaftAttachment = true;
  const [repaired, unchanged] = placeAutomaticLabels(scene);
  assert.notEqual(repaired, moving);
  assert.equal(unchanged, fixed);
  assert.deepEqual([unchanged.x, unchanged.y, unchanged.lx, unchanged.ly], [0, 0, 5.25, 10]);
});

test('band search spends the shared probe budget across valid labels', () => {
  const scene = bandScene();
  const labels = Array.from({ length: 6 }, (_, relationIndex) => ({ ...scene.labels[0], height: 200, relationIndex }));
  let policyChecks = 0;
  const results = placeAutomaticLabels({
    ...scene,
    labels,
    routes: labels.map(({ relationIndex }) => {
      const y = 1000 + relationIndex * 2000;
      return { relationIndex, points: [[900, y], [3300, y]] };
    }),
    viewBox: [4300, 12000],
    allowsPlacement: () => {
      policyChecks += 1;
      return true;
    },
  });
  assert.equal(policyChecks, 100_000);
  assert.notEqual(results[0], labels[0]);
  assert.equal(results.at(-1), labels.at(-1));
});

test('a ranked diagonal band skips obstacle scans for non-improving plates', () => {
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

test('a distant band slot survives overlapping blockers across multiple 32-station words', () => {
  const scene = bandScene();
  // The closest candidates around x=45 and both ends are blocked. Only
  // the left outer portion of this row can hold the full label.
  scene.components = [
    { x: 32, y: 0, width: 42, height: 100 },
    { x: 68, y: 0, width: 42, height: 100 },
    { x: 0, y: 0, width: 14, height: 100 },
  ];
  const [placed] = placeAutomaticLabels(scene);
  assert.notEqual(placed, scene.labels[0]);
  assert.equal(placed.x, 19);
  assert.ok(scene.components.every(box => !rectsOverlap(placed, box, 2)));
});
