import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { seededDiagram, types } from './helpers/seeded-diagrams.mjs';
import { NODE_COLLECTIONS } from '../archify/renderers/shared/node-collections.mjs';
import { RELATIONSHIP_COLLECTIONS } from '../archify/renderers/shared/diagram-semantics.mjs';
import { runInlineStage } from '../archify/renderers/shared/artifact-stages.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { overBudgetText } from '../archify/renderers/shared/text-budgets.mjs';
import { esc, textUnits } from '../archify/renderers/shared/utils.mjs';
import { findChrome, ChromeVisualBrowser } from '../archify/bin/visual-check-browser.mjs';

const chrome = process.env.ARCHIFY_CHROME && findChrome();
const browserOnly = { skip: chrome ? false : 'Set ARCHIFY_CHROME for browser measurements.' };
const nodeClaim = '实际条件 <raw> & "quoted" $&';
const guard = 'Only if the request is valid and the worker is ready & x < 3';
const root = path.resolve(import.meta.dirname, '../archify');

function sample(type) {
  const diagram = seededDiagram(type, 200);
  diagram[NODE_COLLECTIONS[type]][0].detail = nodeClaim;
  const edges = diagram[RELATIONSHIP_COLLECTIONS[type]];
  if (edges) edges[0].detail = guard;
  return diagram;
}

async function render(t, diagram, measure = false) {
  const type = diagram.diagram_type;
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-claim-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const input = path.join(cwd, 'input.json'), output = path.join(cwd, 'result.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  const renderer = path.join(root, 'renderers', type, 'render-' + type + '.mjs');
  const result = await runInlineStage([renderer, input, output], {
    cwd, env: { ...process.env, ARCHIFY_AUTOMATIC_REFLOW: '1', ARCHIFY_DIAGNOSTIC_FORMAT: 'json',
      ARCHIFY_MEASURE_GLYPHS: measure ? '1' : '0' },
  });
  return { ...result, output, html: result.status ? '' : fs.readFileSync(output, 'utf8') };
}

for (const type of types) {
  test(type + ' keeps full claims off the canvas and in the semantic SVG', async t => {
    const diagram = sample(type);
    assert.deepEqual(overBudgetText(diagram), []);
    const { status, stderr, html } = await render(t, diagram);
    assert.equal(status, 0, stderr);
    const check = checkRenderOutputHtml(html);
    assert.equal(check.ok, true);
    const description = html.match(/<desc id="archify-diagram-description">([\s\S]*?)<\/desc>/)[1];
    assert.ok(description.includes(esc(nodeClaim)));
    assert.ok(html.includes('data-node-detail="' + esc(nodeClaim) + '"'));
    if (RELATIONSHIP_COLLECTIONS[type]) {
      assert.ok(description.includes(esc(guard)));
      assert.ok(html.includes('data-edge-detail="' + esc(guard) + '"'));
    }
    if (['workflow', 'lifecycle'].includes(type)) assert.ok((check.layout?.degradationRung ?? 0) <= 1);
  });
}

test('long guard repair identifies the sibling detail path and never rewrites the claim', () => {
  for (const type of ['lifecycle', 'workflow']) {
    const diagram = sample(type);
    const collection = RELATIONSHIP_COLLECTIONS[type];
    const edge = diagram[collection][0];
    edge.label = guard;
    assert.ok(textUnits(guard) >= 58 && textUnits(guard) <= 71);
    const [issue] = overBudgetText(diagram);
    assert.ok(issue.message.includes('Keep ≤36 units on canvas, move the rest to /' + collection + '/0/detail'));
    assert.equal(edge.label, guard);
  }
});

test('browser-measured advances rescue CJK at the floor but reject a physically wider line', browserOnly, async t => {
  const graph = sample('lifecycle');
  graph.states[0].sublabel = '文'.repeat(23);
  assert.match((await render(t, graph)).stderr, /state-text-too-long/);
  const result = await render(t, graph, true);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(checkRenderOutputHtml(result.html).ok, true);
  graph.states[0].sublabel = 'W'.repeat(50);
  assert.match((await render(t, graph, true)).stderr, /state-text-too-long/);
});

test('detail survives reader focus, relationship search and static export in both themes', browserOnly, async t => {
  const graph = sample('lifecycle');
  delete graph.transitions[0].id;
  const { output } = await render(t, graph);
  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
  await browser.cdp.send('Page.navigate', { url: pathToFileURL(output).href }, session);
  await loaded;
  const { result, exceptionDetails } = await browser.cdp.send('Runtime.evaluate', {
    expression: '(' + inspect.toString() + ')()', returnByValue: true, awaitPromise: true,
  }, session);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  assert.equal(result.value.node, nodeClaim);
  assert.equal(result.value.hover, nodeClaim);
  assert.equal(result.value.edge, guard);
  assert.equal(result.value.matches, 1);
  assert.equal(result.value.png, true);
  for (const item of result.value.exports) {
    assert.ok(item.desc.includes(guard) && item.desc.includes(nodeClaim));
    assert.ok(item.list.includes(guard) && item.list.includes(nodeClaim));
    assert.ok(item.grew);
  }

  async function inspect() {
    await document.fonts.ready;
    const svg = document.querySelector('.diagram-container svg');
    const selected = svg.querySelector('[data-node-detail]');
    selected.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    const hover = document.querySelector('.claim-preview').textContent;
    Archify.focus.set(selected.dataset.nodeId, { toggle: false });
    const node = document.querySelector('#focus-detail').textContent.split('\n').at(-1);
    Archify.finder.open();
    const input = document.querySelector('#node-finder-input');
    input.value = 'worker is ready';
    input.dispatchEvent(new Event('input'));
    const buttons = document.querySelectorAll('#node-finder-results button');
    const matches = buttons.length;
    buttons[0].click();
    const edge = document.querySelector('#focus-detail').textContent;
    const create = URL.createObjectURL.bind(URL);
    let blob;
    URL.createObjectURL = value => { blob = value; return create(value); };
    HTMLAnchorElement.prototype.click = () => {};
    const exports = [];
    for (const format of ['svg-light', 'svg-dark']) {
      await Archify.exportMenu.run(format);
      const doc = new DOMParser().parseFromString(await blob.text(), 'image/svg+xml');
      const box = doc.documentElement.viewBox.baseVal;
      exports.push({ desc: doc.querySelector('desc').textContent, grew: box.height > svg.viewBox.baseVal.height,
        list: Array.from(doc.querySelectorAll('text')).filter(el => +el.getAttribute('y') > svg.viewBox.baseVal.y + svg.viewBox.baseVal.height)
          .map(el => el.textContent).join('') });
    }
    await Archify.exportMenu.run('png');
    return { node, edge, hover, matches, exports, png: blob.type === 'image/png' && blob.size > 0 };
  }
});
