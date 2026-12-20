import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES } from '../../website/src/data/gallery-presentation.mjs';
import { PUBLISHED_CASES } from '../../website/src/data/published-cases.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
let root;

export function fixtureRoot() {
  if (!root) {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-site-fixtures-'));
    process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
  }
  return root;
}

// Render only the fixtures requested by this suite. Keep input and output
// siblings, as in public staging, for portable Explainer draft references.
export function siteArtifact(relative) {
  const output = path.join(fixtureRoot(), relative);
  if (fs.existsSync(output)) return output;
  const item = CASES.find(entry => relative === `gallery/artifacts/${entry.output}`);
  const entry = PUBLISHED_CASES.find(entry => entry.artifact === relative);
  if (entry && !entry.render) return path.join(repo, 'docs', relative);
  const source = item ? path.join(repo, 'archify/examples', item.input) : path.join(repo, 'docs', entry.input);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const input = path.join(path.dirname(output), path.basename(source));
  fs.copyFileSync(source, input);
  execFileSync(process.execPath, [path.join(repo, 'archify/bin/archify.mjs'), 'render', item?.type ?? entry.render, input, output]);
  return output;
}
