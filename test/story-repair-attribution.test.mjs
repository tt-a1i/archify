import { runFast } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const tree = {
  schema_version: 1, diagram_type: 'tree', meta: { title: 'Team hierarchy' },
  nodes: [
    { id: 'root', label: 'Root' },
    { id: 'orders', label: 'Orders', parent: 'root' },
    { id: 'payments', label: 'Payments', parent: 'root' },
    { id: 'returns', label: 'Returns', parent: 'ordres' },
    { id: 'refunds', label: 'Refunds', parent: 'payemnts' },
  ],
};

function workspace() {
  const dir = fs.realpathSync(createScratchDirectory(path.join(os.tmpdir(), 'archify-authored-repair-')));
  return {
    file: name => path.join(dir, name),
    write(name, value) {
      const dest = path.join(dir, name);
      fs.writeFileSync(dest, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
      return dest;
    },
    async run(status, ...args) {
      const result = await runFast([...args, '--json'], { cwd: dir, env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } });
      assert.ifError(result.error);
      assert.equal(result.status, status, result.stdout + result.stderr);
      return result.stdout ? JSON.parse(result.stdout) : undefined;
    },
  };
}

function verifiedChanges(receipt, input, root, { view, proseRoot = root } = {}) {
  const errors = receipt.diagnostics.filter(({ severity }) => severity === 'error');
  assert.equal(errors.length, 2, JSON.stringify(errors));
  const primary = errors.find(({ evidence }) => evidence.verifiedRepair);
  const sibling = errors.find(({ evidence }) => evidence.verifiedRepairAt);
  const first = root + '/nodes/3/parent';
  const second = root + '/nodes/4/parent';
  for (const [entry, pointer] of [[primary, first], [sibling, second]]) {
    assert.equal(entry.subject.input, input);
    assert.equal(entry.subject.path, pointer);
    if (view) assert.equal(entry.subject.view, view);
  }
  assert.equal(sibling.evidence.verifiedRepairAt, first);
  const advice = primary.supportedFixes[0];
  assert.match(advice, /If the source confirms all of these references, /u);
  assert.ok(advice.includes(`set ${proseRoot}/nodes/4/parent to "payments"`), advice);
  assert.ok(sibling.supportedFixes[0].includes(`verifiedRepair bundle on ${proseRoot}/nodes/3/parent`));
  const { kind, changes } = primary.evidence.verifiedRepair;
  assert.equal(kind, 'optional-reference-bundle');
  assert.deepEqual(changes, [
    { op: 'replace', path: first, value: 'orders' },
    { op: 'replace', path: second, value: 'payments' },
  ]);
  return changes;
}

function storyDraft() {
  const overview = structuredClone(tree);
  overview.nodes = overview.nodes.slice(0, 3);
  return {
    schema_version: 1, title: 'Team overview',
    views: [
      { id: 'overview', type: 'tree', diagram: overview },
      { id: 'detail', type: 'tree', diagram: structuredClone(tree) },
    ],
    steps: [
      { title: 'Overview', body: 'See the top-level teams.', view: 'overview' },
      { title: 'Details', body: 'See who owns the details.', view: 'detail' },
    ],
  };
}

test('Story inline compilation repairs target the authored choreography and view', async () => {
  const { write, run } = workspace();
  const story = storyDraft();
  const input = write('story.json', story);
  const root = '/views/1/diagram';
  const receipt = await run(1, 'story', 'validate', input);
  const changes = verifiedChanges(receipt, input, root, { view: 'detail', proseRoot: '' });
  assert.ok(receipt.diagnostics.filter(({ severity }) => severity === 'error').every(({ supportedFixes }) =>
    supportedFixes[0].startsWith(`Apply this advice within ${root}. `)));
  applyRepairChanges(story, changes);
  assert.equal((await run(0, 'story', 'validate', write('story.json', story))).ok, true);
});

test('Story inline schema failures identify the authored view and field', async () => {
  const { write, run } = workspace();
  const story = storyDraft();
  story.views[1].diagram.nodes[0].label = 22;
  const input = write('story.json', story);
  const [entry] = (await run(1, 'story', 'validate', input)).diagnostics;
  assert.equal(entry.subject.input, input);
  assert.equal(entry.subject.view, 'detail');
  assert.equal(entry.subject.path, '/views/1/diagram/nodes/0/label');
});

test('Story rebases duplicate ID evidence to the inline view in the manifest', async () => {
  const { write, run } = workspace();
  const story = storyDraft();
  const diagram = JSON.parse(fs.readFileSync(new URL('../archify/examples/agent-tool-call.workflow.json', import.meta.url)));
  diagram.nodes[3].id = diagram.nodes[0].id;
  story.views[1] = { id: 'detail', type: 'workflow', diagram };
  const input = write('story.json', story);
  const [entry] = (await run(1, 'story', 'validate', input)).diagnostics;
  assert.equal(entry.code, 'workflow/duplicate-node-id');
  assert.equal(entry.subject.input, input);
  assert.equal(entry.subject.view, 'detail');
  assert.equal(entry.subject.path, '/views/1/diagram/nodes/3/id');
  assert.equal(entry.evidence.firstPath, '/views/1/diagram/nodes/0/id');
  assert.equal(entry.evidence.duplicatePath, entry.subject.path);
});

test('Story withholds native card-backed repairs and sibling advice for inline and external views', async () => {
  const { write, run } = workspace();
  const detail = '保留完整的請求內容與稽核條件，供日後重新對帳並核對服務紀錄。';
  const diagram = {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'Query details', output: 'query.html', column_fit: 'spread', quality_profile: 'showcase' },
    participants: [
      { id: 'api', type: 'backend', label: 'Résumé API', sublabel: detail },
      { id: 'db', type: 'database', label: 'DB', sublabel: detail },
    ],
    messages: [{ id: 'request', label: 'Query', y: 190, from: 'api', to: 'db' }],
  };
  const external = write('native.json', diagram);
  const native = await run(1, 'validate', 'sequence', external);
  const nativeOverflows = native.diagnostics.filter(({ code }) => code === 'sequence/participant-sublabel-overflow');
  assert.equal(nativeOverflows.length, 2, JSON.stringify(native.diagnostics));
  const [primary, sibling] = nativeOverflows;
  assert.equal(primary.evidence.verifiedRepair?.kind, 'optional-card-backed-sublabel');
  assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);

  for (const inline of [true, false]) {
    const story = storyDraft();
    story.views[1] = { id: 'detail', type: 'sequence', ...(inline ? { diagram } : { input: 'native.json' }) };
    const input = write('story.json', story);
    const { diagnostics } = await run(1, 'story', 'validate', input);
    const overflows = diagnostics.filter(({ code }) => code === 'sequence/participant-sublabel-overflow');
    assert.equal(overflows.length, 2);
    for (const [index, { subject, evidence, supportedFixes }] of overflows.entries()) {
      assert.equal(subject.input, inline ? input : external);
      assert.equal(subject.view, 'detail');
      assert.equal(subject.path, (inline ? '/views/1/diagram' : '') + `/participants/${index}/sublabel`);
      for (const field of ['verifiedRepair', 'verifiedRepairAt', 'verifiedRepairIndex']) {
        assert.equal(evidence[field], undefined);
      }
      assert.doesNotMatch(supportedFixes.join(' '), /\bcard\b|\bcards\b|verifiedRepair/u);
      assert.match(supportedFixes.join(' '), /shorten|widen|increase/iu);
    }
  }
});

test('Story external compilation repairs target the native file', async () => {
  const { write, run } = workspace();
  const story = storyDraft();
  const diagram = story.views[1].diagram;
  const external = write('native.json', diagram);
  story.views[1] = { id: 'detail', type: 'tree', input: 'native.json' };
  const input = write('story.json', story);
  applyRepairChanges(diagram, verifiedChanges(await run(1, 'story', 'validate', input), external, '', { view: 'detail' }));
  write('native.json', diagram);
  assert.equal((await run(0, 'story', 'validate', input)).ok, true);
});

function explainerDraft() {
  return {
    schema_version: 1, diagram_type: 'explainer',
    meta: { id: 'team', title: 'How are teams organized?', locale: 'en' },
    sources: [],
    answer: { summary: 'Orders and payments have separate teams.' },
    panels: [
      { id: 'first', title: 'Team responsibilities', blocks: [{ id: 'prose', type: 'prose', text: 'Each team handles its own requests.' }] },
      { id: 'second', title: 'Team hierarchy', blocks: [{ id: 'note', type: 'prose', text: 'The diagram shows team ownership.' }] },
    ],
  };
}

const diagramBlock = { type: 'diagram', id: 'tree', diagramType: 'tree' };

test('Explainer inline and panel patch repairs rebase edits and advice to their authored inputs', async () => {
  const { file, write, run } = workspace();
  const page = explainerDraft();
  const artifact = file('page.html');
  await run(0, 'deliver', 'explainer', write('page.json', page), artifact);
  // The trimmed page omits the draft text, so patching recovers the delivered
  // draft from this hash-verified sibling file (privacy, #1594).
  write('page.archify.json', page);
  const panel = page.panels[1];
  panel.blocks.push({ ...diagramBlock, spec: structuredClone(tree) });
  const input = write('page.json', page);
  const replacement = write('panel.json', panel);
  const patched = file('patched.html');
  const patchArgs = ['patch', 'explainer', artifact, 'second', replacement, patched];
  const patchChanges = verifiedChanges(await run(1, ...patchArgs), replacement, '/blocks/1/spec');
  const changes = verifiedChanges(await run(1, 'validate', 'explainer', input), input, '/panels/1/blocks/1/spec');
  const repairedPanel = structuredClone(panel);
  applyRepairChanges(repairedPanel, patchChanges);
  applyRepairChanges(page, changes);
  assert.deepEqual(page.panels[1], repairedPanel);
  await run(0, 'validate', 'explainer', write('page.json', page));
  write('panel.json', repairedPanel);
  await run(0, ...patchArgs);
});

test('Explainer external repairs keep native pointers and identify the source block', async () => {
  const { write, run } = workspace();
  const page = explainerDraft();
  const diagram = structuredClone(tree);
  const source = write('native.json', diagram);
  page.panels[1].blocks.push({ ...diagramBlock, source: 'native.json' });
  const input = write('page.json', page);
  const receipt = await run(1, 'validate', 'explainer', input);
  const changes = verifiedChanges(receipt, source, '');
  for (const entry of receipt.diagnostics.filter(({ severity }) => severity === 'error')) {
    assert.equal(entry.evidence.origin.path, '/panels/1/blocks/1/source');
  }
  applyRepairChanges(diagram, changes);
  write('native.json', diagram);
  await run(0, 'validate', 'explainer', input);
});

test('Explainer shorthand reports authored lines and omits JSON edits', async () => {
  const { write, run } = workspace();
  const markdown = `# How are teams organized? {#team}

Orders and payments have separate teams.

## Team hierarchy {#second}

@tree id=tree
| root | Root |
| orders | Orders | root |
| payments | Payments | root |
| returns | Returns | ordres |
| refunds | Refunds | payemnts |
`;
  const input = write('page.md', markdown);
  const errors = (await run(1, 'validate', 'explainer', input)).diagnostics.filter(({ severity }) => severity === 'error');
  assert.deepEqual(errors.map(({ subject }) => subject.line), [11, 12]);
  for (const { subject, evidence, supportedFixes } of errors) {
    assert.equal(subject.input, input);
    assert.equal(evidence.verifiedRepair, undefined);
    assert.equal(evidence.verifiedRepairAt, undefined);
    assert.ok(supportedFixes[0].includes(`on line ${subject.line}`));
  }
  await run(0, 'validate', 'explainer', write('page.md', markdown.replace('ordres', 'orders').replace('payemnts', 'payments')));
});

test('Story preserves malformed cards schema fixes and rebases nested adjacentEdges pointers', async () => {
  const { write, run } = workspace();
  const invalidCards = storyDraft();
  invalidCards.views[1].diagram = { ...invalidCards.views[1].diagram, nodes: invalidCards.views[1].diagram.nodes.slice(0, 3), cards: 'oops' };
  const schemaErrors = (await run(1, 'story', 'validate', write('bad-cards.json', invalidCards))).diagnostics;
  assert.equal(schemaErrors[0].subject.path, '/views/1/diagram/cards');
  assert.doesNotMatch(schemaErrors[0].supportedFixes.join(' '), /Shorten the label/u);
  assert.match(schemaErrors[0].supportedFixes.join(' '), /array/u);

  const wf = JSON.parse(fs.readFileSync(new URL('../archify/examples/agent-tool-call.workflow.json', import.meta.url), 'utf8'));
  wf.mainPath = ['user', 'external'];
  const missingEdgeStory = storyDraft();
  missingEdgeStory.views[1] = { id: 'detail', type: 'workflow', diagram: wf };
  const wfErrors = (await run(1, 'story', 'validate', write('missing-edge.json', missingEdgeStory))).diagnostics;
  const missingEdge = wfErrors.find(({ code }) => code === 'workflow/main-path-missing-edge');
  assert.ok(missingEdge);
  assert.equal(missingEdge.evidence.fromPath, '/views/1/diagram/mainPath/0');
  assert.ok(missingEdge.evidence.adjacentEdges.length > 0);
  for (const edge of missingEdge.evidence.adjacentEdges) {
    assert.match(edge.path, /^\/views\/1\/diagram\/edges\/\d+$/u);
  }
});

test('Explainer inline Workflow rebases repeated-reference sibling pointers', async () => {
  const { write, run } = workspace();
  const wf = JSON.parse(fs.readFileSync(new URL('../archify/examples/agent-tool-call.workflow.json', import.meta.url), 'utf8'));
  wf.edges[7].to = 'extenral';
  wf.edges[8].from = 'extenral';
  const page = explainerDraft();
  page.panels[1].blocks.push({ type: 'diagram', id: 'wf', diagramType: 'workflow', spec: wf });
  const errors = (await run(1, 'validate', 'explainer', write('wf-page.json', page))).diagnostics;
  const [, sibling] = errors.filter(({ severity }) => severity === 'error');
  assert.deepEqual(sibling.supportedFixes, ['See the complete replacement list on /panels/1/blocks/1/spec/edges/7/to.']);
});
