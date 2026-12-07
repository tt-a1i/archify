import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

test('font readiness and same-value preset do not drop the chrome baseline', () => {
  const chrome = read('viewer/viewer-chrome-layout.js');
  assert.match(chrome, /document\.fonts\.ready\.then\(schedule\)/);
  assert.doesNotMatch(chrome, /document\.fonts\.ready\.then\(reprobe\)/);
  assert.match(chrome, /var lastPreset = html\.getAttribute\('data-preset'\)/);
  assert.match(chrome, /var currentPreset = html\.getAttribute\('data-preset'\)/);
  assert.match(chrome, /var presetChanged = currentPreset !== lastPreset/);
});

test('explainer iframe seeds the host preset before load and has a fixed max-height box', () => {
  const reader = read('archify/explainer/reader.js');
  const css = read('archify/explainer/reader.css');
  assert.match(reader, /document\.documentElement\.dataset\.preset=\$\{JSON\.stringify\(preset\)\}/);
  assert.match(reader, /headMatch/);
  assert.match(css, /\.viewer-dialog iframe\{[^}]*max-height:min\(72vh,820px\)/);
});

test('README records the narrowed reprobe contract', () => {
  const readme = read('viewer/README.md');
  assert.match(readme, /Font readiness and a same-value `data-preset` write only schedule a\s+measurement:/);
});
