import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('release docs disclose that mutable Release assets are verified only at deployment time', () => {
  const contributing = fs.readFileSync(path.join(repoRoot, 'CONTRIBUTING.md'), 'utf8');
  assert.match(contributing, /verifies the Release asset at deployment time/);
  assert.match(contributing, /replacing an asset after deployment will not automatically re-trigger verification/);
  assert.match(contributing, /immutable release/i);
  assert.match(contributing, /never replace published assets/);
});
