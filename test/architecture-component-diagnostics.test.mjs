import { runCliInProcess, runRendererInProcess } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { routeStrokeWidth } from '../archify/renderers/architecture/routing.mjs';
import { rectsOverlap, roundedPathSegments } from '../archify/renderers/shared/geometry.mjs';
import { drawnPathRectClearance, prepareCrossingPath } from '../archify/renderers/shared/route-crossings.mjs';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';
import { failedDiagnostic, showcase } from './helpers/showcase-validation.mjs';
import { applyVerifiedRepair } from './helpers/scene-repairs.mjs';
import { inlineDiagramDiagnostic } from '../archify/explainer/diagrams.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';

const root = fileURLToPath(new URL('../archify/', import.meta.url));
const renderer = path.join(root, 'renderers/architecture/render-architecture.mjs');

function showcaseArchitecture(t) {
  return showcase(t, 'architecture', async (_type, input, cwd, quality) => {
    const output = path.join(cwd, 'rendered.html');
    const result = await runRendererInProcess([renderer, input, output], {
      cwd,
      env: {
        ...process.env, ARCHIFY_QUALITY_PROFILE: quality, ARCHIFY_DIAGNOSTIC_FORMAT: 'json', NODE_NO_WARNINGS: '1',
      },
    });
    assert.ifError(result.error);
    if (result.status === 0) {
      const { ok, composition } = checkRenderOutputHtml(fs.readFileSync(output, 'utf8'), { file: output });
      if (ok) return { ok, composition };
      // Keep the CLI's classification and supported fixes for checker failures.
      return validate(input, cwd, '--quality', quality);
    }
    assert.equal(result.status, 1, result.stderr);
    const { ok, diagnostics } = JSON.parse(result.stderr);
    assert.equal(ok, false);
    assert.ok(diagnostics.length, result.stderr);
    return { ok, diagnostics };
  });
}

function positionSuggestions(diagnostic) {
  const suggestions = diagnostic?.supportedFixes.filter(fix => fix.startsWith('move component '));
  assert.ok(suggestions?.length, JSON.stringify(diagnostic));
  return suggestions;
}

test('Architecture matches connection and boundary member typos before ranking, then verifies the complete scene', async t => {
  const validate = showcaseArchitecture(t);
  const good = JSON.parse(fs.readFileSync(new URL('../archify/examples/web-app.architecture.json', import.meta.url), 'utf8'));
  assert.equal((await validate(good)).ok, true);
  for (const [field, typo, id] of [['from', 'usersx', 'users'], ['to', 'cdnx', 'cdn']]) {
    const draft = structuredClone(good);
    draft.connections[0][field] = typo;
    const receipt = await validate(draft);
    const issue = failedDiagnostic(receipt, 'architecture/unknown-endpoint');
    assert.deepEqual(receipt.diagnostics.map(({ code }) => code), ['architecture/unknown-endpoint']);
    const path = `/connections/0/${field}`;
    assert.equal(issue.subject.path, path);
    assert.deepEqual(issue.evidence.candidates, [id]);
    assert.equal(issue.evidence.verifiedNodeId, id);
    assert.equal(issue.supportedFixes.length, 1);
    assert.match(issue.supportedFixes[0], new RegExp(`^if .*, set ${path} to verified node id "${id}"$`));
    assert.equal(inlineDiagramDiagnostic(issue, '/blocks/0', draft).supportedFixes[0],
      issue.supportedFixes[0].replace(path, `/blocks/0/spec${path}`));

    draft.components[1].pos = draft.components[0].pos;
    const broken = await validate(draft);
    failedDiagnostic(broken, 'layout/component-overlap');
    const blocked = failedDiagnostic(broken, 'architecture/unknown-endpoint');
    assert.deepEqual(blocked.evidence.candidates, [id]);
    assert.equal(blocked.evidence.verifiedNodeId, undefined);
    assert.doesNotMatch(blocked.supportedFixes.join(' '), /verified node id/);
  }

  const shaftDraft = structuredClone(good);
  shaftDraft.connections[3].to = 's3x';
  assert.equal(failedDiagnostic(await validate(shaftDraft), 'architecture/unknown-endpoint').evidence.verifiedNodeId, 's3');

  const draft = structuredClone(good);
  draft.boundaries[1].wraps[1] = 'aip';
  const code = 'architecture/unknown-boundary-member';
  const issue = failedDiagnostic(await validate(draft), code);
  const path = '/boundaries/1/wraps/1';
  assert.deepEqual(issue.subject, { diagramType: 'architecture', boundary: 'sg-api :443/:8000', path });
  assert.deepEqual(issue.evidence.candidates, ['api']);
  assert.equal(issue.evidence.verifiedComponentId, 'api');
  assert.equal(issue.supportedFixes.length, 1);
  assert.match(issue.supportedFixes[0], new RegExp(`^if .*, set ${path} to "api"$`));
  assert.equal(inlineDiagramDiagnostic(issue, '/blocks/0', draft).supportedFixes[0],
    issue.supportedFixes[0].replace(path, `/blocks/0/spec${path}`));

  const withoutConnections = structuredClone(draft);
  delete withoutConnections.connections;
  assert.equal(failedDiagnostic(await validate(withoutConnections), code).evidence.verifiedComponentId, 'api');

  draft.components[1].pos = draft.components[0].pos;
  const blocked = failedDiagnostic(await validate(draft), code);
  assert.deepEqual(blocked.evidence.candidates, ['api']);
  assert.equal(blocked.evidence.verifiedComponentId, undefined);
  assert.doesNotMatch(blocked.supportedFixes.join(' '), /set \//);

  draft.boundaries[1].wraps[1] = 'lbx';
  assert.deepEqual(failedDiagnostic(await validate(draft), code).evidence.candidates, []);
});

test('Architecture withholds endpoint repairs that leave an authored label detached or masking an arrowhead', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [640, 420] },
    components: [
      { id: 'client', type: 'frontend', label: 'Client', pos: [40, 64] },
      { id: 'orders', type: 'backend', label: 'Orders', pos: [420, 64] },
    ],
    connections: [{ from: 'client', to: 'orders', label: 'fetch', labelAt: [295, 332] }],
  };
  assert.equal((await validate(diagram, 'standard')).ok, true);
  for (const labelAt of [[295, 332], [398, 94]]) {
    diagram.connections[0].labelAt = labelAt;
    diagram.connections[0].to = 'ordres';
    const issue = failedDiagnostic(await validate(diagram, 'standard'), 'architecture/unknown-endpoint');
    assert.deepEqual(issue.evidence.candidates, ['orders']);
    assert.equal(issue.evidence.verifiedNodeId, undefined);
    assert.doesNotMatch(issue.supportedFixes.join(' '), /set \/connections/);
    diagram.connections[0].to = 'orders';
  }
});

// Component-level failures are the highest-traffic hand-placement mistakes.
// Their messages already carried the repair; these tests pin the structured
// fields the authoring contract tells agents to consume, and prove the offered
// repairs clear the diagnostics they belong to.
function setup(t, components, viewBox = [640, 360]) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-component-diagnostics-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const input = path.join(cwd, 'source.json');
  const diagram = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Component diagnostics', output: 'diagram.html', quality_profile: 'standard', viewBox },
    components,
    connections: [],
  };
  fs.writeFileSync(input, JSON.stringify(diagram, null, 2));
  return { cwd, input, diagram };
}

async function validate(input, cwd, ...options) {
  const result = await runCliInProcess(['validate', 'architecture', input, '--json', ...options], { cwd });
  const receipt = JSON.parse(result.stdout);
  const warnings = receipt.ok ? receipt.diagnostics ?? [] : [];
  assert.ok(warnings.every(d => d.severity === 'warning'));
  assert.equal(result.stderr, warnings.map(d => `archify: ${d.message}\n`).join(''));
  return receipt;
}

function rewrite(input, diagram) {
  fs.writeFileSync(input, JSON.stringify(diagram, null, 2));
}

test('Architecture verifies one authored size for all overflowing text rows', async t => {
  const validate = showcaseArchitecture(t);
  const component = {
    id: 'approval', type: 'backend', label: 'Customer approval service', pos: [70, 70], size: [80, 76],
    sublabel: 'S'.repeat(47), tag: 'T'.repeat(67),
  };
  const diagram = { components: [component], connections: [] };
  const receipt = await validate(diagram);
  const primary = failedDiagnostic(receipt, 'architecture/component-label-overflow');
  const repair = primary.evidence.verifiedRepair;
  assert.equal(repair?.kind, 'optional-component-size', JSON.stringify(receipt.diagnostics));
  assert.equal(repair.scope, 'complete-architecture-compile');
  assert.equal(repair.changes.length, 1);
  assert.equal(repair.changes[0].op, 'replace');
  assert.equal(repair.changes[0].path, '/components/0/size');
  assert.ok(repair.changes[0].value[0] > 157);
  assert.equal(repair.changes[0].value[1], 76);
  for (const field of ['sublabel', 'tag']) {
    const diagnostic = failedDiagnostic(receipt, `architecture/component-${field}-overflow`);
    assert.ok(diagnostic.supportedFixes.some(fix => fix.startsWith('shorten ')));
    assert.equal(diagnostic.evidence.verifiedRepair, undefined);
    assert.equal(diagnostic.evidence.verifiedRepairAt, '/components/0/label');
  }
  component.size = [157, 76];
  failedDiagnostic(await validate(diagram), 'architecture/component-sublabel-overflow');
  component.size = repair.changes[0].value;
  assert.equal((await validate(diagram)).ok, true);

  const neighbor = { id: 'fixed', type: 'backend', label: 'Fixed', pos: [230, 70], size: [100, 64] };
  diagram.components.push(neighbor);
  failedDiagnostic(await validate(diagram), 'layout/component-overlap');
  component.size = [80, 76];
  const blocked = failedDiagnostic(await validate(diagram), 'architecture/component-label-overflow');
  assert.equal(blocked.evidence.verifiedRepair, undefined);

  diagram.components = [
    component,
    { id: 'member', type: 'backend', label: 'Member', pos: [110, 70], size: [120, 64] },
  ];
  component.pos = [20, 70];
  diagram.boundaries = [{ kind: 'region', label: 'Inner', wraps: ['member'], pad: 40 }];
  const straddling = await validate(diagram);
  failedDiagnostic(straddling, 'architecture/component-label-overflow');
  assert.ok(straddling.diagnostics.every(({ code }) => code !== 'internal/unclassified'));
});

test('Architecture also grows height when the widened card cannot fit its rows', async t => {
  const validate = showcaseArchitecture(t);
  const component = {
    id: 'approval', type: 'backend', label: 'Customer approval service', pos: [70, 70], size: [80, 16],
    sublabel: 'S'.repeat(47), tag: 'T'.repeat(67),
  };
  const diagram = { components: [component], connections: [] };
  const receipt = await validate(diagram);
  failedDiagnostic(receipt, 'architecture/component-text-height');
  const primary = failedDiagnostic(receipt, 'architecture/component-label-overflow');
  assert.equal(primary.evidence.verifiedRepair?.kind, 'optional-component-size', JSON.stringify(receipt.diagnostics));
  const [change] = primary.evidence.verifiedRepair.changes;
  assert.equal(change.path, '/components/0/size');
  assert.ok(change.value[0] > component.size[0]);
  assert.ok(change.value[1] > component.size[1]);
  component.size = change.value;
  assert.equal((await validate(diagram)).ok, true);
});

test('Architecture verifies an authored size for each isolated overflowing row', async t => {
  const validate = showcaseArchitecture(t);
  for (const [field, text] of [
    ['label', 'Customer approval service'], ['sublabel', 'S'.repeat(47)], ['tag', 'T'.repeat(67)],
  ]) {
    const component = { id: 'approval', type: 'backend', label: 'Approval', pos: [70, 70], size: [80, 76], [field]: text };
    const diagram = { components: [component], connections: [] };
    const receipt = await validate(diagram);
    assert.equal(receipt.diagnostics.filter(({ severity }) => severity === 'error').length, 1);
    const issue = failedDiagnostic(receipt, `architecture/component-${field}-overflow`);
    assert.equal(issue.subject.path, `/components/0/${field}`);
    const [change] = issue.evidence.verifiedRepair.changes;
    assert.ok(change.value[0] > component.size[0]);
    assert.equal(change.value[1], component.size[1]);
    const repaired = applyVerifiedRepair(diagram, issue, 'architecture', 'optional-component-size', [
      { op: 'replace', path: '/components/0/size', value: change.value },
    ]);
    assert.equal(repaired.components[0][field], text);
    assert.equal((await validate(repaired)).ok, true);
  }
});

test('Architecture keeps the full label in a card when widening would cut a frame', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = JSON.parse(fs.readFileSync(new URL('../archify/examples/web-app.architecture.json', import.meta.url)));
  const auth = diagram.components[1];
  const label = 'Quarterly Cross-Regional Compliance Reconciliation And Settlement Orchestration Service';
  auth.label = label;
  const issue = failedDiagnostic(await validate(diagram), 'architecture/component-label-overflow');
  assert.equal(issue.subject.path, '/components/1/label');

  const widen = issue.supportedFixes.find(fix => fix.startsWith('or widen component "auth"'));
  assert.ok(widen, JSON.stringify(issue.supportedFixes));
  const widenedRight = auth.pos[0] + Number(widen.match(/(\d+)px/)?.[1]);
  assert.ok(widenedRight > diagram.components[2].pos[0] && auth.pos[1] + auth.size[1] > diagram.components[5].pos[1],
    'widening auth extends across wrapped AWS region components');

  const repaired = applyVerifiedRepair(diagram, issue, 'architecture', 'optional-card-backed-label', [
    { op: 'replace', path: '/components/1/label', value: 'auth' },
    { op: 'add', path: '/cards/3', value: { dot: 'slate', title: 'auth', items: [label] } },
  ]);
  assert.deepEqual(repaired.components[1].size, auth.size);
  assert.equal((await validate(repaired)).ok, true);
});

test('Architecture moves overflowing automatic card text verbatim when the card title is available', async t => {
  const validate = showcaseArchitecture(t);
  const text = 'Long reconciliation details '.repeat(5).trimEnd();
  for (const field of ['label', 'sublabel']) {
    const diagram = {
      layout: { mode: 'auto' },
      components: [{ id: 'api', type: 'backend', label: 'API service', [field]: text }],
      connections: [],
    };
    const code = `architecture/component-${field}-overflow`;
    const issue = failedDiagnostic(await validate(diagram), code);
    const path = `/components/0/${field}`;
    assert.equal(issue.subject.path, path);
    const title = field === 'label' ? 'api' : 'API service';
    const repaired = applyVerifiedRepair(diagram, issue, 'architecture', `optional-card-backed-${field}`, [
      field === 'label' ? { op: 'replace', path, value: title } : { op: 'remove', path },
      { op: 'add', path: '/cards', value: [{ dot: 'slate', title, items: [text] }] },
    ]);
    assert.equal((await validate(repaired)).ok, true);

    diagram.cards = [{ dot: 'slate', title, items: ['Existing card'] }];
    const blocked = failedDiagnostic(await validate(diagram), code);
    assert.equal(blocked.evidence.verifiedRepair, undefined);
    assert.equal(blocked.subject.path, path);
  }
});

test('explicit showcase quality diagnoses unreadable card height and gives an executable repair', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'short', type: 'backend', label: 'UI', sublabel: 'API', tag: 'R', pos: [30, 70], size: [84, 16] },
  ]);
  delete diagram.meta.quality_profile;
  rewrite(input, diagram);
  const standard = await runCliInProcess(['render', 'architecture', input, path.join(cwd, 'standard.html'), '--quality', 'standard'], { cwd });
  assert.equal(standard.status, 0, standard.stdout + standard.stderr);
  const result = await runCliInProcess(['validate', 'architecture', input, '--json', '--quality', 'showcase'], { cwd });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const receipt = JSON.parse(result.stdout);
  const diagnostic = receipt.diagnostics.find(item => item.code === 'architecture/component-text-height');
  assert.equal(diagnostic?.subject.nodeId, 'short');
  assert.equal(diagnostic.evidence.bounds.height, 16);
  assert.equal(receipt.diagnostics.filter(({ severity }) => severity === 'error').length, 1);
  assert.equal(diagnostic.subject.path, '/components/0/size');
  const [change] = diagnostic.evidence.verifiedRepair.changes;
  assert.equal(change.value[0], 84);
  assert.ok(change.value[1] > 16);
  assert.ok(diagnostic.supportedFixes.some(fix => /size to \[84, \d+\]/.test(fix) && !fix.startsWith('If the authored')));
  const repaired = applyVerifiedRepair(diagram, diagnostic, 'architecture', 'optional-component-size', [
    { op: 'replace', path: '/components/0/size', value: change.value },
  ]);
  rewrite(input, repaired);
  const delivered = await runCliInProcess(['deliver', 'architecture', input, path.join(cwd, 'fixed.html'), '--json', '--quality', 'showcase'], { cwd });
  assert.equal(delivered.status, 0, delivered.stdout + delivered.stderr);
});

test('explicit showcase quality keeps overlap repairs from enclosing a boundary non-member', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'left', type: 'backend', label: 'Left', pos: [100, 150], size: [100, 64] },
    { id: 'outside', type: 'backend', label: 'Outside', pos: [65, 150], size: [100, 64] },
    { id: 'right', type: 'backend', label: 'Right', pos: [350, 150], size: [100, 64] },
  ]);
  delete diagram.meta.quality_profile;
  diagram.boundaries = [{ kind: 'region', label: 'Region', wraps: ['left', 'right'] }];
  rewrite(input, diagram);

  const receipt = await validate(input, cwd, '--quality', 'showcase');
  const overlap = failedDiagnostic(receipt, 'layout/component-overlap');
  assert.ok(overlap.supportedFixes.length, 'a move outside the frame is available');
  for (const fix of positionSuggestions(overlap)) {
    const move = fix.match(/^move component "([^"]+)" pos to \[(\d+), (\d+)\]/);
    assert.ok(move, fix);
    // Revalidate each suggested move with the authored frame-membership gate enabled.
    const edited = {
      ...diagram,
      meta: { ...diagram.meta, quality_profile: 'showcase' },
      components: diagram.components.map(component => component.id === move[1]
        ? { ...component, pos: move.slice(2).map(Number) } : component),
    };
    rewrite(input, edited);
    const repaired = await validate(input, cwd, '--quality', 'showcase');
    assert.equal(repaired.ok, true, JSON.stringify({ fix, diagnostics: repaired.diagnostics }));
  }
});

const handPlacedFixture = () => [
  { id: 'left', type: 'backend', label: 'Left', pos: [40, 40], size: [200, 80] },
  { id: 'right', type: 'backend', label: 'Right', pos: [244, 40], size: [200, 80] },
  { id: 'outside', type: 'database', label: 'Outside', pos: [520, 300], size: [200, 80] },
  { id: 'narrow', type: 'backend', label: 'A Deliberately Long Label', pos: [40, 180], size: [56, 80], sublabel: 'A very long sublabel that cannot possibly fit' },
];

test('missing component geometry preserves overlap diagnostics without probing repairs', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'a', type: 'backend', label: 'A', pos: [40, 40] },
    { id: 'b', type: 'backend', label: 'B', pos: [80, 45] },
    { id: 'unplaced', type: 'backend', label: 'Unplaced' },
  ]);
  diagram.connections = [{ from: 'b', to: 'unplaced', label: 'audit' }];
  rewrite(input, diagram);

  const receipt = await validate(input, cwd, '--quality', 'showcase');
  const missing = failedDiagnostic(receipt, 'architecture/non-finite-component-geometry');
  assert.deepEqual(missing.subject, { diagramType: 'architecture', nodeId: 'unplaced', path: '/components/2' });
  assert.match(missing.message, /must include pos/);
  const inline = inlineDiagramDiagnostic(missing, '/panels/0/blocks/0', diagram);
  assert.equal(inline.pointer, '/panels/0/blocks/0/spec/components/2');
  assert.deepEqual(inline.supportedFixes, ['Add a finite [x, y] pos array on component "unplaced".']);
  assert.deepEqual(failedDiagnostic(receipt, 'layout/component-overlap').supportedFixes, []);
  assert.ok(receipt.diagnostics.every(({ code }) => code !== 'internal/unclassified'));

  diagram.components.push({ id: 'placed', type: 'backend', label: 'Placed', pos: [400, 40] });
  diagram.connections.push({ from: 'a', to: 'placed', label: 'lookup', labelAt: [100, 70] });
  rewrite(input, diagram);
  const labelReceipt = await validate(input, cwd);
  const label = failedDiagnostic(labelReceipt, 'architecture/connection-label-overlap');
  assert.equal(label.subject.path, '/connections/1/labelAt');
  assert.deepEqual(label.supportedFixes, []);
  assert.doesNotMatch(label.message, /set labelAt to \[/);
});

test('renderer geometry diagnostics point to the field on the last declared component', t => {
  const component = { id: 'a', type: 'backend', label: 'A', pos: [40, 40], size: [120, 60] };
  const { cwd, input, diagram } = setup(t, [component, { ...component }]);
  // Exercise the renderer's defensive geometry checks after the schema gate.
  const skipSchema = `export async function load(url, context, nextLoad) {
    if (url.endsWith('/renderers/shared/validator.mjs')) {
      return { format: 'module', shortCircuit: true, source: 'export function validateSchema() {}' };
    }
    return nextLoad(url, context);
  }`;
  const loader = `data:text/javascript,${encodeURIComponent(skipSchema)}`;
  for (const [field, value, code, suffix] of [
    ['pos', [40], 'architecture/non-finite-component-geometry', ''],
    ['pos', ['non-finite', 40], 'architecture/non-finite-component-geometry', '/pos'],
    ['size', [120, 'non-finite'], 'architecture/non-finite-component-geometry', '/size'],
    ['size', [120, 0], 'architecture/invalid-component-size', '/size'],
  ]) {
    diagram.components[1] = { ...component, [field]: value };
    fs.writeFileSync(input, JSON.stringify(diagram).replace('"non-finite"', '1e400'));
    const result = spawnSync(process.execPath, ['--loader', loader, renderer, input], {
      cwd, encoding: 'utf8', env: { ...process.env, ARCHIFY_DIAGNOSTIC_FORMAT: 'json', NODE_NO_WARNINGS: '1' },
    });
    assert.equal(result.status, 1, result.stderr);
    const issue = failedDiagnostic(JSON.parse(result.stderr), code);
    assert.deepEqual(issue.subject, { diagramType: 'architecture', nodeId: 'a', path: `/components/1${suffix}` });
  }
});

test('component-level failures carry structured, actionable diagnostics', async t => {
  const { cwd, input } = setup(t, handPlacedFixture());
  const receipt = await validate(input, cwd);
  assert.equal(receipt.ok, false);
  const byCode = new Map(receipt.diagnostics.map(d => [d.code, d]));

  const outOfBounds = byCode.get('layout/component-out-of-bounds');
  assert.ok(outOfBounds, 'an out-of-bounds component reports a typed diagnostic');
  assert.deepEqual(outOfBounds.subject, { diagramType: 'architecture', nodeId: 'outside' });
  assert.equal(outOfBounds.evidence.bounds.id, 'outside');
  assert.equal(outOfBounds.evidence.overflow.right, 80);
  assert.equal(outOfBounds.evidence.overflow.bottom, 20);
  assert.ok(outOfBounds.supportedFixes.includes('set meta.viewBox to at least [720, 380]'));

  const overlap = byCode.get('layout/component-overlap');
  assert.ok(overlap, 'components under 8px apart report a typed diagnostic');
  assert.deepEqual(overlap.subject, { diagramType: 'architecture', nodeId: 'left' });
  assert.equal(overlap.evidence.otherId, 'right');
  assert.equal(overlap.evidence.minimumGapPx, 8);
  assert.deepEqual(overlap.evidence.boxes.map(b => b.id), ['left', 'right']);
  assert.equal(overlap.supportedFixes[0], 'move component "right" pos to [248, 40] (right of "left")');
  // The prose hint and the structured placements must offer the same coordinates.
  const hinted = [...overlap.message.matchAll(/\[(\d+), (\d+)\]/g)].map(m => `${m[1]},${m[2]}`);
  const offered = [0, 1].map(i => overlap.supportedFixes[i].match(/\[(\d+), (\d+)\]/).slice(1).join(','));
  assert.deepEqual(hinted, offered);

  const label = byCode.get('architecture/component-label-overflow');
  assert.ok(label, 'an over-wide label reports a typed diagnostic');
  assert.equal(label.subject.nodeId, 'narrow');
  assert.equal(label.evidence.availableWidthPx, 56);
  assert.ok(label.supportedFixes[1].startsWith('or widen component "narrow" to at least '));

  const sublabel = byCode.get('architecture/component-sublabel-overflow');
  assert.ok(sublabel, 'an unreadable sublabel reports a typed diagnostic');
  assert.equal(sublabel.evidence.minimumFontPx, 6);
  assert.equal(sublabel.evidence.availableWidthPx, 48);

  // The untyped default would mean a component-level failure lost its fields.
  assert.ok(!receipt.diagnostics.some(d => d.code === 'layout/constraint'));
});

test('the offered repairs clear their own diagnostics', async t => {
  const { cwd, input, diagram } = setup(t, handPlacedFixture());
  const receipt = await validate(input, cwd);
  const overlap = receipt.diagnostics.find(d => d.code === 'layout/component-overlap');
  const outOfBounds = receipt.diagnostics.find(d => d.code === 'layout/component-out-of-bounds');
  const narrow = diagram.components.find(c => c.id === 'narrow');

  const move = positionSuggestions(overlap)[0].match(/pos to \[(\d+), (\d+)\]/);
  assert.ok(move, overlap.supportedFixes[0]);
  diagram.components.find(c => c.id === 'right').pos = [Number(move[1]), Number(move[2])];

  const viewBoxFix = outOfBounds.supportedFixes.find(f => /meta\.viewBox to at least/.test(f));
  const box = viewBoxFix.match(/\[(\d+), (\d+)\]/);
  assert.ok(box, viewBoxFix);
  diagram.meta.viewBox = [Number(box[1]), Number(box[2])];

  // The label/sublabel fixes offer "shorten or widen"; apply the shorten branch.
  narrow.label = 'Narrow';
  narrow.sublabel = 'fits';

  rewrite(input, diagram);
  const repaired = await validate(input, cwd);
  assert.equal(repaired.ok, true, JSON.stringify(repaired.diagnostics));
});

test('fixed standard cards retain the authored width budget while showcase checks each inset', async t => {
  const { cwd, input } = setup(t, [
    { id: 'title', type: 'backend', label: 'WWW Management', pos: [40, 40], size: [95, 60] },
    { id: 'context', type: 'backend', label: 'API', sublabel: 'Production controls', pos: [240, 40], size: [100, 44] },
  ]);
  const standard = await validate(input, cwd, '--quality', 'standard');
  assert.ok(standard.ok, JSON.stringify(standard.diagnostics));
  const strict = await validate(input, cwd, '--quality', 'showcase');
  assert.equal(failedDiagnostic(strict, 'architecture/component-label-overflow').subject.nodeId, 'title');
  assert.equal(failedDiagnostic(strict, 'architecture/component-sublabel-overflow').subject.nodeId, 'context');
});

for (const profile of ['standard', 'showcase']) {
  test(`web-app measures the complete aligned column before placing a tag in ${profile}`, () => {
    const diagram = JSON.parse(fs.readFileSync(path.join(root, 'examples/web-app.architecture.json')));
    diagram.meta.quality_profile = profile;
    const auth = diagram.components.find(node => node.id === 'auth');
    for (const tag of [auth.tag, 'JWT verification', 'Production access controls']) {
      auth.tag = tag;
      const compiled = compileArchitecture(diagram);
      compiled.validateArchitecture();
      const card = compiled.renderSvg().split('id="node-auth"')[1].split('\n        </g>')[0];
      const rows = [...card.matchAll(/<text [^>]*x="([^"]+)"[^>]*>(.*?)<\/text>/g)];
      assert.equal(rows.length, 3);
      const [title, subtitle, fine] = rows;
      assert.equal(fine[2].replace(/<[^>]+>/g, ''), tag);
      assert.doesNotMatch(card, /textLength=/);
      assert.equal(fine[1], subtitle[1]);
      if (tag === 'JWT + PKCE') {
        assert.equal(fine[1], title[1]);
        assert.doesNotMatch(card, /data-sigil-anchor/);
      } else {
        assert.ok(Number(fine[1]) < Number(title[1]));
        assert.match(fine[0], /font-size="10"/);
        assert.match(card, /data-sigil-anchor/);
      }
      if (tag === 'Production access controls') assert.equal(fine[2].match(/<tspan /g).length, 2);
    }
  });
}

test('tag validation uses the actual inset and corner clearance on a short card', async t => {
  const { cwd, input } = setup(t, [
    { id: 'narrow', type: 'backend', label: 'API', pos: [40, 40], size: [100, 44], tag: 'Production controls' },
  ]);
  const issue = failedDiagnostic(await validate(input, cwd, '--quality', 'showcase'), 'architecture/component-tag-overflow');
  assert.ok(issue.evidence.availableWidthPx < issue.evidence.requiredWidthPx);
  assert.ok(issue.evidence.requiredWidthPx < 92, 'the former whole-card check would have passed');
});

test('tag overflow reports and its widen fix clears it', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'narrow', type: 'backend', label: 'Narrow', pos: [40, 40], size: [56, 80], tag: 'A very long tag value' },
  ]);
  const receipt = await validate(input, cwd);
  const tag = receipt.diagnostics.find(d => d.code === 'architecture/component-tag-overflow');
  assert.ok(tag, JSON.stringify(receipt.diagnostics.map(d => d.code)));
  assert.equal(tag.evidence.minimumFontPx, 6);
  assert.equal(tag.evidence.availableWidthPx, 48);
  assert.ok(!receipt.diagnostics.some(d => d.code === 'layout/constraint'));
  const widen = tag.supportedFixes.join('\n').match(/tag keeps at least (\d+)px of text width/);
  assert.ok(widen, JSON.stringify(tag.supportedFixes));
  // The advised text width plus the renderer's horizontal padding, read back
  // from evidence so a padding retune cannot break this test spuriously.
  const horizontalPadding = 56 - tag.evidence.availableWidthPx;
  diagram.components[0].size = [Number(widen[1]) + horizontalPadding, 80];
  rewrite(input, diagram);
  assert.equal((await validate(input, cwd)).ok, true);
});

test('the label widen branch clears the label diagnostic', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'narrow', type: 'backend', label: 'A Deliberately Long Label', pos: [40, 40], size: [56, 80] },
  ]);
  const label = (await validate(input, cwd)).diagnostics.find(d => d.code === 'architecture/component-label-overflow');
  const widen = label.supportedFixes.join('\n').match(/widen component "narrow" to at least (\d+)px/);
  assert.ok(widen, JSON.stringify(label.supportedFixes));
  diagram.components[0].size = [Number(widen[1]), 80];
  rewrite(input, diagram);
  assert.equal((await validate(input, cwd)).ok, true);
});

test('the second overlap placement clears the overlap diagnostic', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'left', type: 'backend', label: 'Left', pos: [40, 40], size: [200, 80] },
    { id: 'right', type: 'backend', label: 'Right', pos: [244, 40], size: [200, 80] },
  ]);
  const overlap = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-overlap');
  const below = overlap.supportedFixes[1].match(/pos to \[(\d+), (\d+)\]/);
  assert.ok(below, overlap.supportedFixes[1]);
  diagram.components[1].pos = [Number(below[1]), Number(below[2])];
  rewrite(input, diagram);
  assert.equal((await validate(input, cwd)).ok, true);
});

test('overlap repair preserves a visible automatic legend', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'app', type: 'backend', label: 'App', pos: [40, 155], size: [120, 58] },
    { id: 'db', type: 'database', label: 'DB', pos: [40, 155], size: [120, 58] },
  ], [520, 300]);
  diagram.layout = { mode: 'grid' };
  rewrite(input, diagram);

  const issue = failedDiagnostic(await validate(input, cwd), 'layout/component-overlap');
  assert.ok(issue.supportedFixes.length >= 1);
  assert.ok(!issue.supportedFixes.some(fix => fix.includes('[40, 221]')), issue.supportedFixes.join('\n'));

  const output = path.join(cwd, 'repaired.html');
  for (const fix of positionSuggestions(issue)) {
    const move = fix.match(/^move component "([^"]+)" pos to (\[[^\]]+\])/);
    assert.ok(move, fix);
    const [, id, coordinates] = move;
    const repaired = structuredClone(diagram);
    const component = repaired.components.find(item => item.id === id);
    assert.ok(component, fix);
    component.pos = JSON.parse(coordinates);
    rewrite(input, repaired);

    const receipt = await validate(input, cwd);
    assert.equal(receipt.ok, true, `${fix}\n${JSON.stringify(receipt.diagnostics)}`);
    const render = await runCliInProcess(['render', 'architecture', input, output], { cwd });
    assert.equal(render.status, 0, `${fix}\n${render.stdout}${render.stderr}`);
    const svg = fs.readFileSync(output, 'utf8').match(/<svg\b[^>]*>[\s\S]*?<\/svg>/)?.[0];
    assert.ok(svg, `expected the repaired diagram SVG for ${fix}`);
    assert.match(svg, /<g data-legend-semantic-kind="backend"/, fix);
    assert.match(svg, /<g data-legend-semantic-kind="database"/, fix);
  }
});

test('several components of the same failure kind keep distinct subjects', async t => {
  const { cwd, input } = setup(t, [
    { id: 'a', type: 'backend', label: 'A', pos: [40, 40], size: [200, 80] },
    { id: 'b', type: 'backend', label: 'B', pos: [244, 40], size: [200, 80] },
    { id: 'c', type: 'backend', label: 'C', pos: [448, 40], size: [200, 80] },
    { id: 'd', type: 'database', label: 'D', pos: [520, 300], size: [200, 80] },
    { id: 'e', type: 'database', label: 'E', pos: [760, 300], size: [200, 80] },
  ]);
  const receipt = await validate(input, cwd);
  const bounds = receipt.diagnostics.filter(d => d.code === 'layout/component-out-of-bounds');
  assert.deepEqual(bounds.map(d => d.subject.nodeId).sort(), ['c', 'd', 'e']);
  const overlaps = receipt.diagnostics.filter(d => d.code === 'layout/component-overlap');
  assert.deepEqual(overlaps.map(d => `${d.subject.nodeId},${d.evidence.otherId}`).sort(), ['a,b', 'b,c']);
  assert.ok(!receipt.diagnostics.some(d => d.code === 'layout/constraint'));
});

test('dense component placement reports a bounded set of overlap pairs', async t => {
  const { cwd, input } = setup(t, Array.from({ length: 24 }, (_, index) => ({
    id: `node-${index}`, type: 'backend', label: 'Node', pos: [40, 40], size: [120, 60],
  })));
  const receipt = await validate(input, cwd);
  const summary = failedDiagnostic(receipt, 'layout/component-overlap-summary');
  assert.equal(receipt.diagnostics.length, 257);
  assert.equal(receipt.diagnostics.filter(({ code }) => code === 'layout/component-overlap').length, 256);
  assert.deepEqual(summary.evidence, { totalOverlaps: 276, omittedOverlapPairs: 20 });
});

test('left/top overflow offers a directional move instead of a viewBox enlargement', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'neg', type: 'backend', label: 'Neg', pos: [-40, -20], size: [120, 60] },
  ]);
  const receipt = await validate(input, cwd);
  const outOfBounds = receipt.diagnostics.find(d => d.code === 'layout/component-out-of-bounds');
  assert.equal(outOfBounds.evidence.overflow.left, 40);
  assert.equal(outOfBounds.evidence.overflow.top, 20);
  // Enlarging the viewBox cannot fix left/top overflow; only a move can.
  assert.deepEqual(outOfBounds.supportedFixes.slice(1), [
    'move component "neg" right by 40px',
    'move component "neg" down by 20px',
  ]);
  const repair = outOfBounds.evidence.verifiedRepair;
  assert.deepEqual(repair, {
    kind: 'optional-component-position', scope: 'complete-architecture-compile',
    changes: [{ op: 'replace', path: '/components/0/pos', value: [0, 0] }],
  });
  applyRepairChanges(diagram, repair.changes);
  rewrite(input, diagram);
  assert.equal((await validate(input, cwd)).ok, true);
});

function overflowComponent(id, pos, size) {
  return { id, label: id, type: 'backend', pos, ...(size ? { size } : {}) };
}

test('Architecture verifies directional canvas growth with a distinct pointer for every overflowing component', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [640, 360] },
    components: [overflowComponent('right', [550, 60]), overflowComponent('bottom', [60, 330.5])],
    connections: [],
  };
  for (const [components, value] of [[diagram.components.slice(0, 1), [670, 360]], [diagram.components, [670, 391]]]) {
    const candidate = { ...structuredClone(diagram), components };
    const failed = await validate(candidate);
    const primary = failedDiagnostic(failed, 'layout/component-out-of-bounds');
    assert.equal(primary.subject.path, '/components/0');
    const repair = primary.evidence.verifiedRepair;
    assert.deepEqual(repair, {
      kind: 'optional-viewbox-size', scope: 'complete-architecture-compile',
      changes: [{ op: 'replace', path: '/meta/viewBox', value }],
    });
    if (components.length > 1) {
      const sibling = failed.diagnostics.find(({ subject }) => subject.nodeId === 'bottom');
      assert.equal(sibling.subject.path, '/components/1');
      assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
      assert.equal(sibling.evidence.verifiedRepair, undefined);
      assert.equal(sibling.evidence.verifiedRepairIndex, undefined);
    }
    applyRepairChanges(candidate, repair.changes);
    assert.equal((await validate(candidate)).ok, true);
  }
});

test('Architecture clamps only negative coordinates and keeps the other fractional coordinates', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    components: [overflowComponent('left', [-32.5, 100.25]), overflowComponent('top', [300.75, -12.5])],
    connections: [],
  };
  const failed = await validate(diagram);
  const primary = failedDiagnostic(failed, 'layout/component-out-of-bounds');
  const repair = primary.evidence.verifiedRepair;
  assert.equal(repair?.kind, 'optional-component-position');
  assert.deepEqual(repair.changes, [
    { op: 'replace', path: '/components/0/pos', value: [0, 100.25] },
    { op: 'replace', path: '/components/1/pos', value: [300.75, 0] },
  ]);
  assert.equal(failed.diagnostics[1].evidence.verifiedRepairAt, '/components/0/pos');
  applyRepairChanges(diagram, repair.changes);
  assert.equal((await validate(diagram)).ok, true);
});

test('Architecture withholds bounds repairs for mixed directions, new collisions, waypoints, detached labels, and unreadable growth', async t => {
  const validateShowcase = showcaseArchitecture(t);
  const mixed = { components: [overflowComponent('worker', [-5, 70], [660, 60])] };
  const neighbor = { components: [overflowComponent('worker', [-90, 70]), overflowComponent('client', [100, 70])] };
  const via = {
    components: [overflowComponent('worker', [-50, 100]), overflowComponent('client', [400, 100])],
    connections: [{ from: 'worker', to: 'client', via: [[225, 130]] }],
  };
  const detached = {
    components: [overflowComponent('worker', [-100, 24]), overflowComponent('client', [420, 244])],
    connections: [{ from: 'worker', to: 'client', label: 'fetch', labelAt: [195, 160],
      fromSide: 'right', toSide: 'left', route: 'orthogonal-h' }],
  };
  const wide = { components: [overflowComponent('worker', [3200, 70])] };
  const canvas = { viewBox: [640, 360] };
  for (const spec of [mixed, neighbor, via, detached, wide]) {
    const receipt = await validateShowcase({ connections: [], meta: canvas, ...spec });
    const diagnostic = failedDiagnostic(receipt, 'layout/component-out-of-bounds');
    assert.deepEqual(receipt.diagnostics, [diagnostic]);
    assert.equal(diagnostic.evidence.verifiedRepair, undefined);
  }
  neighbor.components[0].pos[0] = 0;
  failedDiagnostic(await validateShowcase({ connections: [], meta: canvas, ...neighbor }), 'layout/component-overlap');
  via.components[0].pos[0] = 0;
  assert.equal((await validateShowcase({ meta: canvas, ...via })).ok, true, 'a valid replay still leaves the authored waypoint outside the position repair');

  const { cwd, input, diagram } = setup(t, detached.components);
  diagram.connections = detached.connections;
  const labelDistance = async () => {
    rewrite(input, diagram);
    const { connections, labels } = await validate(input, cwd, '--quality', 'showcase', '--layout-json');
    const route = prepareCrossingPath(roundedPathSegments(connections[0].points, 8));
    return drawnPathRectClearance(route, labels[0]);
  };
  assert.equal(await labelDistance(), 8);
  detached.components[0].pos[0] = 0;
  assert.equal(await labelDistance(), 58);
  assert.equal((await validateShowcase({ meta: canvas, ...detached })).ok, true, 'the HTML gate alone accepts the detached label');
  failedDiagnostic(await validateShowcase({ connections: [], meta: { viewBox: [3320, 360] }, ...wide }), 'composition/desktop-readability');
});

test('fractional geometry gets a separation coordinate that clears the minimum gap', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'a', type: 'backend', label: 'A', pos: [10.4, 10.25], size: [40, 20] },
    { id: 'b', type: 'backend', label: 'B', pos: [51.15, 10.25], size: [40, 20] },
  ], [400, 260]);
  const overlap = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-overlap');
  assert.ok(overlap, 'fractional coordinates still report the overlap');
  assert.deepEqual(overlap.evidence.boxes.map(({ x, y, pos }) => ({ x, y, pos })), [
    { x: 10.4, y: 10.25, pos: [10.4, 10.25] },
    { x: 51.15, y: 10.25, pos: [51.15, 10.25] },
  ], 'Repair evidence must preserve authored coordinates exactly.');
  const move = positionSuggestions(overlap)[0].match(/pos to \[(\d+), (\d+)\]/);
  assert.ok(move, overlap.supportedFixes[0]);
  diagram.components[1].pos = [Number(move[1]), Number(move[2])];
  rewrite(input, diagram);
  assert.equal((await validate(input, cwd)).ok, true, 'a rounded-away fraction must not leave the gap under 8px');
});

test('a component wider than the canvas gets a repair that also shrinks it', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'wide', type: 'backend', label: 'Wide', pos: [-50, 40], size: [800, 80] },
  ]);
  const outOfBounds = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-out-of-bounds');
  assert.equal(outOfBounds.evidence.overflow.left, 50);
  assert.equal(outOfBounds.evidence.overflow.right, 110);
  const fixText = outOfBounds.supportedFixes.join(' ');
  const move = fixText.match(/right by ([\d.]+)px/);
  const shrink = fixText.match(/shrink its width by at least ([\d.]+)px/);
  assert.ok(move && shrink, fixText);
  diagram.components[0].pos = [-50 + Number(move[1]), 40];
  diagram.components[0].size = [800 - Number(shrink[1]), 80];
  rewrite(input, diagram);
  assert.equal((await validate(input, cwd)).ok, true, 'the only offered repair must clear its own diagnostic');
});

test('a fractional edge overflow moves by the exact overflow, not a rounded pixel', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'frac', type: 'backend', label: 'F', pos: [-10.44, 20], size: [320, 40] },
  ], [320, 240]);
  const outOfBounds = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-out-of-bounds');
  assert.equal(outOfBounds.evidence.overflow.left, 10.44);
  assert.equal(outOfBounds.evidence.bounds.x, -10.44);
  assert.deepEqual(outOfBounds.evidence.bounds.pos, [-10.44, 20]);
  // Exact, not rounded to any decimal grid: a rounded-down move leaves the
  // overflow in place and a rounded-up one pushes the flush edge over.
  assert.ok(outOfBounds.supportedFixes.includes('move component "frac" right by 10.44px'));
  const repair = outOfBounds.evidence.verifiedRepair;
  assert.equal(repair?.kind, 'optional-component-position');
  assert.deepEqual(repair.changes, [{ op: 'replace', path: '/components/0/pos', value: [0, 20] }]);
  applyRepairChanges(diagram, repair.changes);
  rewrite(input, diagram);
  assert.equal((await validate(input, cwd)).ok, true);
});

test('grid components without placement report typed geometry instead of the untyped default', async t => {
  for (const extra of [{}, { size: [120, 60] }]) {
    const { cwd, input } = setup(t, [{ id: 'x', type: 'backend', label: 'X', ...extra }]);
    const diagram = JSON.parse(fs.readFileSync(input, 'utf8'));
    diagram.layout = { mode: 'grid', cols: 4 };
    rewrite(input, diagram);
    const receipt = await validate(input, cwd);
    const geometry = receipt.diagnostics.find(d => d.code === 'architecture/non-finite-component-geometry');
    assert.ok(geometry, JSON.stringify(receipt.diagnostics.map(d => d.code)));
    assert.deepEqual(geometry.subject, { diagramType: 'architecture', nodeId: 'x', path: '/components/0' });
    assert.deepEqual(geometry.evidence, { pos: null, size: [120, 60] });
    assert.deepEqual(geometry.supportedFixes, ['Set row and col or a finite [x, y] pos array on component "x".']);
  }
});

test('a component taller than the canvas gets a repair that also shrinks its height', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'tall', type: 'backend', label: 'T', pos: [40, -20], size: [120, 800] },
  ]);
  const outOfBounds = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-out-of-bounds');
  const fixText = outOfBounds.supportedFixes.join(' ');
  const move = fixText.match(/down by ([\d.]+)px/);
  const shrink = fixText.match(/shrink its height by at least ([\d.]+)px/);
  assert.ok(move && shrink, fixText);
  diagram.components[0].pos = [40, -20 + Number(move[1])];
  diagram.components[0].size = [120, 800 - Number(shrink[1])];
  rewrite(input, diagram);
  assert.equal((await validate(input, cwd)).ok, true);
});

test('inferred cards accept titles that fit at the rendered font and reject oversized titles', async t => {
  const label = 'a'.repeat(41);
  const { cwd, input, diagram } = setup(t, [{ id: 'card', type: 'backend', label }]);
  diagram.layout = { mode: 'auto' };
  delete diagram.meta.viewBox;
  rewrite(input, diagram);
  const output = path.join(cwd, 'auto.html');
  const render = await runCliInProcess(['render', 'architecture', input, output], { cwd });
  assert.equal(render.status, 0, render.stdout + render.stderr);
  const html = fs.readFileSync(output, 'utf8');
  const title = html.match(/<text data-node-label=""[^>]*font-size="([\d.]+)"[^>]*>(a+)<\/text>/);
  assert.ok(title, 'the full title is rendered');
  assert.equal(title[2], label);
  assert.ok(Number(title[1]) >= 8, 'title stays at or above the legible minimum');

  for (const brand of [undefined, 'github']) {
    diagram.components[0].label = 'a'.repeat(60);
    diagram.components[0].brand = brand;
    delete diagram.components[0].size;
    rewrite(input, diagram);
    const oversized = await validate(input, cwd);
    const diagnostic = oversized.diagnostics.find(d => d.code === 'architecture/component-label-overflow');
    assert.ok(diagnostic, 'an oversized inferred title is rejected');
    const suggestedSize = diagnostic.supportedFixes.join('\n').match(/size to \[(\d+), (\d+)\]/);
    assert.ok(suggestedSize, JSON.stringify(diagnostic.supportedFixes));
    diagram.components[0].size = suggestedSize.slice(1).map(Number);
    rewrite(input, diagram);
    const repaired = await validate(input, cwd);
    assert.equal(repaired.ok, true, JSON.stringify(repaired.diagnostics));
  }

  delete diagram.components[0].brand;
  diagram.components[0].label = label;
  diagram.components[0].size = [256, 60];
  rewrite(input, diagram);
  const authored = await validate(input, cwd);
  assert.ok(authored.diagnostics.some(d => d.code === 'architecture/component-label-overflow'), 'authored sizes retain the existing validation contract');
});

test('overlap repair avoids the canvas edge and a third component', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'primary', type: 'backend', label: 'Primary', pos: [505, 170], size: [120, 80] },
    { id: 'mirror', type: 'database', label: 'Mirror', pos: [510, 170], size: [120, 80] },
    { id: 'audit', type: 'database', label: 'Audit', pos: [510, 275], size: [120, 80] },
  ], [720, 390]);
  const diagnosis = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-overlap');
  assert.ok(diagnosis.supportedFixes.length);
  for (const fix of positionSuggestions(diagnosis)) {
    const edit = fix.match(/^move component "([^"]+)" pos to (\[\d+, \d+\])/);
    assert.ok(edit, fix);
    const candidate = structuredClone(diagram);
    candidate.components.find(({ id }) => id === edit[1]).pos = JSON.parse(edit[2]);
    rewrite(input, candidate);
    const repaired = await validate(input, cwd);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('overlap repair leaves enough port clearance to a third connected component', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'primary', type: 'backend', label: 'Primary', pos: [80, 80], size: [120, 80] },
    { id: 'mirror', type: 'backend', label: 'Mirror', pos: [85, 80], size: [120, 80] },
    { id: 'audit', type: 'database', label: 'Audit', pos: [340, 80], size: [120, 80] },
  ]);
  diagram.connections = [{ from: 'mirror', to: 'audit' }];
  rewrite(input, diagram);
  const issue = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-overlap');
  assert.ok(issue?.supportedFixes.length);
  for (const fix of positionSuggestions(issue)) {
    const edit = fix.match(/^move component "mirror" pos to (\[\d+, \d+\])/);
    assert.ok(edit, fix);
    const pos = JSON.parse(edit[1]);
    assert.notDeepEqual(pos, [208, 80], 'the right-hand option leaves only 12px to Audit');
    diagram.components[1].pos = pos;
    rewrite(input, diagram);
    const repaired = await validate(input, cwd);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('overlap repair leaves room for the connection label', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'source', type: 'backend', label: 'Source', pos: [80, 80], size: [120, 80] },
    { id: 'target', type: 'database', label: 'Target', pos: [90, 80], size: [120, 80] },
  ]);
  diagram.meta.quality_profile = 'showcase';
  diagram.connections = [{ from: 'source', to: 'target', label: 'Copy incoming records' }];
  rewrite(input, diagram);
  const issue = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-overlap');
  assert.ok(issue, 'the starting components overlap');
  assert.ok(issue.supportedFixes.length > 0, JSON.stringify(issue));
  for (const fix of positionSuggestions(issue)) {
    const edit = fix.match(/^move component "([^"]+)" pos to (\[.*?\])/);
    assert.ok(edit, fix);
    const components = diagram.components.map(component =>
      component.id === edit[1] ? { ...component, pos: JSON.parse(edit[2]) } : component);
    rewrite(input, { ...diagram, components });
    const repaired = await validate(input, cwd);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

for (const { name, viewBox, components, connections = [], boundaries, legend, rejected, code } of [
  {
    name: 'preserves pinned endpoint directions on a straight route',
    viewBox: [640, 360],
    components: [
      { id: 'a', type: 'backend', label: 'A', pos: [80, 80], size: [120, 80] },
      { id: 'b', type: 'backend', label: 'B', pos: [85, 80], size: [120, 80] },
      { id: 'c', type: 'backend', label: 'C', pos: [465, 80], size: [120, 80] },
    ],
    connections: [{ from: 'b', to: 'c', route: 'straight', fromSide: 'right', toSide: 'left' }],
    rejected: [85, 168],
    code: 'clean-flow/endpoint-side-direction',
  },
  {
    name: 'keeps an incident straight route clear of an unrelated component',
    viewBox: [640, 360],
    components: [
      { id: 'a', type: 'backend', label: 'A', pos: [80, 80], size: [120, 80] },
      { id: 'b', type: 'backend', label: 'B', pos: [85, 80], size: [120, 80] },
      { id: 'c', type: 'backend', label: 'C', pos: [465, 168], size: [120, 80] },
      { id: 'd', type: 'backend', label: 'D', pos: [280, 175], size: [120, 60] },
    ],
    connections: [{ from: 'b', to: 'c', route: 'straight' }],
    rejected: [85, 168],
    code: 'clean-flow/edge-through-node',
  },
  {
    name: 'keeps an incident straight route from crossing an unrelated pinned route',
    viewBox: [640, 360],
    components: [
      { id: 'a', type: 'backend', label: 'A', pos: [80, 80], size: [120, 80] },
      { id: 'b', type: 'backend', label: 'B', pos: [85, 80], size: [120, 80] },
      { id: 'c', type: 'backend', label: 'C', pos: [480, 150], size: [120, 80] },
      { id: 'd', type: 'backend', label: 'D', pos: [258, 155], size: [64, 40] },
      { id: 'e', type: 'backend', label: 'E', pos: [258, 245], size: [64, 40] },
    ],
    connections: [
      { from: 'b', to: 'c', route: 'straight' },
      { from: 'd', to: 'e', fromSide: 'bottom', toSide: 'top', via: [[290, 220]] },
    ],
    rejected: [85, 168],
    code: 'composition/proper-crossing',
  },
  {
    name: 'keeps a wrapped component’s frame inside the fixed canvas',
    viewBox: [640, 320],
    components: [
      { id: 'a', type: 'backend', label: 'A', pos: [348, 100], size: [140, 60] },
      { id: 'b', type: 'backend', label: 'B', pos: [353, 100], size: [140, 60] },
    ],
    boundaries: [{ label: 'Region', kind: 'region', wraps: ['b'], pad: 22 }],
    rejected: [496, 100],
    code: 'layout/boundary-out-of-bounds',
  },
  {
    name: 'keeps components above the fixed canvas legend band',
    viewBox: [640, 300],
    components: [
      { id: 'a', type: 'backend', label: 'A', pos: [80, 132], size: [120, 60] },
      { id: 'b', type: 'backend', label: 'B', pos: [85, 132], size: [120, 60] },
    ],
    legend: { mode: 'all' },
    rejected: [85, 200],
    code: 'legend/vertical-overflow',
  },
]) {
  test(`overlap repair ${name}`, async t => {
    const validate = showcaseArchitecture(t);
    const diagram = {
      meta: { viewBox, legend },
      components, connections, boundaries,
    };
    const original = await validate(diagram);
    const overlap = failedDiagnostic(original, 'layout/component-overlap');
    if (legend || code === 'composition/proper-crossing') {
      assert.deepEqual(original.diagnostics.map(({ code }) => code), ['layout/component-overlap']);
    }
    const rejectedCandidate = structuredClone(diagram);
    rejectedCandidate.components[1].pos = rejected;
    failedDiagnostic(await validate(rejectedCandidate), code);
    assert.ok(overlap.supportedFixes.length, JSON.stringify(overlap));
    for (const fix of positionSuggestions(overlap)) {
      const edit = fix.match(/^move component "([^"]+)" pos to (\[\d+, \d+\])/);
      assert.ok(edit, fix);
      const candidate = structuredClone(diagram);
      const pos = JSON.parse(edit[2]);
      if (edit[1] === 'b') assert.notDeepEqual(pos, rejected, fix);
      candidate.components.find(({ id }) => id === edit[1]).pos = pos;
      const repaired = await validate(candidate);
      assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
    }
  });
}

test('overlap repair keeps a pinned label beside its connection', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [660, 380] },
    components: [
      { id: 'a', type: 'backend', label: 'A', pos: [520, 280], size: [125, 80] },
      { id: 'b', type: 'backend', label: 'B', pos: [510, 280], size: [120, 80] },
      { id: 'c', type: 'backend', label: 'C', pos: [280, 188], size: [120, 88] },
    ],
    connections: [{ from: 'b', to: 'c', label: 'reads', labelAt: [465, 315] }],
  };
  const issue = failedDiagnostic(await validate(diagram, 'standard'), 'layout/component-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  assert.ok(issue.supportedFixes.every(fix => !fix.startsWith('move component "b" pos to [510, 192]')), JSON.stringify(issue));
});

test('Architecture overlap repairs do not put an arrowhead under a label', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [640, 360] },
    components: [
      { id: 'a', type: 'backend', label: 'A', pos: [80, 100], size: [120, 80] },
      { id: 'b', type: 'backend', label: 'B', pos: [90, 100], size: [120, 80] },
      { id: 'c', type: 'backend', label: 'C', pos: [480, 100], size: [120, 80] },
    ],
    connections: [{ from: 'c', to: 'b', label: 'data', labelAt: [343, 145] }],
  };
  const arrowheadMasks = receipt => receipt.composition.issues.filter(({ code }) => code === 'composition/label-arrowhead-mask');
  const issue = failedDiagnostic(await validate(diagram, 'standard'), 'layout/component-overlap');
  const masked = structuredClone(diagram);
  masked.components[1].pos = [208, 100];
  const maskedResult = await validate(masked, 'standard');
  assert.ok(maskedResult.ok, JSON.stringify(maskedResult.diagnostics));
  assert.equal(arrowheadMasks(maskedResult).length, 1);

  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  assert.ok(issue.supportedFixes.every(fix => !fix.startsWith('move component "b" pos to [208, 100]')), JSON.stringify(issue));
  for (const fix of positionSuggestions(issue)) {
    const edit = fix.match(/^move component "([^"]+)" pos to (\[[^\]]+\])/);
    assert.ok(edit, fix);
    const repaired = structuredClone(diagram);
    repaired.components.find(({ id }) => id === edit[1]).pos = JSON.parse(edit[2]);
    const result = await validate(repaired, 'standard');
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    assert.deepEqual(arrowheadMasks(result), [], fix);
  }
});

test('grid overlap repair moves only the component with an explicit position', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [640, 360] },
    layout: { mode: 'grid' },
    components: [
      { id: 'grid', type: 'backend', label: 'Grid', row: 0, col: 0, size: [130, 64] },
      { id: 'explicit', type: 'backend', label: 'Explicit', pos: [100, 80], size: [130, 64] },
    ],
    connections: [],
  };
  const overlap = failedDiagnostic(await validate(diagram), 'layout/component-overlap');
  assert.ok(overlap.supportedFixes.length > 0);
  for (const fix of positionSuggestions(overlap)) {
    const edit = fix.match(/^move component "explicit" pos to (\[\d+, \d+\])/);
    assert.ok(edit, fix);
    const candidate = structuredClone(diagram);
    candidate.components[1].pos = JSON.parse(edit[1]);
    const repaired = await validate(candidate);
    assert.equal(repaired.ok, true, JSON.stringify(repaired.diagnostics));
  }
});

test('auto overlap repair can move explicitly positioned components', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    layout: { mode: 'auto' },
    components: [
      { id: 'a', type: 'backend', label: 'A', pos: [80, 80], size: [120, 80] },
      { id: 'b', type: 'backend', label: 'B', pos: [85, 80], size: [120, 80] },
    ],
    connections: [],
  };
  const overlap = failedDiagnostic(await validate(diagram), 'layout/component-overlap');
  assert.ok(overlap.supportedFixes.length > 0, JSON.stringify(overlap));
  for (const fix of positionSuggestions(overlap)) {
    const edit = fix.match(/^move component "([^"]+)" pos to (\[\d+, \d+\])/);
    assert.ok(edit, fix);
    const candidate = structuredClone(diagram);
    candidate.components.find(({ id }) => id === edit[1]).pos = JSON.parse(edit[2]);
    const repaired = await validate(candidate);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('showcase overlap repairs resolve independent pairs in one verified bundle', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [640, 480] },
    components: [
      { id: 'a1', type: 'backend', label: 'A1', pos: [80, 80], size: [120, 80] },
      { id: 'b1', type: 'backend', label: 'B1', pos: [85, 80], size: [120, 80] },
      { id: 'a2', type: 'backend', label: 'A2', pos: [360, 270], size: [120, 80] },
      { id: 'b2', type: 'backend', label: 'B2', pos: [365, 270], size: [120, 80] },
    ],
    connections: [],
  };
  const original = await validate(diagram);
  assert.equal(original.ok, false);
  assert.deepEqual(original.diagnostics.map(({ code, subject, evidence }) =>
    [code, subject.nodeId, subject.path, evidence.otherId]), [
    ['layout/component-overlap', 'a1', '/components/0/pos', 'b1'],
    ['layout/component-overlap', 'a2', '/components/2/pos', 'b2'],
  ]);
  const [primary, sibling] = original.diagnostics;
  assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
  assert.equal(sibling.evidence.verifiedRepair, undefined);
  const edits = primary.evidence.verifiedRepair?.changes ?? [];
  assert.equal(edits.length, 2);
  assert.match(edits[0].path, /^\/components\/[01]\/pos$/);
  assert.match(edits[1].path, /^\/components\/[23]\/pos$/);
  const partial = structuredClone(diagram);
  applyRepairChanges(partial, edits.slice(0, 1));
  assert.equal(failedDiagnostic(await validate(partial), 'layout/component-overlap').subject.nodeId, 'a2');
  assert.equal((await validate(applyVerifiedRepair(diagram, primary, 'architecture', 'optional-component-position', edits))).ok, true);
});

test('overlap repair coalesces shared candidate moves, preserves nodeId subject paths, and withholds conflicting moves', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [640, 360] },
    components: [['left', 80], ['right', 260], ['middle', 170]].map(([id, x]) =>
      ({ id, type: 'backend', label: id, pos: [x, 80], size: [120, 80] })),
    connections: [],
  };
  for (const width of [640, 390]) {
    diagram.meta.viewBox[0] = width;
    const coalesced = await validate(diagram, 'standard');
    const [primary, sibling] = coalesced.diagnostics;
    assert.equal(primary.subject.nodeId, 'left');
    assert.equal(primary.subject.path, '/components/0/pos');
    assert.equal(sibling.subject.nodeId, 'right');
    assert.equal(sibling.subject.path, '/components/1/pos');
    assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
    assert.deepEqual(Object.keys(sibling.evidence).sort(), ['boxes', 'minimumGapPx', 'otherId', 'verifiedRepairAt']);
    const changes = primary.evidence.verifiedRepair?.changes ?? [];
    assert.equal(changes.length, 1);
    assert.equal(changes[0].path, '/components/2/pos');
    const candidate = applyVerifiedRepair(diagram, primary, 'architecture', 'optional-component-position', changes);
    assert.equal((await validate(candidate, 'standard')).ok, true);
  }

  const conflicting = {
    meta: { viewBox: [500, 240] },
    components: [
      ...[['left', 0], ['right', 300], ['middle', 150]].map(([id, x]) =>
        ({ id, type: 'backend', label: id, pos: [x, 0], size: [200, 100] })),
      { id: 'floor', type: 'backend', label: 'floor', pos: [0, 110], size: [500, 130] },
    ],
    connections: [],
  };
  const rejected = await validate(conflicting, 'standard');
  assert.equal(rejected.diagnostics.filter(({ code }) => code === 'layout/component-overlap').length, 2);
  for (const { evidence } of rejected.diagnostics) {
    assert.equal(evidence.verifiedRepair, undefined);
    assert.equal(evidence.verifiedRepairAt, undefined);
  }
});

test('Architecture moves the farther endpoint only for an isolated short direct label gap', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'client', type: 'frontend', label: 'Client', pos: [45, 55], size: [180, 72] },
    { id: 'gateway', type: 'cloud', label: 'Gateway', pos: [310, 55], size: [220, 72] },
  ]);
  delete diagram.meta.viewBox;
  diagram.meta.quality_profile = 'showcase';
  diagram.connections = [{ from: 'client', to: 'gateway', label: '登录 · 配对 · 加密帧', id: 'login' }];
  rewrite(input, diagram);
  const issue = failedDiagnostic(await validate(input, cwd), 'composition/label-gap');
  assert.equal(issue.evidence.clearGapPx, 85);
  assert.equal(issue.evidence.minimumGapPx, 122);
  const candidate = applyVerifiedRepair(diagram, issue, 'architecture', 'optional-component-position', [
    { op: 'replace', path: '/components/1/pos', value: [347, 55] },
  ]);
  assert.deepEqual(candidate.connections, diagram.connections);
  rewrite(input, candidate);
  assert.equal((await validate(input, cwd)).ok, true);
  const layout = await runCliInProcess(['validate', 'architecture', input, '--layout-json'], { cwd });
  assert.equal(layout.status, 0, layout.stdout + layout.stderr);
  const { points } = JSON.parse(layout.stdout).connections[0];
  assert.equal(points.length, 2);
  assert.equal(points[1][0] - points[0][0], 122);

  diagram.meta.viewBox = [550, 320];
  rewrite(input, diagram);
  const pinned = failedDiagnostic(await validate(input, cwd), 'composition/label-gap');
  assert.equal(pinned.evidence.verifiedRepair, undefined);
});

test('standard overlap repair keeps deployment ownership regions disjoint', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [640, 360], engineering_profile: 'deployment-ownership' },
    components: [
      { id: 'a', type: 'backend', label: 'A', tag: 'Ops', pos: [80, 80], size: [120, 80] },
      { id: 'b', type: 'backend', label: 'B', tag: 'Ops', pos: [85, 80], size: [120, 80] },
      { id: 'c', type: 'backend', label: 'C', tag: 'Ops', pos: [350, 80], size: [120, 80] },
    ],
    boundaries: [
      { label: 'West', kind: 'region', wraps: ['a', 'b'], pad: 22 },
      { label: 'East', kind: 'region', wraps: ['c'], pad: 40 },
      { label: 'Private', kind: 'security-group', wraps: ['c'], pad: 12 },
    ],
    connections: [],
  };
  const original = await validate(diagram, 'standard');
  const overlap = failedDiagnostic(original, 'layout/component-overlap');
  assert.deepEqual(original.diagnostics.map(({ code }) => code), ['layout/component-overlap']);

  const rightwardCandidate = structuredClone(diagram);
  rightwardCandidate.components[1].pos = [208, 80];
  const rightward = await validate(rightwardCandidate, 'standard');
  assert.equal(rightward.ok, false);
  assert.ok(rightward.diagnostics.some(({ message }) =>
    /"West" and boundary "East" final frames partially overlap/.test(message)), JSON.stringify(rightward.diagnostics));

  assert.ok(overlap.supportedFixes.length > 0, JSON.stringify(overlap));
  for (const fix of positionSuggestions(overlap)) {
    const edit = fix.match(/^move component "([^"]+)" pos to (\[\d+, \d+\])/);
    assert.ok(edit, fix);
    const candidate = structuredClone(diagram);
    candidate.components.find(({ id }) => id === edit[1]).pos = JSON.parse(edit[2]);
    const repaired = await validate(candidate, 'standard');
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('overlap repair leaves an unrelated pinned connection label clear and respects the scene probe limit', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'source', type: 'backend', label: 'Source', pos: [80, 100], size: [120, 80] },
    { id: 'target', type: 'backend', label: 'Target', pos: [90, 100], size: [120, 80] },
    { id: 'log', type: 'backend', label: 'Log', pos: [390, 30], size: [120, 80] },
    { id: 'audit', type: 'database', label: 'Audit', pos: [390, 240], size: [120, 80] },
  ]);
  diagram.connections = [{ from: 'log', to: 'audit', label: 'Audit', labelAt: [318, 139] }];
  rewrite(input, diagram);
  const result = await validate(input, cwd, '--quality', 'showcase');
  const issue = result.diagnostics.find(({ code }) => code === 'layout/component-overlap');
  assert.ok(issue?.supportedFixes.length, JSON.stringify(result.diagnostics));
  for (const fix of positionSuggestions(issue)) {
    const edit = fix.match(/^move component "([^"]+)" pos to (\[.*?\])/);
    assert.ok(edit, fix);
    const components = diagram.components.map(component =>
      component.id === edit[1] ? { ...component, pos: JSON.parse(edit[2]) } : component);
    rewrite(input, { ...diagram, components });
    const repaired = await validate(input, cwd, '--quality', 'showcase');
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }

  diagram.meta.viewBox = [640, 620];
  for (let i = 0; i < 21; i += 1) {
    diagram.components.push({
      id: `extra-${i}`, type: 'backend', label: `Extra ${i + 1}`,
      pos: [24 + (i % 7) * 84, 360 + Math.floor(i / 7) * 72], size: [72, 60],
    });
  }
  rewrite(input, diagram);
  const large = failedDiagnostic(await validate(input, cwd, '--quality', 'showcase'), 'layout/component-overlap');
  assert.deepEqual(large.supportedFixes, []);

  diagram.components[1].pos = [208, 100];
  rewrite(input, diagram);
  const blocked = await validate(input, cwd, '--quality', 'showcase');
  assert.ok(blocked.diagnostics.some(({ code }) => code === 'architecture/connection-label-overlap'));
});

test('a label pinned onto its destination gets a source-addressed repair beside the connection', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'query', type: 'frontend', label: 'Audit console', pos: [60, 140], size: [120, 80] },
    { id: 'db', type: 'database', label: 'Audit database', pos: [335, 140], size: [120, 80] },
  ], [710, 340]);
  diagram.meta.quality_profile = 'showcase';
  diagram.connections = [{
    id: 'query-db', from: 'query', to: 'db', label: 'audit reference', labelAt: [385, 172], labelDy: 120,
  }];
  rewrite(input, diagram);
  const diagnosis = (await validate(input, cwd)).diagnostics.find(d => d.code === 'architecture/connection-label-overlap');
  assert.equal(diagnosis?.subject.id, 'query-db');
  assert.equal(diagnosis.subject.index, 0);
  assert.equal(diagnosis.evidence.verifiedRepair, undefined, 'labelDy keeps this anchor pinned');
  const edit = diagnosis.supportedFixes[0]?.match(/^set \/connections\/0\/labelAt to (\[.*\])$/);
  assert.ok(edit, JSON.stringify(diagnosis));
  const [x, y] = JSON.parse(edit[1]);
  assert.ok(x > 180 && x < 335 && Math.abs(y - 180) <= 14, 'the label stays close to its connection');
  diagram.connections[0].labelAt = [x, y];
  rewrite(input, diagram);
  assert.ok((await validate(input, cwd)).ok);
});

test('connection label overlap guidance stays clear of an unrelated route', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [710, 340] },
    components: [
      { id: 'query', type: 'frontend', label: 'Audit console', pos: [60, 140], size: [120, 80] },
      { id: 'db', type: 'database', label: 'Audit database', pos: [335, 140], size: [120, 80] },
      { id: 'producer', type: 'backend', label: 'Producer', pos: [195, 204], size: [120, 60] },
      { id: 'consumer', type: 'backend', label: 'Consumer', pos: [540, 204], size: [120, 60] },
    ],
    connections: [
      { from: 'query', to: 'db', label: 'audit reference', labelAt: [385, 172] },
      { from: 'producer', to: 'consumer', route: 'straight', fromSide: 'right', toSide: 'left' },
    ],
  };
  const blocked = structuredClone(diagram);
  blocked.connections[0].labelAt = [385, 234];
  failedDiagnostic(await validate(blocked), 'composition/label-route-clearance');

  const issue = failedDiagnostic(await validate(diagram), 'architecture/connection-label-overlap');
  assert.match(issue.message, /label rect: \[/);
  assert.match(issue.message, /component "db" rect: \[/);
  assert.doesNotMatch(issue.message, /\[385, 234\]/);
  assert.doesNotMatch(issue.message, /set labelD[xy]\b/);
  const coordinates = text => [...text.matchAll(/set (?:\/connections\/0\/)?labelAt (?:to )?(\[[^\]]+\])/g)]
    .map(([, point]) => JSON.parse(point));
  const structured = issue.supportedFixes.flatMap(coordinates);
  assert.ok(structured.length > 0, JSON.stringify(issue));
  const prose = coordinates(issue.message);
  assert.deepEqual(prose[0], structured[0]);
  for (const labelAt of [...prose, ...structured.slice(1)]) {
    diagram.connections[0].labelAt = labelAt;
    const repaired = await validate(diagram);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('a label pinned onto its destination can move beside a downward connection', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [500, 440] },
    components: [
      { id: 'a', type: 'backend', label: 'Source', pos: [80, 40], size: [120, 80] },
      { id: 'b', type: 'backend', label: 'Destination', pos: [80, 300], size: [120, 80] },
    ],
    connections: [{
      from: 'a', to: 'b', fromSide: 'bottom', toSide: 'top', label: 'audit', labelAt: [140, 340],
    }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'architecture/connection-label-overlap');
  const move = issue.supportedFixes.map(fix => fix.match(/^set \/connections\/0\/labelAt to (\[[^\]]+\])$/)).find(Boolean);
  assert.ok(move, JSON.stringify(issue));
  const inline = inlineDiagramDiagnostic(issue, '/panels/0/blocks/0', diagram);
  assert.equal(inline.pointer, '/panels/0/blocks/0/spec/connections/0/labelAt');
  assert.ok(inline.supportedFixes.includes(`set ${inline.pointer} to ${move[1]}`));
  const relative = structuredClone(diagram);
  delete relative.connections[0].labelAt;
  relative.connections[0].labelDy = 230;
  const relativeIssue = failedDiagnostic(await validate(relative), 'architecture/connection-label-overlap');
  assert.equal(relativeIssue.subject.path, '/connections/0');
  const [x, y] = JSON.parse(move[1]);
  assert.ok(x !== 140 && y > 120 && y < 300, 'the label stays beside the vertical segment');
  diagram.connections[0].labelAt = [x, y];
  const repaired = await validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('connection label overlap fixes account for routes that change when the label moves', async t => {
  const validate = showcaseArchitecture(t);
  // Moving the first label out of component "a" opens a new corridor for b -> c.
  const diagram = {
    components: [
      ['a', [70, 56]], ['b', [260, 56]], ['c', [70, 160]], ['e', [450, 56]],
    ].map(([id, pos]) => ({ id, type: 'backend', label: id, pos, size: [110, 54] })),
    connections: [
      { from: 'a', to: 'c', label: 'ac', labelAt: [120, 79] },
      { from: 'b', to: 'c', label: 'bc' },
      { from: 'c', to: 'e', label: 'ce' },
    ],
  };
  const automatic = { ...structuredClone(diagram), layout: { mode: 'auto' } };
  delete automatic.components[3].pos;
  const fixedCanvas = { ...structuredClone(diagram), layout: { mode: 'auto' }, meta: { viewBox: [600, 280] } };
  delete fixedCanvas.connections[0].labelAt;
  fixedCanvas.connections[0].labelDy = 60;

  for (const [name, input] of [
    ['manual placement', diagram],
    ['automatic placement with an inferred component', automatic],
    ['automatic placement on a fixed canvas with no initial pin', fixedCanvas],
  ]) {
    await t.test(name, async () => {
      const issue = failedDiagnostic(await validate(input), 'architecture/connection-label-overlap');
      const fixes = [issue.message, ...issue.supportedFixes].flatMap(text =>
        [...text.matchAll(/set (?:\/connections\/0\/)?labelAt (?:to )?(\[[^\]]+\])/g)].map(([, point]) => point));
      for (const point of new Set(fixes)) {
        const edited = structuredClone(input);
        edited.connections[0].labelAt = JSON.parse(point);
        const repaired = await validate(edited);
        assert.ok(repaired.ok, `${point}: ${JSON.stringify(repaired.diagnostics)}`);
      }
      if (!fixes.length) {
        assert.deepEqual(issue.supportedFixes, []);
        assert.match(issue.message, /adjust labelDx\/labelDy\/labelSegment or set labelAt/i);
      }
    });
  }
});

function assertLabelBesideFirstRoute(layout, fix) {
  const route = prepareCrossingPath(roundedPathSegments(layout.connections[0].points, 8));
  const clearance = drawnPathRectClearance(route, layout.labels[0]);
  assert.ok(clearance >= 2 && clearance <= 20, `${fix} is ${clearance}px from its rerouted connection`);
}

test('a grid label repair checks pins and offsets on their respective routes', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'a', type: 'backend', label: 'Gateway', sublabel: 'Forward request', row: 0, col: 0 },
    { id: 'b', type: 'backend', label: 'Worker', sublabel: 'Return results', row: 1, col: 0 },
  ]);
  delete diagram.meta.viewBox;
  diagram.meta.quality_profile = 'showcase';
  diagram.layout = { mode: 'grid' };
  const edge = { from: 'a', to: 'b', label: 'Pass', labelDx: -25, labelDy: -70 };
  diagram.connections = [edge];
  rewrite(input, diagram);
  const check = () => validate(input, cwd, '--quality', 'showcase', '--layout-json');
  const issue = failedDiagnostic(await check(), 'architecture/connection-label-overlap');
  const pins = [issue.message, ...issue.supportedFixes].flatMap(text =>
    [...text.matchAll(/set (?:\/connections\/0\/)?labelAt (?:to )?(\[[^\]]+\])/g)].map(([, point]) => point));
  const offset = issue.message.match(/set labelDy (-?\d+)/);
  assert.ok(pins.length && offset, 'both the fixed and adaptive grid have room for a repair');
  const edits = [...new Set(pins)].map(point => ({ labelAt: JSON.parse(point) }));
  for (const edit of [...edits, { labelDy: Number(offset[1]) }]) {
    diagram.connections = [{ ...edge, ...edit }];
    rewrite(input, diagram);
    const repaired = await check();
    assert.notEqual(repaired.ok, false, JSON.stringify(repaired.diagnostics));
    assertLabelBesideFirstRoute(repaired, JSON.stringify(edit));
  }
});

test('an automatic architecture label repair rejects a pin detached by rerouting', async t => {
  const { cwd, input, diagram } = setup(t, [
    [84, 66], undefined, [92, 230], [320, 222],
  ].map((pos, index) => ({
    id: `n${index}`, type: 'backend', label: `Node${index}`, pos, size: [110, 58],
  })));
  delete diagram.meta.viewBox;
  diagram.meta.quality_profile = 'showcase';
  diagram.layout = { mode: 'auto' };
  diagram.connections = [
    { id: 'e0', from: 'n2', to: 'n1', label: 'e0', labelAt: [142, 254] },
    { id: 'e1', from: 'n0', to: 'n3', label: 'e1' },
    { id: 'e2', from: 'n1', to: 'n3', label: 'e2' },
    { id: 'e3', from: 'n3', to: 'n2', label: 'e3' },
  ];
  rewrite(input, diagram);
  const original = await validate(input, cwd, '--quality', 'showcase', '--layout-json');
  const issue = failedDiagnostic(original, 'architecture/connection-label-overlap');
  const coordinates = text => [...text.matchAll(/set (?:\/connections\/0\/)?labelAt (?:to )?(\[[^\]]+\])/g)]
    .map(([, point]) => JSON.parse(point));
  assert.match(issue.supportedFixes[0], /^if those connection label anchors are flexible/);
  assert.ok(issue.supportedFixes.some(fix => /^set \/connections\/0\/labelAt to /.test(fix)));
  const suggested = issue.supportedFixes.flatMap(coordinates);
  for (const [x, y] of coordinates(issue.message)) {
    assert.ok(suggested.some(([fixX, fixY]) => fixX === x && fixY === y),
      `[${x}, ${y}] is missing from the structured fixes`);
  }
  if (!suggested.length) {
    assert.deepEqual(issue.supportedFixes, []);
    assert.match(issue.message, /adjust labelDx\/labelDy\/labelSegment or set labelAt/i);
  }
  for (const [x, y] of suggested) {
    diagram.connections[0].labelAt = [x, y];
    rewrite(input, diagram);
    const pinned = await validate(input, cwd, '--quality', 'showcase', '--layout-json');
    assert.notEqual(pinned.ok, false, JSON.stringify(pinned.diagnostics));
    assertLabelBesideFirstRoute(pinned, `[${x}, ${y}]`);
  }
});

test('an architecture label blocked at the route midpoint gets a verified obstacle placement', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'a', pos: [40, 120], size: [110, 50] },
    { id: 'b', pos: [500, 120], size: [110, 50] },
    { id: 'c', pos: [190, 171], size: [80, 50] },
    { id: 'd', pos: [300, 78], size: [90, 62] },
    { id: 'e', pos: [300, 154], size: [90, 50] },
  ].map(component => ({ ...component, label: component.id, type: 'backend' })), [680, 380]);
  diagram.connections = [{ id: 'ab', from: 'a', to: 'b', label: 'uses', route: 'straight', labelAt: [230, 190] }];
  rewrite(input, diagram);
  const issue = failedDiagnostic(await validate(input, cwd, '--quality', 'showcase'), 'architecture/connection-label-overlap');
  const points = [...issue.message.matchAll(/set labelAt (\[[^\]]+\])/g)].map(([, point]) => point);
  assert.ok(points.length >= 1, issue.message);
  assert.deepEqual(issue.supportedFixes.filter(fix => fix.startsWith('set /connections/0/labelAt to ')),
    points.map(point => `set /connections/0/labelAt to ${point}`));
  for (const point of points) {
    diagram.connections[0].labelAt = JSON.parse(point);
    rewrite(input, diagram);
    const repaired = await validate(input, cwd, '--quality', 'showcase', '--with-layout');
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
    const { connections, labels, components } = repaired.layout;
    const connection = connections.find(({ from, to }) => from === 'a' && to === 'b');
    const [label] = labels;
    assert.ok(connection, 'the layout includes the route for ab');
    assert.deepEqual(label.labelAt, diagram.connections[0].labelAt.map(Math.round));
    const gap = drawnPathRectClearance(prepareCrossingPath(roundedPathSegments(connection.points, 8)), label);
    const strokeGap = gap - routeStrokeWidth(diagram.connections[0]) / 2;
    assert.ok(strokeGap >= 2 && gap <= 20, `${point} is ${strokeGap}px from the stroke of ab`);
    for (const component of components) {
      assert.ok(!rectsOverlap(label, component), `${point} overlaps component ${component.id}`);
    }
  }
});

test('an architecture label repair stays beside the vertical run of an elbow route', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [800, 480] },
    components: [
      { id: 'a', label: 'A', type: 'backend', pos: [100, 100], size: [100, 80] },
      { id: 'b', label: 'B', type: 'backend', pos: [400, 280], size: [100, 80] },
    ],
    connections: [{
      from: 'a', to: 'b', fromSide: 'right', toSide: 'left', via: [[300, 140], [300, 320]],
      label: 'audit', labelAt: [450, 320],
    }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'architecture/connection-label-overlap');
  assert.match(issue.supportedFixes[0], /^set \/connections\/0\/labelAt to /);
  const coordinates = text => [...text.matchAll(/set (?:\/connections\/0\/)?labelAt (?:to )?(\[[^\]]+\])/g)]
    .map(([, point]) => JSON.parse(point));
  const structured = issue.supportedFixes.flatMap(coordinates);
  for (const [x, y] of [...structured, ...coordinates(issue.message)]) {
    const gap = Math.abs(x - 300) - issue.evidence.labelRect.width / 2;
    assert.ok(gap >= 2 && gap <= 20 && y > 150 && y < 310, `[${x}, ${y}] should clear the vertical stroke`);
    diagram.connections[0].labelAt = [x, y];
    const repaired = await validate(diagram);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('a connection label repair stays clear of its arrowhead', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [640, 360] },
    components: [
      { id: 'a', type: 'backend', label: 'Source', pos: [80, 130], size: [120, 80] },
      { id: 'b', type: 'backend', label: 'Destination', pos: [266, 130], size: [120, 80] },
    ],
    connections: [{ from: 'a', to: 'b', width: 2.4, label: 'sample label', labelAt: [320, 160] }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'architecture/connection-label-overlap');
  assert.ok(!issue.supportedFixes.includes('set /connections/0/labelAt to [233, 160]'), JSON.stringify(issue));
  diagram.connections[0].labelAt = [233, 160];
  const masked = await validate(diagram);
  assert.ok(masked.ok, JSON.stringify(masked.diagnostics));
  assert.ok(masked.composition.issues.some(({ code }) => code === 'composition/label-arrowhead-mask'),
    JSON.stringify(masked.composition.issues));
});

test('architecture overlap repairs account for text on a fixed showcase canvas', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: { viewBox: [2800, 600] },
    components: [
      { id: 'a', type: 'backend', label: 'Source', pos: [40, 40], size: [120, 80] },
      { id: 'b', type: 'backend', label: 'Destination', pos: [90, 40], size: [120, 80] },
    ],
    connections: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'layout/component-overlap');
  assert.deepEqual(issue.supportedFixes, []);
  diagram.components[1].pos = [320, 40];
  failedDiagnostic(await validate(diagram), 'composition/desktop-readability');
});

test('a connection label repair stays clear of the explicit legend', async t => {
  const validate = showcaseArchitecture(t);
  const diagram = {
    meta: {
      viewBox: [640, 360],
      legend: { mode: 'auto', entries: { backend: { label: 'Build' } } },
    },
    components: [
      { id: 'a', type: 'backend', label: 'Release', pos: [70, 172], size: [100, 80] },
      { id: 'b', type: 'backend', label: 'Authorize', pos: [210, 172], size: [100, 80] },
    ],
    connections: [{
      from: 'a', to: 'b', fromSide: 'bottom', toSide: 'bottom', via: [[120, 356], [260, 356]],
      label: 'production release authorization', labelAt: [124, 210],
    }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'architecture/connection-label-overlap');
  assert.ok(issue.supportedFixes.length, JSON.stringify(issue));
  for (const fix of issue.supportedFixes) {
    const edit = fix.match(/^set \/connections\/0\/labelAt to (\[[^\]]+\])$/);
    assert.ok(edit, fix);
    diagram.connections[0].labelAt = JSON.parse(edit[1]);
    const repaired = await validate(diagram);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }

  diagram.connections[0].labelAt = [190, 346];
  failedDiagnostic(await validate(diagram), 'legend/content-overlap');

  diagram.connections[0].labelAt = [120, 270];
  const repaired = await validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('overlap repair can grow the automatic canvas and keeps the result readable', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'a', type: 'backend', label: 'Source', pos: [10, 10], size: [200, 140] },
    { id: 'b', type: 'backend', label: 'Destination', pos: [12, 12], size: [200, 140] },
  ]);
  delete diagram.meta.viewBox;
  diagram.meta.quality_profile = 'showcase';
  rewrite(input, diagram);
  const issue = (await validate(input, cwd)).diagnostics.find(({ code }) => code === 'layout/component-overlap');
  const move = positionSuggestions(issue)[0].match(/^move component "([^"]+)" pos to (\[.*?\])/);
  assert.ok(move, JSON.stringify(issue));
  const component = diagram.components.find(({ id }) => id === move[1]);
  assert.ok(component, move[0]);
  rewrite(input, { ...diagram, components: [diagram.components[1]] });
  const baseline = await validate(input, cwd, '--with-layout');
  assert.ok(baseline.ok, JSON.stringify(baseline.diagnostics));

  component.pos = JSON.parse(move[2]);
  rewrite(input, diagram);
  const repaired = await validate(input, cwd, '--with-layout');
  assert.equal(repaired.ok, true, JSON.stringify(repaired.diagnostics));
  assert.equal(rectsOverlap(...repaired.layout.components, 8), false);
  assert.ok(repaired.layout.viewBox.some((size, axis) => size > baseline.layout.viewBox[axis]));
});

test('overlap diagnostics do not recommend moving an endpoint of a pinned waypoint route', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'a', type: 'backend', label: 'A', pos: [40, 40], size: [120, 80] },
    { id: 'b', type: 'backend', label: 'B', pos: [40, 40], size: [120, 80] },
    { id: 'c', type: 'backend', label: 'C', pos: [360, 140], size: [120, 80] },
  ]);
  diagram.meta.quality_profile = 'showcase';
  diagram.connections = [{ from: 'b', to: 'c', fromSide: 'bottom', toSide: 'left', via: [[100, 180]] }];
  rewrite(input, diagram);
  const diagnosis = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-overlap');
  assert.ok(diagnosis?.supportedFixes.length, JSON.stringify(diagnosis));
  for (const fix of positionSuggestions(diagnosis)) {
    const edit = fix.match(/^move component "a" pos to (\[.*?\])/);
    assert.ok(edit, fix);
    diagram.components[0].pos = JSON.parse(edit[1]);
    rewrite(input, diagram);
    const repaired = await validate(input, cwd, '--with-layout');
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
    assert.deepEqual(repaired.layout.components.find(({ id }) => id === 'b').pos, [40, 40]);
    assert.ok(repaired.layout.connections[0].points.some(([x, y]) => x === 100 && y === 180));
  }

  diagram.components[0].pos = [40, 40];
  diagram.connections.push({ from: 'a', to: 'c', fromSide: 'right', toSide: 'top', via: [[420, 80]] });
  rewrite(input, diagram);
  const pinned = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-overlap');
  assert.deepEqual(pinned?.supportedFixes, []);
  assert.match(pinned.message, /pinned routes/);
});

test('overlap repair can move the other component without blocking a pinned route', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'a', type: 'backend', label: 'A', pos: [240, 180], size: [120, 80] },
    { id: 'b', type: 'backend', label: 'B', pos: [240, 180], size: [120, 80] },
    { id: 'c', type: 'backend', label: 'C', pos: [460, 30], size: [120, 80] },
  ]);
  diagram.connections = [{ from: 'b', to: 'c', fromSide: 'top', toSide: 'left', via: [[300, 70]] }];
  rewrite(input, diagram);
  const issue = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-overlap');
  assert.ok(issue?.supportedFixes.length);
  for (const fix of positionSuggestions(issue)) {
    const edit = fix.match(/^move component "a" pos to (\[\d+, \d+\])/);
    assert.ok(edit, fix);
    const pos = JSON.parse(edit[1]);
    assert.notDeepEqual(pos, [240, 92], 'the upper option crosses the route from B to C');
    diagram.components[0].pos = pos;
    rewrite(input, diagram);
    const repaired = await validate(input, cwd);
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  }
});

test('when moving the later component exposes a short route, a bounded fallback can move the other endpoint', async t => {
  const { cwd, input, diagram } = setup(t, [
    { id: 'source', type: 'database', label: 'Source ledger', pos: [55, 170], size: [120, 80] },
    { id: 'export', type: 'backend', label: 'Archive export', pos: [505, 170], size: [120, 80] },
    { id: 'mirror', type: 'database', label: 'Archive mirror', pos: [510, 170], size: [120, 80] },
    { id: 'audit', type: 'database', label: 'Audit trail', pos: [510, 270], size: [120, 80] },
  ], [720, 390]);
  diagram.meta.quality_profile = 'showcase';
  diagram.connections = [
    { from: 'source', to: 'export', label: 'export batch' },
    { from: 'export', to: 'mirror' },
    { from: 'export', to: 'audit' },
  ];
  rewrite(input, diagram);
  const diagnosis = (await validate(input, cwd)).diagnostics.find(d => d.code === 'layout/component-overlap');
  const edit = positionSuggestions(diagnosis)[0].match(/^move component "export" pos to (\[[^\]]+\])/);
  assert.ok(edit, JSON.stringify(diagnosis));
  diagram.components[1].pos = JSON.parse(edit[1]);
  rewrite(input, diagram);
  const repaired = await validate(input, cwd);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});
