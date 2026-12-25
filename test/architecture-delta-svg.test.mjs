import test from 'node:test';
import assert from 'node:assert/strict';
import { extractArchitectureSvg } from '../archify/delta/architecture-delta.mjs';

test('extractArchitectureSvg accepts a data-layout-choice attribute before viewBox', () => {
  const svg = '<svg data-layout-choice="%7B%22strategy%22%3A%22balanced%22%7D" viewBox="0 0 800 500" role="img"><g><rect x="0" y="0" width="10" height="10"/></g></svg>';
  const html = `<!doctype html><html><body>${svg}</body></html>`;

  assert.equal(extractArchitectureSvg(html), svg);
});

test('extractArchitectureSvg keeps matching ordinary architecture SVGs', () => {
  const svg = '<svg viewBox="0 0 640 400" role="img"><g/></svg>';

  assert.equal(extractArchitectureSvg(`<html><body>${svg}</body></html>`), svg);
});

test('extractArchitectureSvg ignores data-role and data-viewBox decoys before the primary SVG', () => {
  const decoy = '<svg data-role="img" data-viewBox="0 0 800 500"><g id="decoy"/></svg>';
  const svg = '<svg data-layout-choice="%7B%22strategy%22%3A%22balanced%22%7D" viewBox="0 0 800 500" role="img"><g id="primary"/></svg>';

  assert.equal(extractArchitectureSvg(`<html><body>${decoy}${svg}</body></html>`), svg);
});

test('extractArchitectureSvg rejects an SVG with only data-role and data-viewBox markers', () => {
  const decoy = '<svg data-role="img" data-viewBox="0 0 800 500"><g/></svg>';

  assert.throws(
    () => extractArchitectureSvg(`<html><body>${decoy}</body></html>`),
    (error) => error.code === 'delta/svg-missing',
  );
});
