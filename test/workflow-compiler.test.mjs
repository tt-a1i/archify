import { runCliInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { prepareDiagramBrandMarks } from '../archify/renderers/shared/brand-marks.mjs';
import { withElementDetails } from '../archify/renderers/shared/element-details.mjs';
import { parseHtmlSvgAttrs } from '../archify/renderers/shared/svg-tags.mjs';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';
import { withIsolatedDiagnosticRecording } from '../archify/renderers/shared/diagnostics.mjs';
import { compileWorkflow, placeGroupCaptions } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { failedDiagnostic, renderedArrowheadMasks, fastShowcase } from './helpers/showcase-validation.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-workflow-compiler-'));

test('Workflow compiler warns on group caption occlusion using authored group and node pointers', () => {
  for (const [scene, expected] of [
    ['release-delivery', [['Blocking checks', 'build']]],
    ['incident-response', [['Incident command', 'page'], ['If impact persists', 'escalate']]],
  ]) {
    const workflow = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', `${scene}.workflow.json`), 'utf8'));
    const original = compileWorkflow({ workflow });
    assert.ok(original.ok);
    assert.ok(!original.receipt.diagnostics.some(issue => issue.code === 'workflow/group-caption-obscured'));
    // A one-column group has no room beside the lane title. Keep testing
    // the advisory and the authored pointers when the fallback cannot fit.
    for (const group of workflow.groups) if (expected.some(([label]) => label === group.label)) group.toCol = group.fromCol;
    // Canonical placement sorts independently of authored order.
    workflow.nodes.reverse();
    workflow.groups.reverse();
    const diagnostics = [];
    const compiled = withIsolatedDiagnosticRecording(() => compileWorkflow({ workflow }), { capture: true, diagnostics });
    assert.equal(compiled.ok, true, JSON.stringify(compiled.diagnostics));
    const warnings = compiled.receipt.diagnostics.filter(entry => entry.code === 'workflow/group-caption-obscured');
    assert.deepEqual(diagnostics.filter(entry => entry.code === 'workflow/group-caption-obscured'), warnings);
    const pairs = warnings.flatMap(({ severity, subject, evidence, supportedFixes }) => {
      assert.equal(severity, 'warning');
      const group = workflow.groups[Number(subject.path.split('/')[2])];
      assert.equal(subject.group, group.id);
      assert.equal(subject.label, group.label);
      assert.equal(evidence.caption.x, asciiGroupLabelTextRect(compiled.svg, group.label).x);
      assert.match(supportedFixes[0], /fromCol\/toCol/);
      return evidence.obscuringNodes.map(node => {
        assert.equal(node.id, workflow.nodes[Number(node.path.split('/')[2])].id);
        assert.ok(node.overlapWidth > 2 && node.overlapHeight > 2);
        return [subject.label, node.id];
      });
    });
    assert.deepEqual(pairs.sort(), expected.sort());
  }
});

test('a Workflow route repair preserves clearance at the rendered chevron', async t => {
  const validate = fastShowcase(t, 'workflow');
  const workflow = {
    schema_version: 2, diagram_type: 'workflow', meta: { title: 'Review queue', output: 'workflow.html' },
    lanes: [
      { id: 'store', label: 'State' }, { id: 'worker', label: 'Worker' },
      { id: 'EX', label: 'Recovery', variant: 'exception' },
    ],
    nodes: [
      { id: 'queue', lane: 'store', col: 0, type: 'database', label: 'Queue' },
      { id: 'ack', lane: 'worker', col: 1, type: 'backend', label: 'Claim' },
      { id: 'lease', lane: 'store', col: 1, type: 'database', label: 'Lease' },
      { id: 'complete', lane: 'worker', col: 2, type: 'backend', label: 'Finish' },
      { id: 'save', lane: 'store', col: 2, type: 'database', label: 'Save' },
      { id: 'rejected', lane: 'EX', col: 0, type: 'security', icon: 'failure', label: 'Stopped' },
    ],
    edges: [
      { from: 'ack', to: 'lease', label: 'Update the status' },
      { from: 'complete', to: 'save', label: 'Write result', variant: 'emphasis' },
      { from: 'queue', to: 'rejected', route: 'straight' },
    ],
  };
  // The straight edge hits a lane title. Its automatic alternative puts
  // "Write result" over the old triangle's tail but clear of the drawn tip.
  const conflict = failedDiagnostic(await validate(workflow), 'workflow/route-preset-conflict');
  assert.deepEqual(conflict.evidence.verifiedRepair, {
    kind: 'optional-route-preset', scope: 'complete-workflow-compile',
    changes: [{ op: 'remove', path: '/edges/2/route' }],
  });
  const covered = structuredClone(workflow);
  applyRepairChanges(workflow, conflict.evidence.verifiedRepair.changes);
  assert.equal((await validate(workflow)).ok, true);

  // CSS sets emphasis to 2.15px despite width 1. Sketch draws a
  // fixed-size arrow. Either tip would be covered by the offset label.
  Object.assign(covered.edges[1], { width: 1, labelDx: -38, labelDy: -33 });
  for (const preset of ['classic', 'sketch']) {
    covered.meta.visual_preset = preset;
    const blocked = failedDiagnostic(await validate(covered), 'workflow/route-preset-conflict');
    assert.equal(blocked.evidence.verifiedRepair, undefined, preset);
    assert.deepEqual(blocked.supportedFixes, [], preset);
  }
});

test('Workflow brand width repairs do not put an arrowhead under a label', async t => {
  const validate = fastShowcase(t, 'workflow');
  const diagram = {
    lanes: [{ id: 'team', label: 'Team' }],
    nodes: [
      { id: 'read', type: 'backend', label: 'Read', lane: 'team', col: 0 },
      { id: 'publish', type: 'backend', label: 'GitHub release job', brand: 'github', lane: 'team', col: 2, width: 80 },
    ],
    edges: [{ from: 'read', to: 'publish', label: 'data', labelAt: [209, 124] }],
  };
  const rail = failedDiagnostic(await validate(diagram, 'standard'), 'layout/brand-top-rail');
  assert.equal(rail.evidence.minimumWidthPx, 146);
  assert.deepEqual(rail.supportedFixes, []);
  assert.equal(rail.evidence.verifiedRepair, undefined);
  const workflow = {
    schema_version: 1, diagram_type: 'workflow', meta: { title: 'Width repair', output: 'diagram.html' }, ...diagram,
  };
  await prepareDiagramBrandMarks('workflow', workflow);
  const compiledRail = failedDiagnostic(compileWorkflow({ workflow }), 'layout/brand-top-rail');
  assert.deepEqual(compiledRail.supportedFixes, []);

  diagram.nodes[1].width = 146;
  const masked = await validate(diagram, 'standard');
  assert.ok(masked.ok, JSON.stringify(masked.diagnostics));
  assert.deepEqual(renderedArrowheadMasks(compileSuccessfully(workflow, 'standard').svg), [['0', '0']]);

  diagram.nodes[1].width = 80;
  delete diagram.edges[0].labelAt;
  const expected = {
    kind: 'optional-node-width', scope: 'complete-workflow-compile',
    changes: [{ op: 'replace', path: '/nodes/1/width', value: 146 }],
  };
  for (const profile of ['standard', 'showcase']) {
    const clear = failedDiagnostic(await validate(diagram, profile), 'layout/brand-top-rail');
    assert.deepEqual(clear.evidence.verifiedRepair, expected);
    assert.ok(clear.supportedFixes.includes('set /nodes/1/width to 146'));
    const repaired = structuredClone(diagram);
    applyRepairChanges(repaired, clear.evidence.verifiedRepair.changes);
    assert.equal((await validate(repaired, profile)).ok, true);
  }
  const bare = failedDiagnostic(compileWorkflow({ workflow }), 'layout/brand-top-rail');
  assert.deepEqual(bare.supportedFixes, ['set /nodes/1/width to 146']);
  assert.equal(bare.evidence.verifiedRepair, undefined);

  const checks = [];
  const vetoed = failedDiagnostic(compileWorkflow({
    workflow, qualityProfile: 'showcase',
    verifyRenderedSvg(svg, { complete = false } = {}) {
      assert.match(svg, / data-legend=""/);
      checks.push(complete);
      return !complete;
    },
  }), 'layout/brand-top-rail');
  assert.deepEqual(checks, [false, true]);
  assert.deepEqual(vetoed.supportedFixes, bare.supportedFixes);
  assert.equal(vetoed.evidence.verifiedRepair, undefined);
});

test('Workflow bundles branded node widths in authored order, including an omitted width', async t => {
  const validate = fastShowcase(t, 'workflow');
  const diagram = {
    lanes: [{ id: 'team', label: 'Team' }, { id: 'release', label: 'Release' }],
    nodes: [
      { id: 'publish', type: 'backend', label: 'GitHub release job', brand: 'github', lane: 'release', col: 2 },
      { id: 'read', type: 'backend', label: 'Read', lane: 'team', col: 0 },
      { id: 'store', type: 'backend', label: 'GitHub release job', brand: 'github', lane: 'team', col: 2, width: 80 },
    ],
    edges: [],
  };
  const receipt = await validate(diagram);
  assert.equal(receipt.ok, false);
  const [primary, sibling] = receipt.diagnostics.filter(({ code }) => code === 'layout/brand-top-rail');
  assert.equal(primary.subject.path, '/nodes/0/width');
  assert.equal(sibling.evidence.verifiedRepairAt, '/nodes/0/width');
  assert.deepEqual(primary.evidence.verifiedRepair.changes, [
    { op: 'add', path: '/nodes/0/width', value: 146 },
    { op: 'replace', path: '/nodes/2/width', value: 146 },
  ]);
  applyRepairChanges(diagram, primary.evidence.verifiedRepair.changes);
  assert.equal((await validate(diagram)).ok, true);
});

test('Workflow brand width repairs preserve an existing arrowhead mask in another lane', async t => {
  const validate = fastShowcase(t, 'workflow');
  const diagram = {
    lanes: [{ id: 'team', label: 'Team' }, { id: 'release', label: 'Release' }],
    nodes: [
      { id: 'read', type: 'backend', label: 'Read', lane: 'team', col: 0 },
      { id: 'store', type: 'backend', label: 'Store', lane: 'team', col: 2 },
      { id: 'publish', type: 'backend', label: 'GitHub release job', brand: 'github', lane: 'release', col: 2, width: 80 },
    ],
    edges: [{ id: 'data', from: 'read', to: 'store', label: 'data', labelAt: [238, 124] }],
  };
  const rail = failedDiagnostic(await validate(diagram, 'standard'), 'layout/brand-top-rail');
  assert.ok(rail.supportedFixes.includes('set /nodes/2/width to 146'));
  const workflow = {
    schema_version: 1, diagram_type: 'workflow', meta: { title: 'Width repair', output: 'diagram.html' }, ...diagram,
  };
  await prepareDiagramBrandMarks('workflow', workflow);
  const compiledRail = failedDiagnostic(compileWorkflow({ workflow }), 'layout/brand-top-rail');
  assert.deepEqual(compiledRail.supportedFixes, ['set /nodes/2/width to 146']);

  diagram.nodes[2].width = 146;
  const repaired = await validate(diagram, 'standard');
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  assert.deepEqual(renderedArrowheadMasks(compileSuccessfully(workflow, 'standard').svg), [['0', '0']]);
});

test('Workflow brand width repairs keep pinned labels beside their return routes', async t => {
  const validate = fastShowcase(t, 'workflow');
  const diagram = {
    lanes: [{ id: 'one', label: 'One' }, { id: 'middle', label: 'Middle' }, { id: 'two', label: 'Two' }],
    nodes: [
      { id: 'read', type: 'backend', lane: 'one', col: 2, width: 80, brand: 'github',
        label: 'GitHub repository access authorization service' },
      { id: 'publish', type: 'backend', lane: 'two', col: 2, width: 80, label: 'Publish' },
    ],
    edges: [{ from: 'read', to: 'publish', label: 'note', route: 'return-left', labelAt: [253, 235] }],
  };
  const rail = failedDiagnostic(await validate(diagram), 'layout/brand-top-rail');
  assert.equal(rail.evidence.minimumWidthPx, 307);
  assert.deepEqual(rail.supportedFixes, []);

  delete diagram.edges[0].labelAt;
  const unpinned = failedDiagnostic(await validate(diagram), 'layout/brand-top-rail');
  assert.ok(unpinned.supportedFixes.includes('set /nodes/0/width to 307'));
  diagram.nodes[0].width = unpinned.evidence.minimumWidthPx;
  const repaired = await validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('Workflow brand width repairs do not move a return route under a distant pinned label mask', async t => {
  const validate = fastShowcase(t, 'workflow');
  const diagram = {
    lanes: [{ id: 'one', label: 'One' }, { id: 'middle', label: 'Middle' }, { id: 'two', label: 'Two' }],
    nodes: [
      { id: 'read', type: 'backend', lane: 'one', col: 2, width: 80, brand: 'github',
        label: 'GitHub repository access authorization service' },
      { id: 'publish', type: 'backend', lane: 'two', col: 2, width: 80, label: 'Publish' },
    ],
    edges: [{ from: 'read', to: 'publish', label: 'note', route: 'return-left', labelAt: [118.5, 235] }],
  };
  const rail = failedDiagnostic(await validate(diagram), 'layout/brand-top-rail');
  assert.equal(rail.evidence.minimumWidthPx, 307);
  assert.deepEqual(rail.supportedFixes, []);

  delete diagram.edges[0].labelAt;
  const automatic = failedDiagnostic(await validate(diagram), 'layout/brand-top-rail');
  assert.ok(automatic.supportedFixes.includes('set /nodes/0/width to 307'));
});

test('Workflow repairs preserve existing arrowhead masks when validation stops before routing', async t => {
  const validate = fastShowcase(t, 'workflow');
  const diagram = {
    schema_version: 2,
    lanes: [{ id: 'team', label: 'Team' }, { id: 'release', label: 'Release' }],
    nodes: [
      { id: 'read', type: 'backend', label: 'Read', lane: 'team', col: 0 },
      { id: 'store', type: 'backend', label: 'Store', lane: 'team', col: 2 },
      { id: 'publish', type: 'backend', label: 'Release', lane: 'missing', col: 2, width: 80 },
    ],
    edges: [{ id: 'data', from: 'read', to: 'store', label: 'data', labelAt: [272, 124] }],
  };
  const issue = failedDiagnostic(await validate(diagram, 'standard'), 'workflow/unknown-node-lane');
  assert.ok(issue.supportedFixes.includes('set /nodes/2/lane to verified lane id "release"'));
  diagram.nodes[2].lane = 'release';
  const repaired = await validate(diagram, 'standard');
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  const workflow = { diagram_type: 'workflow', meta: { title: 'Lane repair', output: 'diagram.html' }, ...diagram };
  assert.deepEqual(renderedArrowheadMasks(compileSuccessfully(workflow, 'standard').svg), [['0', '0']]);
});

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

// Receipt digests are frozen from pre-styling 7122e1da: they retain node bounds,
// routes, ports, labels and canvas without pinning approved SVG presentation.

function attribute(tag, name) {
  const value = tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
  assert.notEqual(value, undefined, `expected ${name} in ${tag}`);
  return value;
}

function numericRect(attributes) {
  return Object.fromEntries(['x', 'y', 'width', 'height'].map((name) => [
    name,
    Number(attribute(attributes, name)),
  ]));
}

function nodeRect(svg, id) {
  const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const attributes = svg.match(new RegExp(
    `<g\\b[^>]*id="node-${escapedId}"[^>]*>[\\s\\S]*?<rect\\b([^>]*)>`,
  ))?.[1];
  assert.ok(attributes, `expected rendered node ${id}`);
  return numericRect(attributes);
}

function edgePoints(svg, id) {
  const tag = (svg.match(/<path\b[^>]*>/g) || []).find((candidate) => (
    attributeOrUndefined(candidate, 'data-edge-id') === id
  ));
  assert.ok(tag, `expected rendered edge ${id}`);
  return attribute(tag, 'data-composition-points')
    .split(';')
    .map((point) => point.split(',').map(Number));
}

function edgeLabelRect(svg, id) {
  const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const attributes = svg.match(new RegExp(
    `<g\\b(?=[^>]*data-edge-id="${escapedId}")(?=[^>]*data-edge-label=)[^>]*>[\\s\\S]*?<rect\\b([^>]*)>`,
  ))?.[1];
  assert.ok(attributes, `expected rendered label mask for edge ${id}`);
  return numericRect(attributes);
}

function attributeOrUndefined(tag, name) {
  return tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
}

function svgViewBox(svg) {
  const tag = svg.match(/<svg\b[^>]*>/)?.[0];
  assert.ok(tag, 'expected an SVG root');
  return attribute(tag, 'viewBox').split(/\s+/).map(Number);
}

function legendGeometry(svg) {
  return svg.match(/<g data-legend-semantic-kind="[^"]+"[^>]*>/g) || [];
}

function assertRectInsideViewBox(rect, viewBox, message) {
  const [minX, minY, width, height] = viewBox;
  assert.ok(rect.x >= minX, `${message}: left edge ${rect.x} is outside ${minX}`);
  assert.ok(rect.y >= minY, `${message}: top edge ${rect.y} is outside ${minY}`);
  assert.ok(
    rect.x + rect.width <= minX + width,
    `${message}: right edge ${rect.x + rect.width} is outside ${minX + width}`,
  );
  assert.ok(
    rect.y + rect.height <= minY + height,
    `${message}: bottom edge ${rect.y + rect.height} is outside ${minY + height}`,
  );
}

function assertRectInsideRect(rect, container, message) {
  assert.ok(rect.x >= container.x, `${message}: left edge ${rect.x} is outside ${container.x}`);
  assert.ok(rect.y >= container.y, `${message}: top edge ${rect.y} is outside ${container.y}`);
  assert.ok(
    rect.x + rect.width <= container.x + container.width,
    `${message}: right edge ${rect.x + rect.width} is outside ${container.x + container.width}`,
  );
  assert.ok(
    rect.y + rect.height <= container.y + container.height,
    `${message}: bottom edge ${rect.y + rect.height} is outside ${container.y + container.height}`,
  );
}

function groupFrameRect(svg, index = 0) {
  const attributes = svg.match(new RegExp(
    `<rect\\b(?=[^>]*data-composition-frame-kind="group")(?=[^>]*data-composition-frame-id="group-${index}")([^>]*)/>`,
  ))?.[1];
  assert.ok(attributes, `expected rendered group frame ${index}`);
  return numericRect(attributes);
}

function laneFrameRect(svg, index = 0) {
  const attributes = svg.match(new RegExp(
    `<rect\\b(?=[^>]*data-composition-frame-kind="lane")(?=[^>]*data-composition-frame-id="lane-${index}")([^>]*)/>`,
  ))?.[1];
  assert.ok(attributes, `expected rendered lane frame ${index}`);
  return numericRect(attributes);
}

function asciiGroupLabelTextRect(svg, label) {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const attributes = svg.match(new RegExp(`<text\\b([^>]*)>${escapedLabel}</text>`))?.[1];
  assert.ok(attributes, `expected rendered group label ${label}`);
  return {
    x: Number(attribute(attributes, 'x')),
    y: Number(attribute(attributes, 'y')) - 10,
    width: Array.from(label).length * 5.6,
    height: 14,
  };
}

function rectsOverlap(left, right) {
  return !(
    left.x + left.width <= right.x
    || right.x + right.width <= left.x
    || left.y + left.height <= right.y
    || right.y + right.height <= left.y
  );
}

function orthogonalSegmentIntersectsRect(start, end, rect) {
  const left = rect.x;
  const right = rect.x + rect.width;
  const top = rect.y;
  const bottom = rect.y + rect.height;
  if (start[1] === end[1]) {
    return start[1] >= top && start[1] <= bottom
      && Math.max(start[0], end[0]) >= left
      && Math.min(start[0], end[0]) <= right;
  }
  if (start[0] === end[0]) {
    return start[0] >= left && start[0] <= right
      && Math.max(start[1], end[1]) >= top
      && Math.min(start[1], end[1]) <= bottom;
  }
  throw new Error(`expected an orthogonal route segment: ${JSON.stringify([start, end])}`);
}

function asciiLaneHeaderTextRect(label, { laneTop = 52, laneIndex = 0 } = {}) {
  const prefix = String(laneIndex + 1).padStart(2, '0');
  return {
    x: 54,
    y: laneTop + 12,
    width: Array.from(`${prefix} / ${label}`).length * 6.2,
    height: 14,
  };
}

function compileSuccessfully(workflow, qualityProfile) {
  const request = qualityProfile === undefined
    ? { workflow }
    : { workflow, qualityProfile };
  const result = compileWorkflow(request);
  assert.equal(
    result.ok,
    true,
    `expected workflow compilation to succeed:\n${JSON.stringify(result.diagnostics, null, 2)}`,
  );
  assert.equal(typeof result.svg, 'string');
  assert.match(result.svg, /^\s*<svg\b/, 'compiler should return one canonical renderer SVG');
  assert.ok(result.receipt);
  assert.deepEqual(result.receipt.diagnostics.filter(({ code, severity }) =>
    code !== 'workflow/group-caption-obscured' || severity !== 'warning'), []);
  return result;
}

test('a collapsed handoff offers one verified horizontal placement with every branch intact', async t => {
  const mainPath = ['pick', 'open', 'inspect', 'route'];
  const outcomes = ['text', 'table', 'image'];
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Preview', output: 'preview.html', quality_profile: 'showcase' },
    lanes: ['user', 'app', 'errors'].map(id => ({ id, label: id })),
    mainPath,
    nodes: [...mainPath, ...outcomes, 'error'].map((id, index) => ({
      id, label: id, type: 'backend', lane: index < 2 ? 'user' : id === 'error' ? 'errors' : 'app',
      col: outcomes.indexOf(id) + 1,
    })),
    edges: [
      ...mainPath.slice(1).map((to, index) => ({ from: mainPath[index], to, role: 'main' })),
      ...outcomes.map(to => ({ from: 'route', to, label: to, role: 'branch' })),
      { from: 'inspect', to: 'error', label: 'invalid', role: 'error' },
    ],
  };
  const validate = fastShowcase(t, 'workflow');
  const result = await validate(workflow);
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(d => d.code), ['workflow/node-overlap', 'workflow/node-overlap']);
  const { verifiedRepair } = result.diagnostics[0].evidence;
  assert.equal(verifiedRepair.scope, 'complete-workflow-compile');
  assert.equal(verifiedRepair.kind, 'optional-node-placement');
  for (const change of verifiedRepair.changes) assert.match(change.path, /^\/nodes\/\d+\/(col|yOffset)$/);
  applyRepairChanges(workflow, verifiedRepair.changes);
  const byId = new Map(workflow.nodes.map(node => [node.id, node]));
  assert.deepEqual(mainPath.map(id => byId.get(id).col), [0, 1, 1, 2]);
  assert.equal(new Set(outcomes.map(id => byId.get(id).col)).size, outcomes.length);
  assert.ok(outcomes.every(id => byId.get(id).yOffset < byId.get('route').yOffset));
  const { receipt } = compileSuccessfully(workflow);
  assert.equal(receipt.nodes.length, workflow.nodes.length);
  assert.equal(receipt.edges.length, workflow.edges.length);
});

test('a diagonal handoff can run between two rows without leaving the lane', () => {
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Two rows', output: 'rows.html', quality_profile: 'showcase' },
    lanes: [{ id: 'one', label: 'Work' }],
    nodes: Array.from({ length: 6 }, (_, i) => ({
      id: 's' + i, label: 'Step ' + i, type: 'backend', lane: 'one', col: i % 3, yOffset: i < 3 ? -60 : 60,
    })),
    edges: [{ from: 's0', to: 's5', label: 'path' }],
  };
  const { nodes, edges } = compileSuccessfully(workflow).receipt;
  const upper = nodes.find(node => node.id === 's0');
  const lower = nodes.find(node => node.id === 's5');
  const middle = (upper.y + upper.height + lower.y) / 2;
  const { points } = edges[0];
  assert.ok(points.some(([x, y], i) => y === middle && points[i + 1]?.[1] === y && points[i + 1][0] > x));
});

function adjacentWorkflow({
  fromCol = 1,
  toCol = fromCol + 1,
  label,
  widths = [92, 92],
  nodeLabels = ['A', 'B'],
  viewBox,
  frames = false,
  output,
} = {}) {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: {
      title: `Adjacent ranks ${fromCol} to ${toCol}`,
      output: output ?? 'adjacent-workflow.html',
      legend: { mode: 'hidden' },
      ...(viewBox ? { viewBox } : {}),
    },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [
      {
        id: 'a', lane: 'main', col: fromCol, type: 'backend', label: nodeLabels[0], width: widths[0],
      },
      {
        id: 'b', lane: 'main', col: toCol, type: 'backend', label: nodeLabels[1], width: widths[1],
      },
    ],
    edges: [{ id: 'ab', from: 'a', to: 'b', ...(label ? { label } : {}) }],
  };
  if (frames) {
    workflow.phases = [{
      id: 'phase', label: 'P', fromCol, toCol,
    }];
    workflow.groups = [{
      id: 'group', label: 'G', lane: 'main', fromCol, toCol,
    }];
  }
  return workflow;
}

function stackedGroupWorkflow({
  schemaVersion = 1,
  offsets = [0, 90, 180],
  includeWorkerLane = false,
} = {}) {
  return {
    schema_version: schemaVersion,
    diagram_type: 'workflow',
    meta: {
      title: 'Stacked cage',
      output: 'stacked-cage.html',
      legend: { mode: 'hidden' },
      ...(schemaVersion === 1 ? { viewBox: [720, 640] } : {}),
    },
    lanes: [
      { id: 'cage', label: 'One cage' },
      ...(includeWorkerLane ? [{ id: 'worker', label: 'Worker' }] : []),
    ],
    groups: [{
      id: 'group',
      label: 'Cage',
      lane: 'cage',
      fromCol: 1,
      toCol: 3,
      variant: 'security',
    }],
    nodes: [
      ...offsets.map((yOffset, index) => ({
        id: String.fromCharCode('a'.charCodeAt(0) + index),
        lane: 'cage',
        col: 2,
        type: 'security',
        label: `Stage ${String.fromCharCode('A'.charCodeAt(0) + index)}`,
        yOffset,
      })),
      ...(includeWorkerLane ? [{
        id: 'worker', lane: 'worker', col: 2, type: 'backend', label: 'Worker',
      }] : []),
    ],
    edges: [],
  };
}

function assertReadableAdjacentResult(result, { label, widths = [92, 92] } = {}) {
  assert.equal(result.receipt.contract, 'readable-v2');
  assert.deepEqual(result.receipt.viewBox, svgViewBox(result.svg).slice(2));
  assert.ok(Array.isArray(result.receipt.requiredViewBox));
  assert.equal(result.receipt.columns.length, 6);
  assert.ok(result.receipt.columns.every(Number.isFinite));
  for (let index = 1; index < result.receipt.columns.length; index += 1) {
    assert.ok(
      result.receipt.columns[index] > result.receipt.columns[index - 1],
      `column ${index} must be strictly after column ${index - 1}`,
    );
  }

  const source = nodeRect(result.svg, 'a');
  const target = nodeRect(result.svg, 'b');
  assert.equal(source.width, widths[0]);
  assert.equal(target.width, widths[1]);
  assert.ok(source.x + source.width <= target.x, 'same-lane nodes must not overlap');

  const points = edgePoints(result.svg, 'ab');
  assert.deepEqual(points.length, 2, `adjacent facing nodes should use a direct route: ${JSON.stringify(points)}`);
  assert.equal(points[0][0], source.x + source.width, 'edge must leave the source right side');
  assert.equal(points[1][0], target.x, 'edge must enter the target left side');
  assert.equal(points[0][1], points[1][1], 'direct route must be horizontal');
  const directClearance = points[1][0] - points[0][0];
  assert.ok(directClearance >= 28, `direct clearance ${directClearance}px must be at least 28px`);

  if (label) {
    const mask = edgeLabelRect(result.svg, 'ab');
    assert.ok(
      directClearance + 1e-9 >= mask.width + 8,
      `labeled direct clearance ${directClearance}px must fit ${mask.width}px mask plus 8px breathing room`,
    );
    assertRectInsideViewBox(mask, svgViewBox(result.svg), 'edge label mask');
  }
}

test('fixed-v1 preserves baseline geometry and content through presentation changes', () => {
  const workflow = readJson(path.join(__dirname, 'fixtures', 'v1-baseline', 'agent-tool-call.workflow.json'));
  const result = compileSuccessfully(workflow);
  assert.equal(result.receipt.contract, 'fixed-v1');
  assert.equal(
    sha256(JSON.stringify({ ...result.receipt, diagnostics: [] })),
    'fa7fe055050cbd43adbb2c56fd5bf6e69b9ae0e66808c4eb6528cb4fb94d8cac',
  );
});

test('fixed-v1 compiler preserves the exact 700x400 compatibility geometry', () => {
  const workflow = readJson(path.join(
    __dirname,
    'fixtures',
    'v1-workflow-700x400.workflow.json',
  ));

  const result = compileSuccessfully(workflow);
  assert.equal(result.receipt.contract, 'fixed-v1');
  assert.deepEqual(result.receipt.viewBox, [700, 400]);
  assert.deepEqual(svgViewBox(result.svg), [0, 0, 700, 400]);
  assert.equal(
    sha256(JSON.stringify(result.receipt)),
    '95fc3f75b7067ac01c807ba53eae5cb05e122f10c3002560b7a91a4446ea4f6e',
    'presentation changes must retain the pre-styling geometry receipt',
  );
});

test('fixed-v1 keeps a pinned long caption on its authored single line', () => {
  const workflow = readJson(path.join(__dirname, 'fixtures', 'v1-workflow-700x400.workflow.json'));
  const label = 'Validate configuration and publish the deployment receipt';
  workflow.edges = [{ id: 'deploy', from: 'node_0', to: 'node_1', label, labelAt: [300, 87] }];
  const { receipt, svg } = compileSuccessfully(workflow, 'standard');
  const width = label.length * 4.8 + 10;
  assert.deepEqual(receipt.labels, [{ edge: 'deploy', label, x: 300, y: 87, width, height: 14 }]);
  assert.deepEqual(edgeLabelRect(svg, 'deploy'), { x: 300 - width / 2, y: 77, width, height: 14 });
  assert.ok(svg.includes('>' + label + '</text>'));
  assert.doesNotMatch(svg, /data-pill-multiline/);
});

test('readable-v2 separates approval branches in the checked-in workflow example', () => {
  const workflow = readJson(path.join(__dirname, '..', 'archify', 'examples', 'agent-tool-call.workflow.json'));
  const result = compileSuccessfully(workflow);

  assert.equal(result.receipt.contract, 'readable-v2');
  // Showcase checks the complete routes for shared corridors and collisions.
  // Keep these branches visually distinct without freezing automatic SVG bytes;
  // the golden test separately verifies checked-in artifact freshness.
  const denied = edgePoints(result.svg, 'approval-denied');
  const approved = edgePoints(result.svg, 'approved-tool');
  assert.notDeepEqual(denied[0], approved[0], 'approval outcomes need distinct exits');
  assert.equal(result.receipt.edges.length, workflow.edges.length);
  assert.equal(result.receipt.labels.find(({ edge }) => edge === 'approval-denied').label, 'denied');
  // The authored bottom-channel and its label segment must stay put.
  assert.deepEqual(edgePoints(result.svg, 'record-result'), [
    [1002, 547], [1002, 579], [495.2, 579], [495.2, 547],
  ]);
  assert.equal(edgeLabelRect(result.svg, 'record-result').y, 559);
});

test('fixed-v1 keeps valid phase and group spans independent of label measurement', () => {
  const workflow = {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: {
      title: 'Fixed v1 frame geometry', output: 'fixed-v1-frame.html', legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'main', label: 'Main' }],
    phases: [{ id: 'phase', label: 'P'.repeat(17), fromCol: 0, toCol: 0 }],
    groups: [{
      id: 'group', label: 'G'.repeat(30), lane: 'main', fromCol: 0, toCol: 0,
    }],
    nodes: [{ id: 'a', lane: 'main', col: 0, type: 'backend', label: 'A' }],
    edges: [],
  };

  const result = compileSuccessfully(workflow);
  assert.match(
    result.svg,
    /<path d="M 50 35 H 126"/,
    'v1 phase hairlines retain the fixed span with the approved 8px end inset',
  );
  assert.match(
    result.svg,
    /data-composition-frame-kind="group"[^>]* x="38" y="90" width="100"/,
    'v1 group spans must retain the legacy fixed 50px padding',
  );
});

test('issue #250: fixed-v1 keeps rejecting the original vertical stack unchanged', () => {
  const result = compileWorkflow({ workflow: stackedGroupWorkflow() });

  assert.equal(result.ok, false);
  assert.equal(result.receipt.contract, 'fixed-v1');
  assert.match(result.error, /collides with the title or boundary/);
});

test('workflow lane.height remains outside the public schema', () => {
  const workflow = adjacentWorkflow();
  workflow.lanes[0].height = 104;
  const result = compileWorkflow({ workflow });

  assert.equal(result.ok, false);
  assert.match(result.error, /lanes\/0/);
  assert.deepEqual(result.diagnostics[0].supportedFixes, []);
});

test('issue #250: implicit readable-v2 measures a stacked lane independently', () => {
  const workflow = stackedGroupWorkflow({
    schemaVersion: 2,
    offsets: [-90, 0, 90],
    includeWorkerLane: true,
  });
  workflow.lanes.push({ id: 'audit', label: 'Audit' });
  workflow.nodes.push({ id: 'audit', lane: 'audit', col: 2, type: 'external', label: 'Audit' });

  const result = compileSuccessfully(workflow);
  assert.equal(result.receipt.contract, 'readable-v2');
  assert.deepEqual([0, 1, 2].map((index) => laneFrameRect(result.svg, index).height), [276, 104, 104]);
  assert.deepEqual(result.receipt.viewBox, [768, 700]);
  const group = groupFrameRect(result.svg);
  for (const id of ['a', 'b', 'c']) {
    const node = nodeRect(result.svg, id);
    assertRectInsideRect(node, group, `stacked node ${id}`);
    assertRectInsideViewBox(node, svgViewBox(result.svg), `stacked node ${id}`);
  }
});

test('route presets remain compiler-owned during independent lane measurement', () => {
  const workflow = stackedGroupWorkflow({
    schemaVersion: 2,
    offsets: [-90, 0, 90],
    includeWorkerLane: true,
  });
  workflow.edges = [{
    id: 'ab', from: 'a', to: 'b', route: 'straight', fromSide: 'bottom', toSide: 'top',
  }];

  const result = compileSuccessfully(workflow);
  assert.deepEqual([0, 1].map((index) => laneFrameRect(result.svg, index).height), [276, 104]);
  assert.deepEqual(result.receipt.edges[0].points.map(([, y]) => y), [143, 181]);
});

test('explicit viewBox retains shared-height readable-v2 geometry', () => {
  const workflow = stackedGroupWorkflow({
    schemaVersion: 2,
    offsets: [-90, 0, 90],
    includeWorkerLane: true,
  });
  workflow.lanes.push({ id: 'audit', label: 'Audit' });
  workflow.nodes.push({ id: 'audit', lane: 'audit', col: 2, type: 'external', label: 'Audit' });
  workflow.meta.viewBox = [768, 1032];

  const result = compileSuccessfully(workflow);
  assert.deepEqual([0, 1, 2].map((index) => laneFrameRect(result.svg, index).height), [276, 270, 270]);
  const svgRoot = result.svg.match(/<svg\b[^>]*>/)?.[0];
  assert.equal(attributeOrUndefined(svgRoot, 'data-reader-fit'), undefined);
});

test('absolute route pins retain shared-height readable-v2 geometry', () => {
  const workflow = stackedGroupWorkflow({
    schemaVersion: 2,
    offsets: [-90, 0, 90],
    includeWorkerLane: true,
  });
  workflow.lanes.push({ id: 'audit', label: 'Audit' });
  workflow.nodes.push({ id: 'audit', lane: 'audit', col: 2, type: 'external', label: 'Audit' });
  workflow.edges = [{
    id: 'pinned',
    from: 'worker',
    to: 'audit',
    fromSide: 'right',
    toSide: 'right',
    via: [[700, 498], [700, 788]],
  }];

  const result = compileSuccessfully(workflow);
  assert.deepEqual([0, 1, 2].map((index) => laneFrameRect(result.svg, index).height), [276, 270, 270]);
});

test('an automatic readable-v2 vertical stack opts into width-first reader fitting', () => {
  const result = compileSuccessfully(stackedGroupWorkflow({
    schemaVersion: 2,
    offsets: [-90, 0, 90],
  }));
  const svgRoot = result.svg.match(/<svg\b[^>]*>/)?.[0];
  assert.ok(svgRoot, 'expected an SVG root');
  assert.equal(attribute(svgRoot, 'data-reader-fit'), 'width-first');
});

test('a readable-v2 node without an authored width grows to fit its label', () => {
  const workflow = adjacentWorkflow({ widths: [undefined, undefined], nodeLabels: ['Start', 'TOOL_RESULT 策略'] });
  const before = JSON.stringify(workflow);
  const result = compileSuccessfully(workflow);
  const width = Number(result.svg.match(/data-node-id="b"[\s\S]*?<rect[^>]*width="([\d.]+)"/)[1]);
  assert.equal(JSON.stringify(workflow), before, 'the authored document is not rewritten');
  assert.equal(width, 104);
});

test('automatic showcase cards reserve real icon and context space before routing', () => {
  const workflow = adjacentWorkflow({
    widths: [undefined, undefined], nodeLabels: ['检查写入权限', '更新文档'],
  });
  workflow.nodes[0].sublabel = 'viewer 只读 · editor 可写';
  workflow.nodes[1].tag = '按分组筛选条目';
  const before = JSON.stringify(workflow);
  const { svg, receipt } = compileSuccessfully(workflow, 'showcase');
  for (const value of workflow.nodes.flatMap(n => [n.label, n.sublabel, n.tag]).filter(Boolean)) {
    const row = [...svg.matchAll(/<text ([^>]*)>([^<]+)<\/text>/g)].find(([, , text]) => text === value);
    assert.ok(row, value);
    assert.doesNotMatch(row[1], /textLength=/, value);
  }
  assert.equal(receipt.edges[0].points.length, 2);
  assert.equal(JSON.stringify(workflow), before);
  workflow.nodes[0].width = 112;
  assert.equal(compileSuccessfully(workflow, 'showcase').receipt.nodes[0].width, 112);
});

test('automatic widths are recomputed after editing the same workflow object', () => {
  const document = adjacentWorkflow({ widths: [undefined, undefined], nodeLabels: ['Start', 'a'.repeat(29)] });
  document.nodes[1].col = 5;
  const expanded = compileSuccessfully(document);
  assert.equal(expanded.receipt.nodes.find(({ id }) => id === 'b').width, 192);
  document.nodes[1].label = 'A';
  document.meta.viewBox = [768, 420];
  const reused = compileSuccessfully(document);
  const fresh = compileSuccessfully(clone(document));
  assert.equal(reused.receipt.nodes.find(({ id }) => id === 'b').width, 92);
  assert.equal(reused.svg, fresh.svg);
  assert.deepEqual(reused.receipt, fresh.receipt);
});

test('switching an edited document to fixed-v1 does not reuse automatic widths', () => {
  const document = adjacentWorkflow({ widths: [undefined, undefined], nodeLabels: ['Start', 'a'.repeat(29)] });
  document.nodes[1].col = 5;
  compileSuccessfully(document);
  document.nodes[1].label = 'A';
  document.schema_version = 1;
  const reused = compileSuccessfully(document);
  const fresh = compileSuccessfully(clone(document));
  assert.equal(reused.receipt.nodes.find(({ id }) => id === 'b').width, 92);
  assert.equal(reused.svg, fresh.svg);
});

test('authored canvases and standard workflows preserve bounded sublabel fonts', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    const document = adjacentWorkflow({ widths: [92, 92], viewBox: [10000, 420] });
    document.nodes[0].sublabel = 'x';
    const result = compileSuccessfully(document, qualityProfile);
    assert.match(result.svg, /data-detail="context"[^>]*font-size="8"[^>]*>x<\/text>/);
  }
  const document = adjacentWorkflow({ widths: [132, 200] });
  document.nodes[1].col = 5;
  document.nodes[0].sublabel = 'chain / debate / synthesis 调度';
  for (const col of [0, 2, 3, 4]) document.nodes.push({ id: `wide-${col}`, lane: 'main', col, type: 'backend', label: `Step ${col}`, width: 200 });
  compileSuccessfully(document, 'standard');
});

test('Workflow widens nodes to preserve label and tag text when the full artifact passes', async t => {
  const validate = fastShowcase(t, 'workflow');
  const workflow = adjacentWorkflow({ widths: [64, 92], nodeLabels: ['Request interface', 'B'] });
  const label = failedDiagnostic(await validate(workflow), 'workflow/node-label-overflow');
  assert.equal(label.subject.path, '/nodes/0/label');
  assert.equal(label.evidence.widthPx, 64);
  assert.ok(label.evidence.requiredWidthPx > 64);
  assert.equal(label.evidence.verifiedRepair?.kind, 'optional-node-width');
  assert.equal(label.evidence.verifiedRepair.changes[0].path, '/nodes/0/width');
  assert.ok(label.evidence.verifiedRepair.changes[0].value >= label.evidence.requiredWidthPx);
  applyRepairChanges(workflow, label.evidence.verifiedRepair.changes);
  assert.match(compileSuccessfully(workflow, 'showcase').svg, />Request interface<\/text>/u);

  Object.assign(workflow.nodes[0], { width: 64, tag: 'structured result and context' });
  const combined = await validate(workflow);
  const primary = failedDiagnostic(combined, 'workflow/node-label-overflow');
  const tag = failedDiagnostic(combined, 'workflow/node-tag-overflow');
  assert.equal(tag.subject.path, '/nodes/0/tag');
  assert.equal(tag.evidence.verifiedRepairAt, primary.subject.path);
  assert.deepEqual(primary.evidence.verifiedRepair.changes, [
    { op: 'replace', path: '/nodes/0/width', value: tag.evidence.requiredWidthPx },
  ]);
  applyRepairChanges(workflow, primary.evidence.verifiedRepair.changes);
  assert.equal((await validate(workflow)).ok, true);

  const large = {
    schema_version: 2,
    lanes: Array.from({ length: 6 }, (_, i) => ({ id: `lane-${i}`, label: `Lane ${i}` })),
    nodes: Array.from({ length: 33 }, (_, i) => ({
      id: `n${i}`, lane: `lane-${i % 6}`, col: Math.floor(i / 6), type: 'backend', label: `Step ${i}`,
      ...(i === 0 && { brand: 'github', label: 'GitHub release job', width: 80 }),
    })),
    edges: [],
  };
  const largeRail = failedDiagnostic(await validate(large), 'layout/brand-top-rail');
  assert.equal(largeRail.evidence.verifiedRepair?.kind, 'optional-node-width');
});

test('Workflow card fallbacks preserve text and use authored paths after v2 node reordering', async t => {
  const validate = fastShowcase(t, 'workflow');
  const example = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/agent-tool-call.workflow.json'), 'utf8'));
  const detail = 'Node ids must be unique: quarterly "cross-regional" compliance reconciliation and settlement orchestration service. '.repeat(2).trimEnd();
  for (const field of ['label', 'sublabel']) {
    for (const explicitWidth of [true, false]) {
      const workflow = structuredClone(example);
      const [chat] = workflow.nodes.splice(1, 1);
      const index = workflow.nodes.push(chat) - 1;
      if (!explicitWidth) delete chat.width;
      delete workflow.cards;
      const title = field === 'label' ? chat.id : chat.label;
      chat[field] = detail;
      const diagnostic = failedDiagnostic(await validate(workflow), `workflow/node-${field}-overflow`);
      const pointer = `/nodes/${index}/${field}`;
      const card = { dot: 'slate', title, items: [detail] };
      assert.equal(diagnostic.subject.path, pointer);
      assert.deepEqual(diagnostic.evidence.verifiedRepair, {
        kind: `optional-card-backed-${field}`, scope: 'complete-workflow-compile',
        changes: [
          field === 'label' ? { op: 'replace', path: pointer, value: title } : { op: 'remove', path: pointer },
          { op: 'add', path: '/cards', value: [card] },
        ],
      });
      if (field === 'label' && explicitWidth) {
        const widened = structuredClone(workflow);
        widened.nodes[index].width = diagnostic.evidence.requiredWidthPx;
        failedDiagnostic(compileWorkflow({ workflow: widened }), 'workflow/sublabel-readability');

        const checked = [];
        const rejected = compileWorkflow({ workflow, verifyRenderedSvg(svg, { diagram, complete }) {
          assert.ok(complete);
          assert.match(svg, />chat<\/text>/u);
          checked.push(diagram.cards);
          return false;
        } });
        assert.deepEqual(checked, [[card]]);
        assert.equal(failedDiagnostic(rejected, 'workflow/node-label-overflow').evidence.verifiedRepair, undefined);
      }
      const repaired = structuredClone(workflow);
      applyRepairChanges(repaired, diagnostic.evidence.verifiedRepair.changes);
      assert.equal((await validate(repaired)).ok, true);

      if (!explicitWidth) {
        workflow.cards = [{ dot: 'slate', title: ` ${title} `, items: ['Existing detail'] }];
        const collision = failedDiagnostic(await validate(workflow), diagnostic.code);
        assert.equal(collision.subject.path, pointer);
        assert.equal(collision.evidence.verifiedRepair, undefined);
      }
    }
  }
});

test('readable-v2 sublabels must fit at the size that stays readable on the final canvas', async t => {
  const validate = fastShowcase(t, 'workflow');
  const workflow = adjacentWorkflow({ widths: [132, 200] });
  workflow.nodes[1].col = 5;
  workflow.nodes[0].sublabel = 'chain / debate / synthesis 调度';
  for (const col of [0, 2, 3, 4]) {
    workflow.nodes.push({ id: `wide-${col}`, lane: 'main', col, type: 'backend', label: `Step ${col}`, width: 200 });
  }
  const tooWide = failedDiagnostic(await validate(workflow), 'workflow/sublabel-readability');
  assert.ok(tooWide.evidence.requiredFontPx > tooWide.evidence.maximumSlotFontPx);
  assert.equal(tooWide.evidence.verifiedRepair, undefined);
  // Two narrower ranks bring the text row into budget. Spending unused
  // margin now lets the author widen A and keep the detail on its node.
  workflow.nodes[2].width = 132;
  workflow.nodes[3].width = 132;
  const adjustable = failedDiagnostic(await validate(workflow), 'workflow/sublabel-readability');
  const wider = structuredClone(workflow);
  assert.equal(adjustable.evidence.verifiedRepair.kind, 'optional-node-width');
  applyRepairChanges(wider, adjustable.evidence.verifiedRepair.changes);
  assert.equal(wider.nodes[0].sublabel, workflow.nodes[0].sublabel);
  assert.equal((await validate(wider)).ok, true);

  // At the text budget's limit even the balanced margins cannot cover the
  // required width increase. The card-backed fallback must still work.
  workflow.nodes[2].width = 138;
  workflow.nodes[3].width = 138;
  const diagnostic = failedDiagnostic(await validate(workflow), 'workflow/sublabel-readability');
  assert.match(diagnostic.message, /minimum that stays readable on this \d+px canvas/u);
  assert.ok(diagnostic.evidence.requiredFontPx <= diagnostic.evidence.maximumSlotFontPx);
  const { verifiedRepair } = diagnostic.evidence;
  assert.equal(verifiedRepair.kind, 'optional-card-backed-sublabel');
  assert.deepEqual(verifiedRepair.changes, [
    { op: 'remove', path: '/nodes/0/sublabel' },
    { op: 'add', path: '/cards', value: [{ dot: 'slate', title: 'A', items: [workflow.nodes[0].sublabel] }] },
  ]);
  applyRepairChanges(workflow, verifiedRepair.changes);
  assert.equal((await validate(workflow)).ok, true);
});

test('automatic showcase rejects a sublabel floor above the fixed row font budget', async t => {
  const workflow = adjacentWorkflow({ fromCol: 0, widths: [400, 400] });
  workflow.nodes[0].sublabel = 'x';
  workflow.nodes[1].col = 5;
  for (const col of [2, 3, 4]) workflow.nodes.push({ id: `wide-${col}`, lane: 'main', col, type: 'backend', label: `Step ${col}`, width: 400 });
  const result = await fastShowcase(t, 'workflow')(workflow);
  const diagnostic = failedDiagnostic(result, 'workflow/sublabel-readability');
  assert.match(diagnostic.message, /above the supported 8px text row/u);
  assert.equal(diagnostic.subject.path, '/nodes/0/sublabel');
  assert.ok(diagnostic.evidence.requiredFontPx > diagnostic.evidence.maximumSlotFontPx);
  assert.equal(diagnostic.evidence.maximumSlotFontPx, 8);
  assert.ok(diagnostic.supportedFixes.some(fix => /compact column spacing/.test(fix)));
  assert.ok(result.diagnostics.every(({ evidence }) => !evidence.verifiedRepair));
  compileSuccessfully(workflow, 'standard');
});

test('an automatic readable-v2 canvas too tall for the desktop page reads at page width', () => {
  const workflow = adjacentWorkflow();
  workflow.lanes = Array.from({ length: 6 }, (_, index) => ({ id: `lane-${index}`, label: `Lane ${index}` }));
  workflow.nodes = workflow.lanes.map((lane, index) => ({ id: `n${index}`, lane: lane.id, col: 1, type: 'backend', label: `Step ${index}` }));
  workflow.edges = workflow.nodes.slice(1).map((node, index) => ({ id: `e${index}`, from: workflow.nodes[index].id, to: node.id }));
  const result = compileSuccessfully(workflow);
  const svgRoot = result.svg.match(/<svg\b[^>]*>/)?.[0];
  const [, , width, height] = attribute(svgRoot, 'viewBox').split(' ').map(Number);
  assert.ok(width / height < 1.55, `${width}x${height} must be below the wide ratio`);
  assert.equal(attribute(svgRoot, 'data-reader-fit'), 'width-first');
});

test('wide automatic cards fit the last lane before enlarging past the desktop page', () => {
  const workflow = adjacentWorkflow();
  workflow.meta.quality_profile = 'showcase';
  workflow.lanes = Array.from({ length: 5 }, (_, i) => ({ id: `lane-${i}`, label: `Lane ${i}` }));
  workflow.nodes = Array.from({ length: 10 }, (_, i) => ({
    id: `n${i}`, lane: workflow.lanes[Math.max(0, i - 5)].id, col: Math.min(i, 5),
    type: 'backend', label: `Step ${i}`, width: 144,
  }));
  workflow.edges = workflow.nodes.slice(1).map((node, i) => ({ id: `e${i}`, from: workflow.nodes[i].id, to: node.id }));
  const svgRoot = compileSuccessfully(workflow, 'showcase').svg.match(/<svg\b[^>]*>/)?.[0];
  assert.equal(attribute(svgRoot, 'data-reader-fit'), 'intrinsic-height');
  assert.equal(attribute(svgRoot, 'data-reader-min-text'), '7.5');
  assert.equal(attribute(svgRoot, 'data-reader-primary-text'), '10');
});

test('stack reader fitting stays off for authored canvases, fixed-v1, and workflows without a vertical stack', () => {
  const authoredCanvas = stackedGroupWorkflow({ schemaVersion: 2, offsets: [-90, 0, 90] });
  authoredCanvas.meta.viewBox = [768, 452];
  const tallWithoutStack = adjacentWorkflow();
  tallWithoutStack.nodes.forEach((node) => { node.height = 130; });

  const cases = [
    ['authored readable-v2 canvas', authoredCanvas],
    ['fixed-v1 workflow', stackedGroupWorkflow({ offsets: [0] })],
    ['baseline readable-v2 lane', adjacentWorkflow()],
    ['tall readable-v2 lane without a vertical stack', tallWithoutStack],
  ];
  for (const [description, workflow] of cases) {
    const result = compileSuccessfully(workflow);
    if (workflow === tallWithoutStack) assert.ok(laneFrameRect(result.svg, 0).height > 104);
    const svgRoot = result.svg.match(/<svg\b[^>]*>/)?.[0];
    assert.ok(svgRoot, `${description}: expected an SVG root`);
    assert.equal(
      attributeOrUndefined(svgRoot, 'data-reader-fit'),
      undefined,
      `${description}: must retain the established Viewer contract`,
    );
  }
});

test('independent lane measurement keeps a negative-offset member clear of its group label', () => {
  const workflow = stackedGroupWorkflow({ schemaVersion: 2, offsets: [-90, 0, 90] });
  workflow.groups[0].fromCol = 2;
  workflow.groups[0].toCol = 2;

  const result = compileSuccessfully(workflow);
  assert.equal(
    rectsOverlap(nodeRect(result.svg, 'a'), asciiGroupLabelTextRect(result.svg, 'Cage')),
    false,
  );
  for (const id of ['a', 'b', 'c']) {
    assertRectInsideRect(nodeRect(result.svg, id), groupFrameRect(result.svg), `stacked node ${id}`);
  }
});

test('structural identity errors remain primary over derivative group containment', () => {
  const workflow = stackedGroupWorkflow({ schemaVersion: 2, offsets: [-90, 0, 90] });
  workflow.groups.push({
    ...workflow.groups[0],
    label: 'Duplicate identity',
  });

  const result = compileWorkflow({ workflow });
  assert.equal(result.ok, false);
  assert.match(result.error, /Group ids must be unique/);
  assert.equal(
    result.diagnostics.some(({ code }) => code === 'workflow/group-containment'),
    false,
  );
});

test('fixed-v1 reports one causal column-capacity diagnostic for issue #126', () => {
  const workflow = {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: {
      title: 'Issue 126 causal diagnostic', output: 'issue-126-causal.html', legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [
      { id: 'a', lane: 'main', col: 1, type: 'backend', label: 'A' },
      { id: 'b', lane: 'main', col: 2, type: 'backend', label: 'B' },
    ],
    edges: [{ id: 'ab', from: 'a', to: 'b', label: 'liga' }],
  };

  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, false);
  assert.equal(result.diagnostics.length, 1, JSON.stringify(result.diagnostics, null, 2));
  assert.deepEqual(result.receipt.diagnostics, result.diagnostics);

  const [diagnostic] = result.diagnostics;
  assert.equal(diagnostic.code, 'workflow/column-capacity');
  assert.equal(diagnostic.subject.edge, 'ab');
  assert.equal(diagnostic.subject.from, 'a');
  assert.equal(diagnostic.subject.to, 'b');
  assert.equal(diagnostic.subject.fromCol, 1);
  assert.equal(diagnostic.subject.toCol, 2);
  assert.deepEqual(diagnostic.evidence, {
    centerDistancePx: 80,
    nodeWidthsPx: [92, 92],
    actualSignedClearancePx: -12,
    requiredDirectClearancePx: 28,
  });
  assert.deepEqual(diagnostic.suppresses, [
    'workflow/short-edge',
    'clean-flow/endpoint-side-direction',
    'workflow/label-node-overlap',
  ]);
  assert.ok(diagnostic.supportedFixes.some((fix) => /schema_version 2/.test(fix)));
  assert.ok(diagnostic.supportedFixes.some((fix) => /column 3/.test(fix)));
  assert.ok(diagnostic.supportedFixes.some((fix) => /width/i.test(fix)));
  assert.doesNotMatch(
    diagnostic.supportedFixes.join('\n'),
    /drop|remove|omit|unlabel|channel/i,
    'a causal overlap diagnostic must not propose a label or routing non-fix',
  );
});

test('fixed-v1 verifies the real coordinate migration before advertising it', () => {
  const workflow = {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: {
      title: 'Pinned issue 126 migration',
      output: 'pinned-issue-126.html',
      viewBox: [720, 400],
      legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [
      { id: 'a', lane: 'main', col: 1, type: 'backend', label: 'A' },
      { id: 'b', lane: 'main', col: 2, type: 'backend', label: 'B' },
    ],
    edges: [{
      id: 'ab',
      from: 'a',
      to: 'b',
      fromSide: 'top',
      toSide: 'top',
      via: [[220, 60], [300, 60]],
    }],
  };

  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, false);
  assert.equal(result.diagnostics[0].code, 'workflow/column-capacity');
  assert.ok(
    result.diagnostics[0].supportedFixes.includes('migrate this workflow to schema_version 2'),
    JSON.stringify(result.diagnostics[0], null, 2),
  );
});

test('readable-v2 supports every adjacent rank with and without a semantic label', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    for (let fromCol = 0; fromCol < 5; fromCol += 1) {
      for (const label of [undefined, 'liga']) {
        const result = compileSuccessfully(adjacentWorkflow({ fromCol, label }), qualityProfile);
        assertReadableAdjacentResult(result, { label });
      }
    }
  }
});

test('readable-v2 satisfies the complete adjacent-rank acceptance matrix', () => {
  let cases = 0;
  for (const qualityProfile of ['standard', 'showcase']) {
    for (let fromCol = 0; fromCol < 5; fromCol += 1) {
      for (const label of [undefined, 'liga']) {
        for (const frames of [false, true]) {
          for (const width of [900, 1080, 1400, 1600]) {
            const result = compileSuccessfully(adjacentWorkflow({
              fromCol,
              label,
              frames,
              viewBox: [width, 420],
            }), qualityProfile);
            assert.deepEqual(result.receipt.viewBox, [width, 420]);
            assertReadableAdjacentResult(result, { label });
            if (frames) assert.match(result.svg, /data-composition-frame-kind="group"/);
            cases += 1;
          }
        }
      }
    }
  }
  assert.equal(cases, 160);
});

test('readable-v2 phase and group frames derive from solved ranks without moving the core geometry', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    for (let fromCol = 0; fromCol < 5; fromCol += 1) {
      const plain = compileSuccessfully(adjacentWorkflow({ fromCol, label: 'liga' }), qualityProfile);
      const framed = compileSuccessfully(
        adjacentWorkflow({ fromCol, label: 'liga', frames: true }),
        qualityProfile,
      );

      assert.deepEqual(framed.receipt.columns, plain.receipt.columns);
      assert.deepEqual(nodeRect(framed.svg, 'a'), nodeRect(plain.svg, 'a'));
      assert.deepEqual(nodeRect(framed.svg, 'b'), nodeRect(plain.svg, 'b'));
      assert.deepEqual(edgePoints(framed.svg, 'ab'), edgePoints(plain.svg, 'ab'));
      assert.match(framed.svg, /data-composition-frame-kind="group"/);
      assertReadableAdjacentResult(framed, { label: 'liga' });
    }
  }
});

test('readable-v2 treats the phase header mask as a routing obstacle', () => {
  const document = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: {
      title: 'Phase route obstacle', output: 'phase-route-obstacle.html', legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'top', label: 'Top' }, { id: 'bottom', label: 'Bottom' }],
    nodes: [
      { id: 'a', lane: 'top', col: 0, type: 'backend', label: 'A' },
      { id: 'b', lane: 'bottom', col: 4, type: 'backend', label: 'B' },
    ],
    edges: [{
      id: 'ab', from: 'a', to: 'b', fromSide: 'top', toSide: 'top',
    }],
  };

  const withoutPhase = compileSuccessfully(clone(document), 'showcase');
  assert.ok(withoutPhase.receipt.edges.find(({ id }) => id === 'ab'));

  const withPhaseDocument = clone(document);
  withPhaseDocument.phases = [{ id: 'p', label: 'Phase', fromCol: 0, toCol: 5 }];
  const withPhase = compileSuccessfully(withPhaseDocument, 'showcase');
  const columns = withPhase.receipt.columns;
  const phaseMask = {
    x: columns[0] - 46,
    y: 27,
    width: (columns[5] + 46) - (columns[0] - 46),
    height: 16,
  };
  const points = withPhase.receipt.edges.find(({ id }) => id === 'ab').points;
  for (let index = 0; index < points.length - 1; index += 1) {
    assert.equal(
      orthogonalSegmentIntersectsRect(points[index], points[index + 1], phaseMask),
      false,
      `edge ab segment ${index} must clear the phase mask: ${JSON.stringify(points)}`,
    );
  }
});

test('readable-v2 never routes through a single-rank group label', () => {
  const groupLabel = 'Very long group label';
  const document = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: {
      title: 'Group label route obstacle', output: 'group-label-obstacle.html', legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'top', label: 'Top' }, { id: 'bottom', label: 'Bottom' }],
    groups: [{ id: 'g', label: groupLabel, lane: 'top', fromCol: 2, toCol: 2 }],
    nodes: [
      { id: 'a', lane: 'top', col: 2, type: 'backend', label: 'A' },
      { id: 'b', lane: 'bottom', col: 4, type: 'database', label: 'B' },
    ],
    edges: [{
      id: 'ab', from: 'a', to: 'b', fromSide: 'top', toSide: 'top',
    }],
  };

  const first = compileWorkflow({ workflow: document, qualityProfile: 'showcase' });
  const second = compileWorkflow({ workflow: clone(document), qualityProfile: 'showcase' });
  assert.deepEqual(second, first, 'repeated compilation must be deterministic');

  assert.equal(first.ok, false);
  assert.equal(first.svg, undefined);
  assert.equal(first.diagnostics.length, 1, JSON.stringify(first.diagnostics, null, 2));
  const [diagnostic] = first.diagnostics;
  assert.equal(diagnostic.code, 'workflow/explicit-pin-conflict');
  assert.equal(diagnostic.subject.path, '/edges/0/fromSide');
  assert.equal(
    diagnostic.evidence.invariant,
    'readable route feasibility with authored endpoint sides',
  );
  assert.deepEqual(diagnostic.evidence.conflictingPins, [{
    edge: 'ab',
    field: 'fromSide',
    path: '/edges/0/fromSide',
    value: 'top',
  }]);
  assert.ok(diagnostic.supportedFixes.length > 0);
  assert.deepEqual(first.receipt.diagnostics, first.diagnostics);

  const repaired = clone(document);
  delete repaired.edges[0].fromSide;
  const rendered = compileWorkflow({ workflow: repaired, qualityProfile: 'showcase' });
  assert.equal(rendered.ok, true, JSON.stringify(rendered.diagnostics, null, 2));

  const escapedLabel = groupLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const attributes = rendered.svg.match(new RegExp(
    `<text\\b([^>]*)>${escapedLabel}</text>`,
  ))?.[1];
  assert.ok(attributes, 'expected the rendered group label');
  const groupLabelRect = {
    x: Number(attribute(attributes, 'x')),
    y: Number(attribute(attributes, 'y')) - 10,
    width: Array.from(groupLabel).length * 5.6,
    height: 14,
  };
  const points = rendered.receipt.edges.find(({ id }) => id === 'ab').points;
  for (let index = 0; index < points.length - 1; index += 1) {
    assert.equal(
      orthogonalSegmentIntersectsRect(points[index], points[index + 1], groupLabelRect),
      false,
      `edge ab segment ${index} must clear the group label: ${JSON.stringify(points)}`,
    );
  }
});

test('readable-v2 shifts top-side routes beyond lane header text deterministically', () => {
  const makeDocument = (topLaneLabel) => ({
    schema_version: 2,
    diagram_type: 'workflow',
    meta: {
      title: 'Lane header route obstacle', output: 'lane-header-obstacle.html', legend: { mode: 'hidden' },
    },
    lanes: [
      { id: 'top', label: topLaneLabel },
      { id: 'bottom', label: 'Bottom' },
    ],
    nodes: [
      { id: 'a', lane: 'top', col: 0, type: 'backend', label: 'A' },
      { id: 'b', lane: 'bottom', col: 4, type: 'database', label: 'B' },
    ],
    edges: [{
      id: 'ab', from: 'a', to: 'b', fromSide: 'top', toSide: 'top',
    }],
  });

  const compiled = new Map();
  for (const label of ['Responsibility owner', 'R']) {
    const first = compileSuccessfully(makeDocument(label), 'showcase');
    const second = compileSuccessfully(makeDocument(label), 'showcase');
    assert.deepEqual(second, first, `${label}: repeated compilation must be deterministic`);

    const points = first.receipt.edges.find(({ id }) => id === 'ab').points;
    const headerRect = asciiLaneHeaderTextRect(label);
    for (let index = 0; index < points.length - 1; index += 1) {
      assert.equal(
        orthogonalSegmentIntersectsRect(points[index], points[index + 1], headerRect),
        false,
        `${label}: edge ab segment ${index} must clear the top lane header: ${JSON.stringify(points)}`,
      );
    }
    compiled.set(label, first);
  }

  assert.ok(
    compiled.get('Responsibility owner').receipt.columns[0]
      > compiled.get('R').receipt.columns[0],
    'the wider lane header must move the col-0 top-side corridor farther right',
  );
});

test('an authored historical workflow canvas retains its valid rank plan', () => {
  const document = readJson(path.join(__dirname, 'fixtures/workflow-viewport/order-overflow.workflow.json'));
  document.meta.viewBox = [860, 786];
  const before = JSON.stringify(document);
  const result = compileSuccessfully(document, 'showcase');
  assert.deepEqual(result.receipt.viewBox, [860, 786]);
  assert.deepEqual(result.receipt.requiredViewBox, [860, 786]);
  assert.equal(JSON.stringify(document), before);
  assert.doesNotMatch(result.svg.match(/<svg[^>]*>/)[0], /data-reader-fit=/);
});

test('explicit viewBox width is containment capacity and never stretches its historical readable-v2 geometry', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    for (let fromCol = 0; fromCol < 5; fromCol += 1) {
      // Compare authored capacities against the same historical rank plan.
      // Unpinned drafts may reserve larger optional routing corridors.
      const intrinsic = compileSuccessfully(adjacentWorkflow({
        fromCol,
        label: 'liga',
        viewBox: [1600, 420],
      }), qualityProfile);
      const expectedGeometry = {
        columns: intrinsic.receipt.columns,
        source: nodeRect(intrinsic.svg, 'a'),
        target: nodeRect(intrinsic.svg, 'b'),
        edge: edgePoints(intrinsic.svg, 'ab'),
      };

      for (const width of [900, 1080, 1400, 1600]) {
        const result = compileSuccessfully(adjacentWorkflow({
          fromCol,
          label: 'liga',
          viewBox: [width, 420],
        }), qualityProfile);
        assert.deepEqual(result.receipt.viewBox, [width, 420]);
        assert.deepEqual(svgViewBox(result.svg), [0, 0, width, 420]);
        assert.deepEqual(result.receipt.requiredViewBox, intrinsic.receipt.requiredViewBox);
        assert.deepEqual(result.receipt.columns, expectedGeometry.columns);
        assert.deepEqual(nodeRect(result.svg, 'a'), expectedGeometry.source);
        assert.deepEqual(nodeRect(result.svg, 'b'), expectedGeometry.target);
        assert.deepEqual(edgePoints(result.svg, 'ab'), expectedGeometry.edge);
        assertReadableAdjacentResult(result, { label: 'liga' });
      }
    }
  }
});

test('capacity-only viewBox failures preserve historical routes, labels, and requirement', () => {
  const document = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'capacity', output: 'capacity.html', legend: { mode: 'hidden' } },
    lanes: [{ id: 'top', label: 'Top' }, { id: 'bottom', label: 'Bottom' }],
    nodes: [
      { id: 'n0', lane: 'top', col: 0, type: 'backend', label: 'N0' },
      { id: 'n1', lane: 'bottom', col: 1, type: 'backend', label: 'N1' },
      { id: 'n2', lane: 'top', col: 1, type: 'database', label: 'N2' },
      { id: 'n3', lane: 'bottom', col: 3, type: 'database', label: 'N3' },
    ],
    edges: [
      { id: 'e0', from: 'n3', to: 'n0' },
      {
        id: 'e1',
        from: 'n1',
        to: 'n2',
        label: 'ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ',
      },
    ],
  };
  const referenceDocument = clone(document);
  referenceDocument.meta.viewBox = [1600, 1000];
  const intrinsic = compileSuccessfully(referenceDocument, 'showcase');
  assert.deepEqual(intrinsic.receipt.requiredViewBox, [768, 404]);

  const insufficientDocument = clone(document);
  insufficientDocument.meta.viewBox = [700, 1000];
  const insufficient = compileWorkflow({
    workflow: insufficientDocument,
    qualityProfile: 'showcase',
  });
  assert.equal(insufficient.ok, false);
  assert.equal(insufficient.svg, undefined);
  assert.equal(insufficient.diagnostics.length, 1, JSON.stringify(insufficient.diagnostics, null, 2));
  const [capacity] = insufficient.diagnostics;
  assert.equal(capacity.code, 'workflow/viewbox-capacity');
  assert.deepEqual(capacity.evidence.actualViewBox, [700, 1000]);
  assert.deepEqual(capacity.evidence.requiredViewBox, intrinsic.receipt.requiredViewBox);

  const sufficientDocument = clone(document);
  sufficientDocument.meta.viewBox = [intrinsic.receipt.requiredViewBox[0], 1000];
  const sufficient = compileSuccessfully(sufficientDocument, 'showcase');
  assert.deepEqual(sufficient.receipt.requiredViewBox, intrinsic.receipt.requiredViewBox);
  assert.deepEqual(sufficient.receipt.edges, intrinsic.receipt.edges);
  assert.deepEqual(sufficient.receipt.labels, intrinsic.receipt.labels);
});

test('explicit viewBox capacity names the rank and label constraints that require more width', () => {
  const result = compileWorkflow({
    workflow: adjacentWorkflow({ fromCol: 1, label: 'liga', viewBox: [700, 420] }),
    qualityProfile: 'showcase',
  });
  assert.equal(result.ok, false);
  const diagnostic = result.diagnostics.find(({ code }) => code === 'workflow/viewbox-capacity');
  assert.ok(diagnostic, JSON.stringify(result.diagnostics, null, 2));
  assert.ok(diagnostic.evidence.contributors.includes('rank 1→2 direct clearance'));
  assert.ok(diagnostic.evidence.contributors.includes('edge ab label mask'));
});

test('Workflow verifies canvas growth without shrinking an authored dimension', async t => {
  const validate = fastShowcase(t, 'workflow');
  const example = readJson(path.join(skillRoot, 'examples', 'agent-tool-call.workflow.json'));
  for (const [viewBox, quality, size] of [
    [[800, 500], 'showcase', [1096, 684]],
    [[1600, 300], 'standard', [1600, 684]],
    [[1600, 300], 'showcase', undefined],
  ]) {
    const workflow = { ...example, meta: { ...example.meta, viewBox } };
    const issue = failedDiagnostic(await validate(workflow, quality), 'workflow/viewbox-capacity');
    const repair = issue.evidence.verifiedRepair;
    if (size) {
      assert.equal(repair?.kind, 'optional-viewbox-size');
      assert.deepEqual(repair.changes, [{ op: 'replace', path: '/meta/viewBox', value: size }]);
    } else {
      assert.equal(repair?.kind, 'optional-viewbox-removal');
      assert.deepEqual(repair.changes, [{ op: 'remove', path: '/meta/viewBox' }]);
      const resized = { ...workflow, meta: { ...workflow.meta, viewBox: [1600, 684] } };
      failedDiagnostic(await validate(resized, quality), 'composition/desktop-readability');
    }
    applyRepairChanges(workflow, repair.changes);
    const retried = await validate(workflow, quality);
    assert.equal(retried.ok, true, JSON.stringify(retried.diagnostics));
  }
});

test('explicit viewBox capacity names the rank and authored node widths that require more width', () => {
  const result = compileWorkflow({
    workflow: adjacentWorkflow({
      fromCol: 1,
      widths: [240, 240],
      viewBox: [700, 420],
    }),
    qualityProfile: 'showcase',
  });
  assert.equal(result.ok, false);
  const diagnostic = result.diagnostics.find(({ code }) => code === 'workflow/viewbox-capacity');
  assert.ok(diagnostic, JSON.stringify(result.diagnostics, null, 2));
  const contributors = diagnostic.evidence.contributors;
  assert.ok(
    contributors.some((contributor) => /rank 1→2/i.test(contributor) && /clearance/i.test(contributor)),
    `contributors must name the rank 1→2 width constraint: ${JSON.stringify(contributors)}`,
  );
  for (const nodeId of ['a', 'b']) {
    assert.ok(
      contributors.some((contributor) => (
        new RegExp(`node ${nodeId}\\b`, 'i').test(contributor) && /width/i.test(contributor)
      )),
      `contributors must name node ${nodeId}'s authored width: ${JSON.stringify(contributors)}`,
    );
  }
});

test('explicit viewBox height capacity names the authored tall node without naming a hidden legend', () => {
  const result = compileWorkflow({
    workflow: {
      schema_version: 2,
      diagram_type: 'workflow',
      meta: {
        title: 'Tall node height capacity',
        output: 'tall-node-capacity.html',
        legend: { mode: 'hidden' },
        viewBox: [1200, 280],
      },
      lanes: [{ id: 'main', label: 'M' }],
      nodes: [{
        id: 'tall', lane: 'main', col: 0, type: 'backend', label: 'Tall', height: 160,
      }],
      edges: [],
    },
    qualityProfile: 'showcase',
  });

  assert.equal(result.ok, false);
  assert.equal(result.svg, undefined);
  assert.equal(result.diagnostics.length, 1, JSON.stringify(result.diagnostics, null, 2));
  const [diagnostic] = result.diagnostics;
  assert.equal(diagnostic.code, 'workflow/viewbox-capacity');
  assert.deepEqual(diagnostic.evidence.actualViewBox, [1200, 280]);
  assert.equal(diagnostic.evidence.requiredViewBox[1], 374);
  const contributors = diagnostic.evidence.contributors;
  assert.ok(
    contributors.some((contributor) => (
      /node tall\b/i.test(contributor)
      && /height/i.test(contributor)
      && /160px/i.test(contributor)
    )),
    `contributors must name tall's authored 160px height: ${JSON.stringify(contributors)}`,
  );
  assert.equal(
    contributors.some((contributor) => /legend/i.test(contributor)),
    false,
    `a hidden legend must not be named as a height contributor: ${JSON.stringify(contributors)}`,
  );
});

test('readable-v2 measures asymmetric custom widths and CJK edge labels', () => {
  const cases = [
    { widths: [32, 92], label: '同步', nodeLabels: ['甲', '乙'] },
    { widths: [102, 124], label: '資料 ready', nodeLabels: ['入口', '出口'] },
    { widths: [132, 160], label: '审批通过', nodeLabels: ['请求', '执行'] },
    { widths: [92, 240], label: '结果 ✅ 回传', nodeLabels: ['工具', '外部服务'] },
  ];

  for (const current of cases) {
    const result = compileSuccessfully(adjacentWorkflow({
      fromCol: 1,
      label: current.label,
      widths: current.widths,
      nodeLabels: current.nodeLabels,
      viewBox: [1600, 420],
    }), 'showcase');
    assertReadableAdjacentResult(result, current);
  }
});

test('readable-v2 compares long-label gutter growth with a legal automatic channel', () => {
  const automaticDocument = adjacentWorkflow({
    fromCol: 3,
    label: 'L'.repeat(80),
  });
  const automatic = compileSuccessfully(automaticDocument, 'showcase');
  const forcedStraightDocument = clone(automaticDocument);
  forcedStraightDocument.edges[0].route = 'straight';
  const forcedStraight = compileSuccessfully(forcedStraightDocument, 'showcase');

  assert.ok(edgePoints(automatic.svg, 'ab').length > 2, 'the compact plan must use a legal channel');
  assert.ok(
    automatic.receipt.requiredViewBox[0] < forcedStraight.receipt.requiredViewBox[0],
    'the selected channel must require less canvas than forcing the direct gutter',
  );
  assertRectInsideViewBox(
    edgeLabelRect(automatic.svg, 'ab'),
    svgViewBox(automatic.svg),
    'long automatic edge label',
  );

  const leftRankDocument = adjacentWorkflow({ fromCol: 0, label: 'X'.repeat(100) });
  const leftRank = compileSuccessfully(leftRankDocument, 'showcase');
  assertRectInsideViewBox(
    edgeLabelRect(leftRank.svg, 'ab'),
    svgViewBox(leftRank.svg),
    'left-rank long automatic edge label',
  );
});

test('readable-v2 property matrix satisfies every adjacent rank across supported representative widths', () => {
  const widths = [32, 92, 102, 124, 132, 160, 240];
  for (let fromCol = 0; fromCol < 5; fromCol += 1) {
    for (const sourceWidth of widths) {
      for (const targetWidth of widths) {
        const result = compileSuccessfully(adjacentWorkflow({
          fromCol,
          label: '同步 ✅',
          widths: [sourceWidth, targetWidth],
        }), 'showcase');
        assertReadableAdjacentResult(result, {
          label: '同步 ✅',
          widths: [sourceWidth, targetWidth],
        });
      }
    }
  }
});

test('readable-v2 expands rank spans for measured phase and group label capacity', () => {
  const workflow = adjacentWorkflow({ fromCol: 0, frames: true });
  workflow.phases[0].label = 'P'.repeat(50);
  workflow.groups[0].label = 'G'.repeat(50);

  const result = compileSuccessfully(workflow, 'showcase');
  assert.ok(result.receipt.columns[1] - result.receipt.columns[0] > 120);
  assertReadableAdjacentResult(result);
});

test('readable-v2 contains a long single-rank group label in its frame and intrinsic canvas', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: {
      title: 'Single-rank group capacity', output: 'single-rank-group.html', legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'main', label: 'Main' }],
    groups: [{
      id: 'long-group',
      label: 'X'.repeat(120),
      lane: 'main',
      fromCol: 5,
      toCol: 5,
    }],
    nodes: [
      { id: 'outside', lane: 'main', col: 2, type: 'database', label: 'Outside' },
      { id: 'node', lane: 'main', col: 5, type: 'backend', label: 'Node' },
    ],
    edges: [],
  };

  const result = compileSuccessfully(workflow, 'showcase');
  assert.ok(result.receipt.requiredViewBox[0] > 768);
  const groupAttributes = result.svg.match(
    /<rect\b(?=[^>]*data-composition-frame-id="group-0")[^>]*\b(x="[^"]+"[^>]*)\/>/,
  )?.[1];
  assert.ok(groupAttributes);
  const group = numericRect(groupAttributes);
  assert.ok(group.width >= 120 * 5.6 + 20, `group width ${group.width} must contain its label`);
  const outside = nodeRect(result.svg, 'outside');
  assert.ok(group.x >= outside.x + outside.width, 'single-rank group must not cover an unrelated rank');
  const labelBaseline = Number(result.svg.match(/<text\b[^>]*\by="([^"]+)"[^>]*>X{120}<\/text>/)?.[1]);
  assert.ok(labelBaseline <= nodeRect(result.svg, 'node').y - 4, 'group label must remain above its node');
});

test('automatic showcase Workflow separates group captions within their frames', () => {
  const workflow = adjacentWorkflow({ fromCol: 0, frames: true });
  const narrow = { ...workflow.groups[0], id: 'build', label: 'Build checks', toCol: 0 };
  const wide = { ...workflow.groups[0], id: 'release', label: 'Release approval' };
  workflow.groups = [wide, narrow];

  const automatic = compileSuccessfully(workflow, 'showcase');
  const first = asciiGroupLabelTextRect(automatic.svg, narrow.label);
  const second = asciiGroupLabelTextRect(automatic.svg, wide.label);
  assert.ok(second.x >= first.x + first.width + 4);
  const outer = groupFrameRect(automatic.svg, 1);
  assert.ok(second.x + second.width <= outer.x + outer.width - 10);
  assert.deepEqual(workflow.groups, [wide, narrow]);
  assert.equal(compileSuccessfully({ ...workflow, groups: [narrow, wide] }, 'showcase').svg, automatic.svg);

  const standard = compileSuccessfully(workflow, 'standard');
  const fixed = compileSuccessfully({
    ...workflow, meta: { ...workflow.meta, viewBox: automatic.receipt.viewBox },
  }, 'showcase');
  const marked = compileSuccessfully({
    ...workflow, groups: [{ ...wide, change: 'added' }, narrow],
  }, 'showcase');
  const anchored = compileSuccessfully({
    ...workflow, edges: [{ ...workflow.edges[0], label: 'Check', labelDx: 0 }],
  }, 'showcase');
  for (const control of [standard, fixed, marked, anchored]) {
    assert.equal(asciiGroupLabelTextRect(control.svg, narrow.label).x, groupFrameRect(control.svg).x + 10);
    assert.equal(asciiGroupLabelTextRect(control.svg, wide.label).x, groupFrameRect(control.svg, 1).x + 10);
  }

  const crowded = { ...wide, id: 'review', label: 'Security review' };
  const result = compileWorkflow({ workflow: { ...workflow, groups: [narrow, wide, crowded] }, qualityProfile: 'showcase' });
  assert.ok(result.ok);
  for (const group of [narrow, wide, crowded]) {
    assert.equal(asciiGroupLabelTextRect(result.svg, group.label).x, first.x);
  }
});

test('automatic showcase Workflow fits a narrow nested caption before the outer caption', () => {
  const workflow = adjacentWorkflow({ fromCol: 0 });
  const outer = { id: 'outer', label: 'A wide group covering the whole delivery flow', lane: 'main', fromCol: 0, toCol: 5 };
  const inner = { id: 'inner', label: 'Review', lane: 'main', fromCol: 1, toCol: 1 };
  workflow.groups = [outer, inner];
  const { svg } = compileSuccessfully(workflow, 'showcase');
  const outerCaption = asciiGroupLabelTextRect(svg, outer.label);
  const innerCaption = asciiGroupLabelTextRect(svg, inner.label);
  assert.equal(outerCaption.y, innerCaption.y);
  assert.ok(outerCaption.x >= innerCaption.x + innerCaption.width + 4);
  for (const [index, caption] of [outerCaption, innerCaption].entries()) {
    const frame = groupFrameRect(svg, index);
    assert.ok(caption.x >= frame.x + 10);
    assert.ok(caption.x + caption.width <= frame.x + frame.width - 10);
  }
  assert.equal(compileSuccessfully({ ...workflow, groups: [inner, outer] }, 'showcase').svg, svg);
});

test('invalid group spans cannot block placement for valid peer groups', () => {
  const workflow = adjacentWorkflow({ fromCol: 0, frames: true });
  const narrow = { ...workflow.groups[0], id: 'narrow', label: 'Build checks', toCol: 0 };
  const wide = { ...workflow.groups[0], id: 'wide', label: 'Release approval' };
  const invalid = { ...wide, id: 'invalid', fromCol: 2, toCol: 1 };
  const colXs = [94, 218, 342, 466, 590, 714];
  const placed = placeGroupCaptions({ ...workflow, groups: [narrow, wide] }, colXs);
  assert.ok(placed.has(wide));
  assert.deepEqual(placeGroupCaptions({ ...workflow, groups: [narrow, invalid, wide] }, colXs), placed);
});

test('nested caption search minimizes displacement and large lanes can use deadline order', () => {
  const colXs = [94, 218, 342, 466, 590, 714];
  const group = (id, fromCol, toCol, label) => ({ id, lane: 'main', fromCol, toCol, label });
  const outer = group('outer', 0, 5, 'X'.repeat(44));
  const wide = group('wide', 0, 2, 'Before');
  const inner = group('inner', 1, 1, 'Review');
  const groups = [outer, wide, inner];
  // Deadline order moves the wide caption too. Only the outer caption needs to move.
  assert.deepEqual(placeGroupCaptions({ nodes: [], groups }, colXs), new Map([[outer, 216]]));

  const later = Array.from({ length: 6 }, (_, index) => group(`later-${index}`, 4, 5, 'X'));
  const many = [...groups, ...later];
  const placements = placeGroupCaptions({ nodes: [], groups: many }, colXs);
  const boxes = many.map(group => ({
    x: placements.get(group) ?? colXs[group.fromCol] - 40,
    width: group.label.length * 5.6,
    right: colXs[group.toCol] + 40,
  })).sort((a, b) => a.x - b.x);
  for (const [index, box] of boxes.entries()) {
    assert.ok(box.x + box.width <= box.right);
    if (index > 0) assert.ok(box.x >= boxes[index - 1].x + boxes[index - 1].width + 4);
  }
});

test('automatic group caption packing respects authored Workflow endpoint sides', () => {
  const workflow = adjacentWorkflow({ fromCol: 0 });
  workflow.lanes.unshift({ id: 'upstream', label: 'Upstream' });
  workflow.nodes.push({ id: 'upstream', type: 'backend', label: 'Upstream', col: 1, lane: 'upstream' });
  workflow.groups = [
    { id: 'build', label: 'Build checks', lane: 'main', fromCol: 0, toCol: 0 },
    { id: 'release', label: 'Release approval owner', lane: 'main', fromCol: 0, toCol: 2 },
  ];
  const connection = { id: 'down', from: 'upstream', to: 'b' };
  workflow.edges = [connection];
  const automatic = compileSuccessfully(workflow, 'showcase');
  const captions = ({ svg }) => workflow.groups.map(({ label }) => asciiGroupLabelTextRect(svg, label));
  const [build, release] = captions(automatic);
  assert.ok(release.x >= build.x + build.width + 4);
  const points = edgePoints(automatic.svg, 'down');
  for (const [index, point] of points.slice(1).entries()) {
    assert.equal(orthogonalSegmentIntersectsRect(points[index], point, release), false);
  }

  workflow.edges = [{ ...connection, fromSide: 'bottom', toSide: 'top' }];
  const pinned = compileSuccessfully(workflow, 'showcase');
  const [, pinnedRelease] = captions(pinned);
  assert.equal(pinnedRelease.x, groupFrameRect(pinned.svg, 1).x + 10);
  assert.equal(edgePoints(pinned.svg, 'down').at(-1)[1], nodeRect(pinned.svg, 'b').y);
});

test('readable-v2 group frames contain custom-width member rectangles on every side', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: {
      title: 'Wide group member', output: 'wide-group-member.html', legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'main', label: 'Main' }],
    groups: [{ id: 'group', label: 'G', lane: 'main', fromCol: 2, toCol: 2 }],
    nodes: [{
      id: 'wide', lane: 'main', col: 2, type: 'backend', label: 'Wide', width: 240,
    }],
    edges: [],
  };

  const result = compileSuccessfully(workflow, 'showcase');
  assertRectInsideRect(
    nodeRect(result.svg, 'wide'),
    groupFrameRect(result.svg),
    'custom-width group member',
  );
});

test('readable-v2 group frames contain tagged and tall members away from the label rail', () => {
  const cases = [
    ['tagged member', { tag: 'TAG' }],
    ['120px-tall member', { height: 120 }],
  ];

  for (const [description, authoredGeometry] of cases) {
    const workflow = {
      schema_version: 2,
      diagram_type: 'workflow',
      meta: { title: description, output: 'group-member.html', legend: { mode: 'hidden' } },
      lanes: [{ id: 'main', label: 'Main' }],
      groups: [{ id: 'group', label: 'G', lane: 'main', fromCol: 0, toCol: 1 }],
      nodes: [{
        id: 'member',
        lane: 'main',
        col: 1,
        type: 'backend',
        label: 'Member',
        ...authoredGeometry,
      }],
      edges: [],
    };

    const result = compileSuccessfully(workflow, 'showcase');
    const member = nodeRect(result.svg, 'member');
    const groupLabel = asciiGroupLabelTextRect(result.svg, 'G');
    assert.ok(
      member.x >= groupLabel.x + groupLabel.width,
      `${description}: fixture must keep the member horizontally clear of its group label`,
    );
    assertRectInsideRect(member, groupFrameRect(result.svg), description);
  }
});

test('readable-v2 keeps a first-rank group label mask clear of its lane header mask', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: {
      title: 'First-rank group labels', output: 'first-rank-labels.html', legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'main', label: 'Main' }],
    groups: [{ id: 'group', label: 'G', lane: 'main', fromCol: 0, toCol: 0 }],
    nodes: [{ id: 'member', lane: 'main', col: 0, type: 'backend', label: 'Member' }],
    edges: [],
  };

  const result = compileSuccessfully(workflow, 'showcase');
  const laneHeader = asciiLaneHeaderTextRect('Main');
  const groupLabel = asciiGroupLabelTextRect(result.svg, 'G');
  assert.equal(
    rectsOverlap(laneHeader, groupLabel),
    false,
    `lane header ${JSON.stringify(laneHeader)} must not overlap group label ${JSON.stringify(groupLabel)}`,
  );
});

test('readable-v2 measures multi-row legends into intrinsic and explicit viewBox capacity', () => {
  const workflow = adjacentWorkflow({ fromCol: 0 });
  workflow.meta.legend = {
    mode: 'all',
    entries: Object.fromEntries([
      'frontend', 'backend', 'security', 'messagebus', 'database', 'cloud', 'external',
    ].map((kind) => [kind, { label: `${kind} contract evidence` }])),
  };
  const hiddenDocument = clone(workflow);
  hiddenDocument.meta.legend = { mode: 'hidden' };
  const hidden = compileSuccessfully(hiddenDocument, 'showcase');
  const intrinsic = compileSuccessfully(workflow, 'showcase');
  assert.ok(intrinsic.receipt.requiredViewBox[1] > hidden.receipt.requiredViewBox[1]);

  const tooShortDocument = clone(workflow);
  tooShortDocument.meta.viewBox = [
    intrinsic.receipt.requiredViewBox[0],
    hidden.receipt.requiredViewBox[1],
  ];
  const tooShort = compileWorkflow({ workflow: tooShortDocument, qualityProfile: 'showcase' });
  assert.equal(tooShort.ok, false);
  assert.ok(tooShort.diagnostics.some(({ code }) => code === 'workflow/viewbox-capacity'));

  const sufficientDocument = clone(workflow);
  sufficientDocument.meta.viewBox = [...intrinsic.receipt.requiredViewBox];
  const sufficient = compileSuccessfully(sufficientDocument, 'showcase');
  assert.deepEqual(sufficient.receipt.viewBox, intrinsic.receipt.requiredViewBox);

  const referenceDocument = clone(workflow);
  referenceDocument.meta.viewBox = [1600, 1000];
  const reference = compileSuccessfully(referenceDocument, 'showcase');
  assert.deepEqual(reference.receipt.requiredViewBox, [768, 302]);
  const expectedGeometry = {
    requiredViewBox: reference.receipt.requiredViewBox,
    columns: reference.receipt.columns,
    nodes: reference.receipt.nodes,
    edges: reference.receipt.edges,
    labels: reference.receipt.labels,
    legend: legendGeometry(reference.svg),
  };
  for (const width of [900, 1400]) {
    const explicitDocument = clone(workflow);
    explicitDocument.meta.viewBox = [width, 1000];
    const explicit = compileSuccessfully(explicitDocument, 'showcase');
    assert.deepEqual(explicit.receipt.requiredViewBox, expectedGeometry.requiredViewBox);
    assert.deepEqual(explicit.receipt.columns, expectedGeometry.columns);
    assert.deepEqual(explicit.receipt.nodes, expectedGeometry.nodes);
    assert.deepEqual(explicit.receipt.edges, expectedGeometry.edges);
    assert.deepEqual(explicit.receipt.labels, expectedGeometry.labels);
    assert.deepEqual(legendGeometry(explicit.svg), expectedGeometry.legend);
  }
});

test('a wide node in an unrelated lane does not expand the adjacent-rank gap', () => {
  const baselineDocument = adjacentWorkflow({
    fromCol: 1,
    label: 'liga',
    viewBox: [1600, 520],
  });
  baselineDocument.lanes.push({ id: 'other', label: 'Other' });
  const baseline = compileSuccessfully(baselineDocument, 'showcase');

  const withUnrelatedWideNode = clone(baselineDocument);
  withUnrelatedWideNode.nodes.push({
    id: 'wide', lane: 'other', col: 1, type: 'database', label: 'Wide', width: 240,
  });
  const widened = compileSuccessfully(withUnrelatedWideNode, 'showcase');

  assert.equal(
    widened.receipt.columns[2] - widened.receipt.columns[1],
    baseline.receipt.columns[2] - baseline.receipt.columns[1],
  );
});

test('explicit labelAt participates in readable-v2 viewBox containment', () => {
  const workflow = adjacentWorkflow({
    fromCol: 0,
    label: 'outside',
    viewBox: [900, 420],
  });
  workflow.nodes[1].col = 5;
  workflow.edges[0].labelAt = [563, 539];

  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, false);
  assert.equal(result.diagnostics.length, 1, JSON.stringify(result.diagnostics, null, 2));
  const [diagnostic] = result.diagnostics;
  assert.equal(diagnostic.code, 'workflow/viewbox-capacity');
  assert.deepEqual(diagnostic.evidence.actualViewBox, [900, 420]);
  assert.ok(diagnostic.evidence.requiredViewBox[1] > 420);
  assert.ok(
    diagnostic.evidence.contributors.some((contributor) => /edge ab label/i.test(contributor)),
    JSON.stringify(diagnostic.evidence.contributors),
  );
  assert.doesNotMatch(diagnostic.supportedFixes.join('\n'), /drop|remove (?:the )?label|unlabel/i);
});

test('sanitized downstream fixtures cover labels, explicit routes, custom widths, and explicit viewBoxes', () => {
  const fixtureRoot = path.join(__dirname, 'fixtures', 'issue-126');

  const labels = compileSuccessfully(readJson(path.join(fixtureRoot, 'labels.workflow.json')), 'showcase');
  assertRectInsideViewBox(
    edgeLabelRect(labels.svg, 'request-result'),
    svgViewBox(labels.svg),
    'sanitized semantic label',
  );

  const explicitRoute = compileSuccessfully(
    readJson(path.join(fixtureRoot, 'explicit-route.workflow.json')),
    'showcase',
  );
  assert.ok(
    edgePoints(explicitRoute.svg, 'producer-consumer').some(([x]) => x === 720),
    'the authored channelX pin must remain exact',
  );

  const customWidths = compileSuccessfully(
    readJson(path.join(fixtureRoot, 'custom-widths.workflow.json')),
    'showcase',
  );
  assert.equal(nodeRect(customWidths.svg, 'compact').width, 32);
  assert.equal(nodeRect(customWidths.svg, 'wide').width, 240);

  const explicitViewBox = compileSuccessfully(
    readJson(path.join(fixtureRoot, 'explicit-viewbox.workflow.json')),
    'showcase',
  );
  assert.deepEqual(explicitViewBox.receipt.viewBox, [1600, 520]);
});

test('reordered parallel Workflow arrows without IDs retain authored claims on paths and labels', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Parallel arrows', output: 'parallel.html', legend: { mode: 'hidden' } },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [
      { id: 'a', lane: 'main', col: 0, type: 'frontend', label: 'A' },
      { id: 'b', lane: 'main', col: 2, type: 'backend', label: 'B' },
    ],
    edges: [
      { from: 'a', to: 'b', label: 'Zulu', detail: 'First authored' },
      { from: 'a', to: 'b', label: 'Alpha' },
    ],
  };
  const svg = withElementDetails(compileSuccessfully(workflow).svg, 'workflow', workflow);
  for (const tag of ['path', 'g']) {
    const arrows = [...svg.matchAll(new RegExp('<' + tag + ' [^>]*data-edge-key="[^"]+"[^>]*>', 'g'))];
    assert.deepEqual(arrows.map(([fragment]) => {
      const attrs = parseHtmlSvgAttrs(fragment);
      return [attrs['data-edge-label'], attrs['data-edge-key'], attrs['data-edge-authored-index'], attrs['data-edge-detail']];
    }), [
      ['Alpha', '0', '1', undefined],
      ['Zulu', '1', '0', 'First authored'],
    ]);
  }
});

test('readable-v2 SVG and receipt bytes are deterministic across repeated and reordered input', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: {
      title: 'Deterministic workflow', output: 'deterministic-workflow.html', legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [
      { id: 'a', lane: 'main', col: 0, type: 'frontend', label: 'A' },
      { id: 'b', lane: 'main', col: 2, type: 'backend', label: 'B' },
      { id: 'c', lane: 'main', col: 4, type: 'database', label: 'C' },
    ],
    edges: [
      { id: 'ab', from: 'a', to: 'b', label: 'one' },
      { id: 'bc', from: 'b', to: 'c', label: 'two' },
    ],
  };

  const first = compileSuccessfully(clone(workflow), 'showcase');
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const repeated = compileSuccessfully(clone(workflow), 'showcase');
    assert.equal(repeated.svg, first.svg);
    assert.equal(JSON.stringify(repeated.receipt), JSON.stringify(first.receipt));
  }

  const reordered = clone(workflow);
  reordered.nodes.reverse();
  reordered.edges.reverse();
  const reorderedResult = compileSuccessfully(reordered, 'showcase');
  assert.equal(reorderedResult.svg, first.svg);
  assert.equal(JSON.stringify(reorderedResult.receipt), JSON.stringify(first.receipt));
});

test('unknown-lane repair probes a free position before occupied lanes', async (t) => {
  const validate = fastShowcase(t, 'workflow');
  const lanes = [...'abcdefg'].map(id => ({ id, label: id.toUpperCase() }));
  const workflow = {
    schema_version: 2,
    lanes,
    nodes: [
      ...lanes.slice(0, 6).map(({ id, label }) => ({ id, label, type: 'backend', lane: id, col: 0 })),
      { id: 'task', label: 'Task', type: 'backend', lane: 'unknown', col: 0 },
    ],
    edges: [],
  };
  const issue = failedDiagnostic(await validate(workflow), 'workflow/unknown-node-lane');
  assert.ok(issue.supportedFixes.some(fix => /\/nodes\/6\/lane.*"g"/.test(fix)), JSON.stringify(issue));
  workflow.nodes[6].lane = 'g';
  const repaired = await validate(workflow);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('unknown-lane repair discovery bounds artifact verification on a 30-lane workflow', () => {
  const lanes = Array.from({ length: 30 }, (_, index) => ({
    id: `lane-${index + 1}`, label: `Lane ${index + 1}`,
  }));
  let verificationCount = 0;
  const result = compileWorkflow({
    workflow: {
      schema_version: 2, diagram_type: 'workflow',
      meta: { title: 'Thirty lanes', output: 'workflow.html' },
      lanes,
      nodes: [{ id: 'task', label: 'Task', type: 'backend', lane: 'unknown', col: 0 }],
      edges: [],
    },
    qualityProfile: 'showcase',
    verifyRenderedSvg: () => {
      verificationCount += 1;
      return true;
    },
  });

  assert.equal(result.ok, false);
  const [diagnostic] = result.diagnostics;
  assert.equal(diagnostic.code, 'workflow/unknown-node-lane');
  assert.deepEqual(diagnostic.evidence.availableLaneIds, lanes.map(({ id }) => id).sort());
  assert.ok(diagnostic.supportedFixes.length > 0);
  assert.equal(diagnostic.supportedFixes.length, verificationCount);
  assert.ok(verificationCount <= 6, `unexpected artifact verification count: ${verificationCount}`);
});

test('automatic workflow with an unknown node lane reports workflow/unknown-node-lane with a verified fix', async (t) => {
  const validate = fastShowcase(t, 'workflow');
  const longCondition = 'x'.repeat(40);
  const makeWorkflow = (lane, edgeExtra = {}) => ({
    schema_version: 2,
    lanes: [{ id: 'team', label: 'Team' }],
    nodes: [
      { id: 'a', label: 'Start', lane: 'team', type: 'frontend' },
      { id: 'b', label: 'Finish', lane, type: 'backend' },
    ],
    edges: [{ from: 'a', to: 'b', ...edgeExtra }],
    layout: { mode: 'auto' },
  });

  for (const edgeExtra of [{}, { condition: longCondition }]) {
    for (const profile of ['standard', 'showcase']) {
      const issue = failedDiagnostic(await validate(makeWorkflow('taem', edgeExtra), profile), 'workflow/unknown-node-lane');
      assert.equal(issue.message, 'Workflow node "b" uses unknown lane "taem".');
      assert.equal(issue.subject.path, '/nodes/1/lane');
      assert.deepEqual(issue.evidence, { unknownLaneId: 'taem', availableLaneIds: ['team'] });
      assert.deepEqual(issue.supportedFixes, ['set /nodes/1/lane to verified lane id "team"']);
      const repaired = await validate(makeWorkflow('team', edgeExtra), profile);
      assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
    }
  }

  const makeExceptionWorkflow = (lane) => ({
    schema_version: 2,
    lanes: [
      { id: 'team', label: 'Team' },
      { id: 'errors', label: 'Errors', variant: 'exception' },
    ],
    nodes: [
      { id: 'a', label: 'Start', lane: 'team', type: 'frontend' },
      { id: 'b', label: 'Middle', lane, type: 'backend' },
      { id: 'c', label: 'Fail', lane: 'errors', type: 'backend' },
    ],
    edges: [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ],
    mainPath: ['a', 'b'],
    layout: { mode: 'auto' },
  });

  for (const profile of ['standard', 'showcase']) {
    const issue = failedDiagnostic(await validate(makeExceptionWorkflow('taem'), profile), 'workflow/unknown-node-lane');
    assert.equal(issue.message, 'Workflow node "b" uses unknown lane "taem".');
    assert.equal(issue.subject.path, '/nodes/1/lane');
    assert.deepEqual(issue.evidence, { unknownLaneId: 'taem', availableLaneIds: ['errors', 'team'] });
    assert.deepEqual(issue.supportedFixes, [
      'set /nodes/1/lane to verified lane id "errors"',
      'set /nodes/1/lane to verified lane id "team"',
    ]);
    const repaired = await validate(makeExceptionWorkflow('team'), profile);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('unknown endpoint repair can restore a schema-v1 return-left self-loop', async (t) => {
  const validate = fastShowcase(t, 'workflow');
  const diagram = {
    lanes: [{ id: 'lane', label: 'Lane' }, { id: 'other', label: 'Other lane' }],
    nodes: [
      { id: 'a', label: 'A', type: 'backend', lane: 'lane', col: 0 },
      { id: 'b', label: 'B', type: 'backend', lane: 'lane', col: 1 },
      ...Array.from({ length: 6 }, (_, index) => ({
        id: `later-${index}`, label: `Task ${index}`, type: 'backend',
        lane: index < 3 ? 'lane' : 'other', col: index % 3 + 2, width: 48,
      })),
    ],
  };
  for (const from of ['a', 'aa']) {
    const workflow = {
      ...diagram,
      edges: [{ from, to: 'aa', route: 'return-left' }, { from: 'aa', to: 'b' }],
      mainPath: ['aa', 'b'],
    };
    const issue = failedDiagnostic(await validate(workflow, 'standard'), 'workflow/unknown-endpoint');
    assert.match(issue.evidence.fixVerification, /^Returned suggestions were verified\b/);
    const paths = ['/edges/0/to', '/edges/1/from', '/mainPath/0'];
    if (from === 'aa') paths.unshift('/edges/0/from');
    assert.deepEqual(issue.supportedFixes, paths.map(path => `set ${path} to verified node id "a"`));
    workflow.edges[0].from = workflow.edges[0].to = workflow.edges[1].from = workflow.mainPath[0] = 'a';
    const repaired = await validate(workflow, 'standard');
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('unknown-edge endpoint repairs stop after three verified suggestions or six probes on 75 nodes', () => {
  const lanes = Array.from({ length: 15 }, (_, index) => ({
    id: `lane-${index}`, label: `Lane ${index + 1}`,
  }));
  const nodes = Array.from({ length: 75 }, (_, index) => ({
    id: `task-${String(index).padStart(2, '0')}`, label: `Task ${index + 1}`,
    type: 'backend', lane: lanes[Math.floor(index / 5)].id, col: index % 5,
  }));
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Unknown edge source', output: 'workflow.html' },
    lanes, nodes, edges: [{ from: 'unknown', to: 'task-04' }],
  };
  for (const accept of [true, false]) {
    let verificationCount = 0;
    const result = compileWorkflow({
      workflow, qualityProfile: 'showcase',
      verifyRenderedSvg: () => {
        verificationCount += 1;
        return accept;
      },
    });
    const issue = failedDiagnostic(result, 'workflow/unknown-edge-endpoint');
    assert.deepEqual(issue.evidence.availableNodeIds, nodes.map(({ id }) => id));
    assert.match(issue.evidence.fixVerification, /^Returned suggestions were verified\b/);
    assert.ok(verificationCount > 0 && verificationCount <= 6, `artifact checks: ${verificationCount}`);
    if (accept) assert.equal(verificationCount, 3);
    assert.equal(issue.supportedFixes.length, accept ? verificationCount : 0);
    for (const fix of issue.supportedFixes) {
      const replacement = fix.match(/^set \/edges\/0\/from to verified node id "([^"]+)"$/)?.[1];
      assert.ok(replacement, fix);
      const repaired = compileWorkflow({
        workflow: { ...workflow, edges: [{ ...workflow.edges[0], from: replacement }] },
        qualityProfile: 'showcase',
      });
      assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
    }
  }
});

test('CLI validate workflow --layout-json prints the stable compiler receipt', async () => {
  const input = path.join(tmp, 'layout-json.workflow.json');
  fs.writeFileSync(input, JSON.stringify(adjacentWorkflow({
    fromCol: 3,
    label: 'liga',
    viewBox: [1080, 420],
    output: 'layout-json.html',
  })));

  const result = await runCliInProcess(['validate', 'workflow', input, '--layout-json', '--quality', 'standard']);

  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.contract, 'readable-v2');
  assert.deepEqual(receipt.viewBox, [1080, 420]);
  assert.ok(Array.isArray(receipt.requiredViewBox));
  assert.equal(receipt.columns.length, 6);
  assert.deepEqual(receipt.diagnostics, []);
});

test('CLI validate workflow --layout-json returns only the causal compiler failure receipt', async () => {
  const input = path.join(tmp, 'layout-json-failure.workflow.json');
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 1,
    diagram_type: 'workflow',
    meta: {
      title: 'Issue 126 failure receipt',
      output: 'layout-json-failure.html',
      legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [
      { id: 'a', lane: 'main', col: 1, type: 'backend', label: 'A' },
      { id: 'b', lane: 'main', col: 2, type: 'backend', label: 'B' },
    ],
    edges: [{ id: 'ab', from: 'a', to: 'b' }],
  }));

  const result = await runCliInProcess(['validate', 'workflow', input, '--layout-json', '--json']);

  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.contract, 'fixed-v1');
  assert.equal(receipt.diagnostics.length, 1, JSON.stringify(receipt.diagnostics, null, 2));
  assert.equal(receipt.diagnostics[0].code, 'workflow/column-capacity');
});

test('a dense automatic first draft routes between columns without crossings', () => {
  // Five lanes with no authored widths or routes.
  const workflow = readJson(path.join(__dirname, 'fixtures', 'workflow-dense-automatic.json'));
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics, null, 2));
  assertBottomLabelClearance(result.svg, workflow, 'result-loop');
  const [width, height] = result.receipt.viewBox;
  assert.ok(width <= 1705, `the 11px craft context row must fit the desktop reading budget (got ${width})`);
  assert.ok(height <= 940, `unexpected craft canvas height ${height}`);
});

function assertBottomLabelClearance(svg, workflow, edge) {
  const lane = laneFrameRect(svg, workflow.lanes.length - 1);
  const mask = edgeLabelRect(svg, edge);
  assert.equal(mask.y - (lane.y + lane.height), 4, edge);
}

function deliveryWorkflow() {
  return {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Delivery', output: 'delivery.html' },
    lanes: ['input', 'process', 'output'].map(id => ({ id, label: id })),
    mainPath: ['authorize', 'dispatch'],
    nodes: [
      { id: 'authorize', lane: 'input', col: 5, width: 92 },
      { id: 'dispatch', lane: 'process', col: 5, width: 92 },
      { id: 'email', lane: 'output', col: 3, width: 190 },
      { id: 'print', lane: 'output', col: 4, width: 190 },
      { id: 'store', lane: 'output', col: 5, width: 190 },
    ].map(node => ({ ...node, type: 'backend', label: node.id, sublabel: 'Delivery' })),
    edges: [
      { from: 'authorize', to: 'dispatch', role: 'main', label: 'Approved' },
      { id: 'send', from: 'dispatch', to: 'email', role: 'branch', label: 'Email to each recipient' },
      { id: 'copy', from: 'dispatch', to: 'print', role: 'branch', label: 'Batch report' },
      { id: 'save', from: 'dispatch', to: 'store', role: 'branch', label: 'Internal document archive' },
    ],
  };
}

test('an outside-right branch clears the output lane before widening the canvas', () => {
  // The middle output blocks the label of the far branch. Expanding right
  // until it clears all three outputs made every sublabel too small to read.
  const workflow = deliveryWorkflow();
  const { svg, receipt } = compileSuccessfully(workflow, 'showcase');
  assert.equal(receipt.edges.length, workflow.edges.length);
  assertBottomLabelClearance(svg, workflow, 'send');
});

test('outside-right recovery can expand when lowering send crosses the print return', () => {
  const workflow = deliveryWorkflow();
  workflow.meta.legend = { mode: 'hidden' };
  const placement = {
    authorize: { col: 4 },
    email: { width: 174, yOffset: 8 },
    print: { width: 160, yOffset: 7 },
    store: { width: 150, yOffset: 2 },
  };
  workflow.nodes = workflow.nodes.map(({ sublabel, ...node }) => ({ ...node, ...placement[node.id] }));
  workflow.edges.push(
    { id: 'store-print', from: 'store', to: 'print', role: 'return', label: 'Retry' },
    { id: 'print-authorize', from: 'print', to: 'authorize', role: 'return', label: 'Record status' },
  );
  const { receipt } = compileSuccessfully(workflow, 'showcase');
  assert.equal(receipt.edges.length, workflow.edges.length);
  assert.equal(receipt.labels.find(({ edge }) => edge === 'print-authorize').label, 'Record status');
});

test('a bottom bypass can keep its track when lowering it forces a later shared corridor', () => {
  const workflow = readJson(path.join(__dirname, 'fixtures', 'workflow-dense-automatic.json'));
  workflow.edges.push({ id: 'extra', from: 'stream', to: 'native', role: 'branch', label: 'Record status' });
  const { receipt } = compileSuccessfully(workflow, 'showcase');
  assert.equal(receipt.edges.length, workflow.edges.length);
  assert.equal(receipt.labels.find(({ edge }) => edge === 'extra').label, 'Record status');
});

test('a selected bottom bypass moves only its label track and respects authored controls', () => {
  const workflow = readJson(path.join(__dirname, 'fixtures', 'workflow-viewport', 'order-reflow.workflow.json'));
  const id = 'ship_to_manual';
  const { svg, receipt } = compileSuccessfully(workflow);
  assertBottomLabelClearance(svg, workflow, id);
  const shifted = edgePoints(svg, id);
  for (const control of [{ labelSegment: 1 }, { labelDx: 0 }, { labelDy: 0 }, { bias: 0.5 }]) {
    const pinned = structuredClone(workflow);
    Object.assign(pinned.edges.find(edge => edge.id === id), control);
    const original = compileSuccessfully(pinned);
    assert.deepEqual(receipt.viewBox, original.receipt.viewBox);
    const points = edgePoints(original.svg, id);
    // The unshifted mask overlaps the lane by 4px, so both bends need 8px.
    points[1][1] += 8;
    points[2][1] += 8;
    assert.deepEqual(shifted, points, JSON.stringify(control));
  }
});

test('a bottom bypass keeps its original track when lowering it would hit the legend title', () => {
  const workflow = readJson(path.join(__dirname, 'fixtures', 'workflow-first-draft', 'agent-tool-call.workflow.json'));
  const { svg } = compileSuccessfully(workflow);
  assert.match(svg, /data-legend=""/);
  assertBottomLabelClearance(svg, workflow, 'e_auto');

  workflow.meta.legend = { mode: 'hidden' };
  assertBottomLabelClearance(compileSuccessfully(workflow).svg, workflow, 'e_auto');
});

test('workflow studio visual craft upgrades cards, 34px tiles, 22px pills, single-frame EX lane, inline legend, and tone without affecting legacy workflows', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Studio Workflow Craft', locale: 'zh-CN', quality_profile: 'showcase', output: 'studio-craft.html' },
    lanes: [
      { id: 'entry', label: 'Request intake' },
      { id: 'exec', label: '核心执行' },
      { id: 'EX', label: '异常处理', variant: 'exception' },
    ],
    mainPath: ['trigger', 'check', 'run', 'save'],
    nodes: [
      { id: 'trigger', lane: 'entry', col: 0, type: 'frontend', icon: 'clock', label: '触发任务', sublabel: '定时或手动发起' },
      { id: 'check', lane: 'entry', col: 1, type: 'backend', icon: 'filter', label: '校验参数', sublabel: '配置与权限检查' },
      { id: 'run', lane: 'exec', col: 1, type: 'backend', tone: 'amber', icon: 'terminal', label: '执行子进程', sublabel: '独立工作线程运行' },
      { id: 'save', lane: 'exec', col: 2, type: 'database', icon: 'database', label: '持久化结果', sublabel: '写入状态与产物' },
      { id: 'reject', lane: 'EX', col: 1, type: 'security', icon: 'failure', label: '拒绝执行', sublabel: '校验失败立即退出' },
    ],
    edges: [
      { id: 'e1', from: 'trigger', to: 'check', label: '提交请求', role: 'main', variant: 'emphasis' },
      { id: 'e2', from: 'check', to: 'run', label: '校验通过', role: 'main', variant: 'emphasis' },
      { id: 'e3', from: 'run', to: 'save', label: '本地发布或定时批次结束', role: 'main', variant: 'emphasis' },
      { id: 'e4', from: 'check', to: 'reject', label: '参数无效', role: 'error', variant: 'security' },
    ],
  };
  const { svg, receipt } = compileSuccessfully(workflow, 'showcase');
  assert.match(svg, /data-workflow-craft=""/);
  assert.match(svg, /data-reader-fit="intrinsic-height"/);
  assert.match(svg, /class="grid-footer-rule"/);
  assert.match(svg, /class="c-lane c-lane-exception"/);
  assert.doesNotMatch(svg, /data-composition-frame-kind="exception-lane"/, 'EX lane uses one clean dashed frame');
  assert.match(svg, /class="wf-lane-pill wf-lane-pill-exception"/);
  const headings = [...svg.matchAll(/(<rect\b[^>]*class="wf-lane-pill[^"]*"[^>]*>)\s*(<text\b[^>]*>)([^<]+)<\/text>/g)];
  assert.equal(headings.length, workflow.lanes.length);
  for (const [, rect, title, text] of headings) {
    const pill = numericRect(rect);
    const left = Number(attribute(title, 'x')) - pill.x;
    // JetBrains Mono advances Latin by 0.6em and the CJK fallback uses a full em.
    const em = [...text].reduce((sum, ch) => sum + (/\p{Script=Han}/u.test(ch) ? 1 : 0.6), 0);
    const right = pill.width - left - em * Number(attribute(title, 'font-size'));
    assert.ok(left >= 8 && Math.abs(right - left) <= 3, `${text} has pill insets ${left} and ${right}`);
  }
  assert.match(svg, /svg\[data-node-ui\]\[data-workflow-craft\] \.wf-lane-pill \{/, 'lane header pill fill applies across all visual presets');
  assert.match(svg, /rx="10" class="c-frontend"/);
  assert.doesNotMatch(svg, /data-sigil-anchor=""/);
  assert.doesNotMatch(svg, /marker-start="url\(#edge-port-/);
  assert.ok(receipt.nodes.every(n => n.height === 72), `expected 72px craft cards, got ${receipt.nodes.map(n => n.height)}`);
  assert.ok(receipt.labels.some(l => l.height === 22), 'short edge uses 22px pill');
  assert.ok(receipt.labels.some(l => l.height === 37), 'long edge wraps cleanly into 2-line 37px pill');
  assert.match(svg, /data-node-id="run"[^>]*data-node-kind="backend"/, 'tone keeps honest semantic type');
  const runCard = svg.match(/<g[^>]*data-node-id="run"[\s\S]*?<\/g>\s*<\/g>|<g[^>]*data-node-id="run"[\s\S]*?<\/g>/)?.[0] ?? '';
  assert.match(runCard, /class="c-cloud"/, 'amber tone paints cloud palette');
  assert.match(runCard, /class="semantic-sigil s-cloud"/, 'amber tone styles icon tile');
  assert.match(svg, /data-legend-semantic-kind="cloud"[\s\S]*?data-legend-static-count="1"/, 'amber tone appears in legend with exact visual count');
  assert.match(svg, /data-legend-semantic-kind="backend"[\s\S]*?data-legend-static-count="1"/, 'backend legend count excludes amber-toned card');

  // Legacy / explicit-width workflows stay completely outside workflow craft.
  const legacy = structuredClone(workflow);
  legacy.nodes[0].width = 132;
  const legacyResult = compileSuccessfully(legacy, 'showcase');
  assert.doesNotMatch(legacyResult.svg, /data-workflow-craft/);
  assert.match(legacyResult.svg, /data-composition-frame-kind="exception-lane"/);
});

test('a dense Workflow card fits two readable lines without shortening the sublabel', () => {
  const mainPath = ['read', 'check', 'plan', 'run', 'collect', 'review'];
  const workflow = {
    schema_version: 2, diagram_type: 'workflow', mainPath,
    meta: { title: 'Review', output: 'review.html', quality_profile: 'showcase' },
    lanes: [{ id: 'main', label: 'Review' }],
    nodes: mainPath.map((id, col) => ({ id, label: id, type: 'backend', lane: 'main', col })),
    edges: mainPath.slice(1).map((to, i) => ({ id: 'step' + i, from: mainPath[i], to, role: 'main' })),
  };
  const check = workflow.nodes[1];
  check.sublabel = 'Names and read_only support';
  const { svg } = compileSuccessfully(workflow, 'showcase');
  assert.match(svg, /<tspan[^>]*>Names and <\/tspan><tspan[^>]*>read_only support<\/tspan>/);

  // The extra line would overlap the drilldown mark on this card.
  check.href = 'details.html';
  check.sublabel = 'Names and read_only mapping';
  const linked = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(linked.ok, false);
  assert.ok(linked.diagnostics.some(d => d.code === 'workflow/node-sublabel-overflow'));
});

test('workflow craft widens vertical counterflow tracks to 28px for clear error/retry separation', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Counterflow Spacing', locale: 'en', quality_profile: 'showcase', output: 'counterflow.html' },
    lanes: [
      { id: 'main', label: 'Pipeline' },
      { id: 'EX', label: 'Recovery', variant: 'exception' },
    ],
    mainPath: ['ingest', 'summarize', 'publish'],
    nodes: [
      { id: 'ingest', lane: 'main', col: 0, type: 'frontend', icon: 'clock', label: 'Ingest', sublabel: 'Capture events' },
      { id: 'summarize', lane: 'main', col: 1, type: 'backend', icon: 'bot', label: 'Summarize', sublabel: 'Generate digest' },
      { id: 'publish', lane: 'main', col: 2, type: 'database', icon: 'database', label: 'Publish', sublabel: 'Write digest' },
      { id: 'hold', lane: 'EX', col: 1, type: 'security', icon: 'sync', label: 'Hold Queue', sublabel: 'Keep pending slice' },
    ],
    edges: [
      { id: 'm1', from: 'ingest', to: 'summarize', label: 'Batch ready', role: 'main', variant: 'emphasis' },
      { id: 'm2', from: 'summarize', to: 'publish', label: 'Store summary', role: 'main', variant: 'emphasis' },
      { id: 'err', from: 'summarize', to: 'hold', label: 'Transient fail', role: 'error', variant: 'security' },
      { id: 'ret', from: 'hold', to: 'summarize', label: 'Retry < 3', role: 'return', variant: 'dashed' },
    ],
  };
  const { receipt } = compileSuccessfully(workflow, 'showcase');
  const errEdge = receipt.edges.find(e => e.from === 'summarize' && e.to === 'hold');
  const retEdge = receipt.edges.find(e => e.from === 'hold' && e.to === 'summarize');
  assert.ok(errEdge && retEdge);
  assert.equal(Math.abs(errEdge.points[0][0] - retEdge.points[0][0]), 28);
});

test('workflow craft single-column vertical stacks reserve full 72px card height and >=28px gap', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Vertical Craft Stack', locale: 'en', quality_profile: 'showcase', output: 'vertical-craft.html' },
    lanes: [{ id: 'pipe', label: 'Scheduled verification batch 0042' }],
    mainPath: ['s1', 's2', 's3'],
    nodes: [
      { id: 's1', lane: 'pipe', col: 0, type: 'frontend', icon: 'clock', label: 'Start', sublabel: 'Trigger run' },
      { id: 's2', lane: 'pipe', col: 0, type: 'backend', icon: 'filter', label: 'Verify', sublabel: 'Check policy' },
      { id: 's3', lane: 'pipe', col: 0, type: 'database', icon: 'database', label: 'Commit', sublabel: 'Write state' },
    ],
    edges: [
      { id: 'e1', from: 's1', to: 's2', label: 'Submit', role: 'main', variant: 'emphasis' },
      { id: 'e2', from: 's2', to: 's3', label: 'Approved', role: 'main', variant: 'emphasis' },
    ],
  };
  const { receipt, svg } = compileSuccessfully(workflow, 'showcase');
  const pill = numericRect(svg.match(/<rect\b[^>]*class="wf-lane-pill"[^>]*>/)[0]);
  assertRectInsideRect(pill, laneFrameRect(svg), 'single-column lane title');
  const byId = new Map(receipt.nodes.map(n => [n.id, n]));
  const gap1 = byId.get('s2').y - (byId.get('s1').y + byId.get('s1').height);
  const gap2 = byId.get('s3').y - (byId.get('s2').y + byId.get('s2').height);
  assert.equal(byId.get('s1').height, 72);
  assert.ok(gap1 >= 28, `expected >=28px vertical stack gap between s1 and s2, got ${gap1}`);
  assert.ok(gap2 >= 28, `expected >=28px vertical stack gap between s2 and s3, got ${gap2}`);
});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
