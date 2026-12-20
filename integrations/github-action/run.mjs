#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sha256 } from '../../archify/shared/markdown.mjs';
import { publishOutputAtomically } from '../../archify/renderers/shared/cli.mjs';
import { createOwnedTempDirectory } from '../../archify/renderers/shared/owned-temp-directory.mjs';
import { ActionError, inputs, readEvent, workspacePath } from './lib/inputs.mjs';
import { prepareInputs } from './lib/snapshots.mjs';
import { runEngines } from './lib/engines.mjs';
import { renderReport } from './lib/report.mjs';
import { commentTarget, runLink, upsertComment } from './lib/github.mjs';

function artifacts(report) {
  const files = new Map();
  for (const diagram of report.diagrams) {
    if (diagram.html) files.set(diagram.html, diagram.comparison.artifact);
    for (const svg of Object.values(diagram.svg)) files.set(svg.path, svg);
  }
  return files;
}

// Never remove stale files based on their names alone. Match the prior
// receipt against the contents of ordinary, single-link directory entries.
function outputDirectory({ root, artifactDir }) {
  const dir = workspacePath(root, artifactDir);
  const entries = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  if (!entries.length) return { dir, entries };
  const reject = new ActionError('Use a dedicated empty artifact-dir. Refusing to replace links, edited or unrelated files.');
  for (const name of entries) {
    if (!/^(?:receipt\.json|comment\.md|delta(?:-\d+)?\.html|architecture(?:-\d+)?-(?:light|dark)\.svg)$/.test(name)) throw reject;
    const stat = fs.lstatSync(path.join(dir, name));
    if (!stat.isFile() || stat.nlink !== 1) throw reject;
  }
  try {
    const previous = JSON.parse(fs.readFileSync(path.join(dir, 'receipt.json'), 'utf8'));
    if (previous.command !== 'archify-action') throw reject;
    const expected = artifacts(previous);
    for (const name of entries) {
      if (name === 'receipt.json') continue;
      const digest = name === 'comment.md' ? previous.commentSha256 : expected.get(name)?.sha256;
      if (!digest || digest !== sha256(fs.readFileSync(path.join(dir, name)))) throw reject;
    }
  } catch { throw reject; }
  return { dir, entries };
}

function publish(config, temp, report, markdown) {
  const { dir, entries } = outputDirectory(config);
  const files = artifacts(report);
  for (const name of files.keys()) {
    publishOutputAtomically(path.join(dir, name), fs.readFileSync(path.join(temp, name)));
  }
  report.commentSha256 = sha256(markdown + '\n');
  publishOutputAtomically(path.join(dir, 'comment.md'), markdown + '\n');
  publishOutputAtomically(path.join(dir, 'receipt.json'), JSON.stringify(report, null, 2) + '\n');
  for (const name of entries) {
    if (name !== 'comment.md' && name !== 'receipt.json' && !files.has(name)) fs.unlinkSync(path.join(dir, name));
  }

  const output = name => name ? `${config.artifactDir}/${name}` : '';
  const first = report.diagrams.find(d => d.html) || report.diagrams.find(d => d.svg.light || d.svg.dark);
  const outputs = {
    'artifact-html': output(first?.html),
    'svg-light': output(first?.svg.light?.path),
    'svg-dark': output(first?.svg.dark?.path),
    'receipt-json': output('receipt.json'),
    'has-changes': report.hasChanges,
    'drift-status': report.driftStatus,
  };
  if (process.env.GITHUB_OUTPUT) {
    const delimiter = randomUUID();
    const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}`);
    lines.push(`summary-markdown<<${delimiter}`, markdown, delimiter, '');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, lines.join('\n'));
  }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + '\n');
}

async function main() {
  const config = inputs(process.argv.slice(2), process.env);
  const event = readEvent(process.env.GITHUB_EVENT_PATH);
  outputDirectory(config);
  const temp = createOwnedTempDirectory('archify-action-');
  let report, markdown;
  try {
    const prepared = await prepareInputs(config, event, temp.path);
    report = runEngines(config, prepared, temp.path);
    markdown = renderReport(report, config, runLink(process.env));
    publish(config, temp.path, report, markdown);
  } finally {
    await temp.cleanup();
  }
  const target = commentTarget(config, event, process.env);
  const status = report.driftStatus;
  const comment = target ? await upsertComment(target, markdown, { create: status !== 'skipped' }) : 'skipped';
  console.log(`Archify · has-changes=${report.hasChanges} drift-status=${status} comment=${comment}`);
  if (status === 'error') throw new ActionError('Archify could not verify the inputs. See comment.md and receipt.json for diagnostics.');
  if (config.strict && status === 'drift') throw new ActionError('Drift guard failed. See comment.md and receipt.json for the triggered checks.');
}

main().catch(error => {
  const message = error instanceof ActionError ? error.message : 'Could not complete the report. Check the workspace and file permissions.';
  console.error(`archify-action: ${message}`);
  process.exitCode = 1;
});
