import { runFast } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertCamoSafeSvg } from '../archify/renderers/shared/svg-bake.mjs';
import { attachPrPack } from '../archify/pr/attach.mjs';
import { RISK_VERDICTS, fillAssets, findRiskVerdict, renderPackMarkdown, replacePackBlock, themedPicture } from '../archify/pr/markdown.mjs';
import { compilePrStorySvg, resolveStorySteps, upgradeSvgNodeBadges } from '../archify/pr/story-svg.mjs';
import { attr, parseSvgElement, prepareStageSvg, textContent, visitAst } from '../archify/story/component-stage.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';
import { git, skillRoot } from './helpers/repository-evidence-fixture.mjs';
import { parseXml } from './helpers/xml.mjs';

const PICTURE_LINE = /^<a href="([^"]+)"><picture><source media="\(prefers-color-scheme: dark\)" srcset="([^"]+)"><img alt="[^"]+" src="\1"><\/picture><\/a>$/;

function architecture(extra = {}) {
  return {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Checkout topology', output: 'out/topology.html', ...extra.meta },
    components: [
      { id: 'web', label: 'Web', type: 'frontend', pos: [40, 160], size: [120, 60], change: 'unchanged' },
      { id: 'api', label: 'Checkout API', type: 'backend', pos: [260, 160], size: [130, 60], change: 'modified', ...(extra.api || {}) },
      { id: 'ledger', label: 'Ledger', type: 'database', pos: [500, 60], size: [130, 60], change: 'added', ...(extra.ledger || {}) },
      { id: 'legacy', label: 'Legacy audit', type: 'external', pos: [500, 260], size: [130, 60], change: 'removed', ...(extra.legacy || {}) },
    ],
    connections: [
      { from: 'web', to: 'api', label: 'POST /checkout' },
      { from: 'api', to: 'ledger', label: 'append', change: 'added' },
      { from: 'api', to: 'legacy', label: 'audit', change: 'removed' },
    ],
  };
}

function sequence(extra = {}) {
  return {
    schema_version: 1,
    diagram_type: 'sequence',
    meta: { title: 'Checkout flow', output: 'out/flow.html', ...extra.meta },
    participants: [
      { id: 'web', label: 'Web', type: 'frontend' },
      { id: 'api', label: 'API', type: 'backend', change: 'modified' },
    ],
    messages: [
      { id: 'm1', from: 'web', to: 'api', y: 160, label: 'POST /checkout', change: 'modified', payload: { contentType: 'application/json', before: { total: 10 }, after: { total: 10, ledger_ref: 'L-1' } } },
      { id: 'm2', from: 'api', to: 'web', y: 240, label: '201 Created' },
    ],
  };
}

function manifest(overrides = {}) {
  return {
    schema_version: 1,
    kind: 'pr-pack',
    title: 'Checkout ledger rollout',
    summary: 'Adds a ledger write to checkout and retires the legacy audit hop.',
    stats: { filesChanged: 3, additions: 40, deletions: 12 },
    views: [
      { id: 'topology', title: 'Service topology', caption: 'Ledger enters between API and the removed audit hop.', type: 'architecture', input: 'topology.json' },
      { id: 'flow', title: 'Checkout sequence', caption: 'POST /checkout gains ledger_ref.', type: 'sequence', input: 'flow.json', collapsed: true },
    ],
    changes: [
      { subject: 'ledger', kind: 'service', change: 'added', detail: 'append-only ledger', view: 'topology' },
      { subject: 'legacy audit', kind: 'service', change: 'removed', view: 'topology' },
      { subject: 'POST /checkout', kind: 'endpoint', change: 'modified', detail: 'adds ledger_ref', view: 'flow' },
    ],
    changeTableLimit: 2,
    ...overrides,
  };
}

function writePack(dir, { manifest: data = manifest(), topology = architecture(), flow = sequence() } = {}) {
  fs.writeFileSync(path.join(dir, 'topology.json'), JSON.stringify(topology, null, 2));
  fs.writeFileSync(path.join(dir, 'flow.json'), JSON.stringify(flow, null, 2));
  const file = path.join(dir, 'pr-pack.json');
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

function scratch() {
  return createScratchDirectory(path.join(os.tmpdir(), 'archify-pr-pack-'));
}

test('pr validate and build reserve SVG paths and Markdown asset IDs before writing', async () => {
  const dir = scratch();
  const view = { id: 'overview', title: 'Checkout overview', type: 'architecture', input: 'topology.json' };
  const story = {
    id: 'overview',
    duration: 6,
    stages: [{ view: 'overview' }],
    steps: [{ at: 0, title: 'Checkout request', body: 'Client calls the checkout service.' }],
  };
  const suffixedView = { ...view, id: 'overview-light', theme: 'light' };
  const cases = [
    {
      name: 'case-only-views', views: [{ ...view, id: 'Overview' }, view],
      kind: 'snapshot path', value: 'overview.json',
    },
    {
      name: 'case-only-default-story', views: [{ ...view, id: 'Walkthrough' }],
      story: { ...story, id: undefined, stages: [{ view: 'Walkthrough' }] },
      kind: 'SVG path', value: 'walkthrough-light.svg',
    },
    {
      name: 'case-only-theme-suffix', views: [view, { ...suffixedView, id: 'Overview-LIGHT' }],
      kind: 'SVG path', value: 'Overview-LIGHT.svg',
    },
    { name: 'same-view-and-story', views: [view], story, kind: 'SVG path', value: 'overview-light.svg' },
    {
      name: 'default-story-id', views: [{ ...view, id: 'walkthrough' }],
      story: { ...story, id: undefined, stages: [{ view: 'walkthrough' }] },
      kind: 'SVG path', value: 'walkthrough-light.svg',
    },
    { name: 'theme-suffix', views: [view, suffixedView], kind: 'SVG path', value: 'overview-light.svg' },
    {
      name: 'staged-view-theme', views: [{ ...view, theme: 'light', storyOnly: true }, suffixedView],
      story: { ...story, id: 'story' }, kind: 'SVG path', value: 'overview-light.svg',
    },
    {
      name: 'asset-id-only', views: [{ ...view, theme: 'light' }, { ...view, id: 'detail' }],
      story: { ...story, stages: [{ view: 'detail' }] }, kind: 'asset ID', value: 'overview-light',
    },
  ];
  for (const { name, views, story: packStory, kind, value } of cases) {
    const file = writePack(dir, { manifest: manifest({ views, story: packStory, changes: [] }) });
    const outDir = path.join(dir, name);
    for (const args of [['validate', file], ['build', file, '--out-dir', outDir]]) {
      const result = await runFast(['pr', ...args, '--json']);
      assert.equal(result.status, 1, name + ': ' + result.stdout + result.stderr);
      const failure = JSON.parse(result.stdout);
      assert.equal(failure.stage, 'manifest', name);
      const [diagnostic] = failure.diagnostics;
      assert.equal(diagnostic.code, 'pr-pack/output-collision', name);
      assert.equal(diagnostic.evidence.kind, kind, name);
      assert.equal(diagnostic.evidence.value, value, name);
      assert.equal(new Set(diagnostic.evidence.owners).size, 2, name);
    }
    assert.equal(fs.existsSync(outDir), false, name);
  }

  const file = writePack(dir, { manifest: manifest({ platform: 'gitlab', views: [view, suffixedView], changes: [] }) });
  const valid = await runFast(['pr', 'validate', file, '--json']);
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);
  const outDir = path.join(dir, 'platform-override');
  const viewsDir = path.join(outDir, 'views');
  const existing = path.join(viewsDir, 'overview-light.svg');
  fs.mkdirSync(viewsDir, { recursive: true });
  fs.writeFileSync(existing, 'previous SVG');
  const build = await runFast(['pr', 'build', file, '--platform', 'github', '--out-dir', outDir, '--json']);
  assert.equal(build.status, 1, build.stdout + build.stderr);
  assert.equal(JSON.parse(build.stdout).diagnostics[0].code, 'pr-pack/output-collision');
  assert.deepEqual(fs.readdirSync(outDir), ['views']);
  assert.deepEqual(fs.readdirSync(viewsDir), ['overview-light.svg']);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'previous SVG');
});

test('pr build keeps differently cased Markdown asset IDs when the filenames are distinct', async () => {
  const dir = scratch();
  const data = manifest({
    views: [
      { id: 'Overview', title: 'Overview view', type: 'architecture', input: 'topology.json', theme: 'light' },
      { id: 'detail', title: 'Detail view', type: 'architecture', input: 'topology.json', storyOnly: true },
    ],
    story: {
      id: 'overview',
      duration: 6,
      stages: [{ view: 'detail' }],
      steps: [{ at: 0, title: 'Checkout request', body: 'Client calls the checkout service.' }],
    },
    changes: [],
  });
  const file = writePack(dir, { manifest: data });
  const outDir = path.join(dir, 'out');
  const result = await runFast(['pr', 'build', file, '--out-dir', outDir, '--json']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const { assets, markdown } = JSON.parse(result.stdout);
  assert.deepEqual(assets.map(({ id, path: file }) => [id, path.basename(file)]), [
    ['overview-light', 'overview-light.svg'], ['overview-dark', 'overview-dark.svg'], ['Overview-light', 'Overview.svg'],
  ]);
  const draft = fs.readFileSync(markdown.path, 'utf8');
  for (const { placeholder } of assets) assert.ok(draft.includes(placeholder), placeholder);
});

test('pr build renders offline HTML, Camo-safe dual-theme SVGs, an anchored Markdown draft and a receipt', async () => {
  const dir = scratch();
  const file = writePack(dir);
  const outDir = path.join(dir, 'out');
  const validate = await runFast(['pr', 'validate', file, '--json']);
  assert.equal(validate.status, 0, validate.stderr);
  const validated = JSON.parse(validate.stdout);
  assert.equal(validated.ok, true);
  assert.deepEqual(validated.views.map((view) => view.id), ['topology', 'flow']);

  const build = await runFast(['pr', 'build', file, '--out-dir', outDir, '--json']);
  assert.equal(build.status, 0, build.stderr);
  const receipt = JSON.parse(build.stdout);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.kind, 'pr-pack-receipt');
  assert.equal(receipt.platform, 'github');
  assert.equal(receipt.revisions.verified, false);
  assert.equal(fs.existsSync(path.join(outDir, 'pr-pack.receipt.json')), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outDir, 'pr-pack.receipt.json'), 'utf8')).assets, receipt.assets);
  assert.deepEqual(receipt.assets.map((asset) => asset.id), ['topology-light', 'topology-dark', 'flow-light', 'flow-dark']);
  for (const asset of receipt.assets) {
    const svg = fs.readFileSync(asset.path, 'utf8');
    parseXml(svg);
    const camo = assertCamoSafeSvg(svg, { assert: false });
    assert.equal(camo.ok, true, JSON.stringify(camo.problems));
    assert.equal(camo.bytes, asset.bytes);
    assert.match(svg, new RegExp(`data-theme="${asset.theme}"`));
    assert.doesNotMatch(svg, /archify-payloads-data|<script/);
    assert.equal(asset.placeholder, `{{archify:asset:${asset.id}}}`);
  }
  for (const view of receipt.views) {
    assert.equal(fs.existsSync(view.html), true);
    assert.equal(fs.existsSync(view.snapshot), true);
  }
  const flowHtml = fs.readFileSync(receipt.views[1].html, 'utf8');
  assert.match(flowHtml, /id="archify-payloads-data"/);
  assert.equal(receipt.views[1].payloads, true);
  assert.equal(receipt.views[0].payloads, false);

  const markdown = fs.readFileSync(receipt.markdown.path, 'utf8');
  const lines = markdown.split('\n');
  assert.equal(lines[0], '<!-- archify-pr-pack:start -->');
  assert.equal(lines.at(-2), '<!-- archify-pr-pack:end -->');
  assert.match(markdown, /<sub>Diagrams generated by <a href="https:\/\/archify\.si">Archify<\/a> \(<a href="https:\/\/github\.com\/tt-a1i\/archify">GitHub<\/a>\) from change-marked JSON;/);
  const pictures = lines.filter((line) => line.startsWith('<a href='));
  assert.equal(pictures.length, 2);
  for (const line of pictures) assert.match(line, PICTURE_LINE);
  assert.match(pictures[0], /\{\{archify:asset:topology-light\}\}.*\{\{archify:asset:topology-dark\}\}/);
  assert.match(markdown, /<details><summary><b>Checkout sequence<\/b><\/summary>/);
  assert.match(markdown, /<code>filesChanged: 3<\/code> · <code>additions: 40<\/code>/);
  assert.match(markdown, /### Changes \(3\)/);
  assert.match(markdown, /<details><summary>More changes <kbd>\+1<\/kbd><\/summary>/);
  assert.equal((markdown.match(/white-space: nowrap/g) || []).length, 3 * 4);
  assert.equal(findRiskVerdict(markdown), null);
  for (const verdict of RISK_VERDICTS) assert.doesNotMatch(markdown, new RegExp(verdict, 'i'));
});

test('the bundled checkout-ledger example validates at showcase and builds a verdict-free GitHub pack', async () => {
  const manifest = path.join(skillRoot, 'examples/checkout-ledger.pr-pack.json');
  const pack = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  for (const view of pack.views) {
    const validated = await runFast(['validate', view.type, path.join(skillRoot, 'examples', view.input), '--quality', 'showcase', '--json']);
    assert.equal(validated.status, 0, `${view.input}: ${validated.stdout}${validated.stderr}`);
  }
  const outDir = path.join(scratch(), 'out');
  const build = await runFast(['pr', 'build', manifest, '--out-dir', outDir, '--json']);
  assert.equal(build.status, 0, build.stderr);
  const receipt = JSON.parse(build.stdout);
  assert.deepEqual(receipt.views.map((view) => [view.id, view.type, view.collapsed]), [['schema', 'erd', false], ['topology', 'architecture', false], ['flow', 'sequence', true]]);
  assert.equal(receipt.views.every((view) => view.preset === 'classic'), true, 'pack views unify to classic preset by default');
  const topologySnapshot = JSON.parse(fs.readFileSync(receipt.views.find((view) => view.id === 'topology').snapshot, 'utf8'));
  assert.equal(topologySnapshot.meta.visual_preset, 'classic');
  assert.equal(receipt.assets.length, 6);
  for (const asset of receipt.assets) {
    const svg = fs.readFileSync(asset.path, 'utf8');
    parseXml(svg);
    assert.equal(assertCamoSafeSvg(svg, { assert: false }).ok, true, asset.id);
    assert.match(svg, /data-change="removed"/);
    assert.doesNotMatch(svg, /<animate|<script/);
  }
  const schemaSvg = fs.readFileSync(receipt.assets.find((asset) => asset.id === 'schema-light').path, 'utf8');
  const ledgerGroup = schemaSvg.match(/<g id="node-ledger_entries"[\s\S]*?<\/g>\s*<\/g>/)[0];
  assert.match(ledgerGroup, /data-story-node-badge=""/, 'ledger_entries keeps its labeled pill on the top edge');
  assert.match(ledgerGroup, />\+ Added</, 'the schema view labels the added table');
  const markdown = fs.readFileSync(receipt.markdown.path, 'utf8');
  assert.equal(findRiskVerdict(markdown), null);
  assert.match(markdown, /<details>\s*<summary><b>Checkout request sequence<\/b><\/summary>/);
  assert.match(markdown, /<code>tablesRemoved: 1<\/code>/);
  assert.equal((markdown.match(/<picture>/g) || []).length, 3);
});

test('pr build honours --no-html, --platform gitlab single images, and --animate-flow only for flow types', async () => {
  const dir = scratch();
  const file = writePack(dir);
  const outDir = path.join(dir, 'out');
  const build = await runFast(['pr', 'build', file, '--out-dir', outDir, '--platform', 'gitlab', '--no-html', '--animate-flow', '--json']);
  assert.equal(build.status, 0, build.stderr);
  const receipt = JSON.parse(build.stdout);
  assert.equal(receipt.platform, 'gitlab');
  assert.deepEqual(receipt.assets.map((asset) => [asset.id, asset.animated]), [['topology-light', false], ['flow-light', true]]);
  for (const view of receipt.views) {
    assert.equal(view.html, null);
    assert.equal(fs.existsSync(path.join(outDir, 'views', `${view.id}.html`)), false);
  }
  const markdown = fs.readFileSync(receipt.markdown.path, 'utf8');
  assert.doesNotMatch(markdown, /<picture>/);
  assert.match(markdown, /^!\[Service topology \(architecture diagram\)\]\(\{\{archify:asset:topology-light\}\}\)$/m);
});

test('pr build fails closed on schema errors, unknown change views, risk verdicts and argument mistakes', async () => {
  const dir = scratch();
  const outDir = path.join(dir, 'out');
  const broken = writePack(dir, { manifest: manifest({ views: [{ id: 'topology', title: 'x', type: 'architecture', input: 'topology.json' }], changes: [{ subject: 'a', change: 'added', view: 'missing' }] }) });
  const unknownView = await runFast(['pr', 'build', broken, '--out-dir', outDir, '--json']);
  assert.equal(unknownView.status, 1);
  assert.equal(JSON.parse(unknownView.stdout).diagnostics[0].code, 'pr-pack/unknown-change-view');
  assert.equal(fs.existsSync(outDir), false);

  const verdict = writePack(dir, { manifest: manifest({ summary: 'This change is SAFE and mergeable.' }) });
  const verdictResult = await runFast(['pr', 'build', verdict, '--out-dir', outDir, '--json']);
  assert.equal(verdictResult.status, 1);
  const verdictReceipt = JSON.parse(verdictResult.stdout);
  assert.equal(verdictReceipt.diagnostics[0].code, 'pr-pack/risk-verdict');
  assert.equal(verdictReceipt.diagnostics[0].evidence.verdict, 'SAFE');
  assert.equal(fs.existsSync(path.join(outDir, 'pr-pack.md')), false);

  const badDiagram = writePack(dir, { topology: { ...architecture(), components: [{ id: 'x', label: 'no type' }] } });
  const schema = await runFast(['pr', 'build', badDiagram, '--out-dir', outDir, '--json']);
  assert.equal(schema.status, 1);
  const schemaReceipt = JSON.parse(schema.stdout);
  assert.equal(schemaReceipt.stage, 'views');
  assert.equal(schemaReceipt.diagnostics[0].subject.view, 'topology');

  const badManifest = writePack(dir, { manifest: { ...manifest(), kind: 'nope' } });
  const manifestResult = await runFast(['pr', 'validate', badManifest, '--json']);
  assert.equal(manifestResult.status, 1);
  assert.equal(JSON.parse(manifestResult.stdout).stage, 'manifest');

  const file = writePack(dir);
  const noOut = await runFast(['pr', 'build', file, '--json']);
  assert.equal(noOut.status, 2);
  assert.equal(JSON.parse(noOut.stdout).diagnostics[0].code, 'cli/missing-option-value');
  const badPlatform = await runFast(['pr', 'build', file, '--out-dir', outDir, '--platform', 'bitbucket', '--json']);
  assert.equal(badPlatform.status, 2);
  assert.equal(JSON.parse(badPlatform.stdout).diagnostics[0].code, 'cli/unsupported-option');
  const unknownOption = await runFast(['pr', 'build', file, '--out-dir', outDir, '--bogus', '--json']);
  assert.equal(unknownOption.status, 2);
  const badSubcommand = await runFast(['pr', 'publish', '--json']);
  assert.equal(badSubcommand.status, 2);
  assert.equal(JSON.parse(badSubcommand.stdout).diagnostics[0].code, 'cli/invalid-arguments');
  const noManifest = await runFast(['pr', 'attach', '42', '--json']);
  assert.equal(noManifest.status, 2);
  assert.equal(JSON.parse(noManifest.stdout).diagnostics[0].subject.option, '--manifest');
});

test('pr attach --dry-run through the CLI uses the injected gh binary and reports the plan', async () => {
  const dir = scratch();
  const file = writePack(dir);
  const outDir = path.join(dir, 'out');
  assert.equal((await runFast(['pr', 'build', file, '--out-dir', outDir])).status, 0);
  const fakeGh = path.join(dir, 'gh');
  fs.writeFileSync(fakeGh, [
    '#!/bin/sh',
    'case "$1 $2" in',
    '  "--version ") echo "gh version 2.99.0 (2026-01-01)";;',
    '  "auth status") echo "Logged in";;',
    '  "pr view") echo \'{"number":42,"url":"https://github.com/acme/checkout/pull/42","body":"hand written","comments":[]}\';;',
    '  *) echo "unexpected $*" >&2; exit 1;;',
    'esac',
  ].join('\n'));
  fs.chmodSync(fakeGh, 0o755);
  const result = await runFast(['pr', 'attach', '42', '--repo', 'acme/checkout', '--manifest', path.join(outDir, 'pr-pack.receipt.json'), '--dry-run', '--json'], { env: { ...process.env, ARCHIFY_GH: fakeGh } });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.dryRun, true);
  assert.equal(receipt.attachments.length, 4);
  assert.match(receipt.markdown.preview, /<user-attachments:flow-dark>/);
  const text = await runFast(['pr', 'attach', 'https://github.com/acme/checkout/pull/42', '--manifest', path.join(outDir, 'pr-pack.receipt.json'), '--dry-run'], { env: { ...process.env, ARCHIFY_GH: fakeGh } });
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /\(dry-run\).*pull\/42 target=body/);
  const missingGh = await runFast(['pr', 'attach', '42', '--repo', 'acme/checkout', '--manifest', path.join(outDir, 'pr-pack.receipt.json'), '--dry-run', '--json'], { env: { ...process.env, ARCHIFY_GH: path.join(dir, 'missing-gh') } });
  assert.equal(missingGh.status, 1);
  assert.equal(JSON.parse(missingGh.stdout).diagnostics[0].code, 'pr-attach/gh-unavailable');
});

function changeRepository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-pr-repo-'));
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'README.md'), 'Unchanged context.\n');
  fs.writeFileSync(path.join(root, 'src', 'old-name.mjs'), 'export const oldName = 1;\nexport const retained = 2;\n');
  fs.writeFileSync(path.join(root, 'src', 'api.mjs'), 'export function checkout() {\n  return audit();\n}\n');
  fs.writeFileSync(path.join(root, 'src', 'legacy.mjs'), 'export function audit() {\n  return true;\n}\n');
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.name', 'Archify Tests');
  git(root, 'config', 'user.email', 'archify@example.test');
  git(root, 'remote', 'add', 'origin', 'https://github.com/acme/checkout.git');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'base');
  const baseSha = git(root, 'rev-parse', 'HEAD');
  git(root, 'checkout', '-q', '-b', 'feat/ledger');
  fs.rmSync(path.join(root, 'src', 'legacy.mjs'));
  fs.renameSync(path.join(root, 'src', 'old-name.mjs'), path.join(root, 'src', 'new-name.mjs'));
  fs.writeFileSync(path.join(root, 'src', 'ledger.mjs'), 'export function append(entry) {\n  return entry;\n}\n');
  fs.writeFileSync(path.join(root, 'src', 'api.mjs'), 'export function checkout() {\n  return append();\n}\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'ledger');
  const headSha = git(root, 'rev-parse', 'HEAD');
  git(root, 'checkout', '-q', 'main');
  fs.writeFileSync(path.join(root, 'README.md'), 'moved on\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'main moves on');
  const mainTip = git(root, 'rev-parse', 'HEAD');
  return { root, baseSha, headSha, mainTip };
}

function evidenceTopology(headSha, overrides = {}) {
  return architecture({
    meta: { repository: { url: 'https://github.com/acme/checkout', revision: headSha } },
    api: { sources: [{ path: 'src/api.mjs', line: 1, end_line: 3 }] },
    ledger: { sources: [{ path: 'src/ledger.mjs', line: 1 }] },
    legacy: { sources: [{ path: 'src/legacy.mjs', line: 1, end_line: 3 }], ...overrides.legacy },
  });
}

test('pr build with --repo-root verifies the three-dot merge-base and checks removed ghosts at the base revision', async (t) => {
  const repo = changeRepository();
  t.after(() => fs.rmSync(repo.root, { recursive: true, force: true }));
  const dir = scratch();
  const outDir = path.join(dir, 'out');
  const file = writePack(dir, {
    manifest: manifest({ repository: 'acme/checkout', baseRef: 'main', headRef: 'feat/ledger' }),
    topology: evidenceTopology(repo.headSha),
  });
  const build = await runFast(['pr', 'build', file, '--out-dir', outDir, '--repo-root', repo.root, '--json']);
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const receipt = JSON.parse(build.stdout);
  assert.deepEqual(receipt.revisions, { repoRoot: fs.realpathSync(repo.root) === repo.root ? repo.root : path.resolve(repo.root), baseSha: repo.baseSha, headSha: repo.headSha, mergeBase: repo.baseSha, verified: true });
  assert.notEqual(receipt.revisions.baseSha, repo.mainTip);
  assert.deepEqual(receipt.views[0].evidence, { declared: true, verified: true });
  const snapshot = JSON.parse(fs.readFileSync(receipt.views[0].snapshot, 'utf8'));
  assert.equal(snapshot.meta.repository.base_revision, repo.baseSha);
  const html = fs.readFileSync(receipt.views[0].html, 'utf8');
  const evidence = JSON.parse(/<script id="archify-source-evidence-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.equal(evidence.verified, true);
  assert.equal(evidence.repository.baseRevision, repo.baseSha);
  assert.equal(evidence.nodes.legacy[0].revision, repo.baseSha);
  assert.match(evidence.nodes.legacy[0].href, new RegExp(`/blob/${repo.baseSha}/src/legacy.mjs`));
  assert.equal(evidence.nodes.ledger[0].revision, undefined);
  assert.match(evidence.nodes.ledger[0].href, new RegExp(`/blob/${repo.headSha}/src/ledger.mjs`));
  const markdown = fs.readFileSync(receipt.markdown.path, 'utf8');
  assert.match(markdown, new RegExp(`<code>main...feat/ledger</code> · <code>${repo.baseSha.slice(0, 7)}</code> → <code>${repo.headSha.slice(0, 7)}</code>`));

  // A removed node whose citation is checked at head would be a lie: the file is gone.
  const notRemoved = writePack(dir, {
    manifest: manifest({ baseRef: 'main', headRef: 'feat/ledger' }),
    topology: evidenceTopology(repo.headSha, { legacy: { change: 'modified' } }),
  });
  const headCheck = await runFast(['pr', 'build', notRemoved, '--out-dir', path.join(dir, 'out2'), '--repo-root', repo.root, '--json']);
  assert.equal(headCheck.status, 1);
  const headReceipt = JSON.parse(headCheck.stdout);
  assert.equal(headReceipt.diagnostics[0].code, 'repository-evidence/file-missing');
  assert.equal(headReceipt.diagnostics[0].subject.view, 'topology');

  // Two-dot substitution: declaring the main tip as the base is rejected.
  const twoDot = writePack(dir, {
    manifest: manifest({ baseRef: 'main', headRef: 'feat/ledger', baseSha: repo.mainTip }),
    topology: evidenceTopology(repo.headSha),
  });
  const twoDotResult = await runFast(['pr', 'validate', twoDot, '--repo-root', repo.root, '--json']);
  assert.equal(twoDotResult.status, 1);
  const twoDotReceipt = JSON.parse(twoDotResult.stdout);
  assert.equal(twoDotReceipt.stage, 'revisions');
  assert.equal(twoDotReceipt.diagnostics[0].code, 'pr-pack/base-sha-not-merge-base');
  assert.equal(twoDotReceipt.diagnostics[0].evidence.mergeBase, repo.baseSha);

  // SHA-only manifests still need base to be the merge-base of head.
  const shaOnly = writePack(dir, { manifest: manifest({ baseSha: repo.baseSha, headSha: repo.headSha }), topology: evidenceTopology(repo.headSha) });
  const shaOnlyResult = await runFast(['pr', 'validate', shaOnly, '--repo-root', repo.root, '--json']);
  assert.equal(shaOnlyResult.status, 0, shaOnlyResult.stdout);
  const reversed = writePack(dir, { manifest: manifest({ baseSha: repo.headSha, headSha: repo.baseSha }), topology: evidenceTopology(repo.baseSha) });
  const reversedResult = await runFast(['pr', 'validate', reversed, '--repo-root', repo.root, '--json']);
  assert.equal(JSON.parse(reversedResult.stdout).diagnostics[0].code, 'pr-pack/base-sha-not-merge-base');

  // A view pinned at a different revision than the pack head is a mismatch.
  const stale = writePack(dir, { manifest: manifest({ baseRef: 'main', headRef: 'feat/ledger' }), topology: evidenceTopology(repo.baseSha) });
  const staleResult = await runFast(['pr', 'validate', stale, '--repo-root', repo.root, '--json']);
  assert.equal(JSON.parse(staleResult.stdout).diagnostics[0].code, 'pr-pack/view-revision-mismatch');

  // Without --repo-root, declared evidence is never silently skipped.
  const unverified = await runFast(['pr', 'build', file, '--out-dir', path.join(dir, 'out3'), '--json']);
  assert.equal(unverified.status, 1);
  assert.equal(JSON.parse(unverified.stdout).diagnostics[0].code, 'repository-evidence/root-required');
});

test('markdown helpers keep the picture on one line, replace only the anchored block and refuse verdicts', () => {
  const picture = themedPicture({ light: 'https://l/x.svg', dark: 'https://d/x.svg', alt: 'Topology "quoted"\nnext' });
  assert.match(picture, PICTURE_LINE);
  assert.doesNotMatch(picture, /\n/);
  assert.match(picture, /alt="Topology &quot;quoted&quot; next"/);

  const body = 'Hand-written intro.\n\n- [x] checklist\n\n<!-- archify-pr-pack:start -->\nold block\n<!-- archify-pr-pack:end -->\n\nReview replies stay.\n';
  const replaced = replacePackBlock(body, '<!-- archify-pr-pack:start -->\nnew block\n<!-- archify-pr-pack:end -->');
  assert.equal(replaced, 'Hand-written intro.\n\n- [x] checklist\n\n<!-- archify-pr-pack:start -->\nnew block\n<!-- archify-pr-pack:end -->\n\nReview replies stay.\n');
  assert.equal(replacePackBlock(replaced, '<!-- archify-pr-pack:start -->\nthird\n<!-- archify-pr-pack:end -->').split('archify-pr-pack:start').length, 2);
  assert.equal(replacePackBlock('Plain description', 'BLOCK'), 'Plain description\n\nBLOCK\n');
  assert.equal(replacePackBlock('', 'BLOCK'), 'BLOCK\n');

  const filled = fillAssets('x {{archify:asset:a-light}} y {{archify:asset:a-dark}}', { 'a-light': 'https://github.com/user-attachments/assets/1' });
  assert.equal(filled.markdown, 'x https://github.com/user-attachments/assets/1 y {{archify:asset:a-dark}}');
  assert.deepEqual(filled.missing, ['a-dark']);

  assert.equal(findRiskVerdict('No impact on billing'), 'NO IMPACT');
  assert.equal(findRiskVerdict('low-risk refactor'), 'LOW RISK');
  assert.equal(findRiskVerdict('verified_pr'), 'VERIFIED PR');
  assert.equal(findRiskVerdict('failsafe retry and unsafe-inline are words'), null);
  const pack = { manifest: { title: 'T', changes: [] }, platform: 'github', views: [{ id: 'v', title: 'V', type: 'erd', theme: 'both', collapsed: false, caption: 'all MERGEABLE' }], changeTableLimit: 20 };
  assert.throws(() => renderPackMarkdown(pack, {}), /MERGEABLE/);
});

test('pr build unifies pack views under manifest.preset unless an individual view overrides it', async () => {
  const dir = scratch();
  const outDir = path.join(dir, 'out');
  const file = writePack(dir, {
    manifest: manifest({
      preset: 'editorial',
      views: [
        { id: 'topology', title: 'Service topology', type: 'architecture', input: 'topology.json' },
        { id: 'flow', title: 'Checkout sequence', type: 'sequence', input: 'flow.json', preset: 'blueprint' },
      ],
    }),
    topology: architecture({ meta: { visual_preset: 'signal-flow' } }),
    flow: sequence({ meta: { visual_preset: 'classic' } }),
  });
  const build = await runFast(['pr', 'build', file, '--out-dir', outDir, '--json']);
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const receipt = JSON.parse(build.stdout);
  const topologyView = receipt.views.find((view) => view.id === 'topology');
  const flowView = receipt.views.find((view) => view.id === 'flow');
  assert.equal(topologyView.preset, 'editorial');
  assert.equal(flowView.preset, 'blueprint');
  assert.equal(JSON.parse(fs.readFileSync(topologyView.snapshot, 'utf8')).meta.visual_preset, 'editorial');
  assert.equal(JSON.parse(fs.readFileSync(flowView.snapshot, 'utf8')).meta.visual_preset, 'blueprint');
  assert.match(fs.readFileSync(topologyView.svgs.light, 'utf8'), /data-preset="editorial"/);
  assert.match(fs.readFileSync(flowView.svgs.light, 'utf8'), /data-preset="blueprint"/);
});

test('one opted-out view removes PR Story and Markdown provenance without changing other view SVGs', async () => {
  const dir = scratch();
  const story = {
    duration: 12,
    stages: [{ view: 'topology', end: 6 }, { view: 'flow', start: 6 }],
    steps: [{ at: 0, title: 'Topology', body: 'Start with the services.' }, { at: 6, title: 'Flow', body: 'Follow the request.' }],
  };
  const file = writePack(dir, {
    manifest: manifest({ theme: 'light', story }),
    flow: sequence({ meta: { feedback_links: false } }),
  });
  const build = await runFast(['pr', 'build', file, '--out-dir', path.join(dir, 'out'), '--no-html', '--json']);
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const receipt = JSON.parse(build.stdout);
  const svg = fs.readFileSync(receipt.story.svgs.light, 'utf8');
  assert.ok(svg.includes('id="archify-software-notices"'));
  assert.ok(!svg.includes('archify-generator'));
  assert.ok(fs.readFileSync(receipt.views[0].svgs.light, 'utf8').includes('id="archify-generator"'));
  assert.ok(!fs.readFileSync(receipt.views[1].svgs.light, 'utf8').includes('archify-generator'));
  assert.doesNotMatch(fs.readFileSync(receipt.markdown.path, 'utf8'), /https:\/\/(?:archify\.si|github\.com\/tt-a1i\/archify)/);
});

test('pr validate/build/attach support hero infinite story walkthroughs with storyOnly and collapsed static views', async (t) => {
  const repo = changeRepository();
  t.after(() => fs.rmSync(repo.root, { recursive: true, force: true }));
  const dir = scratch();
  const outDir = path.join(dir, 'out');
  const beforeDoc = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Before', output: 'before.html' },
    components: [
      { id: 'web', type: 'frontend', label: 'Web', pos: [40, 140], size: [120, 60] },
      { id: 'api', type: 'backend', label: 'Checkout API', pos: [260, 140], size: [140, 60] },
      { id: 'legacy', type: 'external', label: 'Legacy Audit', pos: [500, 140], size: [140, 60] },
    ],
    connections: [
      { id: 'web_api', from: 'web', to: 'api', label: 'POST' },
      { id: 'api_legacy', from: 'api', to: 'legacy', label: 'audit' },
    ],
  };
  const afterDoc = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: {
      title: 'After',
      output: 'after.html',
      repository: { url: 'https://github.com/acme/checkout', revision: repo.headSha },
    },
    components: [
      { id: 'web', type: 'frontend', label: 'Web', pos: [40, 140], size: [120, 60], change: 'unchanged' },
      { id: 'api', type: 'backend', label: 'Checkout API', pos: [260, 140], size: [140, 60], change: 'modified', sources: [{ path: 'src/api.mjs', line: 1, end_line: 3 }] },
      { id: 'ledger', type: 'database', label: 'Ledger', pos: [500, 140], size: [140, 60], change: 'added', sources: [{ path: 'src/ledger.mjs', line: 1, end_line: 3 }] },
    ],
    connections: [
      { id: 'web_api', from: 'web', to: 'api', label: 'POST' },
      { id: 'api_ledger', from: 'api', to: 'ledger', label: 'append', change: 'added' },
    ],
  };
  fs.writeFileSync(path.join(dir, 'before.json'), JSON.stringify(beforeDoc, null, 2));
  fs.writeFileSync(path.join(dir, 'after.json'), JSON.stringify(afterDoc, null, 2));
  const file = path.join(dir, 'pr-pack.json');
  fs.writeFileSync(file, JSON.stringify({
    schema_version: 1,
    kind: 'pr-pack',
    title: 'Checkout ledger walkthrough',
    summary: 'Walks through replacing synchronous audit with ledger writes.',
    repository: 'acme/checkout',
    baseRef: 'main',
    headRef: 'feat/ledger',
    platform: 'github',
    theme: 'both',
    preset: 'classic',
    views: [
      { id: 'before', title: 'Sync audit baseline', type: 'architecture', input: 'before.json', storyOnly: true },
      { id: 'after', title: 'Async ledger topology', type: 'architecture', input: 'after.json', collapsed: true },
    ],
    story: {
      id: 'walkthrough',
      title: 'Async ledger walkthrough',
      caption: 'Loops seamlessly across architecture and source.',
      duration: 18,
      stages: [
        { view: 'before', end: 5.5 },
        { view: 'after', start: 4.5, end: 18 },
      ],
      pair: {
        before: 'before',
        after: 'after',
        at: 4.5,
        shared: [
          { id: 'web' },
          { id: 'api', subtitle: 'writes ledger' },
        ],
      },
      enter: [{ view: 'after', nodes: ['ledger'], at: 5.5 }],
      connect: [{ view: 'after', edges: ['api_ledger'], at: 6.2 }],
      traces: [{ view: 'after', edges: ['web_api', 'api_ledger'], times: [7.5, 9.2], end: 11.2, travel: 1.2 }],
      metrics: [{ view: 'after', node: 'api', label: 'branches', before: 1, after: 2, at: 12.6 }],
      detail: {
        view: 'after',
        nodes: ['api'],
        start: 12,
        end: 18,
        title: 'src/api.mjs · checkout()',
        note: 'switches from audit to append',
        path: 'src/api.mjs',
        lines: [1, 2, 3],
        highlight: [2],
      },
      steps: [
        { at: 0, title: 'Baseline calls sync audit', body: 'Before the change, checkout blocked on audit().', change: 'removed' },
        { at: 4.6, title: 'Introduce append-only ledger', body: 'Adds Ledger component while preserving Web and API.', change: 'added' },
        { at: 7.4, title: 'Trace request handoff', body: 'Requests flow from API to Ledger.', change: 'modified' },
        { at: 12.1, title: 'Inspect checkout() diff', body: 'Calls append() with one added branch metric.', change: 'modified' },
      ],
    },
  }, null, 2));

  const validate = await runFast(['pr', 'validate', file, '--repo-root', repo.root, '--json']);
  assert.equal(validate.status, 0, validate.stdout + validate.stderr);
  const vJson = JSON.parse(validate.stdout);
  assert.deepEqual(vJson.story, { id: 'walkthrough', duration: 18, loop: true, steps: 4 });
  assert.equal(vJson.views.find((v) => v.id === 'before').storyOnly, true);

  const build = await runFast(['pr', 'build', file, '--out-dir', outDir, '--repo-root', repo.root, '--json']);
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const receipt = JSON.parse(build.stdout);
  assert.equal(receipt.story.id, 'walkthrough');
  assert.equal(receipt.story.loop, true);
  assert.deepEqual(receipt.assets.map((a) => a.id), ['walkthrough-light', 'walkthrough-dark', 'after-light', 'after-dark']);

  for (const theme of ['light', 'dark']) {
    const svg = fs.readFileSync(receipt.story.svgs[theme], 'utf8');
    assert.equal(assertCamoSafeSvg(svg, { assert: false }).ok, true);
    assert.match(svg, /width="960" height="560" viewBox="0 0 960 560"/);
    assert.match(svg, /data-archify-bake="story"/);
    assert.equal(svg.split('id="archify-generator"').length - 1, 1);
    assert.match(svg, /18s linear infinite/);
    assert.match(svg, /offset-path:path\(/);
    assert.match(svg, /return append\(\);/);
    assert.match(svg, /1 → 2/);
    assert.match(svg, /\+ Added/);
    assert.match(svg, /data-story-step-progress="0"/);
    assert.match(svg, /prefers-reduced-motion:reduce/);
    const afterStaticSvg = fs.readFileSync(receipt.views.find((v) => v.id === 'after').svgs[theme], 'utf8');
    assert.match(afterStaticSvg, /\+ Added/);
    assert.match(afterStaticSvg, /~ Modified/);
  }

  const markdown = fs.readFileSync(receipt.markdown.path, 'utf8');
  assert.match(markdown, /\{\{archify:asset:walkthrough-light\}\}/);
  assert.doesNotMatch(markdown, /before-light/);
  assert.match(markdown, /<details><summary><b>Async ledger topology<\/b><\/summary>/);
  assert.match(markdown, /\{\{archify:asset:after-light\}\}/);

  let prBody = 'Initial summary.';
  const uploadedUrls = {};
  const mockGh = ({ args, input }) => {
    if (args[0] === '--version') return { status: 0, stdout: 'gh version 2.103.3', stderr: '' };
    if (args[0] === 'auth') return { status: 0, stdout: 'Logged in', stderr: '' };
    if (args[0] === 'pr' && args[1] === 'view') return { status: 0, stdout: JSON.stringify({ number: 7, headRefOid: repo.headSha, url: 'https://github.com/acme/checkout/pull/7', body: prBody, comments: [] }), stderr: '' };
    if (args[0] === 'pr' && args[1] === 'edit') {
      const idx = args.indexOf('--body-file');
      const targetFile = args[idx + 1];
      const nextBody = targetFile === '-' ? input : fs.readFileSync(targetFile, 'utf8');
      prBody = nextBody.replace(/!\[(archify-asset-\d+:[a-f0-9]+)\]\(([^)]+)\)/g, (_, tok) => {
        const u = `https://github.com/user-attachments/assets/${tok.replace(':', '-')}`;
        uploadedUrls[tok] = u;
        return `![${tok}](${u})`;
      });
      return { status: 0, stdout: '', stderr: '' };
    }
    throw new Error(`unexpected gh args: ${args.join(' ')}`);
  };

  const attachReceipt = await attachPrPack({
    pullRequest: '7',
    receipt: receipt.receipt,
    repo: 'acme/checkout',
    prArtifacts: 'off',
    env: {},
    execGhToken: () => { throw new Error('unexpected gh auth token'); },
    fetchImpl: () => { throw new Error('unexpected network fetch'); },
    gh: mockGh,
  });
  assert.equal(attachReceipt.attachments.length, 4);
  assert.doesNotMatch(prBody, /\{\{archify:asset:/);
  assert.match(prBody, /https:\/\/github\.com\/user-attachments\/assets\/archify-asset-0-/);
  assert.match(prBody, /https:\/\/github\.com\/user-attachments\/assets\/archify-asset-3-/);
});

test('pr story validates local excerpts only inside the manifest directory without --repo-root', async (t) => {
  const root = scratch();
  const dir = path.join(root, 'pack');
  fs.mkdirSync(dir);
  const file = writePack(dir, { manifest: manifest({
    story: {
      duration: 16, stages: [{ view: 'topology' }],
      steps: [{ at: 0, title: 'Checkout', body: 'Call the checkout service.' }],
      detail: { view: 'topology', nodes: ['api'], start: 8, end: 15, title: 'api.mjs', path: 'api.mjs', lines: [1] },
    },
  }) });
  const source = path.join(dir, 'api.mjs');
  fs.writeFileSync(source, 'export const ok = true;\n');
  const valid = await runFast(['pr', 'build', file, '--out-dir', path.join(root, 'output'), '--json']);
  assert.equal(valid.status, 0, valid.stdout);
  const svg = fs.readFileSync(JSON.parse(valid.stdout).story.svgs.light, 'utf8');
  assert.match(svg, /export const ok = true/);
  const outside = path.join(root, 'outside.mjs');
  fs.renameSync(source, outside);
  try {
    fs.symlinkSync(outside, source, 'file');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('creating file symlinks requires privileges');
    throw error;
  }
  const escaped = await runFast(['pr', 'validate', file, '--json']);
  assert.equal(escaped.status, 1, escaped.stdout);
  assert.equal(JSON.parse(escaped.stdout).diagnostics[0].code, 'pr-story/source-not-found');
});

test('pr story with --repo-root reads Git excerpts even when a conflicting local symlink sits beside the manifest', async (t) => {
  const repo = changeRepository();
  t.after(() => fs.rmSync(repo.root, { recursive: true, force: true }));
  const root = scratch();
  const dir = path.join(root, 'pack');
  fs.mkdirSync(dir);
  const file = writePack(dir, { manifest: manifest({
    baseRef: 'main',
    headRef: 'feat/ledger',
    story: {
      duration: 16,
      stages: [{ view: 'topology' }],
      steps: [{ at: 0, title: 'Checkout', body: 'Inspect pinned Git API source.' }],
      detail: { view: 'topology', nodes: ['api'], start: 8, end: 15, title: 'src/api.mjs', path: 'src/api.mjs', lines: [1, 2] },
    },
  }) });
  const outside = path.join(root, 'outside.mjs');
  fs.writeFileSync(outside, 'export const leaked = true;\n');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  try {
    fs.symlinkSync(outside, path.join(dir, 'src', 'api.mjs'), 'file');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('creating file symlinks requires privileges');
    throw error;
  }
  const validated = await runFast(['pr', 'validate', file, '--repo-root', repo.root, '--json']);
  assert.equal(validated.status, 0, validated.stdout + validated.stderr);
  const built = await runFast(['pr', 'build', file, '--out-dir', path.join(root, 'out'), '--repo-root', repo.root, '--json']);
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const svg = fs.readFileSync(JSON.parse(built.stdout).story.svgs.light, 'utf8');
  assert.doesNotMatch(svg, /leaked/);
  assert.match(svg, /return append\(\);/);
});

test('pr story validation fails closed on unknown views, bad timings, out-of-range code lines, risk verdicts, and hidden packs', async (t) => {
  const repo = changeRepository();
  t.after(() => fs.rmSync(repo.root, { recursive: true, force: true }));
  const dir = scratch();
  const baseArch = architecture({ meta: { title: 'After', output: 'after.html' } });
  const baseStory = () => ({
    duration: 16,
    stages: [{ view: 'topology' }],
    steps: [
      { at: 0, title: 'Step one', body: 'First caption' },
      { at: 8, title: 'Step two', body: 'Second caption' },
    ],
  });

  const cases = [
    ['pr-story/unknown-view', (m) => { m.story.stages.push({ view: 'missing' }); }, []],
    ['pr-story/invalid-timing', (m) => { m.story.steps[1].at = 20; }, []],
    ['pr-story/trace-mismatch', (m) => { m.story.traces = [{ view: 'topology', edges: ['web~api'], times: [1, 2] }]; }, []],
    ['pr-story/source-line-out-of-range', (m) => {
      m.story.detail = { view: 'topology', nodes: ['api'], start: 8, end: 15, title: 'api.mjs', path: 'src/api.mjs', lines: [999] };
    }, ['--repo-root', repo.root]],
    ['pr-pack/risk-verdict', (m) => { m.story.steps[0].title = 'This change is SAFE'; }, []],
    ['pr-pack/no-visible-output', (m) => { delete m.story; m.views[0].storyOnly = true; }, []],
  ];

  for (const [index, [expectedCode, mutate, extraArgs]] of cases.entries()) {
    const manifestObj = manifest({
      baseRef: 'main',
      headRef: 'feat/ledger',
      changes: [],
      views: [{ id: 'topology', title: 'Topology', type: 'architecture', input: 'topology.json' }],
      story: baseStory(),
    });
    mutate(manifestObj);
    const subDir = path.join(dir, `case-${index}`);
    fs.mkdirSync(subDir, { recursive: true });
    const file = writePack(subDir, { manifest: manifestObj, topology: baseArch });
    const result = await runFast(['pr', 'validate', file, ...extraArgs, '--json']);
    assert.equal(result.status, 1, `expected ${expectedCode} failure`);
    assert.equal(JSON.parse(result.stdout).diagnostics[0].code, expectedCode);
  }
});

test('pr build upgrades static/ERD badges, sanitizes pair.shared baselines, auto-spaces steps, and renders git diff details', async () => {
  const autoSteps = resolveStorySteps([
    { title: 'One', body: 'first' },
    { title: 'Two', body: 'second' },
    { at: 12, title: 'Three', body: 'third' },
    { title: 'Four', body: 'fourth' },
  ], 20);
  assert.deepEqual(autoSteps.map((s) => s.at), [0, 6, 12, 16]);

  const repo = changeRepository();
  const dir = scratch();
  const outDir = path.join(dir, 'out');
  const beforeDoc = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Before', output: 'before.html' },
    components: [
      { id: 'web', type: 'frontend', label: 'Web', pos: [40, 140], size: [130, 60] },
      { id: 'legacy_hop', type: 'backend', label: 'Sync Hop', pos: [230, 140], size: [140, 60], change: 'removed' },
      { id: 'gateway', type: 'external', label: 'Gateway', pos: [430, 140], size: [140, 60] },
      // Farther than 1 hop from legacy_hop + explicitly marked removed to exercise sanitization
      { id: 'api', type: 'backend', label: 'Old Sync API', pos: [630, 140], size: [140, 60], change: 'removed' },
    ],
    connections: [
      { id: 'w_l', from: 'web', to: 'legacy_hop', label: 'call' },
      { id: 'l_g', from: 'legacy_hop', to: 'gateway', label: 'charge' },
      { id: 'g_a', from: 'gateway', to: 'api', label: 'reply' },
    ],
  };
  const afterDoc = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'After', output: 'after.html', repository: { url: 'https://github.com/acme/checkout', revision: repo.headSha } },
    components: [
      { id: 'web', type: 'frontend', label: 'Web', pos: [40, 140], size: [130, 60], change: 'unchanged' },
      { id: 'api', type: 'backend', label: 'Async API', pos: [260, 140], size: [140, 60], change: 'modified', sources: [{ path: 'src/api.mjs', line: 1, end_line: 3 }] },
      { id: 'ledger', type: 'database', label: 'Ledger', pos: [480, 140], size: [140, 60], change: 'added', sources: [{ path: 'src/ledger.mjs', line: 1, end_line: 3 }] },
    ],
    connections: [
      { id: 'web_api', from: 'web', to: 'api', label: 'POST' },
      { id: 'api_ledger', from: 'api', to: 'ledger', label: 'append', change: 'added' },
    ],
  };
  const erdDoc = {
    schema_version: 1,
    diagram_type: 'erd',
    meta: { title: 'Ledger schema', output: 'schema.html' },
    entities: [
      {
        id: 'invoices',
        label: 'invoices',
        pos: [60, 80],
        width: 240,
        change: 'modified',
        attributes: [
          { name: 'id', type: 'uuid', key: 'pk' },
          { name: 'amount_cents', type: 'bigint', previousType: 'int', change: 'modified' },
          { name: 'legacy_col', type: 'text', change: 'removed' },
        ],
      },
      {
        id: 'orgs',
        label: 'organizations',
        pos: [380, 80],
        width: 220,
        attributes: [{ name: 'id', type: 'uuid', key: 'pk' }],
      },
    ],
    relationships: [
      { id: 'rel_org', from: 'invoices', to: 'orgs', fromCardinality: 'many', toCardinality: 'one', label: 'belongs_to', change: 'added' },
    ],
  };
  fs.writeFileSync(path.join(dir, 'before.json'), JSON.stringify(beforeDoc));
  fs.writeFileSync(path.join(dir, 'after.json'), JSON.stringify(afterDoc));
  fs.writeFileSync(path.join(dir, 'schema.json'), JSON.stringify(erdDoc));
  const file = path.join(dir, 'pr-pack.json');
  fs.writeFileSync(file, JSON.stringify({
    schema_version: 1,
    kind: 'pr-pack',
    title: 'Diff story & ERD pills',
    repository: 'acme/checkout',
    baseRef: 'main',
    headRef: 'feat/ledger',
    platform: 'github',
    theme: 'both',
    views: [
      { id: 'before', title: 'Before', type: 'architecture', input: 'before.json', storyOnly: true },
      { id: 'after', title: 'After', type: 'architecture', input: 'after.json', collapsed: true },
      { id: 'schema', title: 'Schema', type: 'erd', input: 'schema.json', collapsed: true },
    ],
    story: {
      duration: 20,
      stages: [
        { view: 'before', end: 5 },
        { view: 'after', start: 4, end: 11 },
        { view: 'schema', start: 10.5, end: 14 },
        { view: 'after', start: 13.5, end: 20 },
      ],
      pair: {
        before: 'before',
        after: 'after',
        at: 4,
        until: 11,
        shared: [{ id: 'api', label: 'Async API', subtitle: 'uses ledger' }],
      },
      detail: {
        view: 'after',
        nodes: ['api'],
        start: 14,
        end: 20,
        mode: 'diff',
        title: 'src/api.mjs diff',
        path: 'src/api.mjs',
        baseLines: [2],
        lines: [1, 2, 3],
        selections: [{ at: 14, baseLines: [2] }, { at: 17, lines: [2] }],
      },
      steps: [
        { title: 'Baseline sync flow', body: 'Starts on sync baseline.' },
        { title: 'Shared API migrates cleanly', body: 'Replaces sync hop without ghost marks.' },
        { at: 10.6, title: 'Inspect ERD table badge', body: 'Table headers carry labeled pills.' },
        { at: 14.2, title: 'Inspect real +/- diff', body: 'Compares base and head via git diff.' },
      ],
    },
  }));

  const build = await runFast(['pr', 'build', file, '--out-dir', outDir, '--repo-root', repo.root, '--json']);
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const receipt = JSON.parse(build.stdout);
  const storyLight = fs.readFileSync(receipt.story.svgs.light, 'utf8');
  const erdStaticLight = fs.readFileSync(receipt.views.find((v) => v.id === 'schema').svgs.light, 'utf8');

  assert.match(storyLight, /id="story-shared-badge-api"[\s\S]*?~ Modified/);
  assert.doesNotMatch(storyLight, /<g id="story-shared-api"[^>]*><g [^>]*data-change="removed"/);
  assert.match(storyLight, /data-story-detail-mode="diff"/);
  assert.match(storyLight, /return audit\(\);/);
  assert.match(storyLight, /return append\(\);/);
  assert.match(erdStaticLight, /<g data-change-badge="modified" data-story-node-badge=""[^>]*>[\s\S]*?~ Modified/);
  assert.match(erdStaticLight, /<rect[^>]*width="14" height="12"[^>]*class="c-change-badge-modified"/, 'ERD row badges stay compact 14x12');

  // Empty diff fails closed when only unchanged lines are cited.
  const emptyDiffManifest = path.join(dir, 'empty-diff.json');
  const emptyObj = JSON.parse(fs.readFileSync(file, 'utf8'));
  emptyObj.story.detail = { view: 'after', nodes: ['api'], start: 14, end: 20, mode: 'diff', title: 'unchanged', path: 'src/api.mjs', lines: [1] };
  fs.writeFileSync(emptyDiffManifest, JSON.stringify(emptyObj));
  const emptyRes = await runFast(['pr', 'build', emptyDiffManifest, '--out-dir', path.join(dir, 'out-empty'), '--repo-root', repo.root, '--json']);
  assert.equal(emptyRes.status, 1);
  assert.equal(JSON.parse(emptyRes.stdout).diagnostics[0].code, 'pr-story/empty-diff');
  fs.rmSync(repo.root, { recursive: true, force: true });
});

function pairedStory(theme) {
  const views = ['zh-CN', 'en'].map((locale, i) => ({
    id: i ? 'after' : 'before', type: 'architecture', diagram: { meta: { locale } },
  }));
  const svg = '<svg viewBox="0 0 200 120"><g data-node-id="api" data-change="modified">'
    + '<rect x="20" y="30" width="160" height="60"/>'
    + '<g data-change-badge="modified"><rect x="155" y="35" width="18" height="13"/></g></g></svg>';
  return compilePrStorySvg({
    theme, pack: { views }, bakedViews: new Map(views.map(({ id }) => [id, new Map([[theme, svg]])])),
    story: {
      title: 'API transition', duration: 10,
      stages: [{ view: 'before', end: 5 }, { view: 'after', start: 4 }],
      pair: { before: 'before', after: 'after', at: 4, shared: [{ id: 'api', label: 'API & jobs' }] },
      steps: [{ at: 0, title: 'Baseline' }, { at: 4, title: 'New label' }],
    },
  }).svg;
}

test('PR story adds a shared label without targeting a missing old label', () => {
  const svg = pairedStory('light');
  parseXml(svg);
  const shared = visitAst(parseSvgElement(svg)).find(node => attr(node, 'id') === 'story-shared-api');
  const label = visitAst(shared).find(node => attr(node, 'data-node-label') !== undefined);
  assert.equal(textContent(label), 'API & jobs');
  assert.doesNotMatch(svg, /data-story-shared-old-label/);
});

test('inline light and dark PR stories have disjoint keyframes and scoped animation bindings', () => {
  const names = new Set();
  for (const theme of ['light', 'dark']) {
    const svg = pairedStory(theme);
    const frames = [...svg.matchAll(/@keyframes ([\w-]+)\{/g)].map(match => match[1]);
    assert.ok(frames.length > 0);
    for (const name of frames) {
      assert.ok(!names.has(name), `Duplicate keyframes ${name}`);
      names.add(name);
    }
    const bindings = svg.split('\n').filter(line => line.includes('{animation:') && !line.startsWith('@media'));
    assert.ok(bindings.length > 0);
    for (const rule of bindings) {
      assert.ok(rule.startsWith(`svg[data-theme="${theme}"][data-archify-bake] `), rule);
      assert.ok(frames.includes(rule.match(/\{animation:([\w-]+)/)[1]));
    }
  }
});

test('PR story uses each view’s locale for badge text and font size, including the shared target badge', () => {
  const svg = pairedStory('light');
  const badges = visitAst(parseSvgElement(svg)).filter(node => attr(node, 'class') === 't-change-badge-modified');
  assert.deepEqual(badges.map(node => [attr(node, 'font-size'), textContent(node)]), [
    ['10.5', '~ 修改'], ['9.5', '~ Modified'], ['9.5', '~ Modified'],
  ]);
  assert.doesNotMatch(svg, /\[data-story-node-badge\] text\{font-size:/, 'one blanket size would override the different badge sizes');
});

test('labeled node badges lift clear of node titles they would otherwise cover', () => {
  const svg = '<svg viewBox="0 0 900 500"><g data-node-id="audit-db" data-change="removed">'
    + '<rect x="740" y="390" width="140" height="60"/>'
    + '<text data-node-label="" x="810" y="418" font-size="14" text-anchor="middle">Audit log</text>'
    + '<text data-detail="context" x="810" y="434" font-size="10.5" text-anchor="middle">PostgreSQL</text>'
    + '<g data-change-badge="removed"><rect x="857" y="395" width="18" height="13"/><text x="866" y="405" class="t-change-badge-removed" font-size="9.5" text-anchor="middle">−</text></g>'
    + '</g></svg>';
  const layout = { nodes: [{ id: 'audit-db', x: 740, y: 390, width: 140, height: 60 }] };

  const upgraded = upgradeSvgNodeBadges(svg, 'architecture', { layout });
  const pill = upgraded.match(/<g data-change-badge="removed" data-story-node-badge=""[^>]*><rect x="([\d.]+)" y="([\d.]+)" width="68" height="18"/);
  assert.ok(pill, upgraded);
  assert.equal(Number(pill[2]), 381, 'the labeled pill straddles the node top edge instead of covering the title');
  assert.ok(Number(pill[2]) + 18 <= 404, 'the pill bottom clears the title text box');

  const stage = prepareStageSvg({ view: { id: 'topology', type: 'architecture' }, rawSvg: svg });
  const badge = visitAst(stage.svgNode).find((node) => node.tagName === 'g' && attr(node, 'data-story-node-badge') !== undefined);
  const stagePill = visitAst(badge).find((node) => node.tagName === 'rect');
  assert.equal(Number(attr(stagePill, 'y')), 381, 'story stages lift the pill the same way');
});

test('prepareStageSvg strips embedded software-notices and generator metadata so story SVGs stay single-attributed', () => {
  const svg = '<svg viewBox="0 0 200 100">'
    + '<metadata id="archify-software-notices">notices</metadata>'
    + '<metadata id="archify-generator">Generated by Archify (https://archify.si)</metadata>'
    + '<g data-node-id="a"><rect x="10" y="10" width="80" height="40"/></g>'
    + '</svg>';
  const stage = prepareStageSvg({ view: { id: 'main', type: 'architecture' }, rawSvg: svg });
  const metadataNodes = visitAst(stage.svgNode).filter((node) => node.tagName === 'metadata');
  assert.deepEqual(metadataNodes, []);
});

test('labeled node badges keep the compact badge when lifting would hide an arrowhead or still cover text', () => {
  const nodeSvg = (extra = '', nodeY = 390) => '<svg viewBox="0 0 900 500">' + extra
    + `<g data-node-id="audit-db" data-change="removed"><rect x="740" y="${nodeY}" width="140" height="60"/>`
    + `<text data-node-label="" x="810" y="${nodeY + 28}" font-size="14" text-anchor="middle">Audit log</text>`
    + `<g data-change-badge="removed"><rect x="857" y="${nodeY + 5}" width="18" height="13"/><text x="866" y="${nodeY + 15}" class="t-change-badge-removed" font-size="9.5" text-anchor="middle">−</text></g>`
    + '</g></svg>';
  const layoutFor = (nodeY) => ({ nodes: [{ id: 'audit-db', x: 740, y: nodeY, width: 140, height: 60 }] });
  const upgradedPill = (svg) => svg.match(/<g data-change-badge="removed" data-story-node-badge=""/);

  const topEntry = '<path data-composition-points="760,300;810,300;810,390" d="M 760 300 L 810 300 L 810 390" marker-end="url(#arrow)"/>';
  assert.equal(upgradedPill(upgradeSvgNodeBadges(nodeSvg(topEntry), 'architecture', { layout: layoutFor(390) })), null,
    'a lifted pill over a top-entry arrowhead keeps the compact badge');
  assert.ok(upgradedPill(upgradeSvgNodeBadges(nodeSvg('<path data-composition-points="700,300;760,300;760,390" d="M 700 300 L 760 300 L 760 390" marker-end="url(#arrow)"/>'), 'architecture', { layout: layoutFor(390) })),
    'an arrowhead clear of the lifted pill still upgrades');

  assert.equal(upgradedPill(upgradeSvgNodeBadges(nodeSvg('', 0), 'architecture', { layout: layoutFor(0) })), null,
    'a node at the viewBox top keeps the compact badge when the clamped pill still covers its title');

  const clearSvg = '<svg viewBox="0 0 900 500"><g data-node-id="audit-db" data-change="removed">'
    + '<rect x="740" y="390" width="140" height="60"/>'
    + '<text data-node-label="" x="750" y="418" font-size="14">DB</text>'
    + '<g data-change-badge="removed"><rect x="857" y="395" width="18" height="13"/><text x="866" y="405" class="t-change-badge-removed" font-size="9.5" text-anchor="middle">−</text></g>'
    + '</g></svg>';
  const clearPill = upgradeSvgNodeBadges(clearSvg, 'architecture', { layout: layoutFor(390) })
    .match(/<g data-change-badge="removed" data-story-node-badge=""[^>]*><rect x="([\d.]+)" y="([\d.]+)"/);
  assert.ok(clearPill, 'a pill clear of the title still upgrades');
  assert.equal(Number(clearPill[2]), 392.5, 'the clear case keeps its original y');

  const stage = prepareStageSvg({ view: { id: 'topology', type: 'architecture' }, rawSvg: nodeSvg(topEntry) });
  assert.equal(visitAst(stage.svgNode).find((node) => node.tagName === 'g' && attr(node, 'data-story-node-badge') !== undefined), undefined,
    'story stages keep the compact badge over a top-entry arrowhead too');
});

test('pr source anchors render GitHub diff links and story navigation with readable platform fallbacks', () => {
  const row = { subject: 'renamed', change: 'removed', path: 'src/current.mjs', basePath: 'src/old.mjs', baseLine: 2 };
  const pack = {
    manifest: manifest({ changes: [row], story: { title: 'Walkthrough', steps: [{ title: 'Read checkout', path: 'src/api.mjs', line: 3 }] } }),
    views: [], platform: 'github', changeTableLimit: 20,
  };
  const markdown = renderPackMarkdown(pack, { 'walkthrough-light': 'light.svg', 'walkthrough-dark': 'dark.svg' });
  // These digests come from GitHub's documented path hash convention, rather
  // than the implementation helper, so changing the hashed field fails here.
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  assert.ok(markdown.includes(`{{archify:pr-url}}/files#diff-${hash('src/current.mjs')}L2`));
  assert.ok(markdown.includes(`{{archify:pr-url}}/files#diff-${hash('src/api.mjs')}R3`));
  assert.match(markdown, /1\. Read checkout \(src\/api\.mjs:3\)/);
  assert.ok(markdown.indexOf('1. Read checkout') > markdown.indexOf('</picture>'));
  for (const platform of ['gitlab', 'generic']) {
    const fallback = renderPackMarkdown({ ...pack, platform }, { 'walkthrough-light': 'light.svg' });
    assert.ok(!fallback.includes('{{archify:pr-url}}'));
    assert.match(fallback, /<code>src\/old\.mjs:2<\/code>/);
    assert.match(fallback, /1\. Read checkout \(src\/api\.mjs:3\)/);
  }
});

test('pr validate and build verify change and story anchors against pinned head and base files', async (t) => {
  const repo = changeRepository();
  t.after(() => fs.rmSync(repo.root, { recursive: true, force: true }));
  const dir = scratch();
  const data = manifest({
    baseRef: 'main', headRef: 'feat/ledger',
    changes: [
      { subject: 'API', change: 'modified', path: 'src/api.mjs', line: 3, baseLine: 2 },
      { subject: 'Retired audit', change: 'removed', path: 'src/legacy.mjs', baseLine: 3 },
      { subject: 'Rename navigation', change: 'modified', path: 'src/new-name.mjs', basePath: 'src/old-name.mjs', line: 2, baseLine: 2 },
      { subject: 'Retired rename', change: 'removed', path: 'src/new-name.mjs', basePath: 'src/old-name.mjs' },
    ],
    story: { duration: 16, stages: [{ view: 'topology' }], steps: [
      { title: 'Read ledger', body: 'The ledger is new.', path: 'src/ledger.mjs', line: 3 },
      { title: 'Read removed audit', body: 'The audit is gone.', path: 'src/legacy.mjs', baseLine: 3 },
      { title: 'Read rename base', body: 'The old name is retained in the base.', path: 'src/old-name.mjs', baseLine: 2 },
    ] },
  });
  let file = writePack(dir, { manifest: data });
  for (const command of ['validate', 'build']) {
    const args = ['pr', command, file, '--repo-root', repo.root, '--json'];
    if (command === 'build') args.push('--out-dir', path.join(dir, 'out'));
    const result = await runFast(args);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    if (command === 'build') {
      const markdown = fs.readFileSync(JSON.parse(result.stdout).markdown.path, 'utf8');
      const newHash = createHash('sha256').update('src/new-name.mjs').digest('hex');
      const oldHash = createHash('sha256').update('src/old-name.mjs').digest('hex');
      assert.ok(markdown.includes(`/files#diff-${newHash}L2`));
      assert.ok(markdown.includes(`/files#diff-${newHash}R2`));
      assert.ok(!markdown.includes(`/files#diff-${oldHash}`));
      assert.ok(markdown.includes('Read rename base (src/old-name.mjs:2)'));
    }
  }
  const cases = [
    (m) => { m.changes[0].line = 4; },
    (m) => { m.changes[0].path = 'README.md'; m.changes[0].line = 1; delete m.changes[0].baseLine; },
    (m) => { m.story.steps[0].path = 'README.md'; m.story.steps[0].line = 1; },
    (m) => { m.changes[2].basePath = 'src/api.mjs'; },
    (m) => { m.changes[1].baseLine = 4; },
    (m) => { m.changes[2].basePath = 'src/ledger.mjs'; },
    (m) => { m.changes[2].path = 'src/typo.mjs'; delete m.changes[2].line; },
    (m) => { m.changes[2].basePath = 'src/missing-old.mjs'; delete m.changes[2].line; delete m.changes[2].baseLine; },
    (m) => { m.changes[3].basePath = 'src/missing-old.mjs'; },
    (m) => { m.story.steps[0].line = 4; },
    (m) => { m.story.steps[1].baseLine = 4; },
    (m) => { m.story.steps[0].path = 'src/legacy.mjs'; },
    (m) => { m.changes[0].path = 'src'; delete m.changes[0].line; delete m.changes[0].baseLine; },
  ];
  for (const mutate of cases) {
    const invalid = structuredClone(data);
    mutate(invalid);
    file = writePack(dir, { manifest: invalid });
    const result = await runFast(['pr', 'validate', file, '--repo-root', repo.root, '--json']);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(JSON.parse(result.stdout).diagnostics[0].code, 'pr-pack/invalid-source-anchor', result.stdout);
  }
  for (const invalidAnchor of [{ line: 1 }, { path: '../escape.mjs', line: 1 }, { path: 'src/api.mjs', line: 0 }]) {
    file = writePack(dir, { manifest: { ...data, changes: [{ subject: 'bad', change: 'modified', ...invalidAnchor }] } });
    const result = await runFast(['pr', 'validate', file, '--json']);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(JSON.parse(result.stdout).diagnostics[0].code, /^schema\//);
  }
});

test('story-model decouples manifest and build from frozen story-svg while preserving re-exports', async () => {
  const manifestSrc = fs.readFileSync(path.resolve('archify/pr/manifest.mjs'), 'utf8');
  const buildSrc = fs.readFileSync(path.resolve('archify/pr/build.mjs'), 'utf8');

  // Verify actual module specifiers rather than comments, formatting, or import ordering.
  const specifiers = (source) => [...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.ok(!specifiers(manifestSrc).includes('./story-svg.mjs'), 'manifest must not depend on story-svg');
  assert.ok(specifiers(manifestSrc).includes('./story-model.mjs'), 'manifest must use story-model');
  assert.ok(specifiers(buildSrc).includes('./story-model.mjs'), 'build must use story-model for shared helpers');

  const storyModel = await import('../archify/pr/story-model.mjs');
  const storySvg = await import('../archify/pr/story-svg.mjs');
  assert.equal(storySvg.resolveStorySteps, storyModel.resolveStorySteps);
  assert.equal(storySvg.upgradeSvgNodeBadges, storyModel.upgradeSvgNodeBadges);
  assert.equal(storySvg.validatePrStory, storyModel.validatePrStory);
});

test('preflight detects gemini and antigravity only from active session markers, never directory vars', async () => {
  const { resolvePrPolicy } = await import('../archify/pr/preflight.mjs');
  const root = scratch();
  const home = scratch();
  const geminiHome = scratch();
  const appData = scratch();
  const defaultFile = path.join(home, '.gemini', 'GEMINI.md');
  const customGeminiFile = path.join(geminiHome, '.gemini', 'GEMINI.md');
  const claudeFile = path.join(home, '.claude', 'CLAUDE.md');
  fs.mkdirSync(path.dirname(defaultFile), { recursive: true });
  fs.mkdirSync(path.dirname(customGeminiFile), { recursive: true });
  fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
  fs.writeFileSync(defaultFile, '[archify pr: proactive, target=comment]\n');
  fs.writeFileSync(customGeminiFile, '[archify pr: proactive, target=body]\n');
  fs.writeFileSync(claudeFile, '[archify pr: on-demand, target=body]\n');

  // Directory-only or falsy markers must never activate proactive consent.
  assert.equal(resolvePrPolicy({ repoRoot: root, env: { HOME: home, GEMINI_CLI_HOME: geminiHome } }).mode, 'on-demand');
  assert.equal(resolvePrPolicy({ repoRoot: root, env: { HOME: home, GEMINI_CLI: '0' } }).mode, 'on-demand');
  assert.equal(resolvePrPolicy({ repoRoot: root, env: { HOME: home, GEMINI_CLI: 'false' } }).mode, 'on-demand');
  assert.equal(resolvePrPolicy({ repoRoot: root, env: { HOME: home, ANTIGRAVITY_APP_DATA_DIR: appData } }).mode, 'on-demand');
  assert.equal(resolvePrPolicy({ repoRoot: root, env: { HOME: home, ANTIGRAVITY_AGENT: '0' } }).mode, 'on-demand');

  // Explicit host or active truthy session markers select the matching rules file.
  assert.deepEqual(resolvePrPolicy({ repoRoot: root, env: { HOME: home, ARCHIFY_AGENT: 'gemini' } }), { mode: 'proactive', target: 'comment', source: defaultFile });
  assert.deepEqual(resolvePrPolicy({ repoRoot: root, env: { HOME: home, GEMINI_CLI: '1' } }), { mode: 'proactive', target: 'comment', source: defaultFile });
  assert.deepEqual(resolvePrPolicy({ repoRoot: root, env: { HOME: home, GEMINI_CLI: '1', GEMINI_CLI_HOME: geminiHome } }), { mode: 'proactive', target: 'body', source: customGeminiFile });
  assert.deepEqual(resolvePrPolicy({ repoRoot: root, env: { HOME: home, ARCHIFY_AGENT: 'antigravity' } }), { mode: 'proactive', target: 'comment', source: defaultFile });
  assert.deepEqual(resolvePrPolicy({ repoRoot: root, env: { HOME: home, ANTIGRAVITY_AGENT: '1' } }), { mode: 'proactive', target: 'comment', source: defaultFile });
  assert.deepEqual(resolvePrPolicy({ repoRoot: root, env: { HOME: home, ANTIGRAVITY_CONVERSATION_ID: 'conv-123' } }), { mode: 'proactive', target: 'comment', source: defaultFile });
});

function prArtifactsReceiptFixture({
  views = [
    { id: 'overview', title: 'Overview', type: 'architecture', collapsed: false, storyOnly: false, theme: 'both' },
    { id: 'schema', title: 'Schema', type: 'erd', collapsed: true, storyOnly: false, theme: 'both' },
  ],
  includeHtmlIntegrity = true,
  withPayloads = false,
} = {}) {
  const dir = scratch();
  const viewsDir = path.join(dir, 'views');
  fs.mkdirSync(viewsDir);
  const headSha = 'd'.repeat(40);
  const baseSha = 'e'.repeat(40);
  const pack = {
    manifest: {
      title: 'PR Artifacts surgery',
      summary: 'Publishes interactive views and skips collapsed image uploads.',
      repository: 'acme/checkout',
    },
    platform: 'github',
    baseSha,
    headSha,
    changeTableLimit: 20,
    views,
  };
  const assets = [];
  const placeholderMap = {};
  const receiptViews = [];
  for (const view of pack.views) {
    const htmlPath = path.join(viewsDir, `${view.id}.html`);
    const htmlText = `<!doctype html><title>${view.title}</title><button id="btn-theme"></button><button id="btn-export"></button><div id="diagram-guide"></div><svg></svg>${withPayloads ? '<script id="archify-payloads-data">{}</script>' : ''}`;
    fs.writeFileSync(htmlPath, htmlText);
    const htmlBuf = Buffer.from(htmlText, 'utf8');
    for (const theme of ['light', 'dark']) {
      const svgPath = path.join(viewsDir, `${view.id}-${theme}.svg`);
      const body = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>${view.id}-${theme}</text></svg>`;
      fs.writeFileSync(svgPath, body);
      const id = `${view.id}-${theme}`;
      placeholderMap[id] = `{{archify:asset:${id}}}`;
      assets.push({
        id, view: view.id, theme, path: svgPath,
        bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex'),
        placeholder: placeholderMap[id],
      });
    }
    receiptViews.push({
      ...view,
      html: htmlPath,
      ...(includeHtmlIntegrity ? {
        htmlIntegrity: {
          relativePath: `views/${view.id}.html`,
          bytes: htmlBuf.length,
          sha256: createHash('sha256').update(htmlBuf).digest('hex'),
          format: 'archify-viewer-html',
          payloads: withPayloads,
        },
      } : {}),
    });
  }
  const markdown = renderPackMarkdown(pack, placeholderMap);
  const markdownPath = path.join(dir, 'pr-pack.md');
  fs.writeFileSync(markdownPath, `${markdown}\n`);
  const receipt = {
    schemaVersion: 1, ok: true, command: 'pr build', kind: 'pr-pack-receipt',
    platform: 'github', repository: 'acme/checkout',
    revisions: { baseSha, headSha, verified: true },
    markdown: { path: markdownPath, sha256: createHash('sha256').update(markdown).digest('hex') },
    assets, views: receiptViews,
  };
  const receiptPath = path.join(dir, 'pr-pack.receipt.json');
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
  return { dir, receiptPath, headSha, assets };
}

function scriptedGhForArtifacts({ headRefOid, onEdit, onView }) {
  const state = { body: 'Original PR body.', headRefOid, calls: [] };
  const gh = ({ args, input }) => {
    state.calls.push({ args: [...args], input });
    const key = args.slice(0, 2).join(' ');
    if (args[0] === '--version') return { status: 0, stdout: 'gh version 2.99.0\n', stderr: '' };
    if (key === 'auth status') return { status: 0, stdout: 'Logged in\n', stderr: '' };
    if (key === 'pr view') {
      if (onView) onView(state);
      const fields = args[args.indexOf('--json') + 1].split(',');
      const full = { number: 42, url: 'https://github.com/acme/checkout/pull/42', body: state.body, comments: [], headRefOid: state.headRefOid };
      return { status: 0, stdout: JSON.stringify(Object.fromEntries(fields.map((f) => [f, full[f]]))), stderr: '' };
    }
    if (key === 'pr edit') {
      if (onEdit) {
        const res = onEdit(args, input, state);
        if (res) return res;
      }
      state.body = args.includes('--attach')
        ? input.replace(/!\[([^\]]+)\]\((<[^>]*>|[^)]+)\)/g, (_, token) => `![${token}](https://github.com/user-attachments/assets/${token.replace(/[^a-z0-9]/gi, '')})`)
        : input;
      return { status: 0, stdout: 'https://github.com/acme/checkout/pull/42\n', stderr: '' };
    }
    return { status: 1, stdout: '', stderr: `unexpected gh ${args.join(' ')}` };
  };
  return { gh, state };
}

const noNetworkFetch = () => { throw new Error('unexpected global fetch'); };

test('attach publishes GitHub PR Artifacts, discloses dry-run plan, skips collapsed sub-view uploads, and keeps metadata v1 intact', async () => {
  const { readPackMetadata } = await import('../archify/pr/metadata.mjs');
  const { receiptPath, headSha } = prArtifactsReceiptFixture({ withPayloads: true });
  const { gh: dryGh } = scriptedGhForArtifacts({ headRefOid: headSha });
  const dry = await attachPrPack({
    pullRequest: 'https://github.com/acme/checkout/pull/42',
    receipt: receiptPath,
    dryRun: true,
    env: {},
    fetchImpl: noNetworkFetch,
    execGhToken: () => { throw new Error('dry-run must not resolve token'); },
    gh: dryGh,
  });
  assert.equal(dry.prArtifacts.planned.length, 2);
  assert.deepEqual(dry.prArtifacts.planned.map((p) => p.name), ['archify-walkthrough', 'archify-pr-schema']);
  assert.ok(dry.prArtifacts.planned.every((p) => p.payloadScope === 'includes-payloads' && p.bytes > 0));

  const { gh, state } = scriptedGhForArtifacts({ headRefOid: headSha });
  const publishedCalls = [];
  const result = await attachPrPack({
    pullRequest: 'https://github.com/acme/checkout/pull/42',
    receipt: receiptPath,
    token: 'ghp_testtoken123456',
    env: {},
    execGhToken: () => '',
    fetchImpl: noNetworkFetch,
    publishPrArtifact: async (args) => {
      publishedCalls.push(args);
      const number = publishedCalls.length;
      return { ok: true, status: 201, name: args.name, id: 100 + number, number, htmlUrl: `https://github.com/acme/checkout/pull/42/artifacts/${number}` };
    },
    gh,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(publishedCalls.map((c) => c.name), ['archify-walkthrough', 'archify-pr-schema']);
  assert.ok(publishedCalls.every((c) => c.commitOid === headSha));

  const upload = state.calls.find((call) => call.args.includes('--attach'));
  assert.ok(upload, 'primary overview still uploads to user-attachments');
  const attachedFiles = upload.args.filter((_, idx) => upload.args[idx - 1] === '--attach').map((f) => path.basename(f));
  assert.deepEqual(attachedFiles, ['overview-light.svg', 'overview-dark.svg']);
  assert.deepEqual(result.prArtifacts.skippedAssets, ['schema-light', 'schema-dark']);

  assert.match(state.body, /https:\/\/github\.com\/acme\/checkout\/pull\/42\/artifacts\/1/);
  assert.match(state.body, /https:\/\/github\.com\/acme\/checkout\/pull\/42\/artifacts\/2/);
  assert.match(state.body, /PR Artifacts Preview may not be enabled/);
  assert.doesNotMatch(state.body, /\{\{archify:asset:/);
  assert.doesNotMatch(state.body, /archify-view-slot/);
  assert.equal(findRiskVerdict(state.body), null);
  assert.doesNotMatch(state.body, /ghp_testtoken123456/);

  const meta = readPackMetadata(state.body);
  assert.equal(meta.v, 1);
  assert.equal(Object.keys(meta.assets).length, 2);
  assert.ok(Object.keys(meta.assets).every((k) => k.startsWith('overview-')));
});

test('attach blocks tampered/symlink/outside HTML, preserves fallback for legacy receipts, and enforces collision/stale/overview rules', async (t) => {
  // Tampered HTML digest fails closed before any upload.
  {
    const { dir, receiptPath, headSha } = prArtifactsReceiptFixture();
    fs.writeFileSync(path.join(dir, 'views', 'schema.html'), '<!doctype html><title>tampered</title>');
    const { gh } = scriptedGhForArtifacts({ headRefOid: headSha });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      env: {},
      fetchImpl: noNetworkFetch,
      execGhToken: () => '',
      gh,
    }), { code: 'pr-attach/html-integrity-failed' });
  }

  // Symlink HTML escaping pack directory fails closed.
  if (process.platform !== 'win32') {
    const { dir, receiptPath, headSha } = prArtifactsReceiptFixture();
    const outside = path.join(scratch(), 'secret.html');
    const htmlContent = fs.readFileSync(path.join(dir, 'views', 'schema.html'));
    fs.writeFileSync(outside, htmlContent);
    fs.unlinkSync(path.join(dir, 'views', 'schema.html'));
    fs.symlinkSync(outside, path.join(dir, 'views', 'schema.html'));
    const { gh } = scriptedGhForArtifacts({ headRefOid: headSha });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      env: {},
      fetchImpl: noNetworkFetch,
      execGhToken: () => '',
      gh,
    }), { code: 'pr-attach/html-integrity-failed' });
  }

  // Older receipt without htmlIntegrity skips HTML publication and keeps static SVGs.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture({ includeHtmlIntegrity: false });
    const { gh, state } = scriptedGhForArtifacts({ headRefOid: headSha });
    let called = false;
    const result = await attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async () => { called = true; return { ok: true }; },
      gh,
    });
    assert.equal(result.ok, true);
    assert.equal(called, false);
    assert.equal(result.prArtifacts.degraded[0].reason, 'html-integrity-missing');
    assert.equal(state.calls.find((c) => c.args.includes('--attach')).args.filter((a) => a === '--attach').length, 4);
  }

  // Stale --allow-stale pack skips PR Artifacts instead of misattributing to new head SHA.
  {
    const { receiptPath } = prArtifactsReceiptFixture();
    const { gh, state } = scriptedGhForArtifacts({ headRefOid: 'f'.repeat(40) });
    let called = false;
    const result = await attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      allowStale: true,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async () => { called = true; return { ok: true }; },
      gh,
    });
    assert.equal(result.ok, true);
    assert.equal(called, false);
    assert.equal(result.prArtifacts.degraded[0].reason, 'stale-pack');
    assert.equal(state.calls.find((c) => c.args.includes('--attach')).args.filter((a) => a === '--attach').length, 4);
  }

  // Single-view collapsed pack with no story keeps its static <picture> overview.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture({
      views: [{ id: 'only', title: 'Only View', type: 'architecture', collapsed: true, storyOnly: false, theme: 'both' }],
    });
    const { gh, state } = scriptedGhForArtifacts({ headRefOid: headSha });
    const result = await attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async ({ name }) => ({ ok: true, status: 201, name, id: 10, number: 1, htmlUrl: 'https://github.com/acme/checkout/pull/42/artifacts/1' }),
      gh,
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.prArtifacts.skippedAssets, []);
    assert.equal(state.calls.find((c) => c.args.includes('--attach')).args.filter((a) => a === '--attach').length, 2);
    assert.match(state.body, /<picture>/);
    assert.match(state.body, /artifacts\/1/);
  }
});

test('attach detects concurrent edits, reports live artifacts on failure, and blocks reserved placeholders / verdict view IDs', async () => {
  // Concurrent human edit during artifact PUT aborts body write and reports live artifact URLs.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture();
    let edited = false;
    const { gh, state } = scriptedGhForArtifacts({
      headRefOid: headSha,
      onView: (s) => {
        if (edited) s.body = 'Human edited this PR body meanwhile.';
      },
    });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async ({ name }) => {
        edited = true;
        return { ok: true, status: 201, name, id: 20, number: 1, htmlUrl: 'https://github.com/acme/checkout/pull/42/artifacts/1' };
      },
      gh,
    }), (error) => {
      assert.equal(error.code, 'pr-attach/concurrent-edit');
      assert.equal(error.rollback.artifactsRetained, true);
      assert.equal(error.rollback.liveArtifacts.length, 2);
      return true;
    });
    assert.equal(state.body, 'Human edited this PR body meanwhile.');
  }

  // Authored placeholder token is rejected before emitting broken Markdown.
  assert.throws(() => renderPackMarkdown({
    manifest: { title: 'Bad {{archify:asset:overview-light}}' },
    views: [{ id: 'overview', title: 'Overview', type: 'architecture', collapsed: false, theme: 'both' }],
    platform: 'github',
  }, { 'overview-light': '{{archify:asset:overview-light}}', 'overview-dark': '{{archify:asset:overview-dark}}' }), { code: 'pr-pack/reserved-placeholder' });

  // Verdict-bearing view ID is blocked from being published as visible artifact name text.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture({
      views: [
        { id: 'overview', title: 'Overview', type: 'architecture', collapsed: false, storyOnly: false, theme: 'both' },
        { id: 'low_risk', title: 'Schema', type: 'erd', collapsed: true, storyOnly: false, theme: 'both' },
      ],
    });
    const { gh } = scriptedGhForArtifacts({ headRefOid: headSha });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      gh,
    }), { code: 'pr-pack/risk-verdict' });
  }
});

test('attach degrades PR Artifacts to user-attachments on 403/404/429, missing token, type-conflict, and --no-pr-artifacts', async () => {
  const { receiptPath, headSha } = prArtifactsReceiptFixture();

  // 403/404/429 short-circuit remaining views and fall back to uploading all 4 SVGs.
  for (const status of [403, 404, 429]) {
    const { gh, state } = scriptedGhForArtifacts({ headRefOid: headSha });
    let calls = 0;
    const result = await attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async ({ name }) => {
        calls += 1;
        return {
          ok: false, status, name, degradable: true, stopBatch: status === 429,
          retryAfterSeconds: status === 429 ? 12 : null,
          reason: `http-${status}`, diagnostic: `HTTP ${status}`,
        };
      },
      gh,
    });
    assert.equal(result.ok, true);
    assert.equal(calls, 1, `HTTP ${status} should short-circuit remaining views`);
    const upload = state.calls.find((call) => call.args.includes('--attach'));
    assert.equal(upload.args.filter((arg) => arg === '--attach').length, 4);
    assert.deepEqual(result.prArtifacts.skippedAssets, []);
  }

  // Missing token degrades cleanly without calling publishPrArtifact or reading ambient env.
  {
    const { gh, state } = scriptedGhForArtifacts({ headRefOid: headSha });
    let called = false;
    const result = await attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: '',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async () => { called = true; return { ok: true }; },
      gh,
    });
    assert.equal(result.ok, true);
    assert.equal(called, false);
    assert.equal(result.prArtifacts.degraded[0].reason, 'missing-token');
    assert.equal(state.calls.find((c) => c.args.includes('--attach')).args.filter((a) => a === '--attach').length, 4);
  }

  // Non-degradable conflict surfaces a clear diagnostic and falls back safely.
  {
    const { gh, state } = scriptedGhForArtifacts({ headRefOid: headSha });
    const result = await attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async ({ name }) => ({
        ok: false, status: 422, name, degradable: false, reason: 'type-conflict', diagnostic: 'Artifact type is immutable.',
      }),
      gh,
    });
    assert.equal(result.ok, true);
    assert.equal(result.prArtifacts.diagnostics.length, 2);
    assert.equal(result.prArtifacts.diagnostics[0].reason, 'type-conflict');
    assert.equal(state.calls.find((c) => c.args.includes('--attach')).args.filter((a) => a === '--attach').length, 4);
  }

  // Untrusted htmlUrl from publisher is rejected and falls back cleanly.
  {
    const { gh, state } = scriptedGhForArtifacts({ headRefOid: headSha });
    const result = await attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async ({ name }) => ({ ok: true, status: 201, name, id: 1, number: 1, htmlUrl: 'https://evil.example/pull/42/artifacts/1' }),
      gh,
    });
    assert.equal(result.ok, true);
    assert.doesNotMatch(state.body, /evil\.example/);
    assert.equal(state.calls.find((c) => c.args.includes('--attach')).args.filter((a) => a === '--attach').length, 4);
  }

  // Explicit --no-pr-artifacts disables artifact publishing; conflicting flags exit 2.
  {
    const { gh, state } = scriptedGhForArtifacts({ headRefOid: headSha });
    let called = false;
    const result = await attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      prArtifacts: 'off',
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async () => { called = true; return { ok: true }; },
      gh,
    });
    assert.equal(result.ok, true);
    assert.equal(called, false);
    assert.equal(result.prArtifacts, undefined);
    assert.equal(state.calls.find((c) => c.args.includes('--attach')).args.filter((a) => a === '--attach').length, 4);
  }
  const conflictCli = await runFast(['pr', 'attach', '42', '--manifest', receiptPath, '--pr-artifacts', '--no-pr-artifacts', '--json']);
  assert.equal(conflictCli.status, 2);
});

test('attach closes round-2 HTML binding, slot impersonation, concurrency, ghBin, and stale/unpinned gaps', async () => {
  // 1. Shared HTML file across two views fails closed before any PUT.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture();
    const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    receipt.views[1].html = receipt.views[0].html;
    receipt.views[1].htmlIntegrity = { ...receipt.views[0].htmlIntegrity };
    fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
    const { gh } = scriptedGhForArtifacts({ headRefOid: headSha });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      gh,
    }), { code: 'pr-attach/html-integrity-failed' });
  }

  // 2. Payload indicator mismatch against verified HTML bytes fails closed.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture({ withPayloads: true });
    const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    receipt.views[0].htmlIntegrity.payloads = false;
    fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
    const { gh } = scriptedGhForArtifacts({ headRefOid: headSha });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      gh,
    }), { code: 'pr-attach/html-integrity-failed' });
  }

  // 3. View with htmlIntegrity lacking a structured Markdown slot fails closed.
  {
    const { dir, receiptPath, headSha } = prArtifactsReceiptFixture();
    const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    const mdPath = path.join(dir, 'pr-pack.md');
    const stripped = fs.readFileSync(mdPath, 'utf8')
      .replace(/<!-- \/?archify-view-slot:schema -->\n?/g, '')
      .replace(/\n$/, '');
    fs.writeFileSync(mdPath, `${stripped}\n`);
    receipt.markdown.sha256 = createHash('sha256').update(stripped).digest('hex');
    fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
    const { gh } = scriptedGhForArtifacts({ headRefOid: headSha });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      gh,
    }), { code: 'pr-attach/missing-view-slot' });
  }

  // 4. Authored slot marker impersonation & changes[].kind placeholder rejected before upload.
  assert.throws(() => renderPackMarkdown({
    manifest: { title: 'Clean', summary: 'Spoof <!-- archify-view-slot:schema -->' },
    views: [{ id: 'schema', title: 'Schema', type: 'erd', collapsed: true, theme: 'both' }],
    platform: 'github',
  }, { 'schema-light': '{{archify:asset:schema-light}}', 'schema-dark': '{{archify:asset:schema-dark}}' }), { code: 'pr-pack/reserved-placeholder' });

  assert.throws(() => renderPackMarkdown({
    manifest: { title: 'Clean', changes: [{ subject: 'x', kind: '{{archify:asset:schema-light}}', change: 'modified' }] },
    views: [{ id: 'schema', title: 'Schema', type: 'erd', collapsed: true, theme: 'both' }],
    platform: 'github',
  }, { 'schema-light': '{{archify:asset:schema-light}}', 'schema-dark': '{{archify:asset:schema-dark}}' }), { code: 'pr-pack/reserved-placeholder' });

  // 5. Concurrent edit during HTTP 403 fallback AND rollback safety (human edit preserved).
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture();
    let degradedOnce = false;
    const { gh, state } = scriptedGhForArtifacts({
      headRefOid: headSha,
      onView: (s) => {
        if (degradedOnce) s.body = 'Human edit during 403 fallback.';
      },
    });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async ({ name }) => {
        degradedOnce = true;
        return { ok: false, status: 403, name, degradable: true, stopBatch: true, reason: 'http-403', diagnostic: 'HTTP 403' };
      },
      gh,
    }), { code: 'pr-attach/concurrent-edit' });
    assert.equal(state.body, 'Human edit during 403 fallback.');
  }

  // 6. Concurrent edit between SVG upload and final write aborts and skips rollback overwrite.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture();
    let uploadedOnce = false;
    const { gh, state } = scriptedGhForArtifacts({
      headRefOid: headSha,
      onEdit: (args) => {
        if (args.includes('--attach')) uploadedOnce = true;
        return null;
      },
      onView: (s) => {
        if (uploadedOnce && s.calls.filter((c) => c.args.slice(0, 2).join(' ') === 'pr view').length === 4) {
          s.body = 'Human edit between SVG upload and final write.';
        }
      },
    });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async ({ name }) => ({ ok: true, status: 201, name, id: 1, number: 1, htmlUrl: 'https://github.com/acme/checkout/pull/42/artifacts/1' }),
      gh,
    }), (error) => {
      assert.equal(error.code, 'pr-attach/concurrent-edit');
      assert.equal(error.rollback.restored, false);
      assert.equal(error.rollback.artifactsRetained, true);
      assert.equal(error.rollback.liveArtifacts.length, 2);
      return true;
    });
    assert.equal(state.body, 'Human edit between SVG upload and final write.');
  }

  // 7. Malformed JSON during comment verification wraps SyntaxError and preserves liveArtifacts.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture();
    const state = { comments: [] };
    let viewCount = 0;
    const gh = ({ args }) => {
      const key = args.slice(0, 2).join(' ');
      if (args[0] === '--version') return { status: 0, stdout: 'gh version 2.99.0\n', stderr: '' };
      if (key === 'auth status') return { status: 0, stdout: 'Logged in\n', stderr: '' };
      if (key === 'pr view') {
        viewCount += 1;
        if (viewCount === 1) {
          return { status: 0, stdout: JSON.stringify({ number: 42, url: 'https://github.com/acme/checkout/pull/42', body: '', comments: state.comments, headRefOid: headSha }), stderr: '' };
        }
        return { status: 0, stdout: '{not-valid-json', stderr: '' };
      }
      return { status: 0, stdout: 'https://github.com/acme/checkout/pull/42#issuecomment-999\n', stderr: '' };
    };
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      target: 'comment',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async ({ name }) => ({ ok: true, status: 201, name, id: 1, number: 1, htmlUrl: 'https://github.com/acme/checkout/pull/42/artifacts/1' }),
      gh,
    }), (error) => {
      assert.equal(error.code, 'pr-attach/pr-unreadable');
      assert.equal(error.publishedArtifacts.length, 2);
      assert.equal(error.rollback.artifactsRetained, true);
      return true;
    });
  }

  // 8. ARCHIFY_GH / ghBin is passed through and GH_TOKEN takes precedence over GITHUB_TOKEN.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture();
    const { gh } = scriptedGhForArtifacts({ headRefOid: headSha });
    const seen = [];
    await attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      ghBin: '/custom/bin/gh-wrapper',
      env: { GH_TOKEN: 'gh_preferred', GITHUB_TOKEN: 'github_fallback' },
      execGhToken: (bin) => { seen.push(bin); return 'cli_tok'; },
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async (args) => {
        seen.push(args.token);
        return { ok: true, status: 201, name: args.name, id: 1, number: 1, htmlUrl: 'https://github.com/acme/checkout/pull/42/artifacts/1' };
      },
      gh,
    });
    assert.deepEqual(seen, ['gh_preferred', 'gh_preferred']);
  }

  // 9. Stale pack with missing HTML skips integrity preflight; unpinned receipt skips PR Artifacts.
  {
    const { dir, receiptPath } = prArtifactsReceiptFixture();
    fs.unlinkSync(path.join(dir, 'views', 'schema.html'));
    const { gh, state } = scriptedGhForArtifacts({ headRefOid: 'f'.repeat(40) });
    const res = await attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      allowStale: true,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async () => { throw new Error('must not publish stale'); },
      gh,
    });
    assert.equal(res.ok, true);
    assert.equal(res.prArtifacts.degraded[0].reason, 'stale-pack');
    assert.equal(state.calls.find((c) => c.args.includes('--attach')).args.filter((a) => a === '--attach').length, 4);
  }
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture();
    const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    delete receipt.revisions.headSha;
    fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
    const { gh, state } = scriptedGhForArtifacts({ headRefOid: headSha });
    const res = await attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async () => { throw new Error('must not publish unpinned'); },
      gh,
    });
    assert.equal(res.ok, true);
    assert.equal(res.prArtifacts.degraded[0].reason, 'unpinned-receipt');
    assert.equal(state.calls.find((c) => c.args.includes('--attach')).args.filter((a) => a === '--attach').length, 4);
  }

  // 10. Plain-text --dry-run CLI discloses planned HTML artifacts.
  {
    const { dir, receiptPath, headSha } = prArtifactsReceiptFixture({ withPayloads: true });
    const fakeGh = path.join(dir, 'fake-gh.mjs');
    fs.writeFileSync(fakeGh, `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === '--version') console.log('gh version 2.99.0');
else if (args[0] === 'auth') console.log('Logged in');
else if (args[0] === 'pr' && args[1] === 'view') console.log(JSON.stringify({ number: 42, url: 'https://github.com/acme/checkout/pull/42', body: '', comments: [], headRefOid: '${headSha}' }));
`, { mode: 0o755 });
    const plain = await runFast(['pr', 'attach', '42', '--repo', 'acme/checkout', '--manifest', receiptPath, '--dry-run'], { env: { ...process.env, ARCHIFY_GH: fakeGh } });
    assert.equal(plain.status, 0, plain.stdout + plain.stderr);
    assert.match(plain.stdout, /plan artifact archify-walkthrough \(\d+ B, includes-payloads\)/);
    assert.match(plain.stdout, /plan artifact archify-pr-schema \(\d+ B, includes-payloads\)/);
  }
});

test('attach enforces canonical view HTML binding, attribute-level payload detection, pack anchors, and safe ownership rollback', async () => {
  // 1. Single-quoted id='archify-payloads-data' must be detected as includes-payloads (mismatch rejected).
  {
    const { dir, receiptPath, headSha } = prArtifactsReceiptFixture();
    const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    const htmlPath = path.join(dir, 'views', 'overview.html');
    const htmlText = `<!doctype html><button id="btn-theme"></button><button id="btn-export"></button><div id="diagram-guide"></div><svg></svg><script id='archify-payloads-data'>{}</script>`;
    const htmlBuf = Buffer.from(htmlText, 'utf8');
    fs.writeFileSync(htmlPath, htmlBuf);
    receipt.views[0].htmlIntegrity = {
      relativePath: 'views/overview.html',
      bytes: htmlBuf.length,
      sha256: createHash('sha256').update(htmlBuf).digest('hex'),
      format: 'archify-viewer-html',
      payloads: false,
    };
    fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
    const { gh } = scriptedGhForArtifacts({ headRefOid: headSha });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      gh,
    }), { code: 'pr-attach/html-integrity-failed' });
  }

  // 2. Unrelated HTML page with only <svg> is rejected as non-Viewer HTML.
  {
    const { dir, receiptPath, headSha } = prArtifactsReceiptFixture();
    const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    const htmlPath = path.join(dir, 'views', 'overview.html');
    const fakeBuf = Buffer.from('<!doctype html><html><body><svg></svg><p>unrelated</p></body></html>', 'utf8');
    fs.writeFileSync(htmlPath, fakeBuf);
    receipt.views[0].htmlIntegrity = {
      relativePath: 'views/overview.html',
      bytes: fakeBuf.length,
      sha256: createHash('sha256').update(fakeBuf).digest('hex'),
      format: 'archify-viewer-html',
      payloads: false,
    };
    fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
    const { gh } = scriptedGhForArtifacts({ headRefOid: headSha });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      gh,
    }), { code: 'pr-attach/html-integrity-failed' });
  }

  // 3. Swapping htmlIntegrity records between two views is rejected by canonical path binding.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture();
    const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    const tmpIntegrity = receipt.views[0].htmlIntegrity;
    receipt.views[0].htmlIntegrity = receipt.views[1].htmlIntegrity;
    receipt.views[1].htmlIntegrity = tmpIntegrity;
    receipt.views[0].html = path.join(path.dirname(receiptPath), receipt.views[0].htmlIntegrity.relativePath);
    receipt.views[1].html = path.join(path.dirname(receiptPath), receipt.views[1].htmlIntegrity.relativePath);
    fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
    const { gh } = scriptedGhForArtifacts({ headRefOid: headSha });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      gh,
    }), { code: 'pr-attach/html-integrity-failed' });
  }

  // 4. Transient mapping read failure after `gh pr edit --attach` safely rolls back rewritten URLs to originalBody.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture();
    let viewCalls = 0;
    const state = { body: 'Original PR body.', headRefOid: headSha, calls: [] };
    const gh = ({ args, input }) => {
      state.calls.push({ args: [...args], input });
      const key = args.slice(0, 2).join(' ');
      if (args[0] === '--version') return { status: 0, stdout: 'gh version 2.99.0\n', stderr: '' };
      if (key === 'auth status') return { status: 0, stdout: 'Logged in\n', stderr: '' };
      if (key === 'pr view') {
        viewCalls += 1;
        // 1=preflight, 2=pre-upload check, 3=map read (transiently invalid JSON), 4=rollback check (sees rewritten upload)
        if (viewCalls === 3) return { status: 0, stdout: '{transient-bad-json', stderr: '' };
        const fields = args[args.indexOf('--json') + 1].split(',');
        const full = { number: 42, url: 'https://github.com/acme/checkout/pull/42', body: state.body, comments: [], headRefOid: state.headRefOid };
        return { status: 0, stdout: JSON.stringify(Object.fromEntries(fields.map((f) => [f, full[f]]))), stderr: '' };
      }
      if (key === 'pr edit') {
        state.body = args.includes('--attach')
          ? input.replace(/!\[([^\]]+)\]\((<[^>]*>|[^)]+)\)/g, (_, token) => `![${token}](https://github.com/user-attachments/assets/${token.replace(/[^a-z0-9]/gi, '')})`)
          : input;
        return { status: 0, stdout: 'https://github.com/acme/checkout/pull/42\n', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: `unexpected gh ${args.join(' ')}` };
    };
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async ({ name }) => ({ ok: true, status: 201, name, id: 1, number: 1, htmlUrl: 'https://github.com/acme/checkout/pull/42/artifacts/1' }),
      gh,
    }), (error) => {
      assert.equal(error.code, 'pr-attach/pr-unreadable');
      assert.equal(error.rollback.restored, true);
      assert.equal(error.rollback.artifactsRetained, true);
      return true;
    });
    assert.equal(state.body, 'Original PR body.');
  }

  // 5. Human edit AFTER SVG upload and BEFORE first mapping read aborts and skips rollback.
  {
    const { receiptPath, headSha } = prArtifactsReceiptFixture();
    let uploadedOnce = false;
    const { gh, state } = scriptedGhForArtifacts({
      headRefOid: headSha,
      onEdit: (args) => {
        if (args.includes('--attach')) uploadedOnce = true;
        return null;
      },
      onView: (s) => {
        if (uploadedOnce) s.body = 'Human edited before mapping read.';
      },
    });
    await assert.rejects(attachPrPack({
      pullRequest: 'https://github.com/acme/checkout/pull/42',
      receipt: receiptPath,
      token: 'ghp_testtoken123456',
      env: {},
      execGhToken: () => '',
      fetchImpl: noNetworkFetch,
      publishPrArtifact: async ({ name }) => ({ ok: true, status: 201, name, id: 1, number: 1, htmlUrl: 'https://github.com/acme/checkout/pull/42/artifacts/1' }),
      gh,
    }), (error) => {
      assert.equal(error.code, 'pr-attach/concurrent-edit');
      assert.equal(error.rollback.restored, false);
      assert.equal(error.rollback.reason, 'concurrent-edit');
      return true;
    });
    assert.equal(state.body, 'Human edited before mapping read.');
  }

  // 6. Authored summary forging <!-- archify-pr-pack:end --> anchor is rejected.
  assert.throws(() => renderPackMarkdown({
    manifest: { title: 'Clean', summary: 'Spoof <!-- archify-pr-pack:end -->' },
    views: [{ id: 'overview', title: 'Overview', type: 'architecture', collapsed: false, theme: 'both' }],
    platform: 'github',
  }, { 'overview-light': '{{archify:asset:overview-light}}', 'overview-dark': '{{archify:asset:overview-dark}}' }), { code: 'pr-pack/reserved-placeholder' });
});
