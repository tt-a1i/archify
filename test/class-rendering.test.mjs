import { runCliInProcess, runRendererInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';
import { failedDiagnostic, fastShowcase } from './helpers/showcase-validation.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { textUnits } from '../archify/renderers/shared/utils.mjs';
import { polylineSegments, rectsOverlap, roundedPathSegments, segmentRectClearanceWithin } from '../archify/renderers/shared/geometry.mjs';
import { drawnPathRectClearance, prepareCrossingPath, visibleCrossings } from '../archify/renderers/shared/route-crossings.mjs';
import { bandedLayout, resolveEntityPos } from '../archify/renderers/erd/grid.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const renderer = path.join(skillRoot, 'renderers', 'class', 'render-class.mjs');
const small = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'payments.class.json'), 'utf8'));
const large = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'payment-processors.class.json'), 'utf8'));

const clone = (value) => JSON.parse(JSON.stringify(value));

async function render(diagram, quality) {
  const directory = createScratchDirectory(path.join(os.tmpdir(), 'archify-class-'));
  const input = path.join(directory, 'candidate.class.json');
  const output = path.join(directory, 'candidate.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  const args = quality ? [renderer, input, output, '--quality', quality] : [renderer, input, output];
  const result = await runRendererInProcess(args, { cwd: directory });
  const html = result.status === 0 ? fs.readFileSync(output, 'utf8') : '';
  return { ...result, input, output, html, svg: html.match(/<svg\b[\s\S]*?<\/svg>/i)?.[0] ?? '' };
}

function attrs(tag) {
  return Object.fromEntries([...tag.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map((match) => [match[1], match[2]]));
}

function relationshipPaths(svg) {
  return [...svg.matchAll(/<path [^>]*data-class-relationship="[^"]+"[^>]*\/>/g)]
    .map((match) => attrs(match[0]))
    .filter((attributes) => attributes['data-edge-from']);
}

function quadraticRadii(d) {
  const tokens = d.trim().split(/\s+/);
  const radii = [];
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index] !== 'Q') continue;
    radii.push(Math.round(Math.hypot(
      Number(tokens[index + 3]) - Number(tokens[index + 1]),
      Number(tokens[index + 4]) - Number(tokens[index + 2]),
    ) * 100) / 100);
    index += 4;
  }
  return radii;
}

function pathCurveSegments(d) {
  const tokens = d.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
  const segments = [];
  let start = null;
  for (let index = 0; index < tokens.length;) {
    const command = tokens[index++];
    if (command === 'M') {
      start = [Number(tokens[index++]), Number(tokens[index++])];
    } else if (command === 'L') {
      const end = [Number(tokens[index++]), Number(tokens[index++])];
      segments.push({ start, end });
      start = end;
    } else if (command === 'Q') {
      const control = [Number(tokens[index++]), Number(tokens[index++])];
      const end = [Number(tokens[index++]), Number(tokens[index++])];
      segments.push({ start, control, end });
      start = end;
    } else {
      throw new Error(`Unexpected path command: ${command}`);
    }
  }
  return segments;
}

function pathCorners(d) {
  return pathCurveSegments(d).filter(({ control }) => control).map(({ start, control }) => ({
    at: control.map((value) => Math.round(value * 100) / 100),
    radius: Math.round(Math.hypot(control[0] - start[0], control[1] - start[1]) * 100) / 100,
  }));
}

function typeBoxes(svg) {
  const boxes = new Map();
  for (const match of svg.matchAll(/data-node-id="([a-z_]+)"[\s\S]{0,600}?<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="[\d.]+" class="c-[a-z]+ cl-type"/g)) {
    boxes.set(match[1], { x: +match[2], y: +match[3], width: +match[4], height: +match[5] });
  }
  return boxes;
}

for (const [name, diagram] of [['small', small], ['large', large]]) {
  test(`class: ${name} example renders and passes the showcase artifact checks`, async () => {
    const result = await render(diagram);
    assert.equal(result.status, 0, result.stderr);
    const receipt = checkRenderOutputHtml(result.html);
    assert.equal(receipt.ok, true, JSON.stringify(receipt.checks.filter((entry) => !entry.ok)));
    assert.equal(receipt.composition.summary.errors, 0);
    assert.equal(receipt.composition.summary.warnings, 0);
  });
}

test('class: the suggested separation leaves room for relationships to both neighbors', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    schema_version: 1, diagram_type: 'class',
    meta: { title: 'Refund types' },
    types: [
      { id: 'service', label: 'Service', kind: 'class', pos: [80, 130], width: 180 },
      { id: 'store', label: 'RefundStore', kind: 'class', pos: [210, 130], width: 180 },
      { id: 'ledger', label: 'Ledger', kind: 'class', pos: [480, 130] },
    ],
    relationships: [
      { from: 'service', to: 'store', kind: 'dependency', label: 'reads and writes' },
      { from: 'store', to: 'ledger', kind: 'dependency' },
    ],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const suggestion of issue.supportedFixes) {
    const fix = suggestion.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(fix, suggestion);
    const repaired = clone(diagram);
    repaired.types[Number(fix[1])].pos = JSON.parse(fix[2]);
    if (Number(fix[1]) === 1) {
      assert.notDeepEqual(repaired.types[1].pos, [288, 130], 'the right-hand option leaves only 12px to Ledger');
    }
    const result = await validate(repaired);
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
  }

  diagram.relationships[0].via = [[285, 147]];
  const pinnedIssue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.deepEqual(pinnedIssue.supportedFixes, [], 'a pinned route needs a coordinated layout decision');
});

test('class: type separation preserves authored relationship sides and route type', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [
      { id: 'a', label: 'A', kind: 'class', pos: [40, 40], width: 140 },
      { id: 'b', label: 'B', kind: 'class', pos: [90, 40], width: 140 },
    ],
  };
  for (const routing of [
    { toSide: 'left' },
    { fromSide: 'right' },
    { route: 'straight' },
    { route: 'orthogonal-h', fromSide: 'right', toSide: 'left' },
  ]) {
    diagram.relationships = [{ from: 'a', to: 'b', kind: 'association', ...routing }];
    const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
    assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
    for (const suggestion of issue.supportedFixes) {
      const fix = suggestion.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
      assert.ok(fix, suggestion);
      const repaired = clone(diagram);
      repaired.types[Number(fix[1])].pos = JSON.parse(fix[2]);
      const result = await validate(repaired);
      assert.ok(result.ok, JSON.stringify(result.diagnostics));
    }
  }
});

test('class: type separation keeps the incident label inside the automatic canvas', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [
      { id: 'a', label: 'Service', kind: 'class', pos: [80, 100], width: 180 },
      { id: 'b', label: 'Store', kind: 'class', pos: [90, 100], width: 180 },
    ],
    relationships: [{ from: 'a', to: 'b', kind: 'dependency', label: 'access control membership' }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const suggestion of issue.supportedFixes) {
    const fix = suggestion.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(fix, suggestion);
    const repaired = clone(diagram);
    repaired.types[Number(fix[1])].pos = JSON.parse(fix[2]);
    const result = await validate(repaired);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
});

test('class: type separation leaves room for the change legend on an automatic canvas', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    meta: { locale: 'en', translations: { 'legend.change.added': 'A'.repeat(66) } },
    types: [
      { id: 'a', label: 'A', kind: 'class', pos: [40, 40], width: 300, change: 'added' },
      { id: 'b', label: 'B', kind: 'class', pos: [90, 40], width: 300, change: 'added' },
    ],
    relationships: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const suggestion of issue.supportedFixes) {
    const edit = suggestion.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(edit, suggestion);
    const candidate = clone(diagram);
    candidate.types[Number(edit[1])].pos = JSON.parse(edit[2]);
    const repaired = await validate(candidate);
    assert.ok(repaired.ok, `${suggestion}: ${JSON.stringify(repaired.diagnostics)}`);
  }
});

test('class: type separation preserves a relative relationship label offset', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [
      { id: 'a', label: 'Service', kind: 'class', pos: [40, 40], width: 140 },
      { id: 'b', label: 'Store', kind: 'class', pos: [90, 40], width: 140 },
    ],
    relationships: [{ from: 'a', to: 'b', kind: 'association', label: 'uses', labelDy: -18 }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const fix of issue.supportedFixes) {
    const edit = fix.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(edit, fix);
    const candidate = clone(diagram);
    candidate.types[Number(edit[1])].pos = JSON.parse(edit[2]);
    const repaired = await validate(candidate);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('class: type separation keeps showcase relationships crossing-free', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [
      { id: 'a', label: 'A', kind: 'class', pos: [200, 200], width: 120 },
      { id: 'b', label: 'B', kind: 'class', pos: [220, 210], width: 120 },
      { id: 'c', label: 'C', kind: 'class', pos: [480, 260], width: 120 },
      { id: 'd', label: 'D', kind: 'class', pos: [420, 380], width: 120 },
    ],
    relationships: [
      { from: 'b', to: 'd', kind: 'dependency' },
      { from: 'a', to: 'c', kind: 'dependency' },
      { from: 'c', to: 'd', kind: 'dependency' },
    ],
  };
  const original = await validate(diagram);
  const issue = failedDiagnostic(original, 'class/type-overlap');
  assert.deepEqual(original.diagnostics.map(({ code }) => code), ['class/type-overlap']);
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const suggestion of issue.supportedFixes) {
    const fix = suggestion.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(fix, suggestion);
    const repaired = clone(diagram);
    repaired.types[Number(fix[1])].pos = JSON.parse(fix[2]);
    const result = await validate(repaired);
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
  }
});

test('class: type separation leaves enough room for markers on the shared target', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [
      { id: 'a', label: 'A', kind: 'class', pos: [80, 100], width: 120 },
      { id: 'b', label: 'B', kind: 'class', pos: [85, 100], width: 120 },
      { id: 'c', label: 'C', kind: 'class', pos: [80, 230], width: 120 },
      { id: 'd', label: 'D', kind: 'class', pos: [365, 230], width: 120 },
    ],
    relationships: [
      { from: 'b', to: 'c', kind: 'dependency' },
      { from: 'd', to: 'c', kind: 'dependency' },
    ],
  };
  const original = await validate(diagram);
  const issue = failedDiagnostic(original, 'class/type-overlap');
  // The overlap blocks b's direct path. Both arrows then enter c from
  // the right, even though b originally faced its top edge.
  assert.deepEqual(original.diagnostics.map(({ code }) => code), ['class/type-overlap', 'layout/marker-capacity']);
  const shared = failedDiagnostic(original, 'layout/marker-capacity');
  assert.equal(shared.evidence.type, 'c');
  assert.equal(shared.evidence.side, 'right');

  const candidate = clone(diagram);
  candidate.types[1].pos = [208, 100];
  const capacity = failedDiagnostic(await validate(candidate), 'layout/marker-capacity');
  assert.equal(capacity.evidence.spacingPx, 2);
  assert.equal(capacity.evidence.markerHeightPx, 16);

  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const suggestion of issue.supportedFixes) {
    const fix = suggestion.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(fix, suggestion);
    const repaired = clone(diagram);
    repaired.types[Number(fix[1])].pos = JSON.parse(fix[2]);
    if (Number(fix[1]) === 1) {
      assert.notDeepEqual(repaired.types[1].pos, [208, 100], suggestion);
    }
    const result = await validate(repaired);
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
  }
});

test('class: type separation reserves the fixed canvas legend band', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    meta: { viewBox: [640, 320], legend: { mode: 'all' } },
    types: [
      { id: 'a', label: 'Service', kind: 'class', pos: [80, 180] },
      { id: 'b', label: 'Store', kind: 'class', pos: [90, 180] },
    ],
    relationships: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const suggestion of issue.supportedFixes) {
    const fix = suggestion.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(fix, suggestion);
    const repaired = clone(diagram);
    repaired.types[Number(fix[1])].pos = JSON.parse(fix[2]);
    if (Number(fix[1]) === 1) {
      assert.notDeepEqual(repaired.types[1].pos, [90, 222], suggestion);
    }
    const result = await validate(repaired);
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
  }
  diagram.types[1].pos = [90, 222];
  failedDiagnostic(await validate(diagram), 'legend/vertical-overflow');
});

test('class: type separation preserves a straight relationship between other types', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    meta: { viewBox: [640, 360] },
    types: [
      { id: 'a', label: 'Service', kind: 'class', pos: [80, 130], width: 180 },
      { id: 'b', label: 'Store', kind: 'class', pos: [210, 130], width: 180 },
      { id: 'c', label: 'Client', kind: 'class', pos: [360, 30], width: 140 },
      { id: 'd', label: 'Ledger', kind: 'class', pos: [360, 260], width: 140 },
    ],
    relationships: [{ from: 'c', to: 'd', kind: 'dependency', route: 'straight' }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const suggestion of issue.supportedFixes) {
    const fix = suggestion.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(fix, suggestion);
    const repaired = clone(diagram);
    repaired.types[Number(fix[1])].pos = JSON.parse(fix[2]);
    const result = await validate(repaired);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
  diagram.types[1].pos = [268, 130];
  failedDiagnostic(await validate(diagram), 'clean-flow/edge-through-node');
});

test('class: separating an unlinked type leaves an unrelated pinned relationship label clear', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    meta: { viewBox: [720, 390] },
    types: [
      { id: 'a', label: 'Service', kind: 'class', pos: [80, 130], width: 180 },
      { id: 'b', label: 'Store', kind: 'class', pos: [210, 130], width: 180 },
      { id: 'c', label: 'Client', kind: 'class', pos: [475, 30], width: 140 },
      { id: 'd', label: 'Ledger', kind: 'class', pos: [475, 256], width: 140 },
    ],
    relationships: [{ from: 'c', to: 'd', kind: 'dependency', label: 'audit', labelAt: [421, 148] }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const suggestion of issue.supportedFixes) {
    const fix = suggestion.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(fix, suggestion);
    const repaired = clone(diagram);
    repaired.types[Number(fix[1])].pos = JSON.parse(fix[2]);
    const result = await validate(repaired);
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
  }
});

test('class: overlap repairs keep an unlabeled inheritance marker clear', async (t) => {
  const validate = fastShowcase(t, 'class');
  const type = (id, x, y) => ({ id, label: 'Type', kind: 'class', pos: [x, y], width: 120 });
  const diagram = {
    layout: { mode: 'grid', origin: [142, 113] },
    types: [
      { id: 'a', label: 'Grid', kind: 'class', row: 0, col: 0, width: 120 },
      type('b', 195, 113), type('source', 10, 133), type('target', 400, 133),
      type('below', 195, 163), type('above', 142, 60),
    ],
    relationships: [{ from: 'source', to: 'target', kind: 'inheritance', route: 'straight' }],
  };
  // This move ends at [390, 147], above the shaft at y=150 but through
  // the hollow triangle whose tip touches the target at [400, 150].
  const coversMarker = 'set /types/1/pos to [270, 113]';
  const overlap = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(!overlap.supportedFixes.includes(coversMarker), JSON.stringify(overlap));
  const control = failedDiagnostic(await validate({ ...diagram, relationships: [] }), 'class/type-overlap');
  assert.ok(control.supportedFixes.includes(coversMarker), JSON.stringify(control));
});

test('class: separating wide unlinked types keeps the automatic canvas readable', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [
      { id: 'a', label: 'Service', kind: 'class', pos: [40, 100], width: 1600 },
      { id: 'b', label: 'Store', kind: 'class', pos: [50, 100], width: 1600 },
    ],
    relationships: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const suggestion of issue.supportedFixes) {
    const fix = suggestion.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(fix, suggestion);
    const repaired = clone(diagram);
    repaired.types[Number(fix[1])].pos = JSON.parse(fix[2]);
    const result = await validate(repaired);
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
  }

  diagram.types[1].pos = [1648, 100];
  failedDiagnostic(await validate(diagram), 'composition/desktop-readability');
});

test('class: overlap repairs keep member change badges readable', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [
      { id: 'a', label: 'Service', kind: 'class', pos: [40, 100], width: 1100 },
      { id: 'b', label: 'Store', kind: 'class', pos: [50, 100], width: 1100 },
    ].map(type => ({
      ...type, change: 'unchanged', attributes: [{ name: 'id', type: 'String', change: 'added' }],
    })),
    relationships: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const suggestion of issue.supportedFixes) {
    const fix = suggestion.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(fix, suggestion);
    const repaired = clone(diagram);
    repaired.types[Number(fix[1])].pos = JSON.parse(fix[2]);
    if (Number(fix[1]) === 1) {
      assert.notDeepEqual(repaired.types[1].pos, [1148, 100]);
    }
    const result = await validate(repaired);
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
  }

  diagram.types[1].pos = [1148, 100];
  failedDiagnostic(await validate(diagram), 'composition/desktop-readability');
});

test('class: overlap repairs target the authored position when the other type is grid-placed', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [
      { id: 'a', kind: 'class', label: 'Absolute', pos: [40, 40] },
      { id: 'z', kind: 'class', label: 'Grid', row: 0, col: 0 },
    ],
    relationships: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.equal(issue.subject.path, '/types/0/pos');
  assert.equal(issue.subject.typeId, 'a');
  assert.equal(issue.evidence.blockedBy, 'z');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const fix of issue.supportedFixes) {
    const pos = fix.match(/^set \/types\/0\/pos to (\[.*\])$/)?.[1];
    assert.ok(pos, fix);
    diagram.types[0].pos = JSON.parse(pos);
    const repaired = await validate(diagram);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('class: overlap repairs account for text on a fixed showcase canvas', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    meta: { viewBox: [2500, 600] },
    types: [
      { id: 'a', kind: 'class', label: 'First', pos: [40, 40] },
      { id: 'b', kind: 'class', label: 'Second', pos: [90, 40] },
    ],
    relationships: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.deepEqual(issue.supportedFixes, []);
  diagram.types[1].pos = [320, 40];
  failedDiagnostic(await validate(diagram), 'composition/desktop-readability');
});

test('class: large routed diagrams report all overlaps without probing exact moves', async (t) => {
  const validate = fastShowcase(t, 'class');
  const types = [];
  const relationships = [];
  for (let index = 0; index < 130; index += 1) {
    const y = 40 + index * 160;
    types.push(
      { id: `a_${index}`, label: 'A', kind: 'class', pos: [80, y], width: 120 },
      { id: `b_${index}`, label: 'B', kind: 'class', pos: [48, y], width: 120 },
      { id: `c_${index}`, label: 'C', kind: 'class', pos: [440, y], width: 120 },
    );
    relationships.push({ from: `a_${index}`, to: `c_${index}`, kind: 'association' });
  }
  const receipt = await validate({ types, relationships });
  failedDiagnostic(receipt, 'class/type-overlap');
  const overlaps = receipt.diagnostics.filter(({ code }) => code === 'class/type-overlap');
  assert.equal(overlaps.length, 130);
  assert.ok(overlaps.every(({ supportedFixes }) => supportedFixes.length === 0));
});

test('class: moving a non-endpoint type keeps a pinned label beside its association', async t => {
  const validate = fastShowcase(t, 'class');
  const type = (id, pos, attributes = []) => ({ id, label: 'T', kind: 'class', pos, width: 120, attributes });
  const labelAt = [481.5, 154];
  const diagram = {
    schema_version: 1, diagram_type: 'class',
    meta: { title: 'Pinned association', viewBox: [940, 600], legend: { mode: 'hidden' }, quality_profile: 'showcase' },
    types: [
      type('source', [40, 220]), type('target', [700, 220]), type('cover', [270, 285]),
      type('obstacle', [300, 175], Array.from({ length: 5 }, (_, i) => ({ name: `attr${i}` }))),
    ],
    relationships: [{ from: 'source', to: 'target', kind: 'association', label: 'uses', labelAt }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const fix of issue.supportedFixes) {
    const edit = fix.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(edit, fix);
    const repaired = clone(diagram);
    repaired.types[Number(edit[1])].pos = JSON.parse(edit[2]);
    const receipt = await validate(repaired);
    assert.ok(receipt.ok, JSON.stringify(receipt.diagnostics));
    const result = await render(repaired);
    assert.equal(result.status, 0, result.stderr);
    const [association] = relationshipPaths(result.svg);
    const points = association['data-composition-points'].split(';').map(point => point.split(',').map(Number));
    const anchor = { x: labelAt[0], y: labelAt[1], width: 0, height: 0 };
    assert.ok(polylineSegments(points).some(segment => segmentRectClearanceWithin(segment, anchor, 20) <= 20), fix);
  }
});

test('class: overlap repairs do not move the association under its pinned label mask', async t => {
  const validate = fastShowcase(t, 'class');
  const type = (id, pos, attributes = []) => ({ id, label: 'T', kind: 'class', pos, width: 120, attributes });
  const diagram = {
    meta: { viewBox: [940, 600], legend: { mode: 'hidden' } },
    types: [
      type('source', [40, 220]), type('target', [700, 220]), type('cover', [270, 285]),
      type('obstacle', [300, 175], Array.from({ length: 5 }, (_, i) => ({ name: `attr${i}` }))),
    ],
    relationships: [{ from: 'source', to: 'target', kind: 'association', label: 'uses', labelAt: [640, 242] }],
  };
  const maskingMove = 'set /types/3/pos to [300, 327]';
  const overlap = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(!overlap.supportedFixes.includes(maskingMove), JSON.stringify(overlap));

  delete diagram.relationships[0].labelAt;
  const automatic = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  assert.ok(automatic.supportedFixes.includes(maskingMove), JSON.stringify(automatic));
});

test('class: overlap repairs keep foreign routes farther from a pinned association label', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-pinned-association-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const input = path.join(directory, 'class.json');
  const validate = async (diagram, ...options) => {
    fs.writeFileSync(input, JSON.stringify(diagram));
    const result = await runCliInProcess(['validate', 'class', input, '--quality', 'showcase', ...options], { cwd: directory });
    assert.ok(result.stdout, result.stderr);
    const receipt = JSON.parse(result.stdout);
    assert.equal(result.status, receipt.ok ? 0 : 1, result.stdout);
    return receipt;
  };
  const type = (id, pos) => ({ id, label: 'T', kind: 'class', pos, width: 120 });
  const diagram = {
    schema_version: 1, diagram_type: 'class',
    meta: { title: 'Pinned association', viewBox: [900, 450], legend: { mode: 'hidden' } },
    types: [
      type('a', [32, 212]), type('b', [700, 212]), type('cover', [190, 121]),
      type('mobile', [195, 100]), type('d', [600, 163]),
    ],
    relationships: [
      { from: 'a', to: 'b', kind: 'association', label: 'owns', labelAt: [450, 197] },
      { from: 'mobile', to: 'd', kind: 'association' },
    ],
  };
  const [x, y] = diagram.relationships[0].labelAt;
  // The horizontal runs span the mask, so clearance can be measured at its centerline.
  const label = { x, y: y - 10, width: 0, height: 14 };
  const gaps = ({ relationships }) => relationships.map(({ points }) =>
    drawnPathRectClearance(prepareCrossingPath(roundedPathSegments(points, 8)), label));
  const baseline = await validate(diagram, '--layout-json');
  const issue = failedDiagnostic(baseline, 'class/type-overlap');
  const [beforeOwn, beforeForeign] = gaps(baseline);
  // A 14px plate can be placed up to 28px from its own route.
  assert.ok(beforeOwn > 20 && beforeOwn <= 28 && beforeForeign > beforeOwn, JSON.stringify(gaps(baseline)));

  const unsafe = clone(diagram);
  unsafe.types[3].pos = [195, 163];
  const unsafeResult = await validate(unsafe, '--json', '--with-layout');
  assert.ok(unsafeResult.ok, JSON.stringify(unsafeResult.diagnostics));
  const [unsafeOwn, unsafeForeign] = gaps(unsafeResult.layout);
  assert.ok(unsafeForeign < unsafeOwn, JSON.stringify(gaps(unsafeResult.layout)));

  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const fix of issue.supportedFixes) {
    const edit = fix.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(edit, fix);
    const repaired = clone(diagram);
    repaired.types[Number(edit[1])].pos = JSON.parse(edit[2]);
    const result = await validate(repaired, '--json', '--with-layout');
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    const [own, foreign] = gaps(result.layout);
    assert.ok(foreign > own, `${fix}: foreign route ${foreign}px away, own route ${own}px away`);
  }
});

test('class: dense routed overlaps report relationship-specific gaps without probing moves', async (t) => {
  const validate = fastShowcase(t, 'class');
  const overlappingCount = 30;
  const types = Array.from({ length: overlappingCount }, (_, index) => ({
    id: `type${index}`, label: 'Type', kind: 'class', pos: [40, 40], width: 120,
  }));
  types.push(
    { id: 'source', label: 'Source', kind: 'class', pos: [40, 250], width: 120 },
    { id: 'target', label: 'Target', kind: 'class', pos: [480, 250], width: 120 },
  );
  const relationships = [
    { from: 'type1', to: 'type0', kind: 'association' },
    ...Array.from({ length: 63 }, () => ({ from: 'source', to: 'target', kind: 'association' })),
  ];
  const receipt = await validate({ types, relationships }, 'standard');
  failedDiagnostic(receipt, 'class/type-overlap');
  const overlaps = receipt.diagnostics.filter(({ code }) => code === 'class/type-overlap');
  assert.equal(overlaps.length, 256);
  const totalOverlaps = overlappingCount * (overlappingCount - 1) / 2;
  const summary = failedDiagnostic(receipt, 'class/type-overlap-summary');
  assert.deepEqual(summary.evidence, { totalOverlaps, omittedOverlapPairs: totalOverlaps - overlaps.length });
  const linked = overlaps.filter(({ evidence }) => evidence.minimumGap === 28);
  assert.deepEqual(linked.map(({ subject, evidence }) => [subject.typeId, evidence.blockedBy]), [['type1', 'type0']]);
  assert.ok(overlaps.every(({ evidence }) => evidence.minimumGap === 8 || evidence.minimumGap === 28));
  assert.ok(overlaps.every(({ supportedFixes }) => supportedFixes.length === 0));
});

test('class: unrouted overlap repairs cap box probes and summarize omitted overlaps', () => {
  const directory = createScratchDirectory(path.join(os.tmpdir(), 'archify-class-box-probes-'));
  const input = path.join(directory, 'input.class.json');
  const cli = path.join(skillRoot, 'bin', 'archify.mjs');
  const validateLayout = (types) => {
    fs.writeFileSync(input, JSON.stringify({
      schema_version: 1, diagram_type: 'class', meta: { title: 'Box probes' }, types,
    }));
    const result = spawnSync(process.execPath,
      [cli, 'validate', 'class', input, '--quality', 'standard', '--layout-json'],
      { cwd: directory, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    return JSON.parse(result.stdout);
  };
  for (const [typeCount, probeLimit] of [[20, 16], [65, 0]]) {
    // All pairs overlap. Count work separately from the fixes it produces.
    const types = Array.from({ length: typeCount }, (_, index) => ({
      id: `type${index}`, label: 'Type', kind: 'class', pos: [40, 40], width: 120,
    }));
    const receipt = validateLayout(types);
    const probeCount = receipt.boxSeparationPairs;
    if (probeLimit) assert.ok(probeCount > 0 && probeCount <= probeLimit, `box probes: ${probeCount}`);
    else assert.equal(probeCount, 0);
    assert.equal(receipt.routedOverlapProbes, 0);
    const overlaps = receipt.diagnostics.filter(({ code }) => code === 'class/type-overlap');
    const totalOverlaps = typeCount * (typeCount - 1) / 2;
    assert.equal(overlaps.length, Math.min(totalOverlaps, 256));
    if (totalOverlaps > overlaps.length) {
      assert.equal(receipt.diagnostics.length, overlaps.length + 1);
      assert.deepEqual(failedDiagnostic(receipt, 'class/type-overlap-summary').evidence,
        { totalOverlaps, omittedOverlapPairs: totalOverlaps - overlaps.length });
    } else {
      assert.equal(receipt.diagnostics.length, overlaps.length);
    }
    assert.ok(overlaps.filter(({ supportedFixes }) => supportedFixes.length).length <= probeLimit);
    const fixes = new Set(overlaps.flatMap(({ supportedFixes }) => supportedFixes));
    const [, , , height] = overlaps[0].evidence.bounds;
    const boxes = types.map(({ pos: [x, y], width }) => ({ x, y, width, height }));
    let representative;
    for (const fix of fixes) {
      const edit = fix.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
      assert.ok(edit, fix);
      const index = Number(edit[1]);
      const pos = JSON.parse(edit[2]);
      assert.ok(boxes[index] && pos.length === 2 && pos.every(value => Number.isFinite(value) && value >= 0), fix);
      const [x, y] = pos;
      const movedBox = { ...boxes[index], x, y };
      assert.ok(boxes.every((box, other) => other === index || !rectsOverlap(movedBox, box, 8)), fix);
      representative ??= { index, pos, fix };
    }
    if (probeLimit) {
      assert.ok(representative, 'expected at least one verified repair');
      const { index, pos, fix } = representative;
      const repaired = types.map((type, i) => i === index ? { ...type, pos } : type);
      const remaining = validateLayout(repaired).diagnostics;
      assert.equal(remaining.length, receipt.diagnostics.length - (typeCount - 1), fix);
      assert.ok(remaining.every(({ code, subject, evidence }) => code === 'class/type-overlap'
        && subject.typeId !== types[index].id && evidence.blockedBy !== types[index].id), fix);
    }
  }
});

test('class: separation keeps a straight relationship orthogonal', async (t) => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [
      { id: 'a', label: 'A', kind: 'class', pos: [80, 80], width: 120 },
      { id: 'b', label: 'B', kind: 'class', pos: [85, 85], width: 120 },
    ],
    relationships: [{ from: 'a', to: 'b', kind: 'association', route: 'straight' }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/type-overlap');
  for (const pos of [[228, 85], [85, 142]]) {
    const candidate = structuredClone(diagram);
    candidate.types[1].pos = pos;
    failedDiagnostic(await validate(candidate), 'artifact/orthogonal-arrows');
  }
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const fix of issue.supportedFixes) {
    const edit = fix.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
    assert.ok(edit, fix);
    const candidate = structuredClone(diagram);
    candidate.types[Number(edit[1])].pos = JSON.parse(edit[2]);
    const repaired = await validate(candidate);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('class: overlap repair runs at most eight scene probes and reports every pair', async (t) => {
  const validate = fastShowcase(t, 'class');
  const type = (id, x, y) => ({ id, label: 'Type', kind: 'class', pos: [x, y], width: 120 });
  const meta = { viewBox: [940, 560] };
  const lastPair = [type('lastA', 400, 400), type('lastB', 400, 400)];
  const routeTypes = [type('source', 345, 40), type('target', 650, 40)];
  const relationships = [
    { from: 'source', to: 'target', kind: 'association', label: 'audit', labelAt: [228, 57] },
  ];
  const isolated = { meta, types: [...lastPair, ...routeTypes], relationships: [...relationships] };
  const issue = failedDiagnostic(await validate(isolated), 'class/type-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));

  // Adjacent rows and the left canvas edge leave only rightward moves.
  // Each row's pinned relationship label blocks both cards' rightward move.
  const types = [...routeTypes];
  for (let index = 0; index < 4; index += 1) {
    const y = 40 + index * 72;
    types.push(
      type(`a${index}`, 40, y),
      type(`b${index}`, 40, y),
    );
    if (index === 0) continue;
    types.push(type(`source${index}`, 345, y), type(`target${index}`, 650, y));
    relationships.push({
      from: `source${index}`, to: `target${index}`, kind: 'association', label: 'audit', labelAt: [228, y + 17],
    });
  }
  types.push(type('spacer', 40, 328), ...lastPair);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-class-probes-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const input = path.join(directory, 'input.class.json');
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 1, diagram_type: 'class', meta: { title: 'Overlap probes', output: 'diagram.html', ...meta },
    types, relationships,
  }));
  const result = await runCliInProcess(['validate', 'class', input, '--quality', 'showcase', '--layout-json'], { cwd: directory });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.ok(Number.isInteger(receipt.routedOverlapProbes) && receipt.routedOverlapProbes > 0
    && receipt.routedOverlapProbes <= 8, JSON.stringify(receipt));
  const pairFor = ({ subject, evidence }) => [subject.typeId, evidence.blockedBy].sort().join(',');
  assert.ok(receipt.diagnostics.every(({ code }) => code === 'class/type-overlap'));
  assert.deepEqual(receipt.diagnostics.map(pairFor).sort(), ['a0,b0', 'a1,b1', 'a2,b2', 'a3,b3', 'lastA,lastB']);
  for (const [diagram, diagnostic] of [[isolated, issue],
    ...receipt.diagnostics.map(entry => [{ meta, types, relationships }, entry])]) {
    for (const fix of diagnostic.supportedFixes) {
      const edit = fix.match(/^set \/types\/(\d+)\/pos to (\[.*\])$/);
      assert.ok(edit, fix);
      const candidate = structuredClone(diagram);
      candidate.types[Number(edit[1])].pos = JSON.parse(edit[2]);
      // Remove the duplicate cards from the other pairs so the repaired
      // diagram can be validated independently of those known overlaps.
      const unrelated = receipt.diagnostics
        .filter(entry => pairFor(entry) !== pairFor(diagnostic))
        .map(({ subject, evidence }) => [subject.typeId, evidence.blockedBy].sort()[1]);
      candidate.types = candidate.types.filter(({ id }) => !unrelated.includes(id));
      const repaired = await validate(candidate);
      assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
    }
  }
});

test('class: each relationship kind draws its own line and marker', async () => {
  const { svg, status, stderr } = await render(large);
  assert.equal(status, 0, stderr);
  const byKind = {};
  for (const path of relationshipPaths(svg)) (byKind[path['data-class-relationship']] ||= []).push(path);
  const one = (kind) => byKind[kind][0];
  assert.match(one('dependency').class, /\bcl-dashed\b/);
  assert.equal(one('dependency')['marker-end'], 'url(#cl-open)');
  assert.doesNotMatch(one('association').class, /\bcl-dashed\b/);
  assert.equal(one('association')['marker-end'], 'url(#cl-open)');
  assert.equal(one('composition')['marker-start'], 'url(#cl-diamond-filled)');
  assert.equal(one('aggregation')['marker-start'], 'url(#cl-diamond-hollow)');
  // Realization is dashed with a triangle; inheritance is solid with a triangle.
  for (const path of byKind.realization) {
    assert.match(path.class, /\bcl-dashed\b/);
    assert.match(path['marker-end'] || path['marker-start'], /cl-triangle/);
  }
  for (const path of byKind.inheritance) {
    assert.doesNotMatch(path.class, /\bcl-dashed\b/);
    assert.match(path['marker-end'] || path['marker-start'], /cl-triangle/);
  }
});

test('class: implementations of one supertype share a hierarchy bus and a single triangle point', async () => {
  const { svg } = await render(small);
  const boxes = typeBoxes(svg);
  const gateway = boxes.get('payment_gateway');
  const realizations = relationshipPaths(svg).filter((path) => path['data-class-relationship'] === 'realization');
  assert.equal(realizations.length, 2);
  const tips = new Set(realizations.map((path) => path['data-composition-points'].split(';').at(-1)));
  assert.deepEqual([...tips], [`${gateway.x + gateway.width / 2},${gateway.y + gateway.height}`]);
  for (const path of realizations) {
    assert.equal(path['data-class-bus'], 'payment_gateway');
    // Drawn from the supertype so the shared dashed trunk keeps one phase.
    assert.match(path.d, new RegExp(`^M ${gateway.x + gateway.width / 2} ${gateway.y + gateway.height} `));
    assert.equal(path['marker-start'], 'url(#cl-triangle-start)');
  }
  assert.match(svg, /<marker id="cl-triangle-start"[^>]*orient="auto-start-reverse"/);
  const junctions = [...svg.matchAll(/<circle\b[^>]*\bdata-connector-junction="branch"[^>]*>/g)].map((match) => attrs(match[0]));
  assert.equal(junctions.length, 1);
  assert.deepEqual(junctions[0]['data-junction-keys'].split(' ').sort(),
    realizations.map((path) => path['data-edge-key']).sort());
  // `col: 1.5` centres the supertype over its two subtypes, so the bus is symmetric.
  const centre = (box) => box.x + box.width / 2;
  assert.ok(Math.abs(centre(gateway) - (centre(boxes.get('card_gateway')) + centre(boxes.get('wallet_gateway'))) / 2) < 0.5);
});

test('class: connectors round long runs at 12px and clamp short terminal segments', async () => {
  const bus = (gap) => ({
    schema_version: 1,
    diagram_type: 'class',
    meta: { title: 'Connector corners' },
    types: [
      { id: 'base', label: 'Base', kind: 'interface', pos: [200, 40], width: 180 },
      { id: 'left', label: 'Left', kind: 'class', pos: [80, 84 + gap], width: 180 },
      { id: 'right', label: 'Right', kind: 'class', pos: [420, 84 + gap], width: 180 },
    ],
    relationships: [
      { from: 'left', to: 'base', kind: 'realization' },
      { from: 'right', to: 'base', kind: 'realization' },
    ],
  });
  const full = await render(bus(84));
  assert.equal(full.status, 0, full.stderr);
  const fullPaths = relationshipPaths(full.svg);
  assert.equal(fullPaths.length, 2);
  for (const path of fullPaths) assert.deepEqual(quadraticRadii(path.d), [12, 12]);

  const clamped = await render(bus(40));
  assert.equal(clamped.status, 0, clamped.stderr);
  for (const path of relationshipPaths(clamped.svg)) {
    assert.deepEqual(quadraticRadii(path.d), [9.6, 9.6]);
  }

  const ordinary = await render({
    schema_version: 1,
    diagram_type: 'class',
    meta: { title: 'Routed corner' },
    types: [
      { id: 'a', label: 'Alpha', kind: 'class', pos: [40, 40], width: 180 },
      { id: 'b', label: 'Beta', kind: 'class', pos: [400, 144], width: 180 },
    ],
    relationships: [
      { from: 'a', to: 'b', kind: 'association', fromSide: 'bottom', toSide: 'top', via: [[130, 120], [490, 120]] },
    ],
  });
  assert.equal(ordinary.status, 0, ordinary.stderr);
  assert.deepEqual(quadraticRadii(relationshipPaths(ordinary.svg)[0].d), [12, 6]);
});

const devinCrossing = {
  schema_version: 1,
  diagram_type: 'class',
  meta: { title: 'Devin class corner crossing' },
  types: [
    { id: 'a', label: 'A', kind: 'class', pos: [40, 83], width: 180 },
    { id: 'b', label: 'B', kind: 'class', pos: [270, 250], width: 180 },
    { id: 'c', label: 'C', kind: 'class', pos: [40, 200], width: 180 },
    { id: 'd', label: 'D', kind: 'class', pos: [230, 170], width: 120 },
  ],
  relationships: [
    { id: 'ab', from: 'a', to: 'b', kind: 'association', fromSide: 'right', toSide: 'top', via: [[360, 100]] },
    { id: 'cd', from: 'c', to: 'd', kind: 'association', fromSide: 'right', toSide: 'top', via: [[225, 217], [225, 101], [359, 101], [359, 112], [290, 112]] },
  ],
};

const mixedElbowCrossing = {
  schema_version: 1,
  diagram_type: 'class',
  meta: { title: 'Devin class elbow crossing', quality_profile: 'showcase' },
  types: [
    { id: 'a', label: 'A', kind: 'class', pos: [40, 83], width: 180 },
    { id: 'b', label: 'B', kind: 'class', pos: [270, 250], width: 180 },
    { id: 'c', label: 'C', kind: 'class', pos: [30, 200], width: 180 },
    { id: 'd', label: 'D', kind: 'class', pos: [230, 170], width: 120 },
  ],
  relationships: [
    { id: 'ab', from: 'a', to: 'b', kind: 'association', fromSide: 'right', toSide: 'top' },
    { id: 'cd', from: 'c', to: 'd', kind: 'association', fromSide: 'right', toSide: 'top', via: [[225, 217], [225, 100.1], [359.9, 100.1], [359.9, 116.1], [290, 116.1]] },
  ],
};

const routePoints = (path) => path['data-composition-points'].split(';').map((pair) => pair.split(',').map(Number));

test('class: rounded authored via corners do not introduce a crossing and safe via routes keep 12px corners', async () => {
  for (const quality of ['standard', 'showcase']) {
    const result = await render(devinCrossing, quality);
    assert.equal(result.status, 0, `${quality}\n${result.stderr}`);
    const paths = relationshipPaths(result.svg);
    const byId = new Map(paths.map((path) => [path['data-edge-id'], path]));
    assert.ok(byId.get('ab') && byId.get('cd'));
    const curves = (path) => prepareCrossingPath(pathCurveSegments(path.d));
    assert.deepEqual(visibleCrossings(curves(byId.get('ab')), curves(byId.get('cd')), 1), [],
      `${quality}: authored via corners must not cross on the drawn curves`);
    assert.deepEqual(routePoints(byId.get('ab')).slice(1, -1), devinCrossing.relationships[0].via);
    assert.deepEqual(routePoints(byId.get('cd')).slice(1, -1), devinCrossing.relationships[1].via);
  }
  const safe = {
    schema_version: 1,
    diagram_type: 'class',
    meta: { title: 'Safe authored via' },
    types: [
      { id: 'a', label: 'Alpha', kind: 'class', pos: [40, 40], width: 180 },
      { id: 'b', label: 'Beta', kind: 'class', pos: [400, 200], width: 180 },
    ],
    relationships: [
      { from: 'a', to: 'b', kind: 'association', fromSide: 'bottom', toSide: 'top', via: [[130, 120], [490, 120]] },
    ],
  };
  const safeResult = await render(safe);
  assert.equal(safeResult.status, 0, safeResult.stderr);
  assert.deepEqual(quadraticRadii(relationshipPaths(safeResult.svg)[0].d), [12, 12]);
});

test('class: curves that already cross at the base corner geometry are neither rejected nor downgraded', async () => {
  const types = structuredClone(devinCrossing.types);
  types.find(({ id }) => id === 'b').pos[0] = 266;
  const document = {
    schema_version: 1,
    diagram_type: 'class',
    meta: { title: 'Pre-existing curved crossing' },
    types,
    relationships: [
      { id: 'ab', from: 'a', to: 'b', kind: 'association', fromSide: 'right', toSide: 'top', via: [[356, 100]] },
      { id: 'cd', from: 'c', to: 'd', kind: 'association', fromSide: 'right', toSide: 'top', via: [[225, 217], [225, 101], [355, 101], [355, 106], [290, 106]] },
    ],
  };
  const result = await render(document, 'showcase');
  assert.equal(result.status, 0, result.stderr);
  const byId = new Map(relationshipPaths(result.svg).map((path) => [path['data-edge-id'], path]));
  const baseCurves = (path) => prepareCrossingPath(roundedPathSegments(routePoints(path), 8, 0.5));
  assert.ok(visibleCrossings(baseCurves(byId.get('ab')), baseCurves(byId.get('cd')), 1).length > 0,
    'fixture must already cross with radius 8 and clamp 0.5');
  assert.equal(quadraticRadii(byId.get('ab').d)[0], 12);
});

test('class: showcase accepts a mixed authored-via and automatic-elbow pair without moving routes', async () => {
  const result = await render(mixedElbowCrossing, 'showcase');
  assert.equal(result.status, 0, result.stderr);
  const byId = new Map(relationshipPaths(result.svg).map((path) => [path['data-edge-id'], path]));
  assert.ok(byId.get('ab') && byId.get('cd'));
  const curves = (path) => prepareCrossingPath(pathCurveSegments(path.d));
  assert.deepEqual(visibleCrossings(curves(byId.get('ab')), curves(byId.get('cd')), 1), [],
    'showcase must not render a new curve intersection');
  assert.deepEqual(routePoints(byId.get('ab')), [[220, 100], [360, 100], [360, 250]]);
  assert.deepEqual(routePoints(byId.get('cd')), [[210, 217], [225, 217], [225, 100.1], [359.9, 100.1], [359.9, 116.1], [290, 116.1], [290, 170]]);

  const safe = {
    schema_version: 1,
    diagram_type: 'class',
    meta: { title: 'Safe automatic elbow' },
    types: structuredClone(mixedElbowCrossing.types),
    relationships: [mixedElbowCrossing.relationships[0]],
  };
  const safeResult = await render(safe);
  assert.equal(safeResult.status, 0, safeResult.stderr);
  assert.deepEqual(quadraticRadii(relationshipPaths(safeResult.svg)[0].d), [12]);
});

test('class: a hierarchy bus paints and moves along the same rounded corners', async () => {
  const bus = (gap) => ({
    schema_version: 1,
    diagram_type: 'class',
    meta: { title: 'Connector corners' },
    types: [
      { id: 'base', label: 'Base', kind: 'interface', pos: [200, 40], width: 180 },
      { id: 'left', label: 'Left', kind: 'class', pos: [80, 84 + gap], width: 180 },
      { id: 'right', label: 'Right', kind: 'class', pos: [420, 84 + gap], width: 180 },
    ],
    relationships: [
      { from: 'left', to: 'base', kind: 'realization' },
      { from: 'right', to: 'base', kind: 'realization' },
    ],
  });
  const cornerMap = (d) => new Map(pathCorners(d).map(({ at, radius }) => [at.join(','), radius]));
  for (const [gap, expected] of [[84, 12], [40, 9.6]]) {
    const result = await render(bus(gap));
    assert.equal(result.status, 0, result.stderr);
    const paths = relationshipPaths(result.svg);
    assert.equal(paths.length, 2);
    for (const path of paths) {
      const vertices = routePoints(path).slice(1, -1).map((point) => point.join(','));
      assert.equal(path['data-class-bus'], 'base');
      const painted = cornerMap(path.d);
      const motion = cornerMap(path['data-motion-path']);
      assert.deepEqual([...painted.entries()].sort(), [...motion.entries()].sort(), `gap ${gap}`);
      assert.deepEqual([...painted.keys()].sort(), [...vertices].sort(), `gap ${gap}`);
      assert.deepEqual([...painted.values()], vertices.map(() => expected), `gap ${gap}`);
    }
  }
});

test('class: a nearby association keeps one junction at a shared hierarchy fork', async () => {
  const document = {
    schema_version: 1,
    diagram_type: 'class',
    meta: { title: 'Bus fork with nearby association' },
    types: [
      { id: 'base', label: 'Base', kind: 'interface', pos: [230, 40], width: 180 },
      { id: 'middle', label: 'Middle', kind: 'class', pos: [230, 196], width: 180 },
      { id: 'near', label: 'Near', kind: 'class', pos: [520, 196], width: 180 },
      { id: 'far', label: 'Far', kind: 'class', pos: [760, 196], width: 180 },
    ],
    relationships: [
      { id: 'middle_base', from: 'middle', to: 'base', kind: 'realization' },
      { id: 'near_base', from: 'near', to: 'base', kind: 'realization' },
      { id: 'far_base', from: 'far', to: 'base', kind: 'realization' },
      {
        id: 'middle_near', from: 'middle', to: 'near', kind: 'association',
        fromSide: 'bottom', toSide: 'bottom',
        via: [[320, 270], [480, 270], [480, 141], [609, 141], [609, 152], [450, 152], [450, 280], [610, 280]],
      },
    ],
  };
  const result = await render(document);
  assert.equal(result.status, 0, result.stderr);
  const paths = new Map(relationshipPaths(result.svg).map((path) => [path['data-edge-id'], path]));
  const busPaths = [...paths.values()].filter((path) => path['data-class-bus'] === 'base');
  assert.equal(busPaths.length, 3);
  assert.ok(paths.get('middle_near'));
  assert.deepEqual(quadraticRadii(paths.get('near_base').d), quadraticRadii(paths.get('far_base').d));
  const nearPoints = routePoints(paths.get('near_base'));
  assert.deepEqual(nearPoints, [[610, 196], [610, 140], [320, 140], [320, 84]]);
  const forkVertex = nearPoints.at(-2).join(' ');
  const sharedForkDots = (svg) => [...svg.matchAll(/<circle\b[^>]*\bdata-connector-junction="branch"[^>]*>/g)]
    .map((match) => attrs(match[0]))
    .filter((dot) => dot['data-junction-vertex'] === forkVertex);
  const sharedFork = sharedForkDots(result.svg);
  assert.equal(sharedFork.length, 1);
  assert.deepEqual(sharedFork[0]['data-junction-keys'].split(' ').sort(),
    busPaths.map((path) => path['data-edge-key']).sort());

  const control = structuredClone(document);
  control.relationships = control.relationships.slice(0, 3);
  const controlResult = await render(control);
  assert.equal(controlResult.status, 0, controlResult.stderr);
  assert.equal(sharedForkDots(controlResult.svg).length, 1);
});

test('class: a Showcase crossing lowers every corner of the hierarchy bus together', async () => {
  const document = {
    schema_version: 1,
    diagram_type: 'class',
    meta: { title: 'Bus corner crossing', quality_profile: 'showcase' },
    types: [
      { id: 'base', label: 'Base', kind: 'interface', pos: [230, 40], width: 180 },
      { id: 'middle', label: 'Middle', kind: 'class', pos: [230, 196], width: 180 },
      { id: 'near', label: 'Near', kind: 'class', pos: [520, 196], width: 180 },
      { id: 'far', label: 'Far', kind: 'class', pos: [760, 196], width: 180 },
      { id: 'a', label: 'A', kind: 'class', pos: [355, 280], width: 120 },
      { id: 'b', label: 'B', kind: 'class', pos: [415, 390], width: 180 },
    ],
    relationships: [
      { id: 'middle_base', from: 'middle', to: 'base', kind: 'realization' },
      { id: 'near_base', from: 'near', to: 'base', kind: 'realization' },
      { id: 'far_base', from: 'far', to: 'base', kind: 'realization' },
      {
        id: 'ab', from: 'a', to: 'b', kind: 'association', fromSide: 'top', toSide: 'top',
        via: [[415, 141], [609, 140], [505, 175]],
      },
    ],
  };
  const result = await render(document, 'showcase');
  assert.equal(result.status, 0, result.stderr);
  const paths = new Map(relationshipPaths(result.svg).map((path) => [path['data-edge-id'], path]));
  const busPaths = [...paths.values()].filter((path) => path['data-class-bus'] === 'base');
  assert.equal(busPaths.length, 3);
  const nearRadii = quadraticRadii(paths.get('near_base').d);
  assert.deepEqual(nearRadii, quadraticRadii(paths.get('far_base').d),
    'all bent members of the bus step down together');
  assert.ok(nearRadii.length > 0 && nearRadii.every((radius) => radius < 12), JSON.stringify(nearRadii));

  const nearPoints = routePoints(paths.get('near_base'));
  const forkVertex = nearPoints.at(-2).join(' ');
  const sharedFork = [...result.svg.matchAll(/<circle\b[^>]*\bdata-connector-junction="branch"[^>]*>/g)]
    .map((match) => attrs(match[0]))
    .filter((dot) => dot['data-junction-vertex'] === forkVertex);
  assert.equal(sharedFork.length, 1);
  assert.deepEqual(sharedFork[0]['data-junction-keys'].split(' ').sort(),
    busPaths.map((path) => path['data-edge-key']).sort());
});

test('class: relationship labels use the shared pill plate and keep their measured box', async () => {
  const { status, stderr, svg } = await render(small);
  assert.equal(status, 0, stderr);
  const labels = [...svg.matchAll(/<g data-detail="context"[^>]*data-class-relationship="[^"]+"[^>]*>\s*<rect ([^>]*)\/>\s*<text ([^>]*)>([\s\S]*?)<\/text>/g)];
  assert.equal(labels.length, small.relationships.filter((relationship) => relationship.label).length);
  for (const [, rectTag, textTag, content] of labels) {
    const rect = attrs(rectTag);
    const text = attrs(textTag);
    const label = content.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    assert.equal(rect.class, 'c-mask c-pill c-pill-default');
    assert.equal(rect.height, '14');
    assert.equal(Number(rect.rx), 7);
    const expectedWidth = Math.max(30, textUnits(label) * Number(text['font-size']) * 0.62 + 10);
    assert.ok(Math.abs(Number(rect.width) - expectedWidth) < 1e-6, `${label}: ${rect.width} vs ${expectedWidth}`);
  }
  assert.doesNotMatch(svg, /cl-label-box/);
});

test('class: half columns remain placeable without occupied integer neighbours', async () => {
  const grid = { origin: [100, 40], gapX: 128, gapY: 84, entityW: 180 };
  for (const col of [0.5, 1.5, 3.5]) {
    const entity = { row: 0, col, width: 180, height: 60 };
    const bands = bandedLayout([entity], grid);
    assert.deepEqual(resolveEntityPos(entity, grid, bands), [Math.max(100, 100 + 128 * col - 90), 40]);
  }
  const diagram = clone(small);
  diagram.types = [{ id: 'person', label: 'Person', kind: 'interface', row: 0, col: 0.5, width: 300 }];
  diagram.relationships = [];
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.svg, /NaN|Infinity/);
  const box = typeBoxes(result.svg).get('person');
  assert.ok(box.x >= 0, 'half-column box must stay inside the canvas');
  const receipt = checkRenderOutputHtml(result.html);
  assert.equal(receipt.ok, true, JSON.stringify(receipt.checks.filter(({ ok }) => !ok)));
});

test('class: shared grid preserves integer-column positions for ERD callers', () => {
  const grid = { origin: [32, 40], gapX: 56, gapY: 44, entityW: 240 };
  const entities = [{ row: 0, col: 0, width: 240, height: 60 }, { row: 0, col: 2, width: 120, height: 60 }];
  const bands = bandedLayout(entities, grid);
  assert.deepEqual(entities.map((entity) => resolveEntityPos(entity, grid, bands)), [[32, 40], [384, 40]]);
});

test('class: wrapped annotations keep identifiers together at member and parameter boundaries', async () => {
  const { svg, status, stderr } = await render({
    ...small,
    types: [{
      id: 'orders', kind: 'class', label: 'Orders', row: 0, col: 0, width: 200,
      attributes: [{ name: 'pending_invoice', type: 'InvoiceRecord', visibility: 'private' }],
      methods: [{ name: 'update', parameters: 'items: List[InventoryItem]', returns: 'void' }],
    }],
    relationships: [],
  });
  assert.equal(status, 0, stderr);
  const lines = [...svg.matchAll(/<text [^>]*data-class-member="[^"]+"[^>]*>(.*?)<\/text>/g)]
    .map(match => match[1].replace(/<[^>]+>/g, ''));
  assert.deepEqual(lines.slice(0, 2), ['pending_invoice:', 'InvoiceRecord']);
  assert.ok(lines.some(line => line.includes('InventoryItem')), JSON.stringify(lines));
  assert.equal(lines.slice(2).join('').replace(/\s/g, ''), 'update(items:List[InventoryItem]):void');
});

test('class: long members wrap inside the box instead of being truncated', async () => {
  const { svg, status, stderr } = await render(large);
  assert.equal(status, 0, stderr);
  const boxes = typeBoxes(svg);
  const processor = boxes.get('payment_processor');
  const block = svg.slice(svg.indexOf('data-node-id="payment_processor"'), svg.indexOf('data-node-id="order"'));
  // Annotations are tspans inside the line; the line's text is what is read.
  const lines = [...block.matchAll(/<text data-detail="context" data-class-member="methods"[^>]* x="([\d.]+)"[^>]*>(.*?)<\/text>/g)]
    .map((line) => Object.assign([...line], { 2: line[2].replace(/<[^>]+>/g, '') }));
  assert.ok(lines.some((line) => /data-class-continuation/.test(line[0])), 'expected a wrapped continuation line');
  const joined = lines.map((line) => line[2]).join('').replace(/&gt;/g, '>').replace(/&lt;/g, '<');
  for (const method of large.types.find((type) => type.id === 'payment_processor').methods) {
    assert.ok(joined.replace(/\s+/g, '').includes(`${method.name}(${method.parameters}):${method.returns}`.replace(/\s+/g, '')), method.name);
  }
  for (const line of lines) {
    const right = Number(line[1]) + textUnits(line[2]) * 11 * 0.6;
    assert.ok(right <= processor.x + processor.width - 11, `"${line[2]}" overruns its box`);
  }
});

async function failure(mutate) {
  const diagram = clone(small);
  mutate(diagram);
  const result = await render(diagram);
  assert.notEqual(result.status, 0, 'renderer accepted an invalid diagram');
  return result.stderr;
}

test('class: realization must run from a non-interface to an interface', async () => {
  const stderr = await failure((d) => { d.relationships.find((r) => r.id === 'card_implements').to = 'order'; });
  assert.match(stderr, /class\/realization-target/);
});

test('class: inheritance across the interface boundary is rejected', async () => {
  const stderr = await failure((d) => { d.relationships.find((r) => r.id === 'card_implements').kind = 'inheritance'; });
  assert.match(stderr, /class\/inheritance-kind/);
});

test('class: an inheritance cycle is rejected', async () => {
  const stderr = await failure((d) => {
    d.relationships.push(
      { from: 'card_gateway', to: 'wallet_gateway', kind: 'inheritance' },
      { from: 'wallet_gateway', to: 'card_gateway', kind: 'inheritance', fromSide: 'top', toSide: 'top' },
    );
  });
  assert.match(stderr, /class\/inheritance-cycle/);
});

test('class: interfaces accept instance property contracts and static constants', async () => {
  const diagram = clone(small);
  diagram.types.find((type) => type.id === 'payment_gateway').attributes = [
    { name: 'name', type: 'string' },
    { name: 'VERSION', type: 'string', static: true },
  ];
  const { status, stderr, svg } = await render(diagram);
  assert.equal(status, 0, stderr);
  const texts = [...svg.matchAll(/<text\b[^>]*>[\s\S]*?<\/text>/g)].map(match => match[0]);
  for (const name of ['name', 'VERSION']) {
    const index = texts.findIndex(tag => tag.includes('data-class-member="attributes"') && tag.replace(/<[^>]+>/g, '') === name);
    assert.ok(index >= 0, `${name} retains its property name`);
    const annotation = texts[index + 1];
    assert.match(annotation, /class="[^"]*cl-type-ref[^"]*"/);
    assert.equal(annotation.replace(/<[^>]+>/g, ''), 'string');
    assert.equal(attrs(annotation).y, attrs(texts[index]).y, 'the type stays on the same property row');
  }
});

test('class: duplicate interface properties remain invalid', async () => {
  const stderr = await failure((diagram) => {
    diagram.types.find((type) => type.id === 'payment_gateway').attributes = [
      { name: 'name', type: 'string' },
      { name: 'name', type: 'string' },
    ];
  });
  assert.match(stderr, /declares attribute "name" twice/);
});

test('class: an authored width too narrow for the title is reported, not clipped', async () => {
  const stderr = await failure((d) => { d.types.find((t) => t.id === 'payment_gateway').width = 120; });
  assert.match(stderr, /class\/title-text-capacity/);
});

test('class: unknown endpoints and self-relationships are rejected', async () => {
  assert.match(await failure((d) => { d.relationships[0].to = 'missing'; }), /unknown type "missing"/);
  assert.match(await failure((d) => { d.relationships[0].to = d.relationships[0].from; }), /to itself/);
});

test('class: quoted parameter literals preserve commas and spacing verbatim', async () => {
  const decode = (text) => text
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
  const diagram = {
    schema_version: 1,
    diagram_type: 'class',
    meta: { title: 'Literal type fidelity' },
    types: [
      {
        id: 'parser',
        label: 'Parser',
        kind: 'class',
        width: 420,
        methods: [
          { name: 'doubleQuoted', parameters: 'value: Literal["a,b"]', returns: 'Result' },
          { name: 'singleQuoted', parameters: "value: Literal['a,b']", returns: 'Result' },
          { name: 'escapedQuote', parameters: 'value: Literal["a\\",b"]', returns: 'Result' },
          { name: 'mixed', parameters: 'first: Literal["a,b"], second: int', returns: 'Result' },
          { name: 'tightComma', parameters: 'first: int,second: str', returns: 'Result' },
          { name: 'lifetime', parameters: "x: &'a str, y: int", returns: 'Result' },
          { name: 'twoLifetimes', parameters: "x: &'a str, y: &'b str", returns: 'Result' },
        ],
        row: 0,
        col: 0,
      },
      {
        id: 'narrow',
        label: 'NarrowParser',
        kind: 'class',
        width: 260,
        methods: [
          { name: 'parse', parameters: 'first: Literal["a, b"], second: int', returns: 'Result' },
        ],
        row: 0,
        col: 1,
      },
    ],
  };

  const result = await render(diagram);
  assert.equal(result.status, 0, result.stderr);
  const memberTags = [...result.svg.matchAll(/<text\b[^>]*data-class-member="methods"[^>]*>([\s\S]*?)<\/text>/g)]
    .map((match) => match[1]);
  const memberLines = memberTags.map((raw) => decode(raw.replace(/<[^>]+>/g, '')));

  // Single-line rendering via memberColumns() preserves exact quoted delimiters
  // and keeps the full Literal type annotation inside cl-type-ref.
  assert.ok(memberLines.includes('doubleQuoted(value: Literal["a,b"])'), memberLines.join('\n'));
  assert.ok(memberTags.some((raw) => raw.includes('<tspan class="t-muted cl-type-ref"> Literal[&quot;a,b&quot;]</tspan>')), memberTags.join('\n'));
  assert.ok(memberLines.includes("singleQuoted(value: Literal['a,b'])"), memberLines.join('\n'));
  assert.ok(memberLines.includes('escapedQuote(value: Literal["a\\",b"])'), memberLines.join('\n'));
  assert.ok(memberLines.includes('mixed(first: Literal["a,b"], second: int)'), memberLines.join('\n'));
  assert.ok(memberLines.includes('tightComma(first: int,second: str)'), memberLines.join('\n'));
  assert.ok(memberLines.includes("lifetime(x: &'a str, y: int)"), memberLines.join('\n'));
  assert.ok(memberLines.includes("twoLifetimes(x: &'a str, y: &'b str)"), memberLines.join('\n'));
  assert.ok(
    memberTags.some((raw) => raw.includes('lifetime') && raw.includes('<tspan class="cl-param">y</tspan>')),
    memberTags.join('\n'),
  );
  assert.ok(
    memberTags.some((raw) => raw.includes('twoLifetimes') && raw.includes('<tspan class="cl-param">y</tspan>')),
    memberTags.join('\n'),
  );

  // Multi-line wrapping via wrapMember() splits between parameters, not inside quotes,
  // and memberSpans() keeps the entire quoted literal inside cl-type-ref.
  assert.ok(memberLines.some((line) => line.trim() === 'first: Literal["a, b"],'), memberLines.join('\n'));
  assert.ok(
    memberTags.some((raw) => raw.includes('<tspan class="t-muted cl-type-ref">Literal[&quot;a, b&quot;]</tspan><tspan class="t-muted cl-punct">,</tspan>')),
    memberTags.join('\n'),
  );
  assert.ok(memberLines.some((line) => line.trim() === 'second: int'), memberLines.join('\n'));
});
