import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { compileErd } from '../archify/renderers/erd/render-erd.mjs';

test('Paperless flows uneven columns without losing domain bands, attributes or relationships', () => {
  const er = JSON.parse(fs.readFileSync(new URL('./fixtures/erd-first-draft/flowed-paperless.erd.json', import.meta.url)));
  const original = structuredClone(er);
  const result = compileErd(er, {});
  assert.ok(result.automaticGridFits());
  const { entities, relationships, viewBox: [width, height] } = result.buildLayoutReport();
  assert.ok(new Set(entities.map(table => table.col)).size >= 2);
  assert.ok(height < 2054 && width > 1089);
  assert.deepEqual(entities.map(table => [table.id, table.attributes]),
    original.entities.map(table => [table.id, table.attributes.map(attr => attr.name)]));
  const ends = ({ from, to, fromCardinality, toCardinality }) => [from, to, fromCardinality, toCardinality];
  assert.deepEqual(relationships.map(ends), original.relationships.map(ends));
  const tags = [...new Set(original.entities.map(table => table.tag))];
  assert.deepEqual([...result.renderSvg().matchAll(/data-domain-band="([^"]+)"/g)].map(match => match[1]), tags);
  assert.deepEqual(er, original);
});

test('a prime-sized automatic domain folds into two columns with the last table centred', () => {
  const er = {
    schema_version: 1, diagram_type: 'erd', meta: { title: 'Inventory', locale: 'en', quality_profile: 'showcase' },
    entities: Array.from({ length: 7 }, (_, i) => ({
      id: 'table' + i, label: 'Table ' + i, tag: 'Inventory',
      attributes: Array.from({ length: 5 }, (_, j) => ({ name: 'field' + j, type: 'int' })),
    })),
    relationships: [],
  };
  const result = compileErd(er, {});
  assert.ok(result.automaticGridFits());
  const { entities } = result.buildLayoutReport();
  assert.equal(new Set(entities.map(t => t.row)).size, 4);
  const [left, right, ...rest] = entities;
  assert.ok(left.x < right.x);
  assert.equal(rest.at(-1).x, (left.x + right.x) / 2);
  assert.match(result.renderSvg(), /data-domain-band="Inventory"/);
});
