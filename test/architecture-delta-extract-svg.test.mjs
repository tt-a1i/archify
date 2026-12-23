/**
 * #2108: `chooseArchitecture` can inject `data-layout-choice="…"` right after
 * `<svg ` in the rendered artifact, and `extractArchitectureSvg` then failed
 * with `delta/svg-missing` because its pattern required `viewBox` to
 * immediately follow `<svg `.
 * Run: node --test test/architecture-delta-extract-svg.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractArchitectureSvg } from '../archify/delta/architecture-delta.mjs';

const svg = (openTag) => `${openTag}<title>t</title><g /></svg>`;

test('extracts an svg whose viewBox and role follow other attributes', () => {
  const html = svg('<svg data-layout-choice="folded-tiers-0" viewBox="0 0 100 50" role="img" aria-label="a">');
  assert.equal(extractArchitectureSvg(html), html);
});

test('extracts the plain artifact shape unchanged', () => {
  const html = svg('<svg viewBox="0 0 100 50" role="img">');
  assert.equal(extractArchitectureSvg(html), html);
});

test('still fails on an artifact without a primary svg', () => {
  assert.throws(
    () => extractArchitectureSvg('<p>no svg here</p>'),
    (error) => error.code === 'delta/svg-missing'
  );
});
