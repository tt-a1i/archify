import assert from 'node:assert/strict';
import test from 'node:test';
import * as brands from '../archify/renderers/shared/brand-marks.mjs';
import * as diagnostics from '../archify/renderers/shared/diagnostics.mjs';

test('the Node brand helpers keep registration internal', () => {
  assert.equal(Object.hasOwn(brands, 'registerBrandMark'), false);
});

test('the Node diagnostics API keeps recorder state and initialization internal', () => {
  for (const name of ['normalizedDiagnostic', 'recordedDiagnostics', 'setDiagnosticMessageLookup']) {
    assert.equal(Object.hasOwn(diagnostics, name), false, name);
  }
});
