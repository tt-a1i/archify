import { fixtureRoot } from './helpers/site-artifacts.mjs';
import { buildGallery } from '../scripts/build-gallery.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';

function compare(html, name) {
  const inspect = broadPhase => checkRenderOutputHtml(html, { file: name, broadPhase });
  assert.deepEqual(inspect(true), inspect(false), name);
}

test('broad phase preserves fixture and generated crossing verdicts', async () => {
  const gallery = await buildGallery(fixtureRoot());
  for (const { artifact } of gallery.entries) compare(fs.readFileSync(path.join(fixtureRoot(), artifact), 'utf8'), artifact);
  for (const dir of ['fixtures', '../examples']) {
    const root = fileURLToPath(new URL(dir, import.meta.url));
    for (const name of fs.readdirSync(root, { recursive: true })) {
      if (!/\.(svg|html)$/.test(name)) continue;
      compare(fs.readFileSync(path.join(root, name), 'utf8'), name);
    }
  }
  let state = 1337;
  const pos = () => (state = Math.imul(state, 1664525) + 1013904223 >>> 0) % 800;
  for (let seed = 0; seed < 100; seed++) {
    const lines = Array.from({ length: 12 }, (_, i) => {
      const x = pos(), y = pos(), bend = seed % 2 ? 'Q' + pos() + ' ' + pos() + ' ' : 'H';
      const d = 'M' + x + ' ' + y + bend + pos() + (seed % 2 ? ' ' : 'V') + pos();
      return `<path data-edge-from="a${i}" data-edge-to="b${i}" d="${d}" class="a-default" marker-end="url(#arrowhead)"/>`;
    });
    compare(`<svg data-diagram-type="${seed % 2 ? 'architecture' : 'workflow'}" viewBox="0 0 800 800">${lines.join('')}</svg>`, 'seed ' + seed);
  }
});

test('388 numbered Sequence messages with disjoint rows do not exhaust the crossing gate', () => {
  const rows = Array.from({ length: 388 }, (_, i) => {
    const a = i % 3 * 2, y = 100 + i * 40, x = 50 + a * 120;
    return `<g data-edge-from="n${a}" data-edge-to="n${a + 1}" data-edge-key="${i}" data-edge-label="同步第${i + 1}批记录">
      <path data-composition-edge-from="n${a}" data-composition-edge-to="n${a + 1}" class="a-default" d="M${x} ${y}H${x + 120}" marker-end="url(#arrowhead)"/>
      <rect x="${x + 40}" y="${y - 24}" width="40" height="20" rx="9" class="c-mask"/>
      <text x="${x + 60}" y="${y - 10}" text-anchor="middle" font-size="12">${i + 1}</text></g>`;
  });
  const key = rows.map((_, i) => `<text x="30" y="${15800 + i * 24}" font-size="12">${i + 1} 同步第${i + 1}批记录</text>`);
  const html = `<svg viewBox="0 0 820 25500" data-quality-profile="showcase" data-sequence-column-fit="spread">${rows.join('')}${key.join('')}</svg>`;
  const old = checkRenderOutputHtml(html, { broadPhase: false });
  assert.equal(old.composition.issues.find(i => i.code === 'composition/crossing-analysis-budget')?.attemptedPairs, 50000);
  const checked = checkRenderOutputHtml(html);
  assert.equal(checked.ok, true, JSON.stringify(checked.composition.issues.slice(0, 2)));
  assert.equal(checked.composition.metrics.properCrossings, 0);
});
