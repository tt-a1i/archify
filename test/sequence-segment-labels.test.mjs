import { runFast } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSequence } from '../archify/renderers/sequence/render-sequence.mjs';
import { renderDiagramHtml } from '../archify/renderers/shared/cli.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { failedDiagnostic, fastShowcase } from './helpers/showcase-validation.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const template = fs.readFileSync(new URL('../archify/assets/template.html', import.meta.url), 'utf8');
// An unedited first draft with two abutting segments (140-300, 300-520). On
// dev the first label climbed behind the participant headers and the second
// climbed into the first segment, where it named the wrong phase.
const fixture = path.join(__dirname, 'fixtures', 'sequence-first-draft', 'scan-to-pay.sequence.json');
const PARTICIPANT_BOTTOM = 72 + 60;

test('Sequence verifies message and activation typos against the full timeline', async t => {
  const validate = fastShowcase(t, 'sequence');
  const good = JSON.parse(fs.readFileSync(new URL('../archify/examples/cache-miss-request.sequence.json', import.meta.url), 'utf8'));
  assert.equal((await validate(good)).ok, true);
  for (const [collection, field, typo, expected, suffix, evidenceKey, pattern] of [
    ['messages', 'from', 'uesr', 'user', 'unknown-endpoint', 'verifiedNodeId',
      /^if .*, set \/messages\/0\/from to verified node id "user"$/],
    ['messages', 'to', 'wbe', 'web', 'unknown-endpoint', 'verifiedNodeId',
      /^if .*, set \/messages\/0\/to to verified node id "web"$/],
    ['activations', 'participant', 'wbe', 'web', 'unknown-activation-participant', 'verifiedParticipantId',
      /^if .*, set \/activations\/0\/participant to "web"$/],
  ]) {
    const draft = structuredClone(good);
    draft[collection][0][field] = typo;
    const code = `sequence/${suffix}`;
    const issue = failedDiagnostic(await validate(draft), code);
    assert.equal(issue.subject.path, `/${collection}/0/${field}`);
    assert.deepEqual(issue.evidence.candidates, [expected]);
    assert.equal(issue.evidence[evidenceKey], expected);
    assert.equal(issue.supportedFixes.length, 1);
    assert.match(issue.supportedFixes[0], pattern);
    draft.messages.at(-1).y = 9999;
    const blocked = failedDiagnostic(await validate(draft), code);
    assert.deepEqual(blocked.evidence.candidates, [expected]);
    assert.equal(blocked.evidence[evidenceKey], undefined);
    assert.doesNotMatch(blocked.supportedFixes.join(' '), /set \//);
  }
});

test('Sequence endpoint choices exclude the opposite endpoint and duplicate declarations', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = {
    participants: ['ba', 'ab', 'bax'].map(id => ({ id, label: id, type: 'backend' })),
    messages: [{ from: 'ba', to: 'bax', label: 'Send', y: 170 }],
  };
  diagram.messages[0].to = 'bac';
  const self = failedDiagnostic(await validate(diagram), 'sequence/unknown-endpoint');
  assert.deepEqual(self.evidence.candidates, ['bax']);
  assert.equal(self.evidence.verifiedNodeId, 'bax');

  diagram.messages[0] = { ...diagram.messages[0], from: 'sender', to: 'ba' };
  diagram.participants[0] = { id: 'sender', label: 'Sender', type: 'backend' };
  const ambiguous = failedDiagnostic(await validate(diagram), 'sequence/unknown-endpoint');
  assert.deepEqual(ambiguous.evidence.candidates, ['ab', 'bax']);
  assert.doesNotMatch(ambiguous.supportedFixes.join(' '), /set \//);

  diagram.participants.push({ ...diagram.participants[1] });
  const duplicate = failedDiagnostic(await validate(diagram), 'sequence/unknown-endpoint');
  assert.deepEqual(duplicate.evidence.candidates, ['bax']);
  assert.equal(duplicate.evidence.verifiedNodeId, undefined);
  assert.doesNotMatch(duplicate.supportedFixes.join(' '), /set \//);
});

// The draft's note at y320 touches the reply label at y352. Title-placement
// cases retain the annotation and give that reply plus later messages 12px
// more room; the unedited draft is tested separately as a diagnostic failure.
function spacedScanToPay() {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  for (const message of diagram.messages) if (message.y >= 352) message.y += 12;
  diagram.segments.at(-1).to += 12;
  return diagram;
}

async function render(diagram, publicCli = false) {
  if (!publicCli) {
    try {
      const svg = renderSequence(diagram, { template });
      const html = renderDiagramHtml({
        template, svg, diagram, diagramType: 'sequence', meta: diagram.meta, cards: diagram.cards,
      });
      return { status: 0, stdout: '', stderr: '', html };
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
      return { status: 1, stdout: '', stderr: error.message, html: '', diagnostics: error.archifyDiagnostics };
    }
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-sequence-segments-'));
  try {
    const input = path.join(directory, 'candidate.json');
    const output = path.join(directory, 'candidate.html');
    fs.writeFileSync(input, JSON.stringify(diagram));
    const result = await runFast(['render', 'sequence', input, output], { cwd: directory });
    return { ...result, html: result.status === 0 ? fs.readFileSync(output, 'utf8') : '' };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const labels = (html) => [...html.matchAll(/data-segment-id="(\d+)"[^>]*>\s*<rect x="([\d.]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"/g)]
  .map((match) => ({ index: +match[1], x: +match[2], y: +match[3], width: +match[4], height: +match[5] }));

test('abutting segment labels stay in their own phase and clear of the participant headers', async () => {
  const diagram = spacedScanToPay();
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const placed = labels(result.html);
  assert.equal(placed.length, diagram.segments.length);
  for (const label of placed) {
    const own = diagram.segments[label.index];
    assert.ok(label.y >= PARTICIPANT_BOTTOM, `segment ${label.index} label is behind the participant headers`);
    for (const [index, other] of diagram.segments.entries()) {
      if (index === label.index) continue;
      const inside = Math.min(label.y + label.height, other.to) - Math.max(label.y, other.from);
      assert.ok(inside <= label.height / 2, `segment ${label.index} label sits in segment ${index}`);
    }
    assert.ok(label.y + label.height > own.from - 24 && label.y < own.to, `segment ${label.index} label is detached from its frame`);
  }
});

test('titles across 10px gaps move inside their own frames even without a message above them', () => {
  const diagram = {
    meta: { quality_profile: 'showcase' },
    participants: ['client', 'api', 'route', 'store', 'db'].map(id => ({ id, type: 'backend', label: id })),
    messages: [
      { from: 'client', to: 'api', y: 160, label: 'Reject invalid request' },
      { from: 'client', to: 'api', y: 350, label: 'Create a note with valid title and content' },
      { from: 'client', to: 'api', y: 660, label: 'List notes' },
    ],
    segments: [
      { from: 150, to: 320, label: 'Reject invalid' },
      { from: 330, to: 630, label: 'Create note', change: 'modified' },
      { from: 640, to: 925, label: 'Read notes' },
    ],
  };
  const svg = renderSequence(diagram);
  const placed = labels(svg);
  assert.equal(placed.length, diagram.segments.length);
  for (const { index, y, height } of placed) {
    const { from, to, label } = diagram.segments[index];
    assert.ok(y >= from && y + height <= to, `${label} at ${y}..${y + height} should be inside ${from}..${to}`);
  }
  const [, badge] = markedSegmentRects(svg, 1);
  assert.ok(badge.y >= placed[1].y && badge.y + badge.height <= placed[1].y + placed[1].height);
});

test('adjacent phase titles stay in their own frames regardless of declaration order', () => {
  const setup = { from: 150, to: 300, label: 'Setup' };
  const sync = { from: 310, to: 350, label: 'Sync' };
  const wrap = { from: 350, to: 500, label: 'Wrap-up' };

  function titlePositions(segments) {
    const placed = labels(renderSequence({
      meta: { quality_profile: 'showcase' },
      participants: ['a', 'b'].map(id => ({ id, type: 'backend', label: id })),
      messages: [{ from: 'a', to: 'b', y: 420, label: 'Done' }],
      segments: [...segments],
    }));
    assert.deepEqual(placed.map(title => title.index), [0, 1, 2], 'draw titles in declaration order');
    return Object.fromEntries(placed.map(({ index, y, height }) => {
      const { from, to, label } = segments[index];
      if (segments[index] !== setup) {
        assert.ok(y >= from && y + height <= to, `${label} at ${y}..${y + height} should be inside ${from}..${to}`);
      }
      return [label, y];
    }));
  }

  const chronological = titlePositions([setup, sync, wrap]);
  assert.deepEqual(titlePositions([setup, wrap, sync]), chronological);
  assert.deepEqual(titlePositions([wrap, sync, setup]), chronological);
});

test('overlapping phases leave the shorter phase its only interior title slot', () => {
  const diagram = headerDraft();
  diagram.segments = [
    { from: 290, to: 306, label: 'Setup' },
    { from: 306, to: 332, label: 'Sync' },
    { from: 312, to: 376, label: 'Transfer' },
  ];
  const placed = labels(renderSequence(diagram));
  assert.deepEqual(placed.map(title => title.index), [0, 1, 2]);
  const [setup, sync, transfer] = placed;
  assert.ok(setup.y + setup.height <= diagram.segments[0].from);
  for (const title of [sync, transfer]) {
    const { from, to, label } = diagram.segments[title.index];
    assert.ok(title.y >= from && title.y + title.height <= to, `${label} should stay inside its frame`);
  }
  assert.ok(!rectOverlaps(sync, transfer));
});

test('overlapping phase titles leave the rendered activation bar visible', () => {
  const diagram = headerDraft();
  diagram.segments = [
    { from: 280, to: 306, label: 'Setup' },
    { from: 306, to: 332, label: 'Sync' },
    { from: 312, to: 376, label: 'Transfer data from upstream' },
  ];
  diagram.activations = [{ participant: 'build', from: 338, to: 354 }];
  const svg = renderSequence(diagram);
  const bar = maskRects(svg).find(rect => rect.width === 10 && rect.y === 338);
  assert.ok(bar);
  const [, sync, transfer] = labels(svg);
  for (const title of [sync, transfer]) {
    const { from, to } = diagram.segments[title.index];
    assert.ok(title.y >= from && title.y + title.height <= to);
    assert.ok(!rectOverlaps(title, bar), JSON.stringify({ title, bar }));
  }
  assert.ok(!rectOverlaps(sync, transfer));
});

test('a displaced parent title stays above the nested phase it introduces', () => {
  const diagram = headerDraft();
  diagram.segments = [
    { from: 208, to: 307, label: 'Setup' },
    { from: 316, to: 340, label: 'Sync' },
    { from: 317, to: 429, label: 'Transfer' },
    { from: 344, to: 410, label: 'Finish' },
  ];
  const [, sync, transfer, finish] = labels(renderSequence(diagram));
  assert.ok(sync.y >= 316 && sync.y + sync.height <= 340);
  assert.ok(transfer.y >= 317 && transfer.y + transfer.height <= 344, JSON.stringify(transfer));
  assert.ok(!rectOverlaps(sync, transfer) && !rectOverlaps(transfer, finish));
});

function nestedTransfer() {
  return {
    meta: { viewBox: [920, 760], quality_profile: 'showcase' },
    participants: ['a', 'b', 'c'].map(id => ({ id, type: 'backend', label: id })),
    messages: [{ from: 'a', to: 'b', y: 321, label: 'Transfer' }],
    segments: [
      { from: 150, to: 300, label: 'Setup' },
      { from: 310, to: 550, label: 'Sync' },
      { from: 330, to: 500, label: 'Transfer the batch and then acknowledge the messages to their sender' },
    ],
  };
}

test('an adjacent phase title clears a nested title moved inside by a message', () => {
  const diagram = nestedTransfer();
  const placed = labels(renderSequence(diagram));
  assert.equal(placed.length, diagram.segments.length);
  const [, sync, nested] = placed;
  for (const title of [sync, nested]) {
    const { from, to, label } = diagram.segments[title.index];
    assert.ok(title.y >= from && title.y + title.height <= to, `${label} should stay inside its frame`);
  }
  assert.ok(!rectOverlaps(sync, nested), 'Sync must clear the relocated nested title');
});

test('an adjacent title tries later slots and keeps its prior position when none fit', () => {
  const diagram = nestedTransfer();
  const [, sync, nested] = diagram.segments;
  // The relocated title now blocks both of Sync's first two inside slots.
  nested.from = 327;
  nested.to = 355;
  const [, later, inner] = labels(renderSequence(diagram));
  assert.ok(later.y >= inner.y + inner.height + 2 && later.y + later.height <= sync.to);

  sync.to = 357;
  const [, fallback, retained] = labels(renderSequence(diagram));
  assert.ok(fallback.y + fallback.height <= sync.from, 'the clear above-frame title remains available');
  assert.deepEqual(retained, inner, 'the nested title keeps its message clearance');
});

test('a title overlapping the preceding frame by exactly half its height stays above its own frame', () => {
  const diagram = headerDraft();
  diagram.segments = [{ from: 150, to: 317, label: 'First' }, { from: 330, to: 520, label: 'Next' }];
  const [, title] = labels(renderSequence(diagram));
  assert.equal(diagram.segments[0].to - title.y, title.height / 2);
});

test('a label that fits above a spaced frame keeps its place above it', async () => {
  const diagram = spacedScanToPay();
  diagram.segments = [{ from: 330, to: 520, label: 'pay' }];
  for (const message of diagram.messages) message.y += message.y >= 300 ? 40 : 0;
  diagram.segments[0].from = 340;
  diagram.segments[0].to = 560;
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const [label] = labels(result.html);
  assert.ok(label.y + label.height <= 340, `label at ${label.y} should stay above the frame`);
});

// A three-phase upload whose middle phase is packed with messages: its title
// cannot sit on its own top border, and the next phase's title owns the strip
// above that phase's border.
const upload = path.join(__dirname, 'fixtures', 'sequence-first-draft', 'resumable-upload.sequence.json');

test('a title pushed inside its packed frame keeps clear of the next segment title', async () => {
  const diagram = JSON.parse(fs.readFileSync(upload, 'utf8'));
  // The first draft's spacing, where the middle title used to land on "Finalize".
  const ys = { PATCH: 300, UploadPart: 320, HEAD: 332, Complete: 364, scan: 404, clean: 436, insert: 468, 204: 500 };
  for (const message of diagram.messages) {
    const key = Object.keys(ys).find((prefix) => message.label.startsWith(prefix));
    if (key) message.y = ys[key];
  }
  diagram.segments = [{ from: 140, to: 280, label: 'Create' }, { from: 286, to: 384, label: 'Transfer + resume' }, { from: 390, to: 540, label: 'Finalize' }];
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const placed = labels(result.html);
  for (let i = 0; i < placed.length; i += 1) {
    for (let j = i + 1; j < placed.length; j += 1) {
      const overlap = Math.min(placed[i].y + placed[i].height, placed[j].y + placed[j].height) - Math.max(placed[i].y, placed[j].y);
      assert.ok(overlap <= 0, `segment titles ${placed[i].index} and ${placed[j].index} overlap by ${overlap}px`);
    }
  }
});

test('a segment edge running along a message arrow is reported with the move that clears it', async () => {
  const diagram = JSON.parse(fs.readFileSync(upload, 'utf8'));
  diagram.segments[0].to = 298;
  diagram.segments[1].from = 302;
  const result = await render(diagram);
  assert.notEqual(result.status, 0);
  // The arrow is in the gap between phases. Keep it outside both.
  assert.match(result.stderr + result.stdout, /Segment "Create" bottom edge at y 298 runs along message "PATCH chunk 1\.\.n" \(arrow at y 300\) — move the edge to 296/);
  assert.match(result.stderr + result.stdout, /top edge at y 302 runs along message "PATCH chunk 1\.\.n" \(arrow at y 300\) — move the edge to 304/);
});

test('inside title candidates stay below low participant headers', async () => {
  const diagram = spacedScanToPay();
  diagram.segments = [{ from: 120, to: 300, label: 'Phase' }];
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(labels(result.html)[0].y >= PARTICIPANT_BOTTOM);
});

// The real history drafts started their first frame at 144/145 and their
// first arrow at 174/175. The renderer's 18px title was partly behind the
// participant cards, even though the strip below those cards was free.
function headerDraft(from = 145, firstY = 175) {
  return {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'History phases', output: 'phase.html', quality_profile: 'showcase', viewBox: [920, 760] },
    participants: ['build', 'snapshot', 'page', 'browser', 'reader']
      .map((id) => ({ id, type: 'backend', label: id })),
    messages: [{ from: 'build', to: 'snapshot', y: firstY, label: 'ping', note: 'keep this annotation' }],
    segments: [{ from, to: 400, label: '构建期：读取固定文件；两种构建分支' }],
  };
}

function assertAuthoredTimeline(html, diagram) {
  const frames = [...html.matchAll(/data-composition-frame-id="(\d+)" x="48" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/g)]
    .map((match) => ({ from: +match[2], to: +match[2] + +match[3] }));
  assert.deepEqual(frames, diagram.segments.map(({ from, to }) => ({ from, to })), 'authored phase bounds stay fixed');
  const routes = [...html.matchAll(/<path data-composition-edge-from="[^"]+"[^>]* d="M [\d.]+ ([\d.]+) L [\d.]+ \1"/g)]
    .map((match) => +match[1]);
  assert.deepEqual(routes, diagram.messages.map(({ y }) => y), 'authored arrows stay fixed');
  const note = html.match(/<text data-detail="context" x="[\d.]+" y="([\d.]+)"[^>]*font-size="([\d.]+)">keep this annotation<\/text>/);
  assert.ok(note, 'the authored note stays complete');
  // A note that keeps its line count at 8.5px renders at that size (7px otherwise).
  assert.deepEqual(note.slice(1).map(Number), [diagram.messages.find((message) => message.note).y + 18, 8.5],
    'the annotation keeps its authored baseline and note size');
}

for (const from of [145, 144]) {
  test(`first phase from ${from} clears headers without moving its frame, arrows or note`, async () => {
    const diagram = headerDraft(from, from + 30);
    if (from === 144) {
      // These arrows defeat all four legacy inside slots near the frame top.
      diagram.messages[0].note = undefined;
      diagram.messages.push(
        { from: 'snapshot', to: 'build', y: 211, label: 'missing' },
        { from: 'build', to: 'page', y: 252, label: 'guide', note: 'keep this annotation' },
      );
    }
    const result = await render(diagram);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const [title] = labels(result.html);
    assert.ok(title.y >= PARTICIPANT_BOTTOM + 2, 'the full title clears the participant cards');
    assert.ok(title.y <= from && title.y + title.height >= from, 'the title still names its own top border');
    assert.ok(title.y + title.height + 2 <= diagram.messages[0].y - 20, 'the first message label stays clear');
    assertAuthoredTimeline(result.html, diagram);
  });
}

test('a header-adjacent title cannot cover an earlier first message', async () => {
  const diagram = headerDraft(145, 160);
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const [title] = labels(result.html);
  assert.ok(title.y >= 160 + 22 + 2, 'the occupied header strip retains the safe inside fallback');
  assertAuthoredTimeline(result.html, diagram);
});

test('a nested frame keeps the existing title placement', async () => {
  const diagram = headerDraft();
  diagram.segments.push({ from: 250, to: 350, label: 'Nested detail' });
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(labels(result.html)[0].y + 18 < diagram.segments[0].from,
    'the header-only adjustment does not reinterpret nested phase bounds');
  assertAuthoredTimeline(result.html, diagram);
});

test('a header-adjacent title keeps clear of another title that moved above its nominal slot', async () => {
  const diagram = headerDraft();
  diagram.messages[0].note = undefined;
  diagram.segments[0].to = 154;
  diagram.segments.push({ from: 194, to: 350, label: '读取快照与生成页面' });
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const [first, next] = labels(result.html);
  assert.ok(next.y < diagram.segments[1].from - 22, 'the other title actually moved up from its nominal slot');
  assert.ok(!rectOverlaps(first, next), 'the new header strip does not introduce a title collision');
});

test('inside segment title clears a message note after avoiding participant headers', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'Annotated phase', output: 'phase.html', quality_profile: 'showcase', viewBox: [920, 760] },
    participants: [{ id: 'client', type: 'external', label: 'Client' }, { id: 'api', type: 'backend', label: 'API' }],
    messages: [{ from: 'client', to: 'api', y: 160, label: 'ping', note: 'diagnostic annotation' }],
    segments: [{ from: 120, to: 300, label: 'Processing phase title covering the annotation' }],
  };
  const result = await render(diagram, true);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const [title] = labels(result.html);
  const note = result.html.match(/<text data-detail="context" x="([\d.]+)" y="([\d.]+)" class="[^"]*" font-size="([\d.]+)">diagnostic annotation<\/text>/);
  assert.ok(note, 'the full authored annotation remains visible');
  assert.deepEqual(note.slice(1).map(Number), [176, 178, 8.5], 'note position and note size remain authored geometry');
  assert.ok(title.y >= PARTICIPANT_BOTTOM, 'title clears the participant headers');
  assert.ok(title.x <= Number(note[1]) && title.x + title.width > Number(note[1]), 'fixture shares horizontal space with the note');
  const baseline = Number(note[2]);
  const font = Number(note[3]);
  assert.ok(title.y + title.height <= baseline - font * 1.2 || title.y >= baseline + font * 0.3,
    `title at y${title.y}..${title.y + title.height} must clear the annotation around baseline ${baseline}`);
});

for (const profile of ['standard', 'showcase']) {
  test(`near-border message preserves ${profile} acceptance policy`, async () => {
    const diagram = {
      schema_version: 1, diagram_type: 'sequence',
      meta: { title: 'Phase boundary', output: 'phase.html', quality_profile: profile, viewBox: [920, 760] },
      participants: [{ id: 'client', type: 'external', label: 'Client' }, { id: 'api', type: 'backend', label: 'API' }],
      messages: [{ from: 'client', to: 'api', y: 200, label: 'ping' }],
      segments: [{ from: 140, to: 202, label: 'Phase' }],
    };
    const result = await render(diagram);
    if (profile === 'standard') assert.equal(result.status, 0, result.stdout + result.stderr);
    else {
      assert.notEqual(result.status, 0);
      assert.match(result.stdout + result.stderr, /bottom edge at y 202 runs along message "ping"/);
      const validated = await validateScheduleOnCli(diagram);
      const diagnostic = JSON.parse(validated.stdout).diagnostics.find(entry => entry.code === 'sequence/segment-message-border-run');
      assert.equal(diagnostic.subject.path, '/segments/0/to');
      assert.equal(diagnostic.evidence.borderY, 202);
      assert.equal(diagnostic.evidence.messageY, 200);
      assert.ok(diagnostic.supportedFixes.includes('set /segments/0/to to 204 to leave the message above it'));
      // The local border edit alone leaves this fixed 920×760 canvas too tall.
      assert.deepEqual(diagnostic.evidence.verifiedRepair.changes, [
        { op: 'remove', path: '/meta/viewBox' },
        { op: 'replace', path: '/segments/0/to', value: 204 },
      ]);
    }
  });
}


test('the unedited payment draft reports its note overlap with a valid spacing repair', async () => {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  const rejected = await render(diagram, true);
  assert.notEqual(rejected.status, 0);
  const validated = await validateScheduleOnCli(diagram);
  const diagnostic = JSON.parse(validated.stdout).diagnostics.find(entry => entry.code === 'sequence/note-overlap');
  assert.ok(diagnostic, validated.stdout);
  assert.equal(diagnostic.subject.path, '/messages/5/note');
  assert.equal(diagnostic.evidence.blocker.path, '/messages/6/y');
  const repair = diagnostic.evidence.verifiedRepair;
  assert.equal(repair?.kind, 'optional-vertical-schedule', validated.stdout);
  assert.equal(repair.scope, 'complete-sequence-compile');
  assert.deepEqual(repair.changes.map(({ path }) => path), ['/messages/6/y', '/messages/7/y']);
  const plain = await validateScheduleOnCli(diagram, { json: false });
  assert.equal(plain.status, 1);
  for (const { path, value } of repair.changes) {
    assert.ok(plain.stderr.includes(`${path} to ${value}`), plain.stderr);
  }
  const candidate = await applySchedule(diagram, validated);
  const [reply, publish] = candidate.messages.slice(6, 8);
  assert.ok(reply.y >= diagnostic.evidence.requiredY, 'the reply clears the note');
  assert.ok(publish.y - reply.y >= 28, 'the reply and publish arrows have room');
  assert.deepEqual(candidate.messages.slice(8), diagram.messages.slice(8), 'downstream messages absorb the shift');
  const repaired = await render(candidate, true);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
  const check = checkRenderOutputHtml(repaired.html);
  assert.equal(check.ok, true);
  assert.deepEqual(check.composition.issues, []);
  assert.match(repaired.html, /需验签，并按订单号幂等处理/, 'repair preserves the authored annotation');
  diagram.meta.quality_profile = 'standard';
  const compatible = await render(diagram, true);
  assert.equal(compatible.status, 0, compatible.stdout + compatible.stderr);
});

async function validateSchedule(diagram, { json = true } = {}) {
  if (!json) return validateScheduleOnCli(diagram, { json });
  const rendered = await render(diagram);
  const receipt = rendered.status === 0
    ? checkRenderOutputHtml(rendered.html)
    : { ok: false, diagnostics: rendered.diagnostics };
  return { status: receipt.ok ? 0 : 1, stdout: JSON.stringify(receipt), stderr: rendered.stderr };
}

async function validateScheduleOnCli(diagram, { json = true } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-sequence-schedule-'));
  try {
    const input = path.join(directory, 'input.json');
    fs.writeFileSync(input, JSON.stringify(diagram));
    return await runFast(['validate', 'sequence', input, ...(json ? ['--json'] : [])], { cwd: directory });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

async function applySchedule(diagram, validated) {
  if (validated === undefined) validated = await validateSchedule(diagram);
  assert.equal(validated.status, 1, validated.stdout + validated.stderr);
  const { diagnostics } = JSON.parse(validated.stdout);
  const repair = diagnostics.find(entry => entry.evidence.verifiedRepair)?.evidence.verifiedRepair;
  assert.equal(repair?.kind, 'optional-vertical-schedule', validated.stdout);
  const candidate = structuredClone(diagram);
  for (const { op, path, value } of repair.changes) {
    assert.equal(op, 'replace');
    assert.match(path, /^\/(?:messages\/\d+\/y|(?:segments|activations)\/\d+\/(?:from|to))$/);
    const [, collection, index, field] = path.split('/');
    candidate[collection][Number(index)][field] = value;
  }
  return candidate;
}

function independentRequests() {
  return {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'Independent requests', output: 'schedule.html', quality_profile: 'showcase' },
    participants: ['a', 'b', 'c', 'd'].map(id => ({ id, type: 'backend', label: id.toUpperCase() })),
    messages: [
      { from: 'a', to: 'b', y: 200, label: 'Request' },
      { from: 'b', to: 'a', y: 212, label: 'Response' },
      { from: 'c', to: 'd', y: 220, label: 'Fetch' },
    ],
  };
}

test('shortening a phase cannot send its title behind a participant header', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = independentRequests();
  diagram.meta.viewBox = [1080, 480];
  const [request, , fetch] = diagram.messages;
  diagram.messages = [{ ...request, y: 160 }, { ...fetch, y: 200 }];
  diagram.segments = [{ label: 'A'.repeat(24), from: 129, to: 198 }];
  const issue = failedDiagnostic(await validate(diagram), 'sequence/segment-message-border-run');
  assert.deepEqual(issue.supportedFixes, []);
  assert.doesNotMatch(issue.message, /196/);
  assert.equal(issue.evidence.verifiedRepair, undefined);

  // Clear the arrow independently to compare both title slots.
  diagram.messages[1].y = 202;
  assert.ok(labels((await render(diagram)).html)[0].y >= PARTICIPANT_BOTTOM);
  diagram.segments[0].to = 196;
  assert.ok(labels((await render(diagram)).html)[0].y < PARTICIPANT_BOTTOM);

  // An unchanged header overlap does not block an otherwise safe edit.
  diagram.messages[1].y = 198;
  const existing = failedDiagnostic(await validate(diagram), issue.code);
  assert.deepEqual(existing.evidence.verifiedRepair?.changes, [{ op: 'replace', path: '/segments/0/to', value: 194 }]);
});

test('a verified schedule cannot move a forward ahead of its request', async () => {
  const diagram = independentRequests();
  diagram.messages = [
    { from: 'a', to: 'b', y: 200, label: 'Start' },
    { from: 'a', to: 'd', y: 200, label: 'Request' },
    { from: 'd', to: 'c', y: 200, label: 'Forward' },
  ];
  const validated = await validateSchedule(diagram);
  assert.equal(validated.status, 1, validated.stdout + validated.stderr);
  const { diagnostics } = JSON.parse(validated.stdout);
  assert.ok(diagnostics.some(entry => entry.code === 'sequence/message-spacing'));
  assert.ok(diagnostics.every(entry => !entry.evidence.verifiedRepair), validated.stdout);
});

test('a verified schedule preserves parallel rows, region membership, and downstream slack', async () => {
  const diagram = independentRequests();
  diagram.messages[0].note = 'Keep this annotation';
  diagram.messages[2].y = 212;
  diagram.messages.push(
    { from: 'a', to: 'b', y: 250, label: 'Confirm' },
    { from: 'a', to: 'b', y: 410, label: 'Finish' },
  );
  diagram.segments = [{ from: 140, to: 214, label: 'Review' }];
  diagram.activations = [{ participant: 'a', from: 212, to: 250 }];
  const validated = await validateSchedule(diagram);
  const { diagnostics } = JSON.parse(validated.stdout);
  for (const code of ['sequence/message-spacing', 'sequence/message-label-overlap', 'sequence/segment-message-border-run']) {
    assert.ok(diagnostics.some(entry => entry.code === code), code);
  }
  const candidate = await applySchedule(diagram, validated);
  const [request, reply, fetch, confirm, finish] = candidate.messages;
  assert.equal(reply.y, fetch.y, 'independent messages stay on the same row');
  assert.ok(reply.y - request.y >= 28 && confirm.y - reply.y >= 28, 'overlapping arrows have room');
  assert.ok(request.y + 22 + 2 <= reply.y - 20, 'the note clears the reply label');
  assert.equal(finish.y, 410, 'downstream slack absorbs the earlier shifts');
  for (const collection of ['segments', 'activations']) {
    const membership = spec => spec.messages.map(({ y }) => y >= spec[collection][0].from && y <= spec[collection][0].to);
    assert.deepEqual(membership(candidate), membership(diagram), collection);
  }
  assert.ok(candidate.segments[0].to - reply.y >= 4);
  const repaired = await render(candidate, true);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
  const check = checkRenderOutputHtml(repaired.html);
  assert.equal(check.ok, true, JSON.stringify(check.composition.issues));
  assert.deepEqual(check.composition.sequenceNoteBorders ?? [], []);
});

test('a fixed standard canvas withholds a schedule that would hide the automatic legend', async () => {
  const diagram = independentRequests();
  Object.assign(diagram.meta, { viewBox: [920, 480], quality_profile: 'standard' });
  diagram.messages = [308, 316, 324, 332].map((y, i) => ({ from: 'a', to: 'b', y, label: `Message ${i}` }));

  // A legal schedule with the same content bottom confirms the legend fits there.
  const spaced = { ...diagram, messages: diagram.messages.map((message, i) => ({ ...message, y: 248 + i * 28 })) };
  const rendered = await render(spaced, true);
  assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
  assert.ok(rendered.html.includes('<g data-legend=""'), 'the implicit legend fits at the original content bottom');

  const validated = await validateSchedule(diagram);
  assert.equal(validated.status, 1, validated.stdout + validated.stderr);
  const { diagnostics } = JSON.parse(validated.stdout);
  assert.ok(diagnostics.some(entry => entry.code === 'sequence/message-spacing'));
  assert.ok(diagnostics.every(entry => !entry.evidence.verifiedRepair), validated.stdout);
});

test('a fixed standard canvas uses a tighter schedule to keep the automatic legend visible', async () => {
  const diagram = independentRequests();
  Object.assign(diagram.meta, { viewBox: [920, 480], quality_profile: 'standard' });
  diagram.messages = [316, 324, 332].map((y, i) => ({ from: 'a', to: 'b', y, label: `Message ${i}` }));
  diagram.messages.push({ from: 'c', to: 'd', y: 340, label: 'Fetch' });

  const candidate = await applySchedule(diagram);
  const repaired = await render(candidate, true);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
  assert.match(repaired.html, /<svg viewBox="0 0 920 480"/);
  assert.ok(repaired.html.includes('<g data-legend=""'), 'the repaired timeline still displays its legend');
});

test('a verified schedule keeps unaffected fractional activation boundaries exact', async () => {
  const diagram = independentRequests();
  for (const to of [161.8, 160.8]) {
    diagram.activations = [{ participant: 'a', from: 160.2, to }, { participant: 'b', from: 280.2, to: 280.8 }];
    const validated = await validateSchedule(diagram);
    const candidate = await applySchedule(diagram, validated);
    const { diagnostics } = JSON.parse(validated.stdout);
    const { changes } = diagnostics.find(entry => entry.evidence.verifiedRepair).evidence.verifiedRepair;
    assert.deepEqual(changes.map(edit => edit.path), ['/messages/1/y', '/messages/2/y']);
    assert.deepEqual(candidate.activations, diagram.activations);
    const repaired = await validateSchedule(candidate);
    assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
  }
});

test('a fixed canvas keeps trailing activation and segment ends that already clear the repaired rows', async () => {
  const diagram = independentRequests();
  Object.assign(diagram.meta, { viewBox: [920, 480], legend: { mode: 'hidden' } });
  diagram.messages = Array.from({ length: 6 }, (_, i) => ({ from: 'a', to: 'b', y: 185 + i * 8, label: `Message ${i}` }));
  diagram.activations = [{ participant: 'a', from: 170, to: 398 }];

  for (const segments of [[], [{ from: 150, to: 398, label: 'Requests' }]]) {
    diagram.segments = segments;
    const candidate = await applySchedule(diagram);
    assert.equal(candidate.activations[0].to, 398);
    assert.deepEqual(candidate.segments, segments);
    for (const { y } of candidate.messages) {
      assert.ok(y >= candidate.activations[0].from && y <= candidate.activations[0].to);
    }
    const repaired = await render(candidate, true);
    assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
    assert.match(repaired.html, /<svg viewBox="0 0 920 480"/);
  }
});

test('a verified schedule shifts staggered trailing activations together if they fit', async () => {
  const diagram = independentRequests();
  Object.assign(diagram.meta, { viewBox: [920, 480], legend: { mode: 'hidden' } });
  diagram.messages = Array.from({ length: 6 }, (_, i) => ({ from: 'a', to: 'b', y: 180 + i * 8, label: `Message ${i}` }));
  diagram.activations = [{ participant: 'a', from: 230, to: 280 }, { participant: 'b', from: 250, to: 290 }];

  const candidate = await applySchedule(diagram);
  const lastY = candidate.messages.at(-1).y;
  assert.equal(lastY, 320);
  const [first, second] = candidate.activations;
  assert.equal(first.participant, 'a');
  assert.equal(second.participant, 'b');
  assert.ok(first.from > lastY, 'both trailing activations stay strictly after the final message');
  assert.equal(first.to - first.from, 50, 'first activation preserves its 50px duration');
  assert.equal(second.to - second.from, 40, 'second activation preserves its 40px duration');
  assert.equal(second.from - first.from, 20, 'trailing activations preserve their 20px stagger');
  assert.ok(second.to <= 415, 'shifted activations stay within the fixed timeline');
  const repaired = await validateSchedule(candidate);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);

  // The repaired messages still fit, but the shifted tail would end below y=415.
  for (const message of diagram.messages) message.y += 40;
  for (const activation of diagram.activations) {
    activation.from += 40;
    activation.to += 40;
  }
  const tight = await validateSchedule(diagram);
  assert.equal(tight.status, 1, tight.stdout + tight.stderr);
  const { diagnostics } = JSON.parse(tight.stdout);
  assert.ok(diagnostics.some(entry => entry.code === 'sequence/message-spacing'));
  assert.ok(diagnostics.every(entry => !entry.evidence.verifiedRepair), tight.stdout);
});

test('a fixed canvas repairs trailing note clearance only while the segment still fits the lifeline', async () => {
  const diagram = independentRequests();
  Object.assign(diagram.meta, { viewBox: [920, 480], legend: { mode: 'hidden' } });
  diagram.messages = Array.from({ length: 6 }, (_, i) => ({ from: 'a', to: 'b', y: 250 + i * 8, label: `Message ${i}` }));
  diagram.messages.at(-1).note = 'Keep this annotation';
  diagram.segments = [{ from: 150, to: 398, label: 'Requests' }];
  const candidate = await applySchedule(diagram);
  const noteBottom = candidate.messages.at(-1).y + 22;
  assert.ok(noteBottom > diagram.segments[0].to);
  assert.ok(noteBottom <= candidate.segments[0].to && candidate.segments[0].to <= 415);

  for (const message of diagram.messages) message.y += 5;
  const validation = await validateSchedule(diagram);
  assert.equal(validation.status, 1, validation.stdout + validation.stderr);
  const { diagnostics } = JSON.parse(validation.stdout);
  assert.ok(diagnostics.some(entry => entry.code === 'sequence/message-spacing'));
  assert.ok(diagnostics.every(entry => !entry.evidence.verifiedRepair), validation.stdout);
});

test('clearing a note moves both independent messages on the blocked row', async () => {
  const diagram = independentRequests();
  const [request, reply, fetch] = diagram.messages;
  request.note = 'Keep this annotation';
  diagram.messages = [request, { ...fetch, y: 232 }, { ...reply, y: 232 }];
  const validated = await validateSchedule(diagram);
  assert.equal(validated.status, 1, validated.stdout + validated.stderr);
  const diagnostic = JSON.parse(validated.stdout).diagnostics.find(entry => entry.code === 'sequence/note-overlap');
  assert.ok(diagnostic, validated.stdout);
  assert.ok(!diagnostic.supportedFixes.includes('set /messages/2/y to 244'));
  const candidate = await applySchedule(diagram, validated);
  assert.equal(candidate.messages[0].y, 200);
  assert.equal(candidate.messages[1].y, candidate.messages[2].y);
  assert.ok(candidate.messages[2].y >= diagnostic.evidence.requiredY);
  const repaired = await validateSchedule(candidate);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
});

test('distinct message rows preserve an 8px gap or the gap available in a tight fixed canvas', async () => {
  const diagram = independentRequests();
  const roomy = await applySchedule(diagram);
  const [, reply, fetch] = roomy.messages;
  assert.ok(fetch.y - reply.y >= 8);
  const valid = await validateSchedule(roomy);
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);

  Object.assign(diagram.meta, { viewBox: [920, 480], legend: { mode: 'hidden' } });
  for (const message of diagram.messages) message.y += 168;
  const tight = await applySchedule(diagram);
  const [, tightReply, tightFetch] = tight.messages;
  assert.equal(tightFetch.y - tightReply.y, 1);
  const fixed = await validateSchedule(tight);
  assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr);
});

test('a tight fixed canvas keeps a quarter-pixel gap between independent rows', async () => {
  const diagram = independentRequests();
  Object.assign(diagram.meta, { viewBox: [920, 480], legend: { mode: 'hidden' } });
  diagram.participants.push({ id: 'e', type: 'backend', label: 'E' }, { id: 'f', type: 'backend', label: 'F' });
  const [request, reply, fetch] = diagram.messages;
  diagram.messages = [
    { ...request, y: 367.5 },
    { ...reply, y: 379.5 },
    { ...fetch, y: 387.5 },
    { from: 'e', to: 'f', y: 387.75, label: 'Notify' },
  ];
  const candidate = await applySchedule(diagram);
  assert.equal(candidate.messages[3].y - candidate.messages[2].y, 0.25);
  const repaired = await validateSchedule(candidate);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
  assert.deepEqual(JSON.parse(repaired.stdout).composition.issues, []);
});

test('the payment reply repair extends an activation that originally included the reply', async () => {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  diagram.messages[7].y = 400;
  diagram.messages[8].y = 440;
  diagram.activations = [{ participant: 'svc', from: 310, to: 357 }];
  const initial = await validateSchedule(diagram);
  const diagnostic = JSON.parse(initial.stdout).diagnostics.find(entry => entry.code === 'sequence/note-overlap');
  assert.ok(!diagnostic.supportedFixes.includes('set /messages/6/y to 364'));
  const candidate = await applySchedule(diagram, initial);
  const active = spec => spec.messages.map(({ y }) => spec.activations[0].from <= y && y <= spec.activations[0].to);
  assert.ok(candidate.messages[6].y > diagram.activations[0].to);
  assert.deepEqual(active(candidate), active(diagram));
  const repaired = await validateSchedule(candidate);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
});

test('a single-message edit that would jump past a subsequent activation uses a joint schedule', async () => {
  const diagram = independentRequests();
  diagram.messages = [
    { from: 'a', to: 'b', y: 200, label: 'Request', note: 'Explain the complete retry and backoff policy in detail before starting the next request' },
    { from: 'b', to: 'a', y: 232, label: 'Reply' },
  ];
  diagram.activations = [{ participant: 'a', from: 235, to: 241 }];
  const initial = await validateSchedule(diagram);
  const diagnostic = JSON.parse(initial.stdout).diagnostics.find(entry => entry.code === 'sequence/note-overlap');
  assert.ok(!diagnostic.supportedFixes.some(fix => /^set \/messages\/1\/y to \d+$/.test(fix)),
    'moving only the reply past [235, 241] would reverse event order');
  const candidate = await applySchedule(diagram, initial);
  assert.ok(candidate.messages[1].y < candidate.activations[0].from, 'reply remains before the subsequent activation');
  assert.equal(candidate.activations[0].to - candidate.activations[0].from, 6, 'activation preserves its duration');
  const repaired = await validateSchedule(candidate);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
});

test('a schedule keeps a moved note in its phase and outside the next phase', async () => {
  const diagram = independentRequests();
  diagram.messages[1].note = 'Keep this annotation';
  diagram.messages[2].y = 280;
  diagram.segments = [{ from: 140, to: 240, label: 'Phase' }, { from: 240, to: 350, label: 'Next phase' }];
  const candidate = await applySchedule(diagram);
  assert.equal(candidate.segments[0].to, candidate.segments[1].from, 'abutting phases still share their edge');
  assert.ok(candidate.segments[0].to >= candidate.messages[1].y + 22, 'the edge clears the complete note');
  const repaired = await validateSchedule(candidate);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
  assert.equal(JSON.parse(repaired.stdout).composition.sequenceNoteBorders?.length ?? 0, 0);
});

test('a single reply edit that would cross a note border requires a joint schedule', async () => {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  for (const message of diagram.messages.slice(7)) message.y += 40;
  diagram.messages[6].note = 'Reply acknowledged';
  diagram.segments[1].to = 378;
  const candidate = await applySchedule(diagram);
  assert.ok(candidate.messages[6].y < diagram.segments[1].to, 'the arrow alone would remain in its phase');
  assert.ok(candidate.messages[6].y + 22 > diagram.segments[1].to, 'the moved note needs a later phase end');
  assert.ok(candidate.segments[1].to >= candidate.messages[6].y + 22);
  const repaired = await validateSchedule(candidate);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
  assert.equal(JSON.parse(repaired.stdout).composition.sequenceNoteBorders?.length ?? 0, 0);
});

test('a pre-existing note border crossing does not block an unrelated reply edit', async () => {
  const diagram = independentRequests();
  const [request, reply, fetch] = diagram.messages;
  diagram.messages = [
    { ...fetch, y: 200, note: 'Early annotation' },
    { ...request, y: 400, note: 'Later annotation' },
    { ...reply, y: 432 },
  ];
  diagram.segments = [{ from: 140, to: 215, label: 'Early phase' }];
  const validated = await validateSchedule(diagram);
  assert.equal(validated.status, 1, validated.stdout + validated.stderr);
  const diagnostic = JSON.parse(validated.stdout).diagnostics.find(entry => entry.code === 'sequence/note-overlap');
  assert.equal(diagnostic?.subject.path, '/messages/1/note', validated.stdout);
  assert.deepEqual(diagnostic.supportedFixes, ['set /messages/2/y to 444']);

  diagram.messages[2].y = 444;
  const repaired = await validateSchedule(diagram);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
  const { composition } = JSON.parse(repaired.stdout);
  assert.deepEqual(composition.issues, []);
  assert.deepEqual(composition.sequenceNoteBorders.map(({ subject, evidence }) => [subject.path, evidence.segment.path]),
    [['/messages/0/note', '/segments/0/to']]);
});

test('plain validation points to the structured edits when the schedule is long', async () => {
  const diagram = independentRequests();
  const [request, reply] = diagram.messages;
  diagram.messages = Array.from({ length: 10 }, (_, index) => ({
    ...(index % 2 ? reply : request), y: 200 + index * 12,
  }));
  const plain = await validateSchedule(diagram, { json: false });
  assert.equal(plain.status, 1);
  assert.ok(plain.stderr.includes('validate sequence <input> --json'));
  assert.ok(plain.stderr.includes('evidence.verifiedRepair'));
});

function neutralTitleDraft() {
  return {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'Segment title clearance probe', output: 'diagram.html', quality_profile: 'showcase', locale: 'zh-CN' },
    participants: [
      { id: 'a', type: 'external', label: '甲方' },
      { id: 'b', type: 'backend', label: '乙方' },
      { id: 'c', type: 'cloud', label: '丙方' },
      { id: 'd', type: 'backend', label: '丁方' },
    ],
    segments: [{ from: 145, to: 205, label: '准备阶段确认目标以后开始前' }],
    messages: [{ from: 'a', to: 'b', y: 170, label: '请求开始以后等待返回值' }],
  };
}

const rectOverlaps = (a, b, gap = 2) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap
  && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;

function maskRects(html) {
  return [...html.matchAll(/<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)" rx="[\d.]+" class="c-mask"\/>/g)]
    .map((match) => ({ x: +match[1], y: +match[2], width: +match[3], height: +match[4] }));
}

test('automatic message masks clear active endpoints and intermediate bars within the existing canvas', () => {
  const diagram = {
    meta: { title: 'Batch', quality_profile: 'showcase' },
    participants: Array.from('abcdefghi', id => ({ id, label: id, type: 'backend' })),
    activations: [{ participant: 'f', from: 190, to: 310 }],
    messages: [
      { from: 'e', to: 'f', y: 190, label: '提交批次 writeBatch' },
      { from: 'f', to: 'e', y: 230, label: '返回成功或失败结果', variant: 'return' },
      { from: 'e', to: 'g', y: 270, label: 'notify' },
      { from: 'f', to: 'g', y: 310, label: '发送请求给订阅者' },
    ],
  };
  const svg = renderSequence(diagram);
  const centered = renderSequence({ ...diagram, activations: [] });
  assert.equal(svg.match(/viewBox="[^"]+"/)[0], centered.match(/viewBox="[^"]+"/)[0]);
  const masks = maskRects(svg);
  const bar = masks.find(rect => rect.width === 10);
  for (const { y } of diagram.messages) {
    const mask = masks.find(rect => rect.y === y - 20);
    assert.ok(mask.x + mask.width < bar.x || mask.x > bar.x + bar.width, `bar interrupted at ${y}`);
  }
});

test('a message between two active columns can borrow width only on an automatic canvas', () => {
  const diagram = {
    meta: { title: 'Updates', quality_profile: 'showcase' },
    participants: Array.from('abcde', id => ({ id, label: id, type: 'backend' })),
    activations: ['b', 'c'].map(participant => ({ participant, from: 180, to: 240 })),
    messages: [{ from: 'b', to: 'c', y: 210, label: '记录提交成功并更新任务状态' }],
  };
  const masks = maskRects(renderSequence(diagram));
  const [left, right] = masks.filter(rect => rect.width === 10);
  const mask = masks.find(rect => rect.y === 190);
  assert.ok(mask.x > left.x + left.width && mask.x + mask.width < right.x);
  for (const meta of [{ viewBox: [920, 520] }, { column_fit: 'fixed' }]) {
    const fixed = { ...diagram, meta: { ...diagram.meta, ...meta } };
    const centered = renderSequence({ ...fixed, activations: [] });
    assert.deepEqual(maskRects(renderSequence(fixed)).filter(rect => rect.width !== 10), maskRects(centered));
  }
});

test('clearing an activation cannot make simultaneous messages collide', () => {
  const svg = renderSequence({
    meta: { title: 'Parallel batches', quality_profile: 'showcase' },
    participants: Array.from('abcdefghi', id => ({ id, label: id, type: 'backend' })),
    activations: [{ participant: 'd', from: 152, to: 206 }],
    messages: [
      { from: 'a', to: 'b', y: 185, label: 'a'.repeat(26) },
      { from: 'c', to: 'd', y: 185, label: 'b'.repeat(24) },
    ],
  });
  const [first, second] = maskRects(svg).filter(rect => rect.y === 165);
  assert.ok(!rectOverlaps(first, second));
});

function assertClearTitle(result, diagram) {
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const [title] = labels(result.html);
  for (const rect of maskRects(result.html)) {
    if (JSON.stringify(rect) === JSON.stringify({ x: title.x, y: title.y, width: title.width, height: title.height })) continue;
    assert.ok(!rectOverlaps(title, rect), `title must clear mask ${JSON.stringify(rect)}`);
  }
  assert.ok(title.y <= diagram.segments[0].from && title.y + title.height >= diagram.segments[0].from,
    'the title remains on its own top border');
  assert.match(result.html, /font-size="9" font-weight="600">准备阶段确认目标以后开始前<\/text>/);
  assert.match(result.html, /font-size="(?:9|11)" text-anchor="middle">请求开始以后等待返回值<\/text>/);
  const frame = result.html.match(/data-composition-frame-id="0" x="48" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/);
  assert.deepEqual(frame.slice(1).map(Number), [145, 60]);
  const arrow = result.html.match(/data-composition-edge-from="a"[^>]*d="M [\d.]+ ([\d.]+) L [\d.]+ \1"/);
  assert.ok(arrow, 'the authored request arrow stays at y170');
  assert.equal(+arrow[1], 170);
}

test('first title clears participants and the request mask without editing authored geometry', async () => {
  const diagram = neutralTitleDraft();
  assertClearTitle(await render(diagram), diagram);
});

for (const column_fit of ['fixed', 'spread']) {
  for (const quality_profile of ['standard', 'showcase']) {
    test(`blocked first title finds a clear strip with ${column_fit} columns and ${quality_profile} acceptance`, async () => {
      const diagram = neutralTitleDraft();
      Object.assign(diagram.meta, { column_fit, quality_profile, viewBox: [920, 760] });
      const result = await render(diagram);
      assertClearTitle(result, diagram);
    });
  }
}

test('horizontal fallback clears activation bars without changing their geometry', async () => {
  const diagram = neutralTitleDraft();
  diagram.activations = [{ participant: 'b', from: 145, to: 200 }];
  const result = await render(diagram);
  assertClearTitle(result, diagram);
  const activation = maskRects(result.html).find((rect) => rect.width === 10 && rect.y === 145);
  assert.ok(activation);
  assert.equal(activation.height, 55, 'activation keeps its authored time bounds and width');
});

test('an exhausted horizontal strip preserves compatible legacy placement', async () => {
  const diagram = neutralTitleDraft();
  diagram.segments[0].label = '阶段'.repeat(35);
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const [title] = labels(result.html);
  assert.equal(title.x, 56, 'no out-of-frame slot is forced');
  assert.equal(title.y, 123, 'exhaustion does not introduce a new acceptance failure');
  assert.ok(title.x + title.width <= 872);
  assert.ok(maskRects(result.html).some((rect) => rect.y === 72 && rectOverlaps(title, rect)),
    'the retained overlap remains unresolved rather than being called repaired');

  Object.assign(diagram.meta, { column_fit: 'fixed', quality_profile: 'standard', viewBox: [920, 760] });
  diagram.segments[0].change = 'modified';
  const marked = await render(diagram);
  assert.equal(marked.status, 0, marked.stdout + marked.stderr);
  const [, badge] = markedSegmentRects(marked.html);
  assert.ok(badge.x > 700, 'the detached change badge clears the fixed participant headers');
});

function badgeClearanceDraft() {
  const diagram = neutralTitleDraft();
  Object.assign(diagram.meta, { column_fit: 'fixed', viewBox: [920, 760], legend: { mode: 'hidden' } });
  diagram.segments = [{ from: 200, to: 350, label: 'A'.repeat(22) }];
  diagram.messages = [{ from: 'b', to: 'c', y: 205, label: 'Send' }];
  return diagram;
}

function markedSegmentRects(html, index = 0) {
  const markup = html.match(new RegExp(`data-segment-id="${index}"[^>]*>[\\s\\S]*?</g>`))?.[0] ?? '';
  return maskRects(markup);
}

test('an adjacent change badge clears the message label without enlarging its title mask', async () => {
  const diagram = badgeClearanceDraft();
  const unmarked = await render(diagram);
  assert.equal(unmarked.status, 0, unmarked.stderr);
  const [title] = labels(unmarked.html);
  const messageLabel = maskRects(unmarked.html).find(rect => rect.y === 185 && rect.height === 14);
  assert.ok(messageLabel);
  assert.ok(!rectOverlaps(title, messageLabel));
  const nominalBadge = { x: title.x + title.width + 4, y: title.y + 2.5, width: 18, height: 13 };
  assert.ok(rectOverlaps(nominalBadge, messageLabel));

  diagram.segments[0].change = 'modified';
  const marked = await render(diagram);
  assert.equal(marked.status, 0, marked.stderr);
  const [placedTitle, placedBadge] = markedSegmentRects(marked.html);
  assert.equal(placedTitle.width, title.width);
  assert.ok(Math.abs(placedBadge.x - placedTitle.x - placedTitle.width - 4) < 0.05);
  assert.ok(!rectOverlaps(placedTitle, messageLabel) && !rectOverlaps(placedBadge, messageLabel));
});

test('a detached change badge is checked against a neighboring segment title', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = badgeClearanceDraft();
  diagram.messages[0].y = 400;
  diagram.segments[0] = { from: 210, to: 330, label: 'A'.repeat(150), change: 'modified' };
  const single = await render(diagram);
  assert.equal(single.status, 0, single.stderr);
  const [title, badge] = markedSegmentRects(single.html);
  assert.ok(badge.y < diagram.segments[0].from && badge.y + badge.height > diagram.segments[0].from,
    'the detached pill is centered on the frame border');
  assert.ok(badge.x + badge.width <= 920 - 48);

  diagram.segments.push({ from: 229, to: 350, label: 'B'.repeat(149) });
  const collided = await render(diagram);
  assert.equal(collided.status, 1);
  assert.match(collided.stderr, /Segment "A+" change badge and segment "B+" label overlap/);
  const issue = failedDiagnostic(await validate(diagram), 'sequence/segment-title-overlap');
  assert.equal(issue.subject.path, '/segments/0/change');
  assert.equal(issue.evidence.part, 'change badge');
  assert.equal(issue.evidence.segmentPath, '/segments/0');
  assert.equal(issue.evidence.other.part, 'label');
  assert.equal(issue.evidence.other.path, '/segments/1/label');
  assert.equal(issue.evidence.other.segmentPath, '/segments/1');
  assert.ok(issue.evidence.bounds.width > 0 && issue.evidence.other.bounds.width > 0);
  assert.ok(issue.supportedFixes.length > 0);

  diagram.segments[0].change = 'unchanged';
  const unmarked = await render(diagram);
  assert.equal(unmarked.status, 0, unmarked.stderr);
  const [, nextTitle] = labels(unmarked.html);
  assert.ok(!rectOverlaps(title, nextTitle, 0));
  assert.ok(rectOverlaps(badge, nextTitle, 0));
});

test('segment-start repair checks neighboring segment titles before suggesting a new start', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = badgeClearanceDraft();
  diagram.messages = [{ from: 'a', to: 'b', y: 160, label: 'Send' }];
  diagram.segments = [
    { from: 100, to: 300, label: 'AAA', change: 'modified' },
    { from: 185, to: 325, label: 'B' },
  ];
  const issue = failedDiagnostic(await validate(diagram), 'sequence/segment-label-overlap');
  assert.ok(!issue.supportedFixes.includes('set /segments/0/from to 113'), JSON.stringify(issue));
  for (const fix of issue.supportedFixes) {
    const match = /^set \/segments\/0\/from to (\d+)$/.exec(fix);
    if (!match) continue;
    const candidate = structuredClone(diagram);
    candidate.segments[0].from = Number(match[1]);
    assert.equal((await validate(candidate)).ok, true, `${fix} must pass validation`);
  }
});
