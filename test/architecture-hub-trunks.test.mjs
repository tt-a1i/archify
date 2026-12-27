import test from 'node:test';
import assert from 'node:assert/strict';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { properSegmentIntersection } from '../archify/renderers/shared/geometry.mjs';

for (const row of [false, true]) {
  test(`two publishers keep separate, ordered paths to a ${row ? 'row' : 'column'} of stores`, () => {
    const sources = ['web', 'jobs'];
    const targets = ['db', 'media', 'data', 'search'];
    const components = [...sources, ...targets].map((id, i) => {
      const pos = i < 2 ? [80, 110 + 265 * i] : [600, 60 + 160 * (i - 2)];
      return { id, label: id, type: i < 2 ? 'backend' : 'database', pos: row ? pos.reverse() : pos };
    });
    const connections = sources.flatMap(from => ['data', 'media', 'search', 'db']
      .map(to => ({ from, to, id: from + '-' + to, label: from + ' ' + to })));
    const compiled = compileArchitecture({
      schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
      meta: { title: 'Storage', quality_profile: 'showcase' }, components, connections,
    });
    compiled.validateArchitecture();
    const report = compiled.buildLayoutReport();
    const svg = compiled.renderSvg();
    assert.deepEqual(report.components.map(b => [b.x, b.y]), components.map(c => c.pos));
    assert.deepEqual(report.connections.map(c => c.label), connections.map(c => c.label));
    const axis = row ? 0 : 1;
    const segments = [];
    let crossings = 0;
    for (const from of sources) {
      let last = -Infinity;
      for (const to of targets) {
        const { points, labelAt } = report.connections.find(c => c.from === from && c.to === to);
        const key = `data-edge-id="${from}-${to}"`;
        assert.equal(svg.split(key).length - 1, 2, 'independent path and label share one interaction ID');
        assert.ok(points[0][axis] > last, 'ports follow the target order, independent of input order');
        last = points[0][axis];
        assert.ok(Math.abs(labelAt[1 - axis] - points.at(-1)[1 - axis]) <= 64, 'label on target stub');
        const path = points.slice(1).map((point, i) => [points[i], point]);
        for (const [a, b] of path) for (const [c, d] of segments) {
          if (properSegmentIntersection(a, b, c, d)) crossings++;
        }
        segments.push(...path);
      }
    }
    // Each inverted pair must cross once. No additional crossing is needed.
    assert.equal(crossings, targets.length * (targets.length - 1) / 2);
  });
}
