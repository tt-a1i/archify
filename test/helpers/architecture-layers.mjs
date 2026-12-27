import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARCHITECTURE_TEXT_FLOOR, readingFonts } from '../../archify/renderers/architecture/architecture-reading.mjs';
import { measuredCrossingPairs } from '../../archify/renderers/architecture/automatic-placement-candidates.mjs';
import { connectorPath } from '../../archify/renderers/shared/connector-style.mjs';
import { rectsOverlap } from '../../archify/renderers/shared/geometry.mjs';
import { checkRenderOutputHtml } from '../../archify/scripts/check-render-output.mjs';
import { layoutReportFromSvg } from '../../archify/renderers/shared/layout-report.mjs';
import { rectContains } from '../../archify/renderers/architecture/architecture-boundaries.mjs';
import { runRendererInProcess } from './renderer.mjs';

const renderer = fileURLToPath(new URL('../../archify/renderers/architecture/render-architecture.mjs', import.meta.url));

export const readingHeight = viewBox => viewBox[1] * ARCHITECTURE_TEXT_FLOOR.detail / readingFonts(viewBox).detail;

export async function layout(t, groups, links, labels = ['Read status', 'Write events', 'Listen', 'List items'], alias = id => id) {
  const dir = mkdtempSync(join(tmpdir(), 'archify-tiers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const spec = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Services', output: 'chart.html', quality_profile: 'showcase' },
    components: groups.flatMap(([type, ids, , sublabel = 'Read data']) =>
      ids.map(id => ({ id: alias(id), type, label: id.toUpperCase(), sublabel }))),
    boundaries: groups.filter(([, , label]) => label).map(([, wraps, label]) => ({ kind: 'region', label, wraps: wraps.map(alias) })),
    connections: links.map(([from, to], i) => ({ from: alias(from), to: alias(to), label: labels[i % labels.length] })),
  };
  const input = join(dir, 'input.json');
  const connections = spec.connections.map((link, i) => ({ ...link, ...links[i][2] }));
  writeFileSync(input, JSON.stringify({ ...spec, connections }));
  const result = await runRendererInProcess([renderer, input, '--layout-json'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.connections.map(({ from, to, label }) => ({ from, to, label })), spec.connections);
  assert.deepEqual(report.boundaries.map(b => b.wraps), spec.boundaries.map(b => b.wraps));
  assert.deepEqual(report.components.map(c => c.id), spec.components.map(c => c.id));
  return { ...report, cards: Object.fromEntries(report.components.map(c => [c.id, c])) };
}

export function routeCrossings(connections) {
  const routes = connections.map(c => ({ relation: c, d: connectorPath(c.points) }));
  const pairs = measuredCrossingPairs(routes, { countAll: true });
  return { pairs, count: pairs.reduce((sum, [, , count]) => sum + count, 0) };
}

export function assertNoCrossings(connections) {
  assert.deepEqual(routeCrossings(connections).pairs, []);
}

export async function layoutInOrders(t, groups, links, { shuffle = false, crossings = 0 } = {}) {
  const first = await layout(t, groups, links, ['Request']);
  for (const frame of first.boundaries) for (const card of first.components) {
    if (frame.wraps.includes(card.id)) assert.ok(rectContains(frame, card));
    else assert.ok(!rectsOverlap(frame, card), frame.label + ' overlaps ' + card.id);
  }
  const orders = [items => [...items].reverse()];
  if (shuffle) orders.push(items => [...items.filter((_, i) => i % 2), ...items.filter((_, i) => !(i % 2))]);
  for (const order of orders) {
    const reordered = await layout(t, order(groups).map(([type, ids, ...rest]) =>
      [type, order(ids), ...rest]), order(links), ['Request']);
    assert.deepEqual(reordered.viewBox, first.viewBox);
    assert.deepEqual(reordered.cards, first.cards);
    assert.deepEqual(reordered.connections, order(first.connections));
    for (const frame of reordered.boundaries) {
      const original = first.boundaries.find(b => b.label === frame.label);
      assert.deepEqual(frame, { ...original, wraps: order(original.wraps) });
    }
  }
  const { pairs, count } = routeCrossings(first.connections);
  assert.equal(count, crossings);
  return { ...first, pairs };
}

export async function renderShowcase(t, arch) {
  const dir = mkdtempSync(join(tmpdir(), 'archify-services-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'input.json'), output = join(dir, 'services.html');
  writeFileSync(input, JSON.stringify({ ...arch, meta: { ...arch.meta, output: 'services.html' } }));
  const result = await runRendererInProcess([renderer, input, output], { cwd: dir });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const html = readFileSync(output, 'utf8');
  const checked = checkRenderOutputHtml(html);
  assert.equal(checked.ok, true, JSON.stringify(checked.composition.issues));
  assert.equal(checked.composition.profile, 'showcase');
  assert.deepEqual(checked.composition.issues, []);
  const svg = html.match(/<svg [^>]*data-node-ui[^>]*>[\s\S]*?<\/svg>/)[0];
  return { ...layoutReportFromSvg(svg, 'architecture'), svg, composition: checked.composition };
}
