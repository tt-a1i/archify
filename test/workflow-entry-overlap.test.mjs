import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';

function workflow(check) {
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Entry overlap', output: 'route.html' },
    lanes: [
      { id: 'req', label: 'Requests' },
      { id: 'svc', label: 'Services' },
    ],
    nodes: [
      { id: 'req0', lane: 'req', col: 0, type: 'external', label: 'Client' },
      { id: 'req1', lane: 'req', col: 1, type: 'backend', label: 'Gateway' },
      { id: 'req2', lane: 'req', col: 2, type: 'backend', label: 'Auth' },
      { id: 'svc2', lane: 'svc', col: 2, type: 'backend', label: 'Stock' },
      { id: 'svc3', lane: 'svc', col: 3, type: 'backend', label: 'Payments' },
    ],
    edges: [
      { id: 'req0-req1', from: 'req0', to: 'req1', label: 'next' },
      { id: 'req1-req2', from: 'req1', to: 'req2', label: 'next' },
      { id: 'req0-req2', from: 'req0', to: 'req2', label: 'skip' },
      { id: 'req2-svc2', from: 'req2', to: 'svc2', label: 'check', ...check },
      { id: 'svc2-svc3', from: 'svc2', to: 'svc3', label: 'next' },
    ],
  };
}

function edge(compiled, id) {
  return compiled.receipt.edges.find((item) => item.id === id);
}

function overlapLength(a, b, c, d) {
  const near = (left, right) => Math.abs(left - right) <= 0.001;
  const horizontal = near(a[1], b[1]) && near(c[1], d[1]) && near(a[1], c[1]);
  const vertical = near(a[0], b[0]) && near(c[0], d[0]) && near(a[0], c[0]);
  if (!horizontal && !vertical) return 0;
  const axis = horizontal ? 0 : 1;
  const low = Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]));
  const high = Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]));
  return Math.max(0, high - low);
}

function segmentContainsSpan(points, index, start, end) {
  const segment = points.slice(index, index + 2);
  const [a, b] = segment;
  if (!a || !b) return false;
  const near = (left, right) => Math.abs(left - right) <= 0.001;
  const horizontal = near(a[1], b[1]) && near(start[1], end[1]) && near(a[1], start[1]);
  const vertical = near(a[0], b[0]) && near(start[0], end[0]) && near(a[0], start[0]);
  if (!horizontal && !vertical) return false;
  const axis = horizontal ? 0 : 1;
  const low = Math.min(a[axis], b[axis]);
  const high = Math.max(a[axis], b[axis]);
  return Math.min(start[axis], end[axis]) >= low - 0.001
    && Math.max(start[axis], end[axis]) <= high + 0.001;
}

function reversedEntryLength(points, other) {
  const entryStart = other.at(-2);
  const entryEnd = other.at(-1);
  const entryDelta = [entryEnd[0] - entryStart[0], entryEnd[1] - entryStart[1]];
  let longest = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const length = overlapLength(points[index], points[index + 1], entryStart, entryEnd);
    if (length <= 0.001) continue;
    const delta = [points[index + 1][0] - points[index][0], points[index + 1][1] - points[index][1]];
    if (delta[0] * entryDelta[0] + delta[1] * entryDelta[1] >= 0) continue;
    longest = Math.max(longest, length);
  }
  return longest;
}

function reversedEndpointGap(points, other) {
  const near = (left, right) => Math.abs(left - right) <= 0.001;
  const endpointSegments = route => route.length > 2
    ? [[route[0], route[1]], [route.at(-2), route.at(-1)]]
    : [[route[0], route.at(-1)]];
  let minimum = Infinity;
  for (const [a, b] of endpointSegments(points)) {
    for (const [c, d] of endpointSegments(other)) {
      const vertical = near(a[0], b[0]) && !near(a[1], b[1]);
      const otherVertical = near(c[0], d[0]) && !near(c[1], d[1]);
      if (vertical !== otherVertical) continue;
      const axis = vertical ? 1 : 0;
      if (!near(a[vertical ? 0 : 1], c[vertical ? 0 : 1])) continue;
      const direction = Math.sign(b[axis] - a[axis]);
      if (!direction || direction !== -Math.sign(d[axis] - c[axis])) continue;
      const gap = Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]))
        - Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]));
      if (gap > 0.001) minimum = Math.min(minimum, gap);
    }
  }
  return minimum;
}

test('a right-side departure stays on that side and off the other edge entry', () => {
  const compiled = compileWorkflow({
    workflow: workflow({ fromSide: 'right' }),
    qualityProfile: 'showcase',
  });
  assert.equal(compiled.ok, true, JSON.stringify(compiled.receipt.diagnostics));
  const skip = edge(compiled, 'req0-req2').points;
  const check = edge(compiled, 'req2-svc2').points;
  assert.deepEqual(skip, [[94, 145], [94, 172], [354, 172], [354, 145]]);
  assert.deepEqual(check[0], [400, 119]);
  assert.deepEqual(check.at(-1), [354, 217]);
  assert.equal(reversedEntryLength(check, skip), 0);
  assert.ok(reversedEndpointGap(check, skip) >= 8,
    'opposing endpoint segments must be separated by more than a hairline gap');
  assert.equal(compiled.receipt.diagnostics.some((item) => item.code === 'composition/reversed-entry-overlap'), false);
});

test('an unpinned same-column stack stays straight and clear of the entry', () => {
  const compiled = compileWorkflow({
    workflow: workflow({}),
    qualityProfile: 'showcase',
  });
  assert.equal(compiled.ok, true, JSON.stringify(compiled.receipt.diagnostics));
  assert.deepEqual(edge(compiled, 'req0-req2').points, [[94, 145], [94, 172], [330, 172], [330, 145]]);
  assert.deepEqual(edge(compiled, 'req2-svc2').points, [[354, 145], [354, 217]]);
  assert.equal(reversedEntryLength(edge(compiled, 'req2-svc2').points, edge(compiled, 'req0-req2').points), 0);
});

test('a pinned route that still rides an entry keeps its points and reports the segment', () => {
  const source = workflow({
    fromSide: 'right',
    toSide: 'top',
    via: [[416, 119], [416, 166], [354, 166]],
  });
  const skip = source.edges.find((item) => item.id === 'req0-req2');
  skip.fromSide = 'bottom';
  skip.toSide = 'bottom';
  skip.via = [[94, 172], [354, 172]];
  for (const profile of ['standard', 'showcase']) {
    const compiled = compileWorkflow({ workflow: source, qualityProfile: profile });
    const check = edge(compiled, 'req2-svc2').points;
    const skipPoints = edge(compiled, 'req0-req2').points;
    assert.ok(reversedEntryLength(check, skipPoints) > 0, JSON.stringify({ check, skipPoints }));
    assert.deepEqual(check.slice(1, -1), source.edges[3].via);
    assert.deepEqual(skipPoints.slice(1, -1), skip.via);
    const hits = compiled.receipt.diagnostics.filter((item) => item.code === 'composition/reversed-entry-overlap');
    assert.equal(hits.length, 1, JSON.stringify(compiled.receipt.diagnostics));
    const diagnostic = hits[0];
    assert.equal(diagnostic.severity, 'error');
    assert.equal(diagnostic.subject.diagramType, 'workflow');
    assert.equal(diagnostic.subject.collection, 'edges');
    assert.equal(diagnostic.evidence.otherRelationship.diagramType, 'workflow');
    assert.equal(diagnostic.evidence.otherRelationship.collection, 'edges');
    assert.deepEqual([diagnostic.subject.id, diagnostic.evidence.otherRelationship.id].sort(), ['req0-req2', 'req2-svc2']);
    assert.equal(segmentContainsSpan(edge(compiled, diagnostic.evidence.otherRelationship.id).points, diagnostic.evidence.otherSegmentIndex, diagnostic.evidence.from, diagnostic.evidence.to), true, JSON.stringify(diagnostic.evidence));
    assert.equal(segmentContainsSpan(edge(compiled, diagnostic.subject.id).points, diagnostic.evidence.segmentIndex, diagnostic.evidence.from, diagnostic.evidence.to), true, JSON.stringify(diagnostic.evidence));
    assert.equal(diagnostic.evidence.overlapLengthPx, 6);
    assert.deepEqual(diagnostic.evidence.from, [354, 166]);
    assert.deepEqual(diagnostic.evidence.to, [354, 172]);
    assert.equal(diagnostic.evidence.pinned, true);
    assert.equal(compiled.receipt.diagnostics.some((item) => item.code === 'composition/ambiguous-corridor'), false);
    assert.equal(compiled.ok, false);
  }
});

test('a pinned check moves the unpinned skip to the left entry', () => {
  const checkVia = [[416, 119], [416, 166], [354, 166]];
  for (const profile of ['standard', 'showcase']) {
    const compiled = compileWorkflow({
      workflow: workflow({ fromSide: 'right', toSide: 'top', via: checkVia }),
      qualityProfile: profile,
    });
    assert.equal(compiled.ok, true, JSON.stringify(compiled.receipt.diagnostics));
    assert.deepEqual(edge(compiled, 'req2-svc2').points.slice(1, -1), checkVia);
    assert.deepEqual(edge(compiled, 'req0-req2').points, [[94, 145], [94, 172], [292, 172], [292, 119], [308, 119]]);
    assert.deepEqual(edge(compiled, 'req1-req2').points, [[270, 119], [308, 119]]);
    assert.equal(compiled.receipt.diagnostics.some((item) => item.code === 'composition/reversed-entry-overlap'), false);
  }
});

test('a pinned check lets the automatic bottom entry clear the short overlap', () => {
  const source = workflow({
    fromSide: 'right',
    toSide: 'top',
    via: [[416, 119], [416, 166], [354, 166]],
  });
  source.edges.find((item) => item.id === 'req0-req2').toSide = 'bottom';
  for (const profile of ['standard', 'showcase']) {
    const compiled = compileWorkflow({ workflow: source, qualityProfile: profile });
    assert.equal(compiled.ok, true, JSON.stringify(compiled.receipt.diagnostics));
    assert.deepEqual(edge(compiled, 'req0-req2').points, [[94, 145], [94, 164], [354, 164], [354, 145]]);
    assert.deepEqual(edge(compiled, 'req2-svc2').points.slice(1, -1), source.edges[3].via);
    assert.equal(compiled.receipt.diagnostics.some((item) => item.code === 'composition/reversed-entry-overlap'), false);
    assert.equal(compiled.receipt.diagnostics.some((item) => item.code === 'composition/ambiguous-corridor'), false);
  }
});

test('a left-side departure that still meets the entry reports the short overlap', () => {
  const checkPoints = [[308, 129], [300, 129], [300, 166], [354, 166], [354, 217]];
  const skipPoints = [[94, 145], [94, 172], [354, 172], [354, 145]];
  for (const check of [{ fromSide: 'left', toSide: 'top' }, { fromSide: 'left' }]) {
    for (const [profile, severity, ok] of [['standard', 'warning', true], ['showcase', 'error', false]]) {
      const compiled = compileWorkflow({ workflow: workflow(check), qualityProfile: profile });
      assert.equal(compiled.ok, ok, JSON.stringify(compiled.receipt?.diagnostics || compiled));
      assert.deepEqual(edge(compiled, 'req2-svc2').points, checkPoints);
      assert.deepEqual(edge(compiled, 'req0-req2').points, skipPoints);
      const hits = compiled.receipt.diagnostics.filter((item) => item.code === 'composition/reversed-entry-overlap');
      assert.equal(hits.length, 1, JSON.stringify(compiled.receipt.diagnostics));
      assert.equal(hits[0].severity, severity);
      assert.equal(hits[0].subject.diagramType, 'workflow');
      assert.equal(hits[0].subject.collection, 'edges');
      assert.equal(hits[0].evidence.otherRelationship.diagramType, 'workflow');
      assert.equal(hits[0].evidence.otherRelationship.collection, 'edges');
      assert.deepEqual([hits[0].subject.id, hits[0].evidence.otherRelationship.id].sort(), ['req0-req2', 'req2-svc2']);
      assert.equal(segmentContainsSpan(edge(compiled, hits[0].evidence.otherRelationship.id).points, hits[0].evidence.otherSegmentIndex, hits[0].evidence.from, hits[0].evidence.to), true, JSON.stringify(hits[0].evidence));
      assert.equal(segmentContainsSpan(edge(compiled, hits[0].subject.id).points, hits[0].evidence.segmentIndex, hits[0].evidence.from, hits[0].evidence.to), true, JSON.stringify(hits[0].evidence));
      assert.equal(hits[0].evidence.overlapLengthPx, 6);
      assert.deepEqual(hits[0].evidence.from, [354, 166]);
      assert.deepEqual(hits[0].evidence.to, [354, 172]);
      assert.equal(hits[0].evidence.pinned, false);
      assert.equal(compiled.receipt.diagnostics.some((item) => item.code === 'composition/ambiguous-corridor'), false);
    }
  }
});

test('a collinear entry waypoint reports the receipt segment that contains the overlap', () => {
  const source = workflow({
    fromSide: 'right',
    toSide: 'top',
    via: [[416, 119], [416, 166], [354, 166]],
  });
  const skip = source.edges.find((item) => item.id === 'req0-req2');
  const check = source.edges.find((item) => item.id === 'req2-svc2');
  skip.fromSide = 'bottom';
  skip.toSide = 'bottom';
  skip.via = [[94, 172], [354, 172], [354, 155]];
  source.edges = [source.edges[0], source.edges[1], check, skip, source.edges[4]];
  const compiled = compileWorkflow({ workflow: source, qualityProfile: 'standard' });
  const hit = compiled.receipt.diagnostics.find((item) => item.code === 'composition/reversed-entry-overlap');
  assert.ok(hit, JSON.stringify(compiled.receipt.diagnostics));
  assert.deepEqual(hit.evidence.from, [354, 166]);
  assert.deepEqual(hit.evidence.to, [354, 172]);
  const otherPoints = edge(compiled, hit.evidence.otherRelationship.id).points;
  const subjectPoints = edge(compiled, hit.subject.id).points;
  assert.equal(segmentContainsSpan(otherPoints, hit.evidence.otherSegmentIndex, hit.evidence.from, hit.evidence.to), true, JSON.stringify({
    otherSegmentIndex: hit.evidence.otherSegmentIndex,
    otherPoints,
  }));
  assert.equal(segmentContainsSpan(subjectPoints, hit.evidence.segmentIndex, hit.evidence.from, hit.evidence.to), true);
  assert.deepEqual(otherPoints.slice(hit.evidence.otherSegmentIndex, hit.evidence.otherSegmentIndex + 2), [[354, 172], [354, 155]]);
});

test('a collinear bend before the runner names the raw segment that contains the span', () => {
  const source = workflow({
    fromSide: 'right',
    toSide: 'top',
    via: [[416, 119], [416, 140], [416, 166], [354, 166]],
  });
  const skip = source.edges.find((item) => item.id === 'req0-req2');
  const check = source.edges.find((item) => item.id === 'req2-svc2');
  skip.fromSide = 'bottom';
  skip.toSide = 'bottom';
  skip.via = [[94, 172], [354, 172]];
  source.edges = [source.edges[0], source.edges[1], check, skip, source.edges[4]];
  const compiled = compileWorkflow({ workflow: source, qualityProfile: 'standard' });
  const hit = compiled.receipt.diagnostics.find((item) => item.code === 'composition/reversed-entry-overlap');
  assert.ok(hit, JSON.stringify(compiled.receipt.diagnostics));
  assert.equal(hit.subject.id, 'req2-svc2');
  assert.equal(hit.evidence.otherRelationship.id, 'req0-req2');
  assert.deepEqual(hit.evidence.from, [354, 166]);
  assert.deepEqual(hit.evidence.to, [354, 172]);
  const subjectPoints = edge(compiled, hit.subject.id).points;
  const otherPoints = edge(compiled, hit.evidence.otherRelationship.id).points;
  assert.deepEqual(subjectPoints.slice(hit.evidence.segmentIndex, hit.evidence.segmentIndex + 2), [[354, 166], [354, 217]]);
  assert.deepEqual(otherPoints.slice(hit.evidence.otherSegmentIndex, hit.evidence.otherSegmentIndex + 2), [[354, 172], [354, 145]]);
});

test('a shorter overlap on the same entry is still diagnosed when a longer one is a corridor', () => {
  const source = workflow({
    fromSide: 'bottom',
    toSide: 'right',
    via: [[354, 155], [390, 155], [390, 171], [354, 171], [354, 193], [420, 193], [420, 243]],
  });
  const skip = source.edges.find((item) => item.id === 'req0-req2');
  skip.fromSide = 'bottom';
  skip.toSide = 'bottom';
  skip.via = [[94, 177], [354, 177]];
  for (const profile of ['standard', 'showcase']) {
    const compiled = compileWorkflow({ workflow: source, qualityProfile: profile });
    const hits = compiled.receipt.diagnostics.filter((item) => item.code === 'composition/reversed-entry-overlap');
    assert.equal(hits.length, 1, JSON.stringify(compiled.receipt.diagnostics));
    assert.equal(hits[0].subject.id, 'req2-svc2');
    assert.equal(hits[0].evidence.otherRelationship.id, 'req0-req2');
    assert.equal(hits[0].evidence.overlapLengthPx, 6);
    assert.deepEqual(hits[0].evidence.from, [354, 171]);
    assert.deepEqual(hits[0].evidence.to, [354, 177]);
    assert.deepEqual(
      edge(compiled, hits[0].subject.id).points.slice(hits[0].evidence.segmentIndex, hits[0].evidence.segmentIndex + 2),
      [[354, 171], [354, 193]],
    );
    assert.deepEqual(
      edge(compiled, hits[0].evidence.otherRelationship.id).points.slice(hits[0].evidence.otherSegmentIndex, hits[0].evidence.otherSegmentIndex + 2),
      [[354, 177], [354, 145]],
    );
    assert.equal(compiled.ok, false);
  }
  const showcase = compileWorkflow({ workflow: source, qualityProfile: 'showcase' });
  const corridor = showcase.receipt.diagnostics.find((item) => item.code === 'composition/ambiguous-corridor');
  assert.equal(corridor.evidence.overlapLengthPx, 10, JSON.stringify(showcase.receipt.diagnostics));
  assert.deepEqual(corridor.evidence.from, [354, 145]);
  assert.deepEqual(corridor.evidence.to, [354, 155]);
});

test('a 7px entry overlap stays on the reversed-entry diagnostic', () => {
  const source = workflow({
    fromSide: 'right',
    toSide: 'top',
    via: [[416, 119], [416, 165], [354, 165]],
  });
  const skip = source.edges.find((item) => item.id === 'req0-req2');
  skip.fromSide = 'bottom';
  skip.toSide = 'bottom';
  skip.via = [[94, 172], [354, 172]];
  const compiled = compileWorkflow({ workflow: source, qualityProfile: 'showcase' });
  const hits = compiled.receipt.diagnostics.filter((item) => item.code === 'composition/reversed-entry-overlap');
  assert.equal(hits.length, 1, JSON.stringify(compiled.receipt.diagnostics));
  assert.equal(hits[0].evidence.overlapLengthPx, 7);
  assert.deepEqual(hits[0].evidence.from, [354, 165]);
  assert.deepEqual(hits[0].evidence.to, [354, 172]);
  assert.equal(segmentContainsSpan(edge(compiled, hits[0].evidence.otherRelationship.id).points, hits[0].evidence.otherSegmentIndex, hits[0].evidence.from, hits[0].evidence.to), true);
  assert.equal(segmentContainsSpan(edge(compiled, hits[0].subject.id).points, hits[0].evidence.segmentIndex, hits[0].evidence.from, hits[0].evidence.to), true);
  assert.equal(compiled.receipt.diagnostics.some((item) => item.code === 'composition/ambiguous-corridor'), false);
  assert.equal(compiled.ok, false);
});

test('an entry overlap of exactly 8px stays on the corridor diagnostic', () => {
  const source = workflow({
    fromSide: 'right',
    toSide: 'top',
    via: [[416, 119], [416, 164], [354, 164]],
  });
  const skip = source.edges.find((item) => item.id === 'req0-req2');
  skip.fromSide = 'bottom';
  skip.toSide = 'bottom';
  skip.via = [[94, 172], [354, 172]];
  for (const [profile, ok] of [['standard', true], ['showcase', false]]) {
    const compiled = compileWorkflow({ workflow: source, qualityProfile: profile });
    const codes = compiled.receipt.diagnostics.map((item) => item.code);
    assert.ok(codes.includes('composition/ambiguous-corridor'), JSON.stringify(compiled.receipt.diagnostics));
    assert.equal(codes.includes('composition/reversed-entry-overlap'), false);
    assert.equal(compiled.ok, ok, JSON.stringify(compiled.receipt.diagnostics));
  }
});

test('an entry overlap of at least 8px stays on the corridor diagnostic', () => {
  const source = workflow({
    fromSide: 'right',
    toSide: 'top',
    via: [[416, 119], [416, 162], [354, 162]],
  });
  const skip = source.edges.find((item) => item.id === 'req0-req2');
  skip.fromSide = 'bottom';
  skip.toSide = 'bottom';
  skip.via = [[94, 172], [354, 172]];
  const compiled = compileWorkflow({ workflow: source, qualityProfile: 'showcase' });
  const codes = compiled.receipt.diagnostics.map((item) => item.code);
  assert.ok(codes.includes('composition/ambiguous-corridor'), JSON.stringify(compiled.receipt.diagnostics));
  assert.equal(codes.includes('composition/reversed-entry-overlap'), false);
  assert.equal(compiled.ok, false);
});

test('a horizontal entry reports the short reversed overlap', () => {
  const source = workflow({
    fromSide: 'bottom',
    toSide: 'top',
    via: [[354, 172], [302, 172], [302, 119], [286, 119], [286, 190], [354, 190]],
  });
  const entry = source.edges.find((item) => item.id === 'req0-req2');
  entry.fromSide = 'bottom';
  entry.toSide = 'left';
  entry.via = [[94, 172], [296, 172], [296, 119]];
  for (const profile of ['standard', 'showcase']) {
    const compiled = compileWorkflow({ workflow: source, qualityProfile: profile });
    const hits = compiled.receipt.diagnostics.filter((item) => item.code === 'composition/reversed-entry-overlap');
    assert.equal(hits.length, 1, JSON.stringify(compiled.receipt.diagnostics));
    assert.equal(hits[0].subject.id, 'req2-svc2');
    assert.equal(hits[0].evidence.otherRelationship.id, 'req0-req2');
    assert.equal(hits[0].evidence.overlapLengthPx, 6);
    assert.deepEqual(hits[0].evidence.from, [296, 119]);
    assert.deepEqual(hits[0].evidence.to, [302, 119]);
    assert.deepEqual(
      edge(compiled, hits[0].subject.id).points.slice(hits[0].evidence.segmentIndex, hits[0].evidence.segmentIndex + 2),
      [[302, 119], [286, 119]],
    );
    assert.deepEqual(
      edge(compiled, hits[0].evidence.otherRelationship.id).points.slice(hits[0].evidence.otherSegmentIndex, hits[0].evidence.otherSegmentIndex + 2),
      [[296, 119], [308, 119]],
    );
    assert.equal(compiled.ok, false);
  }
});
