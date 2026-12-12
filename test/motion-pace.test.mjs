import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { svgRootAttrs } from '../archify/renderers/shared/svg-semantics.mjs';
import { validateSchema } from '../archify/renderers/shared/validator.mjs';

test('ambient motion pace accepts slow, normal and omission across diagram types', () => {
  const examples = new URL('../archify/examples/', import.meta.url);
  const fixtures = {
    architecture: 'web-app', workflow: 'agent-tool-call', sequence: 'cache-miss-request',
    dataflow: 'product-analytics', lifecycle: 'agent-run', erd: 'orders',
    class: 'payments', tree: 'payment-platform', timeline: 'payment-incident', waterfall: 'checkout-request',
  };
  for (const [mode, name] of Object.entries(fixtures)) {
    const doc = JSON.parse(fs.readFileSync(new URL(`${name}.${mode}.json`, examples), 'utf8'));
    const { meta } = doc;
    validateSchema(mode, { ...doc, meta });
    for (const pace of ['slow', 'normal']) {
      validateSchema(mode, { ...doc, meta: { ...meta, motion: { pace } } });
    }
    for (const motion of [{ pace: 'fast' }, { pace: 0.5 }, {}, { pace: 'slow', speed: 0.5 }, null]) {
      assert.throws(() => validateSchema(mode, { ...doc, meta: { ...meta, motion } }), /\/meta\/motion/);
    }
  }
});

test('only slow pace emits an SVG root attribute', () => {
  const defaults = svgRootAttrs({});
  const slow = svgRootAttrs({ motion: { pace: 'slow' } });
  assert.doesNotMatch(defaults, /data-motion-pace/);
  assert.equal(svgRootAttrs({ motion: { pace: 'normal' } }), defaults);
  assert.match(slow, / data-motion-pace="slow"/);
  assert.equal(slow.replace(' data-motion-pace="slow"', ''), defaults);
});
