import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';
import { leaderCaptions } from '../archify/renderers/lifecycle/leader-captions.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { seededDiagram, types } from './helpers/seeded-diagrams.mjs';
import { usesAutomaticLayout } from '../archify/renderers/shared/automatic-layout.mjs';
import { identifierLines } from '../archify/renderers/shared/identifier-lines.mjs';
import { esc, textUnits } from '../archify/renderers/shared/utils.mjs';
import { reflowTimeline } from '../archify/renderers/sequence/reflow.mjs';
import { runInlineStage } from '../archify/renderers/shared/artifact-stages.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { overBudgetText } from '../archify/renderers/shared/text-budgets.mjs';

test('identifier wrapping preserves glyphs, delimiters, whitespace and the line cap', () => {
  for (const value of ['paymentStore/api.getKey', '核对订单 重新发送', 'order_id-v2.js', 'Café & e\u0301 <ok>']) {
    const lines = identifierLines(value, 10);
    assert.equal(lines.join(''), value);
    assert.ok(lines.length > 1 && lines.length <= 3);
    assert.ok(lines.every(line => textUnits(line) <= 10));
  }
  assert.deepEqual(identifierLines('x'.repeat(31), 10), ['x'.repeat(31)]);
});

test('explicit canvas, route side or caption location stays outside automatic reflow', () => {
  for (const field of [{ fromSide: 'right' }, { labelAt: [100, 200] }]) {
    const diagram = seededDiagram('architecture', 220);
    assert.ok(usesAutomaticLayout(diagram));
    Object.assign(diagram.connections[0], field);
    assert.equal(usesAutomaticLayout(diagram), false);
  }
  for (const type of types) {
    const diagram = seededDiagram(type, 201);
    diagram.meta.viewBox = [900, 600];
    assert.equal(usesAutomaticLayout(diagram), false);
  }
});

test('tied message events stay in order inside their shared activation and segment', () => {
  const spec = { messages: [{ y: 160 }, { y: 160 }, { y: 260 }],
    segments: [{ from: 140, to: 300 }], activations: [{ from: 160, to: 260 }] };
  const moved = reflowTimeline(spec, 180, () => ({ above: 20, below: 60 }));
  const [a, b, c] = moved.messages.map(m => m.y);
  assert.ok(b >= a + 100 && c >= b + 100);
  assert.deepEqual(moved.activations, [{ from: a, to: c }]);
  assert.ok(moved.segments[0].from < a && moved.segments[0].to > c);
  assert.equal(spec.messages[1].y, 160);
});

async function render(t, type, seed) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'reflow-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const diagram = seededDiagram(type, seed);
  const input = path.join(cwd, 'input.json'), output = path.join(cwd, 'result.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  const renderer = path.resolve(import.meta.dirname, '../archify/renderers', type, 'render-' + type + '.mjs');
  const result = await runInlineStage([renderer, input, output], {
    cwd, env: { ...process.env, ARCHIFY_AUTOMATIC_REFLOW: '1', ARCHIFY_DIAGNOSTIC_FORMAT: 'json' },
  });
  assert.equal(result.status, 0, type + '-' + seed + ' ' + result.stderr);
  const html = fs.readFileSync(output, 'utf8');
  const check = checkRenderOutputHtml(html);
  assert.ok(check.ok, type + '-' + seed + ' ' + JSON.stringify(check.composition.issues));
  if (type === 'lifecycle') {
    // These graphs have no wrapped detail rows. Neither a start marker
    // nor a terminal fan should stretch any card by over two pitches.
    const { nodes } = layoutReportFromSvg(html, type);
    assert.equal(nodes.length, diagram.states.length);
    for (const node of nodes) assert.ok(node.height <= 64 + 2 * 26, `seed ${seed}, state ${node.id}: ${node.height}`);
  }
  return { html, check };
}

for (const type of types) {
  test(type + ' automatic layouts pass the artifact gate on 30 fixed short-copy graphs', async t => {
    for (let seed = 200; seed < 230; seed++) {
      assert.deepEqual(overBudgetText(seededDiagram(type, seed)), []);
      await render(t, type, seed);
    }
  });
}

test('a dense lifecycle keeps original edge text and a strictly bounded key', async t => {
  const { check, html } = await render(t, 'lifecycle', 8);
  const { transitions } = seededDiagram('lifecycle', 8);
  assert.equal(check.layout.degradationRung, 4);
  assert.ok(check.layout.badgeCount > 0 && check.layout.badgeCount <= 3);
  assert.ok(check.layout.badgeCount < transitions.length * 0.15);
  for (const edge of transitions) assert.ok(html.includes('data-edge-label="' + edge.label + '"'));
});

test('a change marker on a folded architecture card uses the measured detail font', async t => {
  const { check, html } = await render(t, 'architecture', 0);
  assert.equal(check.layout.degradationRung, 1);
  assert.match(html, /<g data-change-badge="modified"[^>]*>(?:<rect [^>]+>){2}<text [^>]*font-size="11"/);
});

for (const [type, seed] of [['erd', 107], ['class', 0]]) {
  test(type + ' measures the complete relationship caption before retrying the grid', async t => {
    const { html, check } = await render(t, type, seed);
    assert.equal(check.layout.degradationRung, 1);
    const diagram = seededDiagram(type, seed);
    const long = diagram.relationships.find(edge => textUnits(edge.label) > 28);
    assert.ok(long);
    const svg = html.match(/<svg [^]*?<\/svg>/)[0];
    assert.ok(svg.includes('data-edge-label="' + esc(long.label) + '"'));
    assert.match(svg, /<text [^>]*><tspan [^>]+>[^<]+<\/tspan><tspan /);
  });
}

test('a leader moves to the free side and leaves a rejected scene untouched', () => {
  const edge = { from: 'a', to: 'b', label: 'confirmPaymentAndPublishEvents' };
  const scene = {
    placedLabels: new Map(), unplacedLabels: [edge], frames: [],
    routes: new Map([[edge, { points: [[30, 100], [230, 100]] }]]),
  };
  const states = new Map([['blocked', { x: 90, y: 105, width: 80, height: 90 }]]);
  const captions = new Map();
  const fitted = leaderCaptions(scene, states, new Map(), captions, () => true);
  assert.equal(fitted.degradationRung, 2);
  assert.equal(captions.get(edge).labels.join(''), edge.label);
  const box = fitted.placedLabels.get(edge);
  assert.equal(box.y + box.height, 84);
  assert.match(box.leader, /x1="130" y1="100" x2="130" y2="84"/);
  assert.equal(leaderCaptions(scene, states, new Map(), captions, () => false), undefined);
  assert.deepEqual(scene.unplacedLabels, [edge]);
  assert.equal(scene.placedLabels.size, 0);
});
