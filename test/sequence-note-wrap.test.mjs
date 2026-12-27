import { runFast } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { minimumNodeTextWidth } from '../archify/renderers/shared/text-fit.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';

// Sequence message notes wrap inside one gap between neighbouring lifelines and
// keep every character (#676).
const LONG_NOTE = 'this note explains the whole retry and backoff policy in a lot of detail so it is very long';
const URL_NOTE = 'see https://api.example.com/v2/users/profile/settings/notifications/email-preferences';

function sequence({ messages, participants = ['client', 'api', 'db'], quality = 'showcase', activations } = {}) {
  return {
    schema_version: 1,
    diagram_type: 'sequence',
    meta: { title: 'Note wrap', output: 'note.html', quality_profile: quality, column_fit: 'spread' },
    participants: participants.map((id) => ({ id, type: 'backend', label: id.toUpperCase() })),
    messages,
    ...(activations ? { activations } : {}),
  };
}

async function run(t, command, spec) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-sequence-note-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'candidate.json');
  const output = path.join(dir, 'note.html');
  fs.writeFileSync(input, JSON.stringify(spec));
  const args = command === 'render'
    ? ['render', 'sequence', input, output]
    : ['validate', 'sequence', input, '--json'];
  const result = await runFast(args, { maxBuffer: 16 * 1024 * 1024 });
  return { result, html: command === 'render' && result.status === 0 ? fs.readFileSync(output, 'utf8') : '' };
}

async function render(t, spec) {
  const { result, html } = await run(t, 'render', spec);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return html;
}

function lifelines(html) {
  return [...html.matchAll(/<path d="M ([\d.]+) 142 L \1 [\d.]+" class="a-default" stroke-width="0.8" stroke-dasharray="3,7"\/>/g)]
    .map((match) => Number(match[1]));
}

function notes(html) {
  return [...html.matchAll(/<text data-detail="context" x="([\d.]+)" y="([\d.]+)" class="[^"]*" font-size="([\d.]+)">([\s\S]*?)<\/text>/g)]
    .map((match) => {
      const tspans = [...match[4].matchAll(/<tspan x="([\d.]+)" dy="([\d.]+)">([^<]*)<\/tspan>/g)];
      return {
        x: Number(match[1]),
        y: Number(match[2]),
        fontSize: Number(match[3]),
        raw: match[4],
        lines: tspans.length ? tspans.map((line) => line[3]) : [match[4]],
        tspanX: tspans.map((line) => Number(line[1])),
        dy: tspans.map((line) => Number(line[2])),
      };
    });
}

function decode(text) {
  return text.replaceAll('&amp;', '&');
}

test('the reported long note wraps inside its own lane and keeps every word', async (t) => {
  const html = await render(t, sequence({
    messages: [
      { id: 'request', from: 'client', to: 'api', y: 200, label: 'request', note: LONG_NOTE },
      { id: 'reply', from: 'api', to: 'client', y: 380, label: 'reply', variant: 'return' },
    ],
    activations: [{ participant: 'api', from: 190, to: 390 }],
  }));
  const [client, api] = lifelines(html);
  const [note] = notes(html);
  assert.ok(note.lines.length > 1, 'the long note wraps');
  assert.equal(note.lines.join(' '), LONG_NOTE, 'no word is dropped or shortened');
  assert.equal(note.x, client + 19, 'the first line keeps its original position');
  assert.deepEqual(note.dy, note.lines.map((_, index) => (index ? 11 : 0)));
  for (const line of note.lines) {
    assert.ok(note.x + minimumNodeTextWidth(line, note.fontSize) <= api - 11, `"${line}" stays clear of the API activation bar`);
  }
});

test('long unbroken text breaks after URL punctuation and keeps every character', async (t) => {
  const html = await render(t, sequence({
    participants: ['client', 'api', 'db', 'cache', 'queue'],
    messages: [{ id: 'link', from: 'client', to: 'api', y: 200, label: 'docs', note: URL_NOTE }],
  }));
  const [client, api] = lifelines(html);
  const [note] = notes(html);
  assert.ok(note.lines.length > 2, 'the address spans several lines');
  assert.equal(note.lines[0], 'see');
  assert.equal(note.lines.slice(1).join(''), URL_NOTE.slice('see '.length), 'every character of the address is kept');
  for (const line of note.lines.slice(1, -1)) {
    assert.match(line, /[/.\-?&=#_]$/, `"${line}" breaks after punctuation`);
  }
  for (const line of note.lines) {
    assert.ok(client + 19 + minimumNodeTextWidth(line, note.fontSize) <= api - 11, `"${line}" fits its lane`);
  }
});

test('text without any punctuation breaks at a character boundary', async (t) => {
  const token = 'x'.repeat(160);
  const html = await render(t, sequence({ messages: [{ from: 'client', to: 'api', y: 200, label: 'token', note: token }] }));
  const [note] = notes(html);
  assert.ok(note.lines.length > 1);
  assert.equal(note.lines.join(''), token);
});

test('a short note keeps its original single-line markup', async (t) => {
  const html = await render(t, sequence({ messages: [{ from: 'api', to: 'client', y: 200, label: 'reply', note: 'cached for 5 minutes' }] }));
  const [client] = lifelines(html);
  const [note] = notes(html);
  assert.equal(note.x, client + 19);
  assert.equal(note.y, 218);
  assert.equal(note.raw, 'cached for 5 minutes');
  assert.doesNotMatch(html, /<tspan/);
});

test('mixed Chinese notes use partial lines before requiring a later reply', async (t) => {
  const text = 'inner.run 成功或抛错都会 close；外层 init 失败发生在 try 之前。';
  const spec = sequence({
    participants: ['client', 'api', 'db', 'cache', 'queue', 'worker', 'store'],
    messages: [
      { id: 'request', from: 'client', to: 'api', y: 200, label: 'request', note: text },
      { id: 'reply', from: 'api', to: 'client', y: 266, label: 'reply', variant: 'return' },
    ],
    activations: [{ participant: 'api', from: 190, to: 280 }],
  });
  const html = await render(t, spec);
  const [, api] = lifelines(html);
  const [note] = notes(html);
  assert.equal(note.lines.length, 3, 'the existing gap fits the full note in three lines');
  assert.equal(note.lines.join('').replaceAll(' ', ''), text.replaceAll(' ', ''));
  assert.equal(note.y, 218, 'the authored message stays in place');
  for (const line of note.lines) {
    assert.ok(note.x + minimumNodeTextWidth(line, note.fontSize) <= api - 11, `"${line}" clears the activation bar`);
  }
  assert.equal((await run(t, 'validate', spec)).result.status, 0, 'no extra reply spacing is required');
});

test('Chinese wrapping preserves signed scores and graphemes without growing notes', async (t) => {
  const texts = [
    '评分：会话 ID 匹配 +4、匹配 file-edit seq +4、非空事件 +1；取最高且大于 0 的结果。',
    '快照按 commit hash 精确优先，再前缀匹配；未命中保留空摘录，不生成推测对话。',
    '首先说明 aaaaaaaaaaae\u0301成功或抛错都会 close；外层 init 失败发生在 try 之前。',
  ];
  const html = await render(t, sequence({
    participants: ['client', 'api', 'db', 'cache', 'queue', 'worker', 'store'],
    messages: texts.map((note, index) => ({ from: 'client', to: 'api', y: 200 + index * 200, label: 'lookup', note })),
  }));
  const wrapped = notes(html);
  assert.equal(wrapped[0].lines.join(' ').match(/\+4/g)?.length, 2, 'a sign stays with its score');
  assert.match(wrapped[0].lines.join(' '), /file-edit/);
  assert.ok(wrapped[2].lines.some((line) => line.includes('e\u0301')), 'a combining accent stays with its base letter');
  for (const [index, note] of wrapped.entries()) {
    assert.ok(note.lines.length <= [5, 4, 5][index], 'word segmentation never increases note height');
    assert.equal(note.lines.join('').replaceAll(' ', ''), texts[index].replaceAll(' ', ''));
  }
});

test('a note on a message that skips participants stays in the left-most gap, in either direction', async (t) => {
  for (const [from, to] of [['client', 'db'], ['db', 'client']]) {
    const html = await render(t, sequence({ messages: [{ from, to, y: 200, label: 'lookup', note: LONG_NOTE }] }));
    const [client, api] = lifelines(html);
    const [note] = notes(html);
    assert.equal(note.x, client + 19, `${from} → ${to} starts where notes always started`);
    for (const line of note.lines) {
      assert.ok(note.x + minimumNodeTextWidth(line, note.fontSize) <= api - 11, `${from} → ${to}: "${line}" stays clear of the skipped API lifeline`);
    }
  }
});

test('a short note on a reverse message that skips a participant keeps its original position', async (t) => {
  const html = await render(t, sequence({ messages: [{ from: 'db', to: 'client', y: 200, label: 'result', note: 'from replica' }] }));
  const [client] = lifelines(html);
  const [note] = notes(html);
  assert.equal(note.x, client + 19);
  assert.equal(note.y, 218);
  assert.equal(note.raw, 'from replica');
});

test('equal spread gaps that differ only by floating-point rounding keep the left-most gap', async (t) => {
  // Six and seven spread columns produce middle gaps such as 141.80000000000007.
  for (const count of [6, 7]) {
    const ids = Array.from({ length: count }, (_, index) => `p${index}`);
    for (const [from, to] of [[ids.at(-1), ids[0]], [ids[0], ids.at(-1)]]) {
      const html = await render(t, sequence({ participants: ids, messages: [{ from, to, y: 200, label: 'reply', note: 'ok' }] }));
      const [first] = lifelines(html);
      const [note] = notes(html);
      assert.ok(Math.abs(note.x - (first + 19)) < 1e-9, `${count} participants, ${from} → ${to}: note at ${note.x}, expected ${first + 19}`);
    }
  }
});

// Fixed columns keep the first note beside the segment label column at x=56.
test('a segment label steps up clear of a wrapped note', async (t) => {
  const spec = sequence({
    messages: [{ from: 'client', to: 'api', y: 200, label: 'request', note: 'retries with backoff when the cache misses' }],
  });
  spec.meta.column_fit = 'fixed';
  spec.segments = [{ label: 'Fallback', from: 260, to: 360 }];
  const { result } = await run(t, 'validate', spec);
  assert.equal(result.status, 0, result.stdout);
  const html = await render(t, spec);
  const [note] = notes(html);
  const labelY = Number(html.match(/<rect x="56" y="(-?[\d.]+)" width="[\d.]+" height="18"/)[1]);
  const noteTop = note.y - 7;
  assert.ok(labelY + 18 + 2 <= noteTop || labelY >= note.y + (note.lines.length - 1) * 11 + 4,
    `segment label at y=${labelY} clears the note from ${noteTop}`);
});

// Read one structured diagnostic from `validate --json` and apply its single
// supported fix ("set /json/pointer to value") to a copy of the input.
async function failure(t, spec, code) {
  const { result } = await run(t, 'validate', spec);
  assert.notEqual(result.status, 0, 'validate must fail');
  const diagnostic = JSON.parse(result.stdout).diagnostics.find((entry) => entry.code === code);
  assert.ok(diagnostic, `expected ${code} in ${result.stdout}`);
  assert.equal(diagnostic.severity, 'error');
  return diagnostic;
}

function applyFix(spec, fix) {
  const [, pointer, value] = fix.match(/^set (\/\S+) to (.+)$/);
  const copy = structuredClone(spec);
  const keys = pointer.slice(1).split('/');
  const parent = keys.slice(0, -1).reduce((node, key) => {
    node[key] ??= {};
    return node[key];
  }, copy);
  parent[keys.at(-1)] = JSON.parse(value);
  return copy;
}

test('a segment label left covering a message label reports it with a verified fix', async (t) => {
  // The reviewer's case: the wrapped note pushes the label up onto "request".
  const spec = sequence({ messages: [{ from: 'client', to: 'api', y: 200, label: 'request', note: LONG_NOTE }] });
  spec.meta.column_fit = 'fixed';
  spec.segments = [{ label: 'Fallback', from: 280, to: 360 }];
  const diagnostic = await failure(t, spec, 'sequence/segment-label-overlap');
  assert.deepEqual(diagnostic.subject, { diagramType: 'sequence', segment: 'Fallback', path: '/segments/0/from' });
  assert.equal(diagnostic.evidence.attempts, 4);
  assert.equal(diagnostic.evidence.covered.kind, 'message label');
  assert.equal(diagnostic.evidence.covered.path, '/messages/0/label');
  assert.equal(diagnostic.evidence.covered.message, 'request');
  assert.equal(diagnostic.supportedFixes.length, 1);
  assert.match(diagnostic.supportedFixes[0], /^set \/segments\/0\/from to \d+$/);
  const repaired = (await run(t, 'validate', applyFix(spec, diagnostic.supportedFixes[0]))).result;
  assert.equal(repaired.status, 0, repaired.stdout);
});

test('a segment label with no clear position names the note it would cover', async (t) => {
  const spec = sequence({
    messages: [
      { from: 'client', to: 'api', y: 160, label: 'open' },
      { from: 'client', to: 'api', y: 200, label: 'request', note: LONG_NOTE.repeat(3) },
    ],
  });
  spec.meta.column_fit = 'fixed';
  spec.segments = [{ label: 'Fallback', from: 360, to: 400 }];
  const diagnostic = await failure(t, spec, 'sequence/segment-label-overlap');
  assert.equal(diagnostic.evidence.covered.kind, 'note');
  assert.equal(diagnostic.evidence.covered.path, '/messages/1/note');
  for (const fix of diagnostic.supportedFixes) {
    assert.equal((await run(t, 'validate', applyFix(spec, fix))).result.status, 0, `${fix} must hold`);
  }
});

test('a wrapped note below an authored canvas reports the height it needs', async (t) => {
  const spec = (height) => ({
    ...sequence({ messages: [{ id: 'late', from: 'client', to: 'api', y: 660, label: 'late', note: LONG_NOTE.repeat(3) }] }),
    meta: { title: 'Fixed canvas', output: 'note.html', quality_profile: 'showcase', column_fit: 'spread', viewBox: [920, height], legend: { mode: 'hidden' } },
  });
  const diagnostic = await failure(t, spec(760), 'sequence/note-canvas-limit');
  assert.equal(diagnostic.subject.path, '/messages/0/note');
  assert.equal(diagnostic.subject.message, 'late');
  assert.equal(diagnostic.evidence.viewBoxHeight, 760);
  assert.equal(diagnostic.evidence.canvasLimitY, 760 - 65 + 20);
  assert.ok(diagnostic.evidence.note.y + diagnostic.evidence.note.height > diagnostic.evidence.canvasLimitY);
  const required = diagnostic.evidence.requiredViewBoxHeight;
  assert.deepEqual(diagnostic.supportedFixes, [`set /meta/viewBox/1 to ${required}`]);
  const repaired = (await run(t, 'validate', applyFix(spec(760), diagnostic.supportedFixes[0]))).result;
  assert.equal(repaired.status, 0, repaired.stdout);
  const standard = spec(760);
  standard.meta.quality_profile = 'standard';
  assert.equal((await run(t, 'validate', standard)).result.status, 0, 'standard keeps accepting the authored canvas');
});

test('a short final note line can clear the reply without moving either message', async t => {
  const text = 'Confirm the snapshot before writing a new version. Retry only once.';
  const spec = sequence({
    messages: [
      { from: 'client', to: 'api', y: 200, label: 'Request', note: text },
      { from: 'api', to: 'client', y: 258, label: 'done', variant: 'return' },
    ],
    activations: [{ participant: 'client', from: 190, to: 320 }],
  });
  const html = await render(t, spec);
  const [client, api] = lifelines(html);
  const [note] = notes(html);
  assert.equal(note.lines.join(' '), text);
  assert.ok(note.dy.slice(1).every(dy => dy >= 11));
  assert.ok(note.x >= client + 11);
  assert.ok(note.lines.every(line => note.x + minimumNodeTextWidth(line, note.fontSize) <= api - 11));
  assert.match(html, /data-composition-points="[^"]*,200;[^"]*,200"/);
  assert.match(html, /data-composition-points="[^"]*,258;[^"]*,258"/);

  spec.messages[1].label = 'confirm the new document version';
  const blocked = await failure(t, spec, 'sequence/note-overlap');
  assert.equal(blocked.evidence.blocker.path, '/messages/1/y');
});

test('a wrapped note that reaches the next message names the message and the y it needs', async (t) => {
  const crowded = (replyY) => sequence({
    participants: ['client', 'api', 'db', 'cache', 'queue'],
    messages: [
      { id: 'request', from: 'client', to: 'api', y: 200, label: 'request', note: LONG_NOTE },
      { id: 'reply', from: 'api', to: 'client', y: replyY, label: 'reply', variant: 'return' },
    ],
  });
  const diagnostic = await failure(t, crowded(230), 'sequence/note-overlap');
  assert.match(diagnostic.message, /Note on message "request" wraps to \d+ lines/);
  assert.deepEqual(diagnostic.subject, { diagramType: 'sequence', message: 'request', path: '/messages/0/note', from: 'client', to: 'api' });
  assert.equal(diagnostic.evidence.blocker.path, '/messages/1/y');
  assert.equal(diagnostic.evidence.blocker.message, 'reply');
  assert.equal(diagnostic.evidence.blocker.y, 230);
  assert.ok(diagnostic.evidence.lines > 1);
  const requiredY = diagnostic.evidence.requiredY;
  assert.ok(requiredY > 230);
  assert.deepEqual(diagnostic.supportedFixes, [`set /messages/1/y to ${requiredY}`]);

  const repaired = (await run(t, 'validate', applyFix(crowded(230), diagnostic.supportedFixes[0]))).result;
  assert.equal(repaired.status, 0, repaired.stdout);
  // An automatic canvas grows after the move. An authored canvas of the same
  // original height cannot promise that one-field repair. Place this case later
  // in the timeline so its automatic height is also schema-valid when authored.
  const constrainedSpec = crowded(230);
  for (const message of constrainedSpec.messages) message.y += 140;
  const automatic = await failure(t, constrainedSpec, 'sequence/note-overlap');
  const compactHeight = Number((await render(t, { ...constrainedSpec, meta: { ...constrainedSpec.meta, quality_profile: 'standard' } }))
    .match(/<svg viewBox="0 0 920 (\d+)"/)[1]);
  constrainedSpec.meta.viewBox = [920, compactHeight];
  const constrained = await failure(t, constrainedSpec, 'sequence/note-overlap');
  assert.ok(automatic.evidence.requiredY > compactHeight - 65 - 18, 'repair needs more timeline room than the authored canvas');
  assert.equal(automatic.supportedFixes.length, 1, 'automatic height grows for the move');
  assert.deepEqual(constrained.supportedFixes, [], 'authored height remains binding');
  const html = await render(t, crowded(requiredY));
  assert.equal(decode(notes(html)[0].lines.join(' ')), LONG_NOTE);
});

test('standard keeps accepting a crowded note', async (t) => {
  const spec = sequence({
    quality: 'standard',
    messages: [
      { from: 'client', to: 'api', y: 200, label: 'request', note: LONG_NOTE },
      { from: 'api', to: 'client', y: 230, label: 'reply', variant: 'return' },
    ],
  });
  assert.equal((await run(t, 'validate', spec)).result.status, 0);
  spec.segments = [{ from: 150, to: 232, label: 'Request' }];
  // Render the crowded reply first: a later opaque note would cover it.
  spec.messages.reverse();
  const html = await render(t, spec);
  assert.equal(decode(notes(html)[0].lines.join(' ')), LONG_NOTE);
  const [left, right] = lifelines(html);
  const masks = [...html.matchAll(/<rect[^>]*x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"[^>]*class="c-mask"/g)];
  assert.ok(masks.length > 0);
  for (const [, x, y, width, height] of masks) {
    const crossesReply = +x < right && +x + +width > left && +y < 230 && +y + +height > 230;
    assert.equal(crossesReply, false, 'opaque backgrounds must not hide the authored reply');
  }
});

test('an automatic canvas grows to hold a wrapped note on the last message', async (t) => {
  const html = await render(t, sequence({
    participants: ['client', 'api', 'db', 'cache', 'queue'],
    messages: [{ from: 'client', to: 'api', y: 700, label: 'late', note: LONG_NOTE.repeat(2) }],
  }));
  const height = Number(html.match(/<svg viewBox="0 0 920 (\d+)"/)[1]);
  const [note] = notes(html);
  const lastBaseline = note.y + (note.lines.length - 1) * 11;
  const legendTitle = Number(html.match(/<text x="[\d.]+" y="([\d.]+)"[^>]*>Legend<\/text>/)[1]);
  assert.ok(lastBaseline + 2 < legendTitle - 12, `last note line ${lastBaseline} stays above the legend title ${legendTitle}`);
  assert.ok(height > 760);
});

test('a widened automatic canvas wraps a late note using its final lane geometry', async (t) => {
  const ids = Array.from({ length: 8 }, (_, index) => `p${index}`);
  const token = 'x'.repeat(160);
  const spec = sequence({
    participants: ids,
    messages: [{ from: 'p1', to: 'p2', y: 700, label: 'late', note: token }],
  });
  // This dev-supported label widens the automatic canvas beyond 920px.
  spec.participants[4].label = 'Team operations';
  const html = await render(t, spec);
  const [, widthText, heightText] = html.match(/<svg viewBox="0 0 (\d+) (\d+)"/);
  const width = Number(widthText);
  const height = Number(heightText);
  assert.ok(width > 920 && width <= 1085, `automatic width ${width} stays within the readable bound`);
  const lanes = lifelines(html);
  const [note] = notes(html);
  assert.equal(note.x, lanes[1] + 19, 'note starts in the final sender lane');
  assert.ok(note.lines.length > 1);
  assert.equal(note.lines.join(''), token);
  for (const line of note.lines) {
    assert.ok(note.x + minimumNodeTextWidth(line, note.fontSize) <= lanes[2] - 11, `${line} clears the final next lifeline`);
  }
  const lastBaseline = note.y + (note.lines.length - 1) * 11;
  const legendTitle = Number(html.match(/<text x="[\d.]+" y="([\d.]+)"[^>]*>Legend<\/text>/)[1]);
  assert.ok(lastBaseline + 2 < legendTitle - 12, 'automatic height includes the wrapped note');
  const authored = await render(t, { ...spec, meta: { ...spec.meta, viewBox: [width, height] } });
  assert.deepEqual(lifelines(authored), lanes, 'authored and computed canvas widths give the same lanes');
  assert.deepEqual(notes(authored), notes(html), 'note wrapping uses the final width before automatic height');
});

// A phase can contain the arrow while its wrapped explanation spills into the
// next phase. Advise without rewriting the author's timeline or rejecting v1.
test('a wrapped note crossing its phase reports a usable boundary repair', async t => {
  const spec = sequence({ messages: [{ id: 'reply', from: 'api', to: 'client', y: 200, label: 'reply', note: LONG_NOTE }] });
  spec.segments = [{ from: 150, to: 232, label: 'Response' }];
  const { result } = await run(t, 'validate', spec);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const warning = (JSON.parse(result.stdout).composition?.sequenceNoteBorders || []).find(d => d.code === 'sequence/note-segment-border');
  assert.equal(warning?.reviewSuggested, true);
  assert.equal(JSON.parse(result.stdout).composition.summary.warnings, 0, 'review evidence must not become a showcase finalization failure');
  assert.equal(warning.subject.path, '/messages/0/note');
  assert.equal(warning.evidence.segment.path, '/segments/0/to');
  assert.ok(warning.evidence.note.y + warning.evidence.note.height > spec.segments[0].to);
  assert.equal(warning.supportedFixes.length, 1);
  const fix = warning.supportedFixes[0].match(/^set \/segments\/0\/to to (\d+)$/);
  assert.ok(fix, warning.supportedFixes[0]);
  const original = await render(t, spec);
  assert.match(original, /data-composition-frame-kind="segment"[^>]* y="150"[^>]* height="82"/);
  assert.equal(notes(original)[0].y, 218, 'the note keeps its authored message baseline');
  spec.segments[0].to = Number(fix[1]);
  const repaired = (await run(t, 'validate', spec)).result;
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
  assert.ok(!(JSON.parse(repaired.stdout).composition?.sequenceNoteBorders || []).some(d => d.code === 'sequence/note-segment-border'));
  assert.equal(notes(await render(t, spec))[0].lines.join(' '), LONG_NOTE, 'repair keeps the complete note');
});

test('fixed phase repair advice leaves space for a wrapped legend', async t => {
  const spec = sequence({ messages: [{ id: 'reply', from: 'api', to: 'client', y: 260, label: 'reply', note: LONG_NOTE }] });
  spec.meta.viewBox = [960, 480];
  spec.meta.legend = { mode: 'all', entries: Object.fromEntries(
    ['default', 'emphasis', 'security', 'dashed', 'return'].map(kind => [kind, {
      label: 'Detailed explanation of this variant and its role in the request',
    }]),
  ) };
  spec.segments = [{ from: 220, to: 288, label: 'Response' }];
  const phaseIssue = async candidate => {
    const { result } = await run(t, 'validate', candidate);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const issue = JSON.parse(result.stdout).composition?.sequenceNoteBorders.find(d => d.code === 'sequence/note-segment-border');
    assert.ok(issue);
    return issue;
  };

  const html = await render(t, spec);
  const legend = html.slice(html.indexOf('<g data-legend=""'));
  const [, titleY, firstEntryY] = legend.match(/<text x="[\d.]+" y="([\d.]+)"[^>]*>Legend<\/text>[\s\S]*?<text x="[\d.]+" y="([\d.]+)"/);
  assert.ok(Number(firstEntryY) + 22 < 480 - 54, 'the legend uses multiple rows');
  const clear = await phaseIssue(spec);
  assert.equal(clear.evidence.requiredTo + 22, Number(titleY));
  assert.deepEqual(clear.supportedFixes, [`set /segments/0/to to ${clear.evidence.requiredTo}`]);
  const noMarker = checkRenderOutputHtml(html.replace('<!-- Legend -->', ''));
  assert.deepEqual(noMarker.composition.sequenceNoteBorders[0].supportedFixes, []);

  const retry = structuredClone(spec);
  retry.segments[0].to = clear.evidence.requiredTo;
  const repaired = (await run(t, 'validate', retry)).result;
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
  assert.deepEqual(JSON.parse(repaired.stdout).composition?.sequenceNoteBorders ?? [], []);
  assert.match(await render(t, retry), /data-legend=""/);

  spec.messages[0].y += 1;
  const crowded = await phaseIssue(spec);
  assert.ok(crowded.evidence.requiredTo + 22 > Number(titleY));
  assert.ok(crowded.evidence.requiredTo <= 480 - 45);
  assert.deepEqual(crowded.supportedFixes, []);
  assert.match(crowded.message, /Review the note and neighbouring phase boundaries together/);
  const unsafe = structuredClone(spec);
  unsafe.segments[0].to = crowded.evidence.requiredTo;
  const rejected = (await run(t, 'validate', unsafe)).result;
  assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
  assert.ok(JSON.parse(rejected.stdout).diagnostics.some(({ code }) => code === 'legend/vertical-overflow'));

  delete spec.meta.viewBox;
  const automatic = await phaseIssue(spec);
  assert.deepEqual(automatic.supportedFixes, [`set /segments/0/to to ${automatic.evidence.requiredTo}`]);
});

test('phase repair advice does not absorb the next phase, outside arrow, or fixed canvas', async t => {
  for (const blocker of ['phase', 'message', 'canvas']) {
    const spec = sequence({ quality: 'standard', messages: [{ id: 'reply', from: 'api', to: 'client', y: 200, label: 'reply', note: LONG_NOTE }] });
    spec.segments = [{ from: 150, to: 232, label: 'Response' }];
    if (blocker === 'phase') spec.segments.push({ from: 240, to: 320, label: 'Next' });
    if (blocker === 'message') spec.messages.push({ id: 'next', from: 'api', to: 'db', y: 240, label: 'next' });
    if (blocker === 'canvas') {
      spec.meta.viewBox = [640, 480];
      spec.messages[0].y = 395;
      spec.segments[0] = { from: 350, to: 425, label: 'Response' };
    }
    const { result } = await run(t, 'validate', spec);
    assert.equal(result.status, 0, blocker + ': ' + result.stdout + result.stderr);
    const warning = (JSON.parse(result.stdout).composition?.sequenceNoteBorders || []).find(d => d.code === 'sequence/note-segment-border');
    assert.equal(warning?.reviewSuggested, true, blocker);
    assert.deepEqual(warning.supportedFixes, [], blocker);
  }
});

test('notes that fit their phase, or messages outside it, do not request a phase review', async t => {
  const spec = sequence({ messages: [{ id: 'reply', from: 'api', to: 'client', y: 200, label: 'reply', note: LONG_NOTE }] });
  for (const segment of [{ from: 150, to: 360, label: 'Response' }, { from: 350, to: 410, label: 'Later' }]) {
    spec.segments = [segment];
    const { result } = await run(t, 'validate', spec);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.ok(!(JSON.parse(result.stdout).composition?.sequenceNoteBorders || []).some(d => d.code === 'sequence/note-segment-border'));
  }
});

test('notes read at 8.5px unless any note would wrap to more lines than at 7px', async (t) => {
  const roomy = notes(await render(t, sequence({ messages: [
    { from: 'client', to: 'api', y: 200, label: 'request', note: 'retry with backoff, then mark the order as pending review for the on-call team' },
    { from: 'api', to: 'client', y: 380, label: 'reply', note: 'cached for 5 minutes' },
  ] })));
  assert.deepEqual(roomy.map((note) => note.fontSize), [8.5, 8.5], 'every note keeps its line count, so all read larger');
  assert.ok(roomy[0].lines.length > 1);
  assert.deepEqual(roomy[0].dy, roomy[0].lines.map((_, index) => (index ? 11 : 0)), 'the line advance keeps its original footprint');

  const text = 'inner.run 成功或抛错都会 close；外层 init 失败发生在 try 之前。';
  const tight = notes(await render(t, sequence({
    participants: ['client', 'api', 'db', 'cache', 'queue', 'worker', 'store'],
    messages: [
      { from: 'client', to: 'api', y: 200, label: 'request', note: text },
      { from: 'api', to: 'client', y: 300, label: 'reply', note: 'cached for 5 minutes' },
    ],
  })));
  assert.equal(tight[0].lines.length, 3, 'the tight note keeps its 7px wrap');
  assert.deepEqual(tight.map((note) => note.fontSize), [7, 7], 'one size per diagram: the short note falls back too');
});

test('a single-line note falls back when the larger text reaches a later message label', async (t) => {
  const spec = sequence({ messages: [
    { from: 'client', to: 'api', y: 200, label: 'request', note: 'a'.repeat(15) },
    { from: 'api', to: 'db', y: 233, label: 'b'.repeat(20) },
  ] });
  spec.meta.column_fit = 'fixed';
  const [note] = notes(await render(t, spec));
  assert.equal(note.lines.length, 1);
  assert.equal(note.fontSize, 7);

  spec.messages[1].y = 250;
  const [clearNote] = notes(await render(t, spec));
  assert.equal(clearNote.lines.length, 1);
  assert.equal(clearNote.fontSize, 8.5);
});
