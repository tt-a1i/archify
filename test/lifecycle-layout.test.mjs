// Lifecycle v3: geometry follows from mainPath and transitions alone. These
// checks render small public inputs and inspect the artifact, so they hold the
// layout contract (rows, arcs, shared exits) rather than exact coordinates.

import { runCliInProcess, runRendererInProcess } from './helpers/cli.mjs';
import { failedDiagnostic, renderedArrowheadMasks, fastShowcase } from './helpers/showcase-validation.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { nodeLabelLayout } from '../archify/renderers/shared/text-fit.mjs';
import { analyzeSvgPath } from '../archify/renderers/shared/svg-path-analysis.mjs';
import { prepareCrossingPath, visibleCrossings } from '../archify/renderers/shared/route-crossings.mjs';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-lifecycle-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

let counter = 0;
async function render(doc, env = process.env) {
  counter += 1;
  const input = path.join(tmp, `case-${counter}.json`);
  const output = path.join(tmp, `case-${counter}.html`);
  fs.writeFileSync(input, JSON.stringify({ ...doc, meta: { ...doc.meta, output: `case-${counter}.html` } }));
  const result = await runRendererInProcess([path.join(skillRoot, 'renderers/lifecycle/render-lifecycle.mjs'), input, output], { env });
  if (result.status !== 0) return { code: result.status ?? 1, stderr: result.stderr };
  const html = fs.readFileSync(output, 'utf8');
  const check = checkRenderOutputHtml(html);
  assert.equal(check.ok, true, JSON.stringify(check.checks.filter(({ ok }) => !ok)));
  return { code: 0, html, svg: html.match(/<svg\b[\s\S]*?<\/svg>/)[0], check };
}

const state = (id, type = 'active', label = id) => ({ id, type, label });
const base = (overrides) => ({
  schema_version: 3,
  diagram_type: 'lifecycle',
  meta: { title: 'Lifecycle', quality_profile: 'showcase' },
  ...overrides,
});

test('lifecycle reports each duplicate state at its authored id', async t => {
  const validate = fastShowcase(t, 'lifecycle');
  const receipt = await validate({
    states: [state('start'), state('end'), state('start'), state('start')],
    mainPath: ['start', 'end'], transitions: [{ from: 'start', to: 'end' }],
  });
  assert.equal(receipt.ok, false);
  const issues = receipt.diagnostics.filter(({ code }) => code === 'lifecycle/duplicate-state');
  assert.deepEqual(issues.map(({ subject, evidence }) => ({ path: subject.path, ...evidence })), [2, 3].map(index => ({
    path: `/states/${index}/id`, id: 'start', firstPath: '/states/0/id', duplicatePath: `/states/${index}/id`,
  })));
  assert.ok(issues.every(({ message }) => message === 'State ids must be unique.'));
});

function points(svg, from, to) {
  const tag = [...svg.matchAll(/<path [^>]*data-edge-from="([^"]+)" data-edge-to="([^"]+)"[^>]*data-composition-points="([^"]+)"/g)]
    .find((match) => match[1] === from && match[2] === to);
  assert.ok(tag, `route ${from} -> ${to}`);
  return tag[3].split(';').map((pair) => pair.split(',').map(Number));
}
function allPoints(svg, from, to) {
  return [...svg.matchAll(/<path [^>]*data-edge-from="([^"]+)" data-edge-to="([^"]+)"[^>]*data-composition-points="([^"]+)"/g)]
    .filter((match) => match[1] === from && match[2] === to)
    .map((match) => match[3].split(';').map((pair) => pair.split(',').map(Number)));
}
function assertNoCrossings(svg) {
  const routes = [...svg.matchAll(/<path [^>]*data-composition-points="[^"]+"[^>]* d="([^"]+)"/g)]
    .flatMap(([, d]) => analyzeSvgPath(d).subpaths.map(path => prepareCrossingPath(path.commands)));
  assert.ok(routes.length > 1);
  for (const [i, route] of routes.entries()) {
    for (const peer of routes.slice(0, i)) {
      assert.deepEqual(visibleCrossings(route, peer), [],
        'no interior crossings, even on halo paths and branches with a common endpoint');
    }
  }
}
function box(svg, id) {
  const group = svg.match(new RegExp(`data-node-id="${id}"[\\s\\S]*?<rect x="([\\d.-]+)" y="([\\d.-]+)" width="([\\d.]+)" height="([\\d.]+)"`));
  return { x: Number(group[1]), y: Number(group[2]), width: Number(group[3]), height: Number(group[4]) };
}

function edgePath(svg, id) {
  const tags = [...svg.matchAll(new RegExp(`<path [^>]*data-edge-id="${id}"[^>]*>`, 'g'))];
  assert.equal(tags.length, 1, `one visible route for ${id}`);
  return tags[0][0];
}
function edgeLabels(svg) {
  return [...svg.matchAll(/<g data-detail="(?:context|fine)" [^>]*data-edge-id="([^"]+)"[^>]*>[\s\S]*?<\/g>/g)]
    .map((match) => ({ id: match[1], markup: match[0] }));
}

function labelRect(markup) {
  const [, x, y, width, height] = markup.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/).map(Number);
  return { x, y, width, height };
}

test('bundled examples pass the showcase artifact check without crossings', async () => {
  for (const name of ['agent-run.lifecycle.json', 'deployment-release.lifecycle.json']) {
    const doc = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', name), 'utf8'));
    const result = await render(doc);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
    assert.equal(result.check.composition.metrics.properCrossings, 0, name);
    assert.equal(result.check.composition.metrics.resolvedCrossovers, 0, name);
  }
});

test('Standard fits every main-path sublabel when preferred details would exceed the desktop width', async () => {
  const mainPath = ['Queued', 'Build', 'Test', 'Deploy', 'Complete'];
  const sublabel = 'Wait for worker capacity and approval.';
  const doc = base({
    meta: { title: 'Build lifecycle', quality_profile: 'standard' },
    mainPath,
    states: mainPath.map(id => ({ ...state(id), sublabel })),
    transitions: mainPath.slice(1).map((to, i) => ({ from: mainPath[i], to })),
  });
  const { svg, code, stderr } = await render(doc);
  assert.equal(code, 0, stderr);
  for (const id of mainPath) {
    const card = svg.split(`data-node-id="${id}"`)[1].split('data-node-id=')[0];
    const detail = card.match(/<text data-detail="context"[^>]*font-size="([\d.]+)"[^>]*>(.*?)<\/text>/);
    assert.equal(detail?.[2].replace(/<[^>]+>/g, ''), sublabel, id);
    assert.ok(Number(detail[1]) >= 8, id);
  }

  // Standard keeps the preferred size when the same copy has room.
  const roomy = await render({ ...doc, mainPath: mainPath.slice(0, 3),
    states: doc.states.slice(0, 3), transitions: doc.transitions.slice(0, 2) });
  assert.equal(roomy.code, 0, roomy.stderr);
  assert.equal(roomy.svg.match(/<text data-detail="context"[^>]*font-size="10"[^>]*>Wait for worker/g)?.length, 3);
});

test('a lower state aligns its eligible complete return-port group', async () => {
  const doc = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'agent-run.lifecycle.json'), 'utf8'));
  const result = await render(doc);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  for (const [from, to] of [['reviewing', 'blocked'], ['blocked', 'reviewing']]) {
    const route = points(result.svg, from, to);
    assert.ok(route.every(([x]) => x === route[0][0]), `${from} -> ${to} is straight`);
  }
});

test('main path is one row, loops arc above it and other states sit one row per step below', async () => {
  const result = await render(base({
    mainPath: ['draft', 'review', 'done'],
    states: [state('draft', 'start'), state('review', 'decision'), state('done', 'success'), state('hold', 'waiting'), state('archived', 'neutral')],
    transitions: [
      { from: 'draft', to: 'review', label: 'submit' },
      { from: 'review', to: 'done', label: 'approve' },
      { from: 'review', to: 'draft', label: 'changes' },
      { from: 'review', to: 'hold', label: 'needs info' },
      { from: 'hold', to: 'review', label: 'info added' },
      { from: 'hold', to: 'archived', label: 'expired' },
    ],
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  const [draft, review, done, hold, archived] = ['draft', 'review', 'done', 'hold', 'archived'].map((id) => box(result.svg, id));
  assert.equal(draft.y, review.y);
  assert.equal(review.y, done.y);
  assert.ok(draft.x < review.x && review.x < done.x);
  assert.ok(hold.y > review.y + review.height, 'branch state sits below the main path');
  assert.ok(archived.y > hold.y + hold.height, 'a state reached from a branch sits one row deeper');
  const loop = points(result.svg, 'review', 'draft');
  assert.ok(Math.min(...loop.map(([, y]) => y)) < review.y, 'a return to an earlier phase arcs above the row');
  assert.match(result.svg, /data-lifecycle-initial-marker/);
  assert.equal((result.svg.match(/style="fill: none" stroke-width="1"/g) || []).length, 2, 'done and archived are final');
});

test('a hidden spine note wraps without stretching the step or splitting its trigger', async () => {
  const step = { id: 'resume', from: 'idle', to: 'running', label: 'Resume', note: 'Restore the pending jobs in their original order' };
  const finish = { id: 'finish', from: 'running', to: 'done', label: 'Complete the remaining tasks', note: step.note };
  const { code, stderr, svg } = await render(base({
    mainPath: ['idle', 'running', 'done'], states: [state('idle', 'neutral'), state('running'), state('done', 'success')],
    transitions: [step, finish, { from: 'running', to: 'idle', label: 'Pause' }],
  }));
  assert.equal(code, 0, stderr);
  const idle = box(svg, 'idle');
  assert.ok(box(svg, 'running').x - idle.x - idle.width < 200, 'a short trigger should not need a gap two cards wide');
  const { markup } = edgeLabels(svg).find(label => label.id === step.id);
  assert.match(markup, />Resume<\/text>/);
  assert.ok(edgeLabels(svg).find(label => label.id === finish.id).markup.includes('>' + finish.label + '</text>'),
    'a visible trigger wider than the note wrap target stays on one line');
  const note = markup.match(/<text data-detail="fine"[^>]*>([\s\S]*?)<\/text>/)[1];
  assert.match(note, /<tspan/);
  assert.equal(note.replace(/<[^>]+>/g, ''), step.note);
  assertNoCrossings(svg);
});

test('rollback rows fit within a card height of each other without bending straight exits', async () => {
  const transitions = [
    { from: 'init', to: 'run', label: 'Create' }, { from: 'run', to: 'done', label: 'Commit' },
    { from: 'run', to: 'undo', label: 'Commit failed' },
    { from: 'undo', to: 'failed', label: 'Restored' }, { from: 'undo', to: 'pending', label: 'Retry' },
  ];
  const lifecycle = base({
    mainPath: ['init', 'run', 'done'],
    states: [state('init', 'start'), state('run'), state('done', 'success'),
      state('undo'), state('failed', 'failure'), state('pending', 'waiting')],
    transitions,
  });
  const { code, stderr, svg } = await render(lifecycle);
  assert.equal(code, 0, stderr);
  for (const { from, to, label } of transitions) {
    assert.equal(points(svg, from, to).length, 2, label);
    assert.ok(svg.includes('>' + label + '</text>'));
    if (from === 'undo' || to === 'undo') {
      const upper = box(svg, from);
      const gap = box(svg, to).y - upper.y - upper.height;
      assert.ok(gap > 0 && gap <= upper.height, `${label} has a ${gap}px gap`);
    }
  }
  assert.equal((svg.match(/data-lifecycle-final-ring/g) || []).length, 3);
  assertNoCrossings(svg);

  const note = 'Restore the pending jobs in their original order and preserve the time and owner of the previous attempt.';
  const detailed = await render({ ...lifecycle, transitions: transitions.map(edge =>
    edge.from === 'init' || edge.to === 'undo' ? { ...edge, note } : edge) });
  assert.equal(detailed.code, 0, detailed.stderr);
  assert.equal(detailed.svg.replace(/<[^>]+>/g, '').split(note).length - 1, 2);
  for (const { from, to, label } of transitions) assert.equal(points(detailed.svg, from, to).length, 2, label);
  assertNoCrossings(detailed.svg);
});

test('parallel backward transitions reserve enough vertical space for both notes', async () => {
  const returns = [
    { id: 'override', from: 'review', to: 'intake', label: 'Revise', note: 'after a manual override' },
    { id: 'reopen', from: 'review', to: 'intake', label: 'Reopen', note: 'requested by the reviewer' },
  ];
  const result = await render(base({
    mainPath: ['intake', 'review'],
    states: [state('intake', 'start'), state('review')],
    transitions: [{ from: 'intake', to: 'review' }, ...returns],
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  const labels = edgeLabels(result.svg);
  for (const { id, note } of returns) {
    assert.ok(labels.find(label => label.id === id)?.markup.includes(`>${note}</text>`));
  }
  assert.equal(result.check.composition.metrics.resolvedCrossovers, 0);
});

test('a long retry condition leaves the return stroke visible between both corners', async () => {
  const label = '首次写收件箱失败或重放写失败（就绪超时除外）';
  const result = await render(mainPathDiagram(['a', 'b'], [{ id: 'retry', from: 'b', to: 'a', label }]));
  assert.equal(result.code, 0, result.stderr);
  const [, start, end] = points(result.svg, 'b', 'a');
  const caption = edgeLabels(result.svg).find(placed => placed.id === 'retry');
  assert.ok(caption.markup.includes(label));
  const rect = labelRect(caption.markup);
  assert.equal(start[1], end[1]);
  assert.ok(rect.y + rect.height <= start[1] - 4, 'the mask must clear the horizontal stroke');
});

test('nested retries and a lower self-loop keep their strokes clear of adjacent captions', async () => {
  const loops = [
    { id: 'again', from: 'b', to: 'b', label: 'Retry pending items' },
    { id: 'wait', from: 'b', to: 'b', label: 'Wait for changes' },
    { id: 'recheck', from: 'hold', to: 'hold', label: 'Review pending files' },
  ];
  const doc = mainPathDiagram(['a', 'b'], [{ from: 'a', to: 'hold', label: 'Defer' }, ...loops]);
  doc.states.push(state('hold', 'waiting'));
  const result = await render(doc);
  assert.equal(result.code, 0, result.stderr);
  const captions = edgeLabels(result.svg);
  for (const { id, from } of loops) {
    const railY = Number(edgePath(result.svg, id).match(/data-composition-points="[^;]+;[^,]+,([^;]+);/)[1]);
    const rect = labelRect(captions.find(placed => placed.id === id).markup);
    assert.ok(from === 'hold' ? rect.y >= railY + 4 : rect.y + rect.height <= railY - 4, id);
  }
});

test('parallel return labels share the width needed by their main-path gap', async () => {
  const returns = [
    { id: 'revise', from: 'b', to: 'a', label: 'Revise after review '.repeat(4) },
    { id: 'reopen', from: 'b', to: 'a', label: 'Reopen after retry. '.repeat(4) },
  ];
  const result = await render(base({
    mainPath: ['a', 'b'],
    states: [state('a', 'start', 'A'), state('b', 'active', 'B')],
    transitions: [{ from: 'a', to: 'b' }, ...returns],
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  for (const { id, label } of returns) {
    assert.ok(edgeLabels(result.svg).find(placed => placed.id === id)?.markup.includes(label.trimEnd()), id);
  }
  const width = Number(result.svg.match(/viewBox="0 0 (\d+) /)[1]);
  assert.ok(width <= 800, `the two return arcs should fit a single widened gap, got ${width}px`);
});

function mainPathDiagram(ids, arcs) {
  return base({
    mainPath: ids,
    states: ids.map(id => state(id, 'active', id.toUpperCase())),
    transitions: [...ids.slice(1).map((to, index) => ({ from: ids[index], to })), ...arcs],
  });
}

const reviewReturn = { from: 'b', to: 'a', label: 'rollback if the review deadline expires', note: 'confirm expiry' };
const reviewLoop = { id: 'review', from: 'b', to: 'b', label: 'resolve after request review', note: 'check request' };

test('a wide self-loop label clears the return riser at the same main-path state', async () => {
  const result = await render(mainPathDiagram(['a', 'b', 'c'], [reviewReturn, reviewLoop]));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  const [, [left, rail], [right]] = points(result.svg, 'b', 'b');
  assert.ok(rail < points(result.svg, 'b', 'a')[1][1], 'the self-loop is above the return rail');
  const { markup } = edgeLabels(result.svg).find(label => label.id === reviewLoop.id);
  const { y: top, width, height } = labelRect(markup);
  assert.ok(width > Math.abs(right - left), 'caption is wider than its rail');
  assert.ok(top + height < rail || top > rail, 'caption sits off the stroke');
  assert.equal(result.check.composition.metrics.resolvedCrossovers, 0);
  assert.deepEqual(renderedArrowheadMasks(result.svg), []);
});

test('self-loops on one state retain distinct rails, labels, notes and variants', async () => {
  const loops = [
    { id: 'audit', from: 'c', to: 'c', label: 'Audit', note: 'ID', variant: 'dashed' },
    { id: 'rollback', from: 'c', to: 'c', label: 'rollback if the review deadline expires', note: 'condition 2' },
  ];
  const result = await render(mainPathDiagram(['a', 'b', 'c', 'd'], [
    { from: 'a', to: 'b', label: 'retry', note: 'condition 0' },
    { from: 'a', to: 'c', label: 'resolve after request review', note: 'condition 1' },
    ...loops,
  ]));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  const rails = allPoints(result.svg, 'c', 'c').map(route => route[1][1]);
  assert.equal(rails.length, 2);
  assert.equal(new Set(rails).size, 2);
  assert.ok(rails.some(y => y < points(result.svg, 'a', 'c')[1][1]));
  for (const { id, label, note, variant } of loops) {
    assert.match(edgePath(result.svg, id), new RegExp(`class="a-${variant || 'default'}"`));
    const { markup } = edgeLabels(result.svg).find(entry => entry.id === id);
    assert.ok(markup.includes(`>${label}</text>`) && markup.includes(`>${note}</text>`));
  }
  assert.equal(result.check.composition.metrics.resolvedCrossovers, 0);
  assert.deepEqual(renderedArrowheadMasks(result.svg), []);
});

test('a self-loop retry widens one gap for several adjacent return captions', async () => {
  const returns = [
    { label: 'Review', note: 'after the authorization request completes' },
    { label: 'resolve after request review', note: 'second review' },
    { label: 'resolve after request review', note: 'policy confirmation' },
  ].map((caption, index) => ({ id: `return-${index}`, from: 'b', to: 'a', ...caption }));
  const result = await render(mainPathDiagram(['a', 'b', 'c'], [
    { from: 'b', to: 'b', label: 'rollback if the review deadline expires' },
    ...returns,
  ]));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  const routes = allPoints(result.svg, 'b', 'a');
  assert.equal(routes.length, returns.length);
  assert.equal(new Set(routes.map(route => route[1][1])).size, returns.length);
  for (const [index, { id, note }] of returns.entries()) {
    const [, [fromX, rail], [toX]] = routes[index];
    const { markup } = edgeLabels(result.svg).find(entry => entry.id === id);
    const { x, y, width, height } = labelRect(markup);
    assert.ok(markup.includes(`>${note}</text>`));
    assert.equal(y + height / 2, rail, 'return caption stays on its horizontal rail');
    assert.ok(x > Math.min(fromX, toX) && x + width < Math.max(fromX, toX));
  }
  const a = box(result.svg, 'a');
  assert.ok(box(result.svg, 'b').x - a.x - a.width < 230, 'the gap satisfies the largest requirement once');
  assert.deepEqual(renderedArrowheadMasks(result.svg), []);
});

test('a self-loop retry can recover an over-budget layout and preserves failures when the retry is still too wide', async t => {
  const doc = mainPathDiagram(['a', 'b', 'c', 'd', 'e'], [
    { from: 'e', to: 'e', label: 'resolve after request review', note: 'condition 0' },
    { from: 'a', to: 'a', label: 'audit' },
    { from: 'c', to: 'e', label: 'resolve after request review' },
    { from: 'a', to: 'c', label: 'retry', note: 'condition 3' },
  ]);
  const result = await render(doc);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  assert.ok(Number(result.svg.match(/viewBox="0 0 (\d+) /)[1]) <= 1550);

  // A breakable caption used to force the entire spine past the budget.
  doc.transitions[1].id = 'claim';
  for (const count of [7, 15]) {
    doc.transitions[1].label = Array(count).fill('retain').join('lease ');
    const reflowed = await render(doc);
    assert.equal(reflowed.code, 0, reflowed.stderr);
    const caption = edgeLabels(reflowed.svg).find(item => item.id === 'claim');
    const lines = [...caption.markup.matchAll(/<tspan [^>]*>([^<]+)<\/tspan>/g)].map(match => match[1]);
    assert.ok(lines.length > 1 && lines.length <= 6);
    assert.equal(lines.join(''), doc.transitions[1].label);
  }

  // When even the wrapped trial cannot fit, retain the original failure.
  doc.transitions[1].label = Array(32).fill('retain').join('lease ');
  const validate = fastShowcase(t, 'lifecycle');
  const rejected = await validate(doc);
  const { evidence } = failedDiagnostic(rejected, 'lifecycle/too-wide');
  assert.equal(evidence.budgetPx, 1346);
  assert.ok(evidence.viewBoxWidth > evidence.budgetPx);
  const unplaced = rejected.diagnostics.filter(issue => issue.code === 'lifecycle/label-unplaced');
  assert.deepEqual(unplaced.map(({ subject }) => [subject.from, subject.to]), [['e', 'e'], ['a', 'a']]);
});

test('lifecycle reflows each condition on its own route, including parallel exits', async () => {
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/lifecycle-parallel-conditions.json'), 'utf8'));
  const result = await render(doc);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.check.composition.issues, []);
  const labels = edgeLabels(result.svg);
  const parallel = allPoints(result.svg, 'token', 'revoked');
  assert.equal(new Set(parallel.map(points => JSON.stringify(points))).size, 3);
  for (const { id, label, note, from, to } of doc.transitions) {
    const owners = labels.filter(entry => entry.id === id);
    assert.equal(owners.length, 1);
    assert.ok(edgePath(result.svg, id).includes(`data-edge-from="${from}" data-edge-to="${to}"`));
    const { markup } = owners[0];
    const runs = [...markup.matchAll(/<text [^>]*>([\s\S]*?)<\/text>/g)].map(match => match[1]);
    const content = run => run.replace(/<[^>]+>/g, '');
    assert.deepEqual(runs.map(content), note ? [label, note] : [label]);
    if (note) assert.ok(runs[1].includes('<tspan'));
    if (id === 'issue') assert.ok(runs[1].includes('auth_session_key'));
  }
});

for (const withDrop of [false, true]) {
  test(`inverted lifecycle branches stay clear of other returns${withDrop ? ' and the next row' : ''}`, async () => {
    const doc = mainPathDiagram(['a', 'b', 'c', 'd'], [
      { from: 'a', to: 'x', label: 'Pause' }, { from: 'x', to: 'b', label: 'Resume' },
      { from: 'b', to: 'z', label: 'Timeout' }, { from: withDrop ? 'a' : 'c', to: 'z', label: 'Fail' },
      { from: 'a', to: 'y', label: 'Close' }, { from: withDrop ? 'b' : 'c', to: 'y', label: 'Cancel' },
    ]);
    doc.states.push(state('x'), state('y'), state('z'));
    if (withDrop) {
      doc.states.push(state('end', 'success', 'Done'));
      doc.transitions.push({ from: 'x', to: 'end', label: 'Stop' });
    }
    const result = await render(doc);
    assert.equal(result.code, 0, result.stderr);
    assertNoCrossings(result.svg);
    assert.deepEqual(renderedArrowheadMasks(result.svg), []);
    assert.deepEqual(result.check.composition.issues, []);
  });
}

test('a return caption can borrow part of the right margin without clipping the scene', async () => {
  const mainPath = ['a', 'b', 'c', 'd', 'e', 'f'];
  const states = [...mainPath, 'x', 'y', 'z', 'done'].map(id => state(id));
  states[1].sublabel = 'waiting for status';
  const transitions = [
    ['a', 'b', '服务中断但可恢复'], ['b', 'c', '超时且尚未结束'],
    ['c', 'd', 'After restart'], ['d', 'e', 'After restart'], ['e', 'f'],
    ['e', 'x'], ['x', 'e'], ['e', 'y', 'After restart'], ['y', 'e'],
    ['e', 'z'], ['z', 'e', 'Verify result'], ['d', 'done'],
  ].map(([from, to, label], i) => ({ id: 'step' + i, from, to, label }));
  const result = await render(base({ mainPath, states, transitions }));
  assert.equal(result.code, 0, result.stderr);
  const width = Number(result.svg.match(/viewBox="0 0 (\d+) /)[1]);
  const labels = edgeLabels(result.svg);
  assert.equal(labels.length, transitions.filter(edge => edge.label).length);
  for (const { x, width: w } of [...states.map(s => box(result.svg, s.id)), ...labels.map(l => labelRect(l.markup))]) {
    assert.ok(x >= 0 && x + w <= width - 28, 'keep at least half the outer margin');
  }
  assertNoCrossings(result.svg);
});

test('a labelled self-loop leaves direct two-way transitions and a compact chain below', async () => {
  const mainPath = ['queued', 'submitted', 'reported'];
  const states = [...mainPath, 'working', 'idle', 'stopped', 'starting', 'running'].map(id => state(id));
  const transitions = [
    ['queued', 'submitted', '启动就绪，认领成功'], ['submitted', 'reported'],
    ['submitted', 'submitted', '确认序号不符，拒收汇报'], ['submitted', 'queued'],
    ['queued', 'working'], ['working', 'idle'], ['working', 'stopped'],
    ['idle', 'stopped', '终端退出且无替代进程'], ['stopped', 'idle', '启动成功，无未结单'],
    ['stopped', 'starting', '启动新进程'], ['starting', 'running', '首段有效输出'],
  ].map(([from, to, label], i) => ({ id: 'step' + i, from, to, label }));
  const result = await render(base({ mainPath, states, transitions }));
  assert.equal(result.code, 0, result.stderr);
  const stop = points(result.svg, 'idle', 'stopped');
  const start = points(result.svg, 'stopped', 'idle');
  assert.equal(stop.length, 2);
  assert.equal(start.length, 2);
  assert.notEqual(stop[0][1], start[0][1]);
  // The two short vertical labels each fit in less than a state height.
  for (const [from, to] of [['stopped', 'starting'], ['starting', 'running']]) {
    const upper = box(result.svg, from);
    const gap = box(result.svg, to).y - upper.y - upper.height;
    assert.ok(gap > 0 && gap <= upper.height, `unneeded vertical space at ${from}: ${gap}`);
  }
  assert.equal(edgeLabels(result.svg).length, transitions.filter(edge => edge.label).length);
  assertNoCrossings(result.svg);
  assert.deepEqual(renderedArrowheadMasks(result.svg), []);
});

test('a shared cancellation exit leaves a separate return lane for the interrupted state', async () => {
  const mainPath = ['stopped', 'idle', 'queued', 'submitted', 'review', 'reported'];
  const doc = base({
    mainPath,
    states: [...mainPath, 'question', 'interrupted', 'cancelled'].map(id => state(id)),
    transitions: [
      ['stopped', 'idle'], ['idle', 'queued'], ['queued', 'submitted', '就绪并认领'],
      ['submitted', 'review'], ['review', 'reported'], ['submitted', 'question'],
      ['submitted', 'interrupted'], ['interrupted', 'submitted', '重启且已有投递记录'],
      ['interrupted', 'queued'], ['queued', 'cancelled'], ['submitted', 'cancelled', '协调者取消'],
      ['queued', 'cancelled', '初投等待启动失败'], ['submitted', 'cancelled'],
    ].map(([from, to, label], i) => ({ id: 'step' + i, from, to, label })),
  });
  const result = await render(doc);
  assert.equal(result.code, 0, result.stderr);
  assertNoCrossings(result.svg);
  assert.deepEqual(renderedArrowheadMasks(result.svg), []);
  const queued = allPoints(result.svg, 'queued', 'cancelled');
  const submitted = allPoints(result.svg, 'submitted', 'cancelled');
  assert.equal(queued.length, 2);
  assert.equal(submitted.length, 2);
  assert.deepEqual(queued[0], submitted[1], 'only the equivalent exits share the frame route');
  assert.notDeepEqual(queued[1], submitted[0]);
  const labels = edgeLabels(result.svg);
  for (const { id, label } of doc.transitions.filter(edge => edge.label)) {
    const { markup } = labels.find(entry => entry.id === id);
    assert.equal(markup.replace(/<[^>]*>|\s/g, ''), label);
  }
});

test('a self-loop retry preserves clear unlabeled loops and shared exit buses', async () => {
  const withUnlabeledLoop = await render(mainPathDiagram(['a', 'b', 'c', 'd', 'e'], [
    reviewReturn, reviewLoop, { from: 'e', to: 'c' }, { from: 'd', to: 'd' },
  ]));
  assert.equal(withUnlabeledLoop.code, 0, withUnlabeledLoop.stderr);
  assert.equal(withUnlabeledLoop.check.ok, true, JSON.stringify(withUnlabeledLoop.check.composition.issues));

  const sharedExit = mainPathDiagram(['a', 'b', 'c'], [
    reviewReturn, reviewLoop, { from: 'a', to: 'x', label: 'abort' }, { from: 'c', to: 'x', label: 'abort' },
  ]);
  sharedExit.states.push(state('x', 'failure', 'Aborted'));
  const withSharedExit = await render(sharedExit);
  assert.equal(withSharedExit.code, 0, withSharedExit.stderr);
  assert.equal(withSharedExit.check.ok, true, JSON.stringify(withSharedExit.check.composition.issues));
  assert.equal(withSharedExit.check.composition.metrics.resolvedCrossovers, 0);
});

test('repeated self-loops keep their full captions on distinct rails', async () => {
  const result = await render(mainPathDiagram(['a', 'b', 'c', 'd'], [
    { from: 'c', to: 'c', label: 'resolve after request review', note: 'condition 0' },
    { from: 'c', to: 'c', label: 'resolve after request review', note: 'condition 1' },
  ]));
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.check.composition.issues, []);
  const loops = allPoints(result.svg, 'c', 'c');
  assert.equal(loops.length, 2);
  assert.notEqual(loops[0][1][1], loops[1][1][1]);
  const captions = new Map([...result.svg.matchAll(/<g data-detail="context" data-edge-from="c" data-edge-to="c"[^>]*data-edge-key="(\d+)"[^>]*>([\s\S]*?)<\/g>/g)]
    .map(([, key, contents]) => [Number(key), contents]));
  assert.deepEqual([...captions.keys()], [3, 4]);
  for (const [key, contents] of captions) {
    assert.match(contents, />resolve after request review<\/text>/);
    assert.ok(contents.includes(`>condition ${key - 3}</text>`));
  }
  assert.deepEqual(renderedArrowheadMasks(result.svg), []);
});

test('a self-loop retry rejects a crossing between two unrelated routes', async t => {
  const validate = fastShowcase(t, 'lifecycle');
  // The return spans C–E and D–F interleave. Both trial layouts clear the
  // loop caption at B, but those other two arcs still cross.
  const rejected = await validate(mainPathDiagram(['a', 'b', 'c', 'd', 'e', 'f'], [
    reviewReturn, reviewLoop, { from: 'e', to: 'c' }, { from: 'f', to: 'd' },
  ]));
  const { subject } = failedDiagnostic(rejected, 'lifecycle/label-unplaced');
  assert.deepEqual([subject.from, subject.to], ['b', 'b']);
});

test('a crowded return to the initial state leaves the branch routes clear', async () => {
  const result = await render(base({
    mainPath: ['queued', 'submitted', 'working', 'idle'],
    states: [
      state('queued', 'start', 'Queued'), state('submitted', 'active', 'Submitted'),
      state('working', 'active', 'Working'), state('idle', 'success', 'Idle'),
      state('parked', 'waiting', 'Parked'), state('deferred', 'waiting', 'Deferred'),
      state('cancelled', 'failure', 'Cancelled'), state('stopped', 'neutral', 'Stopped'),
    ],
    transitions: [
      { from: 'queued', to: 'submitted', label: 'claim' },
      { from: 'submitted', to: 'working', label: 'paste ack' },
      { from: 'queued', to: 'parked', label: 'no run', variant: 'dashed' },
      { from: 'parked', to: 'submitted', label: 'replay', variant: 'emphasis' },
      { from: 'queued', to: 'deferred', label: 'not ready', variant: 'dashed' },
      { from: 'deferred', to: 'submitted', label: 'barrier' },
      { from: 'submitted', to: 'queued', label: 'repark', variant: 'dashed' },
      { from: 'queued', to: 'cancelled', label: 'failed', variant: 'security' },
      { from: 'submitted', to: 'cancelled', label: 'cancel', variant: 'security' },
      { from: 'working', to: 'cancelled', label: 'cancel', variant: 'security' },
      { from: 'idle', to: 'stopped', label: 'stop' },
      { from: 'stopped', to: 'queued', label: 'new send', variant: 'dashed' },
      { from: 'working', to: 'idle', label: 'finish' },
    ],
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  assert.ok(result.check.composition.metrics.resolvedCrossovers <= 3);
  const route = points(result.svg, 'stopped', 'queued');
  const [queued, parked, stopped] = ['queued', 'parked', 'stopped'].map((id) => box(result.svg, id));
  assert.equal(route[0][1], stopped.y + stopped.height, 'leaves the bottom of the last row');
  assert.ok(Math.min(...route.map(([x]) => x)) < parked.x, 'passes outside the waiting states');
  assert.equal(route.at(-1)[0], queued.x, 'enters the initial state from its left edge');
  assert.match(result.svg, />new send<\/text>/);
});

test('an exit shared by consecutive phases leaves one composite frame', async () => {
  const result = await render(base({
    mainPath: ['queued', 'starting', 'running', 'success'],
    states: [state('queued', 'start'), state('starting'), state('running'), state('success', 'success'), state('cancelled', 'failure')],
    transitions: [
      { from: 'queued', to: 'starting' },
      { from: 'starting', to: 'running' },
      { from: 'running', to: 'success' },
      { from: 'starting', to: 'cancelled', label: 'cancel' },
      { from: 'running', to: 'cancelled', label: 'cancel' },
    ],
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  assert.equal((result.svg.match(/data-lifecycle-frame=""/g) || []).length, 1);
  assert.deepEqual(points(result.svg, 'starting', 'cancelled'), points(result.svg, 'running', 'cancelled'));
  assert.equal((result.svg.match(/>cancel<\/text>/g) || []).length, 1, 'one label for the shared exit');
});

test('an exit shared by non-consecutive phases uses a declared bus that passes the corridor gate', async () => {
  const result = await render(base({
    mainPath: ['a', 'b', 'c'],
    states: [state('a', 'start'), state('b'), state('c', 'success'), state('void', 'failure')],
    transitions: [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'a', to: 'void', label: 'abort' },
      { from: 'c', to: 'void', label: 'abort' },
    ],
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.svg, /data-composition-junction="a\+c"/);
  assert.equal(result.check.composition.metrics.ambiguousCorridors, 0);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  assert.equal((result.svg.match(/>abort<\/text>/g) || []).length, 1, 'one label for the shared exit');
});

// Two waits and a failure on one lower row give transitions between neighbours
// something to spread across.
const neighbourCase = (extra) => base({
  mainPath: ['a', 'b', 'c'],
  states: [state('a', 'start'), state('b'), state('c', 'success'), state('w', 'waiting'), state('f', 'failure')],
  transitions: [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
    { from: 'b', to: 'w' },
    { from: 'b', to: 'f' },
    ...extra,
  ],
});

test('parallel transitions between two neighbours each get their own lane', async () => {
  const two = await render(neighbourCase([
    { from: 'w', to: 'f', label: 'retry' },
    { from: 'w', to: 'f', label: 'fail' },
  ]));
  assert.equal(two.code, 0, two.stderr);
  assert.equal(two.check.ok, true, JSON.stringify(two.check.composition.issues));
  const ys = allPoints(two.svg, 'w', 'f').map((route) => route[0][1]);
  assert.equal(ys.length, 2);
  assert.equal(new Set(ys).size, 2, 'parallel strokes need distinct y values');

  const three = await render(neighbourCase([
    { from: 'w', to: 'f', label: 'retry' },
    { from: 'w', to: 'f', label: 'fail' },
    { from: 'w', to: 'f', label: 'skip' },
  ]));
  assert.equal(three.code, 0, three.stderr);
  assert.equal(three.check.ok, true, JSON.stringify(three.check.composition.issues));
  const ys3 = allPoints(three.svg, 'w', 'f').map((route) => route[0][1]);
  assert.equal(new Set(ys3).size, 3, 'three parallel strokes need three distinct y values');
});

test('a reciprocal pair still lands just above and below the shared edge', async () => {
  const result = await render(neighbourCase([
    { from: 'w', to: 'f', label: 'fail' },
    { from: 'f', to: 'w', label: 'recover' },
  ]));
  assert.equal(result.code, 0, result.stderr);
  const cy = box(result.svg, 'w').y + box(result.svg, 'w').height / 2;
  assert.deepEqual(points(result.svg, 'w', 'f').map((point) => point[1]), [cy - 10, cy - 10]);
  assert.deepEqual(points(result.svg, 'f', 'w').map((point) => point[1]), [cy + 10, cy + 10]);
});

test('dense neighbour transitions keep every label and note clear in its own lane', async () => {
  const cases = [
    ['five short labels', 'abcde'.split('').map((label) => ({ from: 'w', to: 'f', label }))],
    ['four labels with notes', Array.from({ length: 4 }, (_, index) => ({ from: 'w', to: 'f', label: `way ${index}`, note: `note ${index}` }))],
    ['five mixed directions and label heights', [
      { from: 'w', to: 'f', label: 'one', note: 'first note' },
      { from: 'f', to: 'w', label: 'two' },
      { from: 'w', to: 'f', note: 'third note' },
      { from: 'f', to: 'w', label: 'four', note: 'fourth note' },
      { from: 'w', to: 'f', label: 'five' },
    ]],
    ['five unlabelled transitions', Array.from({ length: 5 }, () => ({ from: 'w', to: 'f' }))],
  ];
  for (const [name, extra] of cases) {
    const doc = neighbourCase(extra);
    // A following row must move down with the enlarged neighbour row.
    doc.states.push(state('next', 'success'));
    doc.transitions.push({ from: 'f', to: 'next' });
    const result = await render(doc);
    assert.equal(result.code, 0, `${name}: ${result.stderr}`);
    assert.equal(result.check.ok, true, `${name}: ${JSON.stringify(result.check.composition.issues)}`);
    const routes = [...allPoints(result.svg, 'w', 'f'), ...allPoints(result.svg, 'f', 'w')];
    assert.equal(routes.length, extra.length, name);
    assert.equal(new Set(routes.map((route) => route[0][1])).size, extra.length, name);
    const lower = box(result.svg, 'w');
    const partner = box(result.svg, 'f');
    assert.equal(box(result.svg, 'a').height, 64, `${name}: main path retains its height`);
    assert.equal(box(result.svg, 'next').height, 64, `${name}: following row retains its height`);
    if (extra.every((transition) => !transition.label && !transition.note)) {
      assert.equal(lower.height, 64, `${name}: no label footprint needs extra height`);
    }
    assert.ok(lower.height <= 64 + 2 * 26, name);
    assert.equal(lower.height, partner.height, `${name}: one lower row keeps aligned bounds`);
    assert.ok(routes.every((route) => route.every(([, y]) => y > lower.y && y < lower.y + lower.height)),
      `${name}: every arrow attaches inside the state side`);
    assert.ok(box(result.svg, 'next').y > lower.y + lower.height, `${name}: following row clears the full state height`);
    const edgeLabels = [...result.svg.matchAll(/<g data-detail="(?:context|fine)" [^>]*data-edge-from="(?:w|f)" data-edge-to="(?:w|f)"[^>]*>[\s\S]*?<\/g>/g)]
      .map((match) => match[0]).join('');
    for (const transition of extra) {
      for (const text of [transition.label, transition.note].filter(Boolean)) {
        assert.equal(edgeLabels.split(`>${text}</text>`).length - 1, 1, `${name}: preserves ${text}`);
      }
    }
  }
});

test('one lower row accommodates the tallest of several parallel neighbour groups', async () => {
  const doc = neighbourCase('abcde'.split('').map((label) => ({ from: 'w', to: 'f', label })));
  doc.states.push(state('g', 'waiting'));
  doc.transitions.push({ from: 'b', to: 'g' }, ...Array.from({ length: 4 }, (_, index) => ({
    from: 'f', to: 'g', label: `way ${index}`, note: `note ${index}`,
  })));
  const result = await render(doc);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  const boxes = ['w', 'f', 'g'].map((id) => box(result.svg, id));
  assert.equal(new Set(boxes.map((state) => state.y)).size, 1, 'all partners stay in one row');
  assert.equal(new Set(boxes.map((state) => state.height)).size, 1, 'all partners retain the same centre and bottom');
  const centre = boxes[0].y + boxes[0].height / 2;
  for (const [from, to, count] of [['w', 'f', 5], ['f', 'g', 4]]) {
    const routes = allPoints(result.svg, from, to);
    assert.equal(routes.length, count);
    assert.equal((routes[0][0][1] + routes.at(-1)[0][1]) / 2, centre, 'each group fans around the common row centre');
  }
});

test('more than five parallel transitions between neighbours are a typed error', async () => {
  const result = await render(neighbourCase(Array.from({ length: 6 }, (_, index) => ({ from: 'w', to: 'f', label: `way ${index}` }))));
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /\[lifecycle\/crowded-side-transitions\]/);
  assert.match(result.stderr, /merge the triggers into one transition label/);
});

test('exits to one target with different labels or variants stay separate connectors', async () => {
  const result = await render(base({
    mainPath: ['a', 'b', 'c', 'd'],
    states: [state('a', 'start'), state('b'), state('c'), state('d', 'success'), state('x', 'failure', 'Cancelled')],
    transitions: [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 'd' },
      { from: 'b', to: 'x', label: 'user cancels', variant: 'dashed' },
      { from: 'c', to: 'x', label: 'timeout', note: 'after 24h', variant: 'security' },
    ],
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  assert.notDeepEqual(points(result.svg, 'b', 'x'), points(result.svg, 'c', 'x'), 'different semantics draw separate routes');
  assert.doesNotMatch(result.svg, /data-composition-junction/);
  assert.doesNotMatch(result.svg, /data-edge-label="[^"]* \/ [^"]*"/, 'no merged edge label');
  assert.doesNotMatch(result.svg, />user cancels \/ timeout</);
  assert.match(result.svg, />user cancels<\/text>/);
  assert.match(result.svg, />timeout<\/text>/);
  assert.match(result.svg, />after 24h<\/text>/);
});

test('one eligible shared-exit subgroup preserves the independent note and every relationship', async () => {
  const fixture = path.join(__dirname, 'fixtures/lifecycle-shared-exit-subgroup.json');
  const bytes = fs.readFileSync(fixture, 'utf8');
  const doc = JSON.parse(bytes);
  const result = await render(doc);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  for (const transition of doc.transitions) {
    assert.match(edgePath(result.svg, transition.id), new RegExp(`data-edge-from="${transition.from}" data-edge-to="${transition.to}"`));
  }
  for (const item of doc.states) assert.match(result.svg, new RegExp(`data-node-id="${item.id}"`));
  const first = edgePath(result.svg, 'hold-first');
  const second = edgePath(result.svg, 'hold-second');
  const junction = first.match(/data-composition-junction="([^"]+)"/)?.[1];
  assert.ok(junction, 'equivalent exits declare their shared junction');
  assert.equal(second.match(/data-composition-junction="([^"]+)"/)?.[1], junction);
  assert.equal(first.match(/data-composition-points="([^"]+)"/)[1], second.match(/data-composition-points="([^"]+)"/)[1]);
  assert.doesNotMatch(edgePath(result.svg, 'hold-third'), /data-composition-junction/);
  const labels = edgeLabels(result.svg);
  const team = labels.filter(({ markup }) => markup.includes('>Team check</text>'));
  const owner = labels.filter(({ markup }) => markup.includes('>Owner check</text>'));
  assert.equal(team.length, 1, 'the shared note has one visible owner');
  assert.ok(['hold-first', 'hold-second'].includes(team[0].id));
  assert.deepEqual(owner.map(({ id }) => id), ['hold-third'], 'the distinct note belongs only to its original relationship');
  assert.equal((result.svg.match(/>hold<\/text>/g) || []).length, 2);
  assert.equal(fs.readFileSync(fixture, 'utf8'), bytes);
});

test('multiple eligible shared-exit signatures fall back to complete independent connectors', async () => {
  const fixture = path.join(__dirname, 'fixtures/lifecycle-shared-exit-fallback.json');
  const doc = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  const result = await render(doc);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  assert.doesNotMatch(result.svg, /data-composition-junction/);
  const labels = edgeLabels(result.svg);
  for (const transition of doc.transitions) {
    assert.match(edgePath(result.svg, transition.id), new RegExp(`data-edge-from="${transition.from}" data-edge-to="${transition.to}"`));
    if (!transition.note) continue;
    const owned = labels.filter(({ id }) => id === transition.id);
    assert.equal(owned.length, 1, `one label owner for ${transition.id}`);
    assert.ok(owned[0].markup.includes(`>${transition.label}</text>`) && owned[0].markup.includes(`>${transition.note}</text>`));
  }
  assert.equal((result.svg.match(/>Team check<\/text>/g) || []).length, 2);
  assert.equal((result.svg.match(/>Owner check<\/text>/g) || []).length, 2);
});

test('the artifact checker flags identical overlapping lifecycle routes', async () => {
  const result = await render(neighbourCase([
    { from: 'w', to: 'f', label: 'retry' },
    { from: 'w', to: 'f', label: 'fail' },
  ]));
  assert.equal(result.code, 0, result.stderr);
  const groups = [...result.html.matchAll(/<g data-graph-role="automatic-crossover"[^>]*>\s*<path data-graph-role="automatic-crossover-underlay" d="[^"]*"[^>]*\/>\s*<path [^>]*data-edge-from="w" data-edge-to="f"[^>]*\/>/g)];
  assert.equal(groups.length, 2, 'two w -> f route groups');
  const d = groups[0][0].match(/<path [^>]*data-edge-from="w"[^>]*\bd="([^"]+)"/)[1];
  const routePoints = groups[0][0].match(/data-composition-points="([^"]+)"/)[1];
  const duplicated = groups[1][0]
    .replace(/\bd="[^"]*"/g, `d="${d}"`)
    .replace(/data-composition-points="[^"]*"/, `data-composition-points="${routePoints}"`);
  const file = path.join(tmp, 'overlapping-routes.html');
  fs.writeFileSync(file, result.html.replace(groups[1][0], duplicated));
  const checked = await runRendererInProcess([path.join(skillRoot, 'scripts/check-render-output.mjs'), file]);
  const receipt = JSON.parse(checked.stdout);
  assert.ok(receipt.composition.issues.some((issue) => issue.code === 'composition/ambiguous-corridor'),
    JSON.stringify(receipt.composition.issues));
});

test('note-only transitions keep their text', async () => {
  const result = await render(base({
    mainPath: ['a', 'b'],
    states: [state('a', 'start'), state('b', 'success')],
    transitions: [{ from: 'a', to: 'b', note: '审批 <通过> & "复核"' }],
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.svg, /data-detail="fine"[^>]*>审批 &lt;通过&gt; &amp; &quot;复核&quot;<\/text>/);
  assert.doesNotMatch(result.svg, /--archify-read-clip/);
});

test('structure errors are typed diagnostics with fixes', async () => {
  const gap = await render(base({
    mainPath: ['a', 'b'],
    states: [state('a', 'start'), state('b')],
    transitions: [{ from: 'b', to: 'a' }],
  }));
  assert.notEqual(gap.code, 0);
  assert.match(gap.stderr, /\[lifecycle\/main-path-gap\] mainPath step "a" -> "b" has no transition/);
  const wide = await render(base({
    mainPath: Array.from({ length: 10 }, (_, index) => `s${index}`),
    states: Array.from({ length: 10 }, (_, index) => state(`s${index}`, index ? 'active' : 'start', `Phase number ${index}`)),
    transitions: Array.from({ length: 9 }, (_, index) => ({ from: `s${index}`, to: `s${index + 1}`, label: 'continue' })),
  }));
  assert.notEqual(wide.code, 0);
  assert.match(wide.stderr, /\[lifecycle\/too-wide\]/);
});

test('Lifecycle verifies transition and main-path typos only when the corrected path is connected', async t => {
  const validate = fastShowcase(t, 'lifecycle');
  const good = {
    mainPath: ['queued', 'build', 'ready'],
    states: [state('queued', 'start'), state('build'), state('ready', 'success')],
    transitions: [{ from: 'queued', to: 'build' }, { from: 'build', to: 'ready' }],
  };
  assert.equal((await validate(good)).ok, true);
  for (const [index, field] of [[0, 'to'], [1, 'from']]) {
    const draft = structuredClone(good);
    draft.transitions[index][field] = 'biuld';
    const issue = failedDiagnostic(await validate(draft), 'lifecycle/unknown-endpoint');
    const path = `/transitions/${index}/${field}`;
    assert.equal(issue.subject.path, path);
    assert.deepEqual(issue.evidence.candidates, ['build']);
    assert.equal(issue.evidence.verifiedNodeId, 'build');
    assert.equal(issue.supportedFixes.length, 1);
    assert.match(issue.supportedFixes[0], new RegExp(`^if .*, set ${path} to verified node id "build"$`));
    draft.states[1].label = 'W'.repeat(110);
    const blocked = failedDiagnostic(await validate(draft), 'lifecycle/unknown-endpoint');
    assert.deepEqual(blocked.evidence.candidates, ['build']);
    assert.equal(blocked.evidence.verifiedNodeId, undefined);
    assert.doesNotMatch(blocked.supportedFixes.join(' '), /verified node id/);
  }

  const draft = structuredClone(good);
  draft.mainPath[1] = 'biuld';
  const issue = failedDiagnostic(await validate(draft), 'lifecycle/unknown-main-path-state');
  assert.equal(issue.subject.path, '/mainPath/1');
  assert.deepEqual(issue.evidence.candidates, ['build']);
  assert.equal(issue.evidence.verifiedStateId, 'build');
  assert.match(issue.supportedFixes[0], /^if .*, set \/mainPath\/1 to "build"$/);

  const oversized = {
    states: Array.from({ length: 250 }, (_, index) => state(`s${index}`, index ? 'active' : 'start')),
    mainPath: ['s0', 's1'],
    transitions: [{ from: 's0', to: 's1' }, ...Array.from({ length: 250 }, (_, index) => ({ from: 's0', to: `bad${index}` }))],
  };
  const largeReceipt = await validate(oversized);
  const firstSkipped = failedDiagnostic(largeReceipt, 'lifecycle/unknown-endpoint');
  assert.equal(firstSkipped.evidence.repairSearchSkipped, 'scene-size-limit');
  assert.equal(firstSkipped.evidence.availableNodeIds.length, 24);
  assert.equal(firstSkipped.evidence.availableNodeCount, 250);
  assert.ok(JSON.stringify(largeReceipt).length < 250_000);

  draft.transitions.pop();
  const gap = failedDiagnostic(await validate(draft), 'lifecycle/unknown-main-path-state');
  assert.deepEqual(gap.evidence.candidates, ['build']);
  assert.equal(gap.evidence.verifiedStateId, undefined);
  assert.doesNotMatch(gap.supportedFixes.join(' '), /set \/mainPath/);

  draft.mainPath[1] = 'reaady';
  assert.deepEqual(failedDiagnostic(await validate(draft), 'lifecycle/unknown-main-path-state').evidence.candidates, []);
});

test('default icons distinguish outcomes without hiding or inventing authored steps', async () => {
  const types = ['start', 'active', 'waiting', 'decision', 'success', 'failure', 'neutral', 'external'];
  const states = types.map((type, i) => ({ ...state(type, type), step: `0${i + 1}` }));
  states.push({ ...state('flagged', 'active'), icon: 'flag' }, state('parked', 'neutral'));
  const result = await render(base({
    mainPath: ['start', 'active', 'decision', 'success'],
    states,
    transitions: [
      { from: 'start', to: 'active' }, { from: 'active', to: 'decision' }, { from: 'decision', to: 'success' },
      { from: 'active', to: 'waiting' }, { from: 'decision', to: 'failure' }, { from: 'active', to: 'neutral' },
      { from: 'waiting', to: 'external' }, { from: 'start', to: 'flagged' },
      { from: 'decision', to: 'parked' }, { from: 'parked', to: 'decision' },
    ],
  }));
  assert.equal(result.code, 0, result.stderr);
  const group = (id) => result.svg.match(new RegExp(`data-node-id="${id}"[\\s\\S]*?<text data-node-label`))[0];
  const sigilOf = (id) => group(id).match(/data-semantic-sigil="([^"]+)"/)?.[1] ?? null;
  // A final ordinary state is an outcome and gets the stop sigil.
  assert.deepEqual(Object.fromEntries([...types, 'flagged', 'parked'].map((id) => [id, sigilOf(id)])), {
    start: null, active: null, waiting: 'waiting', decision: 'decision', success: 'success',
    failure: 'failure', neutral: 'stop', external: 'external', flagged: 'flag', parked: null,
  });
  for (const { id, step } of states) {
    const ordinal = group(id).match(/<text [^>]*data-node-step[^>]*>([^<]*)<\/text>/);
    assert.equal(ordinal?.[1], step, id);
    if (step) assert.match(ordinal[0], /data-detail="context"/, id);
  }
});

test('brand clearance preserves title geometry while source metadata never steals visual card width', () => {
  const node = { width: 144, height: 64, label: 'Offline mode', sublabel: 'retry' };
  const fonts = { labelPreferred: 12, labelMinimum: 10, sublabelPreferred: 9, sublabelMinimum: 8 };
  const { rows } = nodeLabelLayout(node, fonts);
  assert.equal(rows.title.length, null);
  // Adding sources leaves card text geometry unchanged because Viewer keeps
  // source evidence in accessible metadata and Passport rather than card badges.
  const sourced = nodeLabelLayout({ ...node, sources: [{ path: 'src/offline.ts', line: 12 }] }, fonts);
  assert.deepEqual(sourced.rows, rows);
  const branded = nodeLabelLayout({ ...node, brand: 'openai' }, fonts);
  assert.deepEqual([branded.rows.title.x, branded.rows.title.y, branded.rows.sublabel.y], [rows.title.x, rows.title.y, rows.sublabel.y]);
  assert.ok(branded.rows.title.x + branded.rows.title.limit <= node.width - 26);
  assert.ok(branded.rows.title.font >= fonts.labelMinimum);
  assert.ok(branded.rows.title.advance <= branded.rows.title.limit);
});

test('a long sublabel gets its full line beside the icon on a crowded main path', async () => {
  const mainPath = ['created', 'ready', 'queued', 'running', 'reported', 'saved'];
  const labels = ['validate', 'enqueue', 'start worker', 'return result', 'save record'];
  const detail = 'status = submitted · worker = working';
  const result = await render(base({
    mainPath,
    states: mainPath.map(id => ({
      ...state(id, 'waiting'), sublabel: id === 'running' ? detail : 'state = ' + id,
    })),
    transitions: labels.map((label, i) => ({ from: mainPath[i], to: mainPath[i + 1], label })),
  }));
  assert.equal(result.code, 0, result.stderr);
  const row = [...result.svg.matchAll(/<text ([^>]*)>([^<]+)<\/text>/g)].find(([, , text]) => text === detail);
  assert.ok(row);
  assert.doesNotMatch(row[1], /textLength=/);
  for (const [i, label] of labels.entries()) assert.equal(points(result.svg, mainPath[i], mainPath[i + 1]).length, 2, label);
});

test('dense automatic exit notes pass public readability validation without losing authored content', async () => {
  const fixture = path.join(__dirname, 'fixtures/lifecycle-dense-exit-notes.json');
  const bytes = fs.readFileSync(fixture, 'utf8');
  const doc = JSON.parse(bytes);
  const validated = await runCliInProcess(['validate', 'lifecycle', fixture,
    '--quality', 'showcase', '--json']);
  assert.equal(validated.status, 0, validated.stdout + validated.stderr);
  const receipt = JSON.parse(validated.stdout);
  assert.equal(receipt.ok, true);
  assert.ok(receipt.checks.length && receipt.checks.every((entry) => entry.ok));
  const result = await render(doc);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  const { metrics, routeReview } = result.check.composition;
  assert.ok(metrics.resolvedCrossovers <= 5, 'the terminal lane removes at least four crossing pairs');
  assert.ok(new Set(routeReview.crossings.map(({ point }) => point.join(','))).size <= 4);
  assert.ok(metrics.minSegmentPx >= 16 && metrics.maxStretch <= 1.35);
  for (const item of doc.states) {
    assert.match(result.svg, new RegExp(`data-node-id="${item.id}"`));
    assert.ok(result.svg.includes(`>${item.label}</text>`));
    if (item.sublabel) assert.ok(result.svg.includes(`>${item.sublabel}</text>`));
  }
  const labels = edgeLabels(result.svg);
  for (const transition of doc.transitions) {
    assert.match(edgePath(result.svg, transition.id), new RegExp(`data-edge-from="${transition.from}" data-edge-to="${transition.to}"`));
    assert.ok(result.svg.includes(`>${transition.label}</text>`));
    if (!transition.note) continue;
    const owned = labels.filter(({ id }) => id === transition.id);
    assert.equal(owned.length, 1, `one note owner for ${transition.id}`);
    assert.equal(owned[0].markup.match(/<rect\b/g)?.length, 1);
    assert.match(owned[0].markup, /--archify-read-clip:/);
    assert.ok(owned[0].markup.includes(`>${transition.note}</text>`));
  }
  assert.equal(fs.readFileSync(fixture, 'utf8'), bytes);
});

test('an emphasized terminal exit can take the clean lower bypass with its fixed-scale marker', async () => {
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/lifecycle-dense-exit-notes.json'), 'utf8'));
  Object.assign(doc.transitions.find(transition => transition.id === 'cancel-2'), { variant: 'emphasis', emphasis: true });
  const result = await render(doc);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
  assert.match(edgePath(result.svg, 'cancel-2'), /marker-end="url\(#arrowhead-emphasis-fixed\)"/);
  const { metrics } = result.check.composition;
  assert.equal(metrics.properCrossings, 0);
  assert.equal(metrics.arrowheadCollisions, 0);
  assert.ok(metrics.resolvedCrossovers <= 5, 'keep at most five resolved crossings on the marked exit');
  assert.deepEqual(renderedArrowheadMasks(result.svg), []);
});

for (const [name, mainPath, lowerStates, labeled] of [
  ['lower loops sharing a rail', ['a', 'b', 'c'], ['v', 'w', 'x'], [
    { from: 'v', to: 'x', label: 'retry', note: 'condition 0' },
    { from: 'v', to: 'x', label: 'retry', note: 'condition 1' },
  ]],
  ['a wide one-hop return', ['a', 'b', 'c'], [], [
    { from: 'b', to: 'a', label: 'restore the most recent deployment after the review has been completed successfully' },
    { from: 'c', to: 'b', label: 'reject' },
  ]],
  ['a self-loop at the endpoint of a return arc', ['a', 'b', 'c', 'd'], [], [
    { from: 'a', to: 'a', label: 'retry', note: 'retry allowed' },
    { from: 'b', to: 'a', label: 'retry', note: 'retry allowed' },
  ]],
]) {
  test(`failure-only label clearance fits ${name}`, async () => {
    const doc = base({
      mainPath,
      states: [...mainPath, ...lowerStates].map(id => state(id)),
      transitions: [
        ...mainPath.slice(1).map((to, i) => ({ from: mainPath[i], to })),
        ...lowerStates.map((to, i) => ({ from: mainPath[i], to })),
        ...labeled.map((edge, i) => ({ ...edge, id: `labeled-${i}` })),
      ],
    });
    const result = await render(doc);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.check.ok, true, JSON.stringify(result.check.composition.issues));
    assert.equal(result.check.composition.metrics.desktopReadabilityIssues, 0);
    assert.equal(result.check.composition.metrics.labelRouteClearanceIssues, 0);
    for (const [i, edge] of labeled.entries()) {
      const label = edgeLabels(result.svg).find(({ id }) => id === `labeled-${i}`);
      assert.ok(label?.markup.includes(`>${edge.label}</text>`));
      if (edge.note) assert.ok(label.markup.includes(`>${edge.note}</text>`));
    }
  });
}

test('long transition notes are identified in width and placement diagnostics without discarding conditions', async () => {
  const condition = 'Only proceed when the request is confirmed and the worker owns the active lease. ';
  const spine = { from: 'ready', to: 'done', label: 'go', note: condition.repeat(5) };
  const exit = { from: 'ready', to: 'stopped', label: 'stop', note: condition.repeat(15) };
  const doc = base({
    meta: { title: 'Transition note diagnostics', output: 'note-diagnostics.html', quality_profile: 'showcase' },
    mainPath: ['ready', 'done'],
    states: [state('ready', 'start', 'Ready'), state('done', 'success', 'Done'), state('stopped', 'failure', 'Stopped')],
    transitions: [spine, exit],
  });
  const input = path.join(tmp, 'long-note-diagnostics.json');
  const source = JSON.stringify(doc);
  fs.writeFileSync(input, source);
  const result = await runCliInProcess(['validate', 'lifecycle', input, '--json']);
  assert.notEqual(result.status, 0, 'the diagnostic change does not make this layout valid');
  const receipt = JSON.parse(result.stdout);
  const wide = receipt.diagnostics.find(entry => entry.code === 'lifecycle/too-wide');
  const unplaced = receipt.diagnostics.find(entry => entry.code === 'lifecycle/label-unplaced' && entry.subject.to === exit.to);
  assert.ok(wide && unplaced, result.stdout);
  assert.deepEqual(wide.subject, { diagramType: 'lifecycle', path: '/mainPath' });
  const step = wide.evidence.wideStepLabels.find(entry => entry.from === spine.from && entry.to === spine.to);
  assert.equal(step.label, spine.label, 'the existing label evidence remains compatible');
  assert.ok(step.excessPx > 0);
  assert.equal(step.widthDriver, 'note');
  assert.deepEqual(unplaced.subject, { diagramType: 'lifecycle', collection: 'transitions', index: 1, from: exit.from, to: exit.to });
  assert.equal(unplaced.evidence.widthDriver, 'note');
  for (const diagnostic of [wide, unplaced]) {
    const advice = diagnostic.supportedFixes.join('\n');
    assert.match(advice, /note/);
    assert.match(advice, /preserve.*condition|without removing conditions/);
    assert.match(advice, /detail.*same transition/);
    assert.match(advice, /may not.*(?:constraints|placement)/);
  }
  assert.equal(fs.readFileSync(input, 'utf8'), source, 'diagnosis preserves every authored condition');
});

test('an inherently too-wide lifecycle reports its budget and bounded spacing advice', async () => {
  const fixture = fileURLToPath(new URL('./fixtures/lifecycle-crowded-wide.json', import.meta.url));
  const result = await runCliInProcess(['validate', 'lifecycle', fixture, '--json']);
  assert.notEqual(result.status, 0);
  const diagnostic = JSON.parse(result.stdout).diagnostics.find((entry) => entry.code === 'lifecycle/too-wide');
  assert.ok(diagnostic, result.stdout);
  assert.ok(diagnostic.evidence.viewBoxWidth > diagnostic.evidence.budgetPx);
  assert.equal(diagnostic.evidence.spineFloorPx, 1400);
  assert.equal(diagnostic.evidence.budgetPx, 1346);
  assert.ok(diagnostic.evidence.spacingWideners.length > 0);
  assert.match(diagnostic.supportedFixes[0], /main-path gap growth is bounded by the text readability budget/);
  assert.match(diagnostic.supportedFixes[0], /identical labels, notes and variants/);
  assert.doesNotMatch(diagnostic.supportedFixes[0], /every gap widened/);
});

test('a width-only lifecycle failure can recover with compact spine gaps', async () => {
  const states = Array.from({ length: 8 }, (_, index) => state(`s${index}`));
  const mainPath = states.map(({ id }) => id);
  const transitions = mainPath.slice(1).map((to, index) => ({
    from: mainPath[index], to, ...(index === 2 ? { label: 'go' } : {}),
  }));
  const artifact = await render(base({ states, mainPath, transitions }));
  assert.equal(artifact.code, 0, artifact.stderr);
  assert.equal(artifact.check.ok, true);
  const { metrics, issues } = artifact.check.composition;
  assert.deepEqual(issues, []);
  assert.equal(metrics.desktopReadabilityIssues, 0);
  assert.equal(metrics.viewportHeightIssues, 0);
  const stateWidth = mainPath.reduce((sum, id) => sum + box(artifact.svg, id).width, 0);
  const originalSpineWidth = 2 * 56 + stateWidth + (mainPath.length - 1) * 72;
  const width = Number(artifact.svg.match(/viewBox="0 0 (\d+)/)[1]);
  assert.ok(width < originalSpineWidth);
  for (const { from, to } of transitions) assert.ok(points(artifact.svg, from, to).length >= 2);
  assert.match(artifact.svg, />go<\/text>/);
});

test('lifecycle: a repeated phase gets a verified first-visit path that keeps all transitions', async (t) => {
  const validate = fastShowcase(t, 'lifecycle');
  const diagram = {
    mainPath: ['ready', 'checking', 'ready', 'checking', 'approved'],
    states: [
      { id: 'ready', type: 'start', label: 'Ready' },
      { id: 'checking', type: 'decision', label: 'Checking' },
      { id: 'approved', type: 'success', label: 'Approved' },
    ],
    transitions: [
      { from: 'ready', to: 'checking' },
      { from: 'checking', to: 'ready', label: 'Retry' },
      { from: 'checking', to: 'approved', label: 'Pass' },
    ],
  };
  const diagnostic = failedDiagnostic(await validate(diagram), 'lifecycle/repeated-main-path-state');
  const distinctPath = ['ready', 'checking', 'approved'];
  assert.deepEqual(diagnostic.evidence.distinctMainPath, distinctPath);
  const repair = diagnostic.evidence.verifiedRepair;
  assert.deepEqual(repair, {
    kind: 'source-confirmed-main-path', scope: 'complete-lifecycle-compile',
    changes: [{ op: 'replace', path: '/mainPath', value: distinctPath }],
  });
  assert.match(diagnostic.supportedFixes[0], /^If first-visit order is the intended happy path in the source, /);
  const candidate = structuredClone(diagram);
  applyRepairChanges(candidate, repair.changes);
  assert.deepEqual(candidate.transitions, diagram.transitions);
  assert.equal((await validate(candidate)).ok, true);
  const rendered = await render(base(candidate));
  assert.equal(rendered.code, 0, rendered.stderr);
  assert.equal(rendered.check.ok, true);
  assert.match(rendered.svg, />Retry<\/text>/);

  diagram.states[0].tag = 'W'.repeat(120);
  const blocked = await validate(diagram);
  assert.equal(failedDiagnostic(blocked, 'lifecycle/state-text-too-long').subject.path, '/states/0/tag');
  const repeated = failedDiagnostic(blocked, 'lifecycle/repeated-main-path-state');
  assert.deepEqual(repeated.evidence, { distinctMainPath: distinctPath });
  assert.deepEqual(repeated.supportedFixes,
    ['Check the source for the intended happy path. Each state needs one position, and returning to a state needs a transition.']);

  const disconnected = structuredClone(diagram);
  delete disconnected.states[0].tag;
  disconnected.mainPath = ['ready', 'checking', 'ready', 'approved'];
  disconnected.transitions[2].from = 'ready';
  const disconnectedIssue = failedDiagnostic(await validate(disconnected), 'lifecycle/repeated-main-path-state');
  assert.deepEqual(disconnectedIssue.evidence, { distinctMainPath: distinctPath });

  candidate.mainPath[1] = 'chek';
  const missing = await validate(candidate);
  const unknown = failedDiagnostic(missing, 'lifecycle/unknown-main-path-state');
  assert.equal(unknown.subject.path, '/mainPath/1');
  assert.doesNotMatch(unknown.supportedFixes.join(' '), /set \/mainPath/i);
  assert.equal(missing.diagnostics.some(({ code }) => code === 'lifecycle/main-path-gap'), false);
});

test('lifecycle: a repaired return transition can remove the final-state legend', async t => {
  const validate = fastShowcase(t, 'lifecycle');
  const diagram = {
    meta: { legend: { entries: { start: { visible: false }, active: { visible: false }, final: { visible: true } } } },
    mainPath: ['idle', 'busy'],
    states: [
      { id: 'idle', type: 'start', label: 'Idle' },
      { id: 'busy', type: 'active', label: 'Busy' },
    ],
    transitions: [{ from: 'idle', to: 'busy' }, { from: 'busy', to: 'idle' }],
  };
  const corrected = await render(base({ ...diagram, meta: { title: 'Lifecycle', ...diagram.meta } }));
  assert.equal(corrected.code, 0, corrected.stderr);
  assert.doesNotMatch(corrected.svg, / data-legend=""/);
  diagram.transitions[1].from = 'bsuy';
  const issue = failedDiagnostic(await validate(diagram), 'lifecycle/unknown-endpoint');
  assert.deepEqual(issue.evidence.candidates, ['busy']);
  assert.equal(issue.evidence.verifiedNodeId, 'busy');
  assert.match(issue.supportedFixes[0], /set \/transitions\/1\/from to verified node id "busy"/);
});

test('lifecycle: a card repair retains the full state detail and passes validation', async (t) => {
  const validate = fastShowcase(t, 'lifecycle');
  const detail = '核对原始支付单、核验退款申请人、核对审批额度和重复申请';
  const diagram = {
    meta: { locale: 'zh-CN' },
    mainPath: ['checking', 'refunded'],
    states: [
      { id: 'checking', type: 'start', label: 'Café', sublabel: detail },
      { id: 'refunded', type: 'success', label: '已退款' },
    ],
    transitions: [{ from: 'checking', to: 'refunded' }],
  };
  const issue = async draft => failedDiagnostic(await validate(draft), 'lifecycle/state-text-too-long');
  const repair = (await issue(diagram)).evidence.verifiedRepair;
  assert.equal(repair?.kind, 'optional-card-backed-sublabel');
  const card = { dot: 'slate', title: 'Café', items: [detail] };
  assert.deepEqual(repair.changes, [
    { op: 'remove', path: '/states/0/sublabel' },
    { op: 'add', path: '/cards', value: [card] },
  ]);
  const candidate = structuredClone(diagram);
  applyRepairChanges(candidate, repair.changes);
  assert.deepEqual(candidate.transitions, diagram.transitions);
  assert.equal(candidate.states[0].label, diagram.states[0].label);
  assert.equal((await validate(candidate)).ok, true);

  const collidingTitle = ' Cafe\u0301 ';
  const duplicate = structuredClone(diagram);
  duplicate.states[1].label = collidingTitle;
  assert.equal((await issue(duplicate)).evidence.verifiedRepair, undefined);
  const existingCard = await issue({ ...diagram, cards: [{ ...card, title: collidingTitle }] });
  assert.equal(existingCard.evidence.verifiedRepair, undefined);
  assert.doesNotMatch(existingCard.supportedFixes.join(' '), /\/cards/);
  assert.equal((await issue({ ...diagram, transitions: [{ from: 'checking', to: 'unknown' }] })).evidence.verifiedRepair, undefined);
});

test('lifecycle: dual loops on the first state of a seven-state path use an in-bounds aligned caption', async t => {
  const validate = fastShowcase(t, 'lifecycle');
  const ids = ['s0', 's1', 's2', 's3', 's4', 's5', 's6'];
  const diagram = {
    mainPath: ids,
    states: ids.map(id => ({ id, label: id.toUpperCase(), type: 'active' })),
    transitions: [
      ...ids.slice(0, -1).map((from, index) => ({ from, to: ids[index + 1] })),
      { from: 's0', to: 's0', label: 'resolve after request review', note: 'condition 0' },
      { from: 's0', to: 's0', label: 'rollback if the review deadline expires', note: 'condition 1' },
    ],
  };
  assert.equal((await validate(diagram)).ok, true);
});

test('a declared group names the state reader context line', async () => {
  const result = await render(base({
    mainPath: ['queued', 'live'],
    states: [{ ...state('queued', 'start'), group: 'intake' }, state('live', 'success')],
    transitions: [{ from: 'queued', to: 'live' }],
    groups: [{ id: 'intake', label: 'Intake and triage' }],
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.html, /data-node-context="Intake and triage"/);
  assert.match(result.html, /data-node-context="Lifecycle state"/);
});

test('lifecycle reports a state group that no entry declares', async t => {
  const validate = fastShowcase(t, 'lifecycle');
  const issue = failedDiagnostic(await validate({
    mainPath: ['queued', 'live'],
    states: [{ ...state('queued', 'start'), group: 'missing' }, state('live', 'success')],
    transitions: [{ from: 'queued', to: 'live' }],
  }), 'lifecycle/unknown-group');
  assert.equal(issue.subject.path, '/states/0/group');
  assert.equal(issue.evidence.unknownGroupId, 'missing');
  assert.match(issue.supportedFixes.join(' '), /declare the group in groups\[\]/);
});

test('lifecycle reports each duplicate group at its authored id', async t => {
  const validate = fastShowcase(t, 'lifecycle');
  const receipt = await validate({
    mainPath: ['queued', 'live'],
    states: [state('queued', 'start'), state('live', 'success')],
    transitions: [{ from: 'queued', to: 'live' }],
    groups: [{ id: 'intake', label: 'Intake' }, { id: 'intake', label: 'Intake again' }],
  });
  const issues = receipt.diagnostics.filter(({ code }) => code === 'lifecycle/duplicate-group');
  assert.deepEqual(issues.map(({ subject, evidence }) => ({ path: subject.path, ...evidence })), [{
    path: '/groups/1/id', id: 'intake', firstPath: '/groups/0/id', duplicatePath: '/groups/1/id',
  }]);
  assert.ok(issues.every(({ message }) => message === 'Group ids must be unique.'));
});

test('a wide terminal fan keeps its complete paths and readable text in a multi-row frame', async () => {
  const terminals = Array.from({ length: 7 }, (_, i) => 'exit' + i);
  const doc = base({
    mainPath: ['start', 'work', 'done'],
    states: ['start', 'work', 'done', 'hold', ...terminals].map(id => ({
      ...state(id), sublabel: 'status ' + id, tag: 'phase ' + id,
    })),
    transitions: [
      { from: 'start', to: 'work', label: 'begin' }, { from: 'work', to: 'done' },
      { from: 'work', to: 'hold' }, { from: 'hold', to: 'work' },
      ...terminals.map(to => ({ from: 'work', to })),
    ],
  });
  const { svg, code, stderr } = await render(doc);
  assert.equal(code, 0, stderr);
  assert.match(svg, /data-terminal-flow="(?:RIGHT|DOWN)"/);
  assert.ok(new Set(terminals.map(id => box(svg, id).y)).size > 1);
  for (const { from, to } of doc.transitions) assert.ok(points(svg, from, to).length >= 2);
  for (const { id, sublabel, tag } of doc.states) {
    assert.ok(box(svg, id));
    assert.ok(svg.includes('>' + sublabel + '</text>'));
    assert.ok(svg.includes('>' + tag + '</text>'));
  }
  for (const [, attrs, size] of svg.matchAll(/<text ([^>]*?)font-size="([\d.]+)"/g)) {
    assert.ok(Number(size) >= (attrs.includes('data-node-label') ? 12 : 10));
  }
  assert.ok(Number(svg.match(/viewBox="0 0 (\d+) /)[1]) <= 1346);
});

test('parallel branch lanes keep terminal cards disjoint and inside the fan frame', async () => {
  const terminals = Array.from({ length: 6 }, (_, i) => 'exit' + i);
  const doc = base({
    mainPath: ['start', 'work', 'done'],
    states: ['start', 'work', 'done', ...terminals, 'hold', 'retry'].map(id => state(id)),
    transitions: [
      { from: 'start', to: 'work' }, { from: 'work', to: 'done' },
      ...terminals.map(to => ({ from: 'start', to })),
      { from: 'work', to: 'hold' }, { from: 'work', to: 'retry' },
      ...Array.from({ length: 4 }, (_, i) => ({ from: 'hold', to: 'retry', label: 'try ' + i, note: 'case ' + i })),
    ],
  });
  const { svg, code, stderr } = await render(doc);
  assert.equal(code, 0, stderr);
  assert.equal(allPoints(svg, 'hold', 'retry').length, 4);
  const frame = labelRect(svg.match(/<rect [^>]*data-terminal-flow="[^"]+"[^>]*>/)[0]);
  const cards = terminals.map(id => box(svg, id));
  for (const [i, card] of cards.entries()) {
    assert.ok(card.x > frame.x && card.y > frame.y && card.x + card.width < frame.x + frame.width
      && card.y + card.height < frame.y + frame.height, terminals[i] + ' inside frame');
    const [x, y] = points(svg, 'start', terminals[i]).at(-1);
    assert.ok((x === card.x && y > card.y && y < card.y + card.height)
      || (y === card.y && x > card.x && x < card.x + card.width), terminals[i] + ' receives its arrow');
    for (const peer of cards.slice(0, i)) {
      assert.ok(card.x + card.width < peer.x || peer.x + peer.width < card.x
        || card.y + card.height < peer.y || peer.y + peer.height < card.y, terminals[i] + ' clears other cards');
    }
  }
});

test('a branch descends beside a tall terminal fan without an empty row', async () => {
  const exits = ['fail', 'cancel', 'retry', 'expire', 'stop', 'finish', 'close'];
  const doc = base({
    mainPath: ['start', 'work', 'done'],
    states: ['start', 'work', 'done', 'hold', 'replay', ...exits].map(id => state(id)),
    transitions: [
      { from: 'start', to: 'work' }, { from: 'work', to: 'done' },
      { from: 'work', to: 'hold' }, { from: 'hold', to: 'replay' },
      ...exits.map(to => ({ from: 'work', to })),
    ],
  });
  const { svg, code, stderr } = await render(doc);
  assert.equal(code, 0, stderr);
  assert.match(svg, /data-terminal-flow=/);
  const hold = box(svg, 'hold');
  const gap = box(svg, 'replay').y - hold.y - hold.height;
  assert.ok(gap > 0 && gap <= hold.height, String(gap));
  assert.ok(points(svg, 'hold', 'replay').length >= 2);
});

test('a folded main path keeps group context, change markers and all transitions', async () => {
  const mainPath = Array.from({ length: 10 }, (_, i) => 's' + i);
  const doc = base({
    mainPath, groups: [{ id: 'team', label: 'Intake' }],
    states: mainPath.map((id, i) => state(id, i === 0 ? 'start' : 'active', 'Stage ' + (i + 1))),
    transitions: mainPath.slice(1).map((to, i) => ({ from: mainPath[i], to, label: 'Confirm stage ' + i })),
  });
  Object.assign(doc.states[1], { change: 'modified', group: 'team' });
  const { svg, code, stderr } = await render(doc, { ...process.env, ARCHIFY_AUTOMATIC_REFLOW: '1' });
  assert.equal(code, 0, stderr);
  assert.match(svg, /data-node-id="s1"[^>]*data-node-context="Intake"/);
  assert.match(svg, /class="t-change-badge-modified" font-size="10"/);
  assert.ok(new Set(mainPath.map(id => box(svg, id).y)).size > 1);
  for (const { from, to } of doc.transitions) assert.equal(allPoints(svg, from, to).length, 1);
  assertNoCrossings(svg);
});

test('wrapped return notes beside an unlabeled shortcut keep full route clearance', async () => {
  const doc = base({
    mainPath: ['queued', 'running', 'done'],
    states: [state('queued', 'start'), state('running'), state('done', 'success')],
    transitions: [
      { from: 'queued', to: 'running', label: 'Start job' },
      {
        from: 'running', to: 'done',
        label: 'Complete the remaining tasks',
        note: 'Restore the pending jobs in their original order.',
      },
      { from: 'queued', to: 'done' },
      {
        from: 'done', to: 'queued',
        label: 'Restore from the last checkpoint',
        note: 'Restore from the latest snapshot and verify the remaining jobs.',
      },
    ],
  });
  const { svg, code, stderr } = await render(doc);
  assert.equal(code, 0, stderr);
  assert.match(svg, /Restore from the last checkpoint/);
  assert.match(svg, /verify the remaining jobs\./);
  assert.equal(allPoints(svg, 'queued', 'done').length, 1);
  assert.equal(allPoints(svg, 'done', 'queued').length, 1);
});
