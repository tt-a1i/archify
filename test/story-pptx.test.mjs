import { siteArtifact } from './helpers/site-artifacts.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync, inflateRawSync } from 'node:zlib';
import { SaxesParser } from 'saxes';
import { normalizeChoreographySpec } from '../archify/story/choreography-plan.mjs';
import { prepareStageSvg } from '../archify/story/component-stage.mjs';
import { compileBrief } from '../archify/story/story-plan.mjs';
import { buildStoryPptx } from '../archify/story/story-pptx.mjs';
import { BAKE_PRESETS, BAKE_THEMES, loadViewerStyles, resolveThemeVariables } from '../archify/story/svg-bake.mjs';
import { readStoryView } from '../archify/story/tool.mjs';
import { run, runFast } from './helpers/cli.mjs';
import { fixture as repositoryFixture } from './helpers/repository-evidence-fixture.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const sha256 = data => createHash('sha256').update(data).digest('hex');
const scratch = () => createScratchDirectory(path.join(os.tmpdir(), 'archify-story-pptx-'));
const native = fileURLToPath(new URL('../examples/web-app-rendered.html', import.meta.url));
const brief = {
  version: 2, title: 'Jobs & "events" <2026>', intro: 'Establish the whole system.', outro: 'Return to the full picture.',
  scenes: [{
    title: 'Dispatch <jobs> & "events"',
    points: [
      { anchor: 'api', via: 'enqueue-job', title: 'Enqueue', text: 'Preserve the full explanation. '.repeat(12).trim(),
        caption: 'Accept <one> job & return "queued".', meaning: 'The send is asynchronous.' },
      { anchor: 'worker', via: 'queue-to-worker', title: 'Run', text: 'The worker consumes a job.', caption: 'Finish in the background.' },
    ],
  }],
};

// Read the central directory, cross-check its local records and verify the CRC
// independently via the gzip trailer, including on Node versions before zlib.crc32.
function unzip(bytes) {
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  let offset = bytes.readUInt32LE(end + 16);
  const files = new Map();
  for (let i = 0; i < bytes.readUInt16LE(end + 10); i++) {
    assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
    const local = bytes.readUInt32LE(offset + 42);
    assert.equal(bytes.readUInt32LE(local), 0x04034b50);
    const length = bytes.readUInt16LE(offset + 28);
    const name = bytes.toString('utf8', offset + 46, offset + 46 + length);
    assert.equal(bytes.toString('utf8', local + 30, local + 30 + bytes.readUInt16LE(local + 26)), name);
    assert.equal(bytes.readUInt16LE(offset + 10), 8);
    assert.equal(bytes.readUInt32LE(offset + 12), 0x00210000, 'fixed ZIP date and time');
    assert.equal(bytes.readUInt32LE(local + 10), 0x00210000);
    const start = local + 30 + length + bytes.readUInt16LE(local + 28);
    const data = inflateRawSync(bytes.subarray(start, start + bytes.readUInt32LE(offset + 20)));
    assert.equal(data.length, bytes.readUInt32LE(offset + 24), name);
    const gzip = gzipSync(data);
    const crc = gzip.readUInt32LE(gzip.length - 8);
    assert.equal(bytes.readUInt32LE(offset + 16), crc, name);
    assert.equal(bytes.readUInt32LE(local + 14), crc, name);
    assert.ok(!files.has(name), name);
    files.set(name, data.toString('utf8'));
    offset += 46 + length + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  assert.equal(offset, end);
  return files;
}

function parse(source) {
  const document = { children: [] };
  const stack = [document];
  const parser = new SaxesParser({ xmlns: true });
  parser.on('opentag', element => {
    const attrs = Object.fromEntries(Object.values(element.attributes).map(a => [a.name, a.value]));
    const node = { name: element.name, attrs, children: [], text: '' };
    stack.at(-1).children.push(node);
    stack.push(node);
  });
  parser.on('text', text => { stack.at(-1).text += text; });
  parser.on('closetag', () => stack.pop());
  parser.write(source).close();
  return document.children[0];
}

const all = (node, name) => [
  ...(!name || node.name === name ? [node] : []),
  ...node.children.flatMap(child => all(child, name)),
];
const texts = node => all(node, 'a:t').map(t => t.text);
const shapeFor = (slide, text) => all(slide, 'p:sp').find(shape => texts(shape).includes(text));
const stroke = shape => all(shape, 'a:ln')[0];
const color = shape => all(shape, 'a:srgbClr')[0].attrs.val;
const LINE_END_TYPES = new Set(['none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow']);
const LINE_END_SIZES = new Set(['sm', 'med', 'lg']);

function assertGroupTransform(root, label) {
  const grpSpPr = all(root, 'p:grpSpPr');
  assert.ok(grpSpPr.length > 0, `${label} must include p:grpSpPr`);
  for (const group of grpSpPr) {
    const xfrm = group.children.find(child => child.name === 'a:xfrm');
    assert.ok(xfrm, `${label} p:grpSpPr must include a:xfrm`);
    assert.deepEqual(xfrm.children.map(child => child.name), ['a:off', 'a:ext', 'a:chOff', 'a:chExt'], `${label} a:xfrm child order`);
  }
}

function assertMasterClrMapping(root, label) {
  const names = root.children.map(child => child.name);
  const cSldIndex = names.indexOf('p:cSld');
  const ovrIndex = names.indexOf('p:clrMapOvr');
  assert.ok(cSldIndex >= 0 && ovrIndex === cSldIndex + 1, `${label} must place p:clrMapOvr right after p:cSld`);
  assert.ok(root.children[ovrIndex].children.some(child => child.name === 'a:masterClrMapping'), `${label} must use a:masterClrMapping`);
  const transitionIndex = names.indexOf('p:transition');
  if (transitionIndex >= 0) assert.ok(ovrIndex < transitionIndex, `${label} must place p:clrMapOvr before p:transition`);
}

function checkDeck(bytes, count, { feedbackLinks = true } = {}) {
  const files = unzip(bytes);
  const parts = new Map([...files].map(([name, source]) => [name, parse(source)]));
  const types = parts.get('[Content_Types].xml');
  const overrides = new Map(all(types, 'Override').map(({ attrs }) => [attrs.PartName.slice(1), attrs.ContentType]));
  const mime = 'application/vnd.openxmlformats-officedocument.presentationml.';
  assert.equal(overrides.get('ppt/presentation.xml'), mime + 'presentation.main+xml');
  assert.ok(all(types, 'Default').some(t => t.attrs.Extension === 'rels' && t.attrs.ContentType.endsWith('.relationships+xml')));
  const links = new Map();
  for (const [file, root] of parts) {
    if (!file.endsWith('.rels')) {
      if (file !== '[Content_Types].xml') assert.ok(overrides.has(file), file);
      continue;
    }
    const base = path.posix.dirname(path.posix.dirname(file));
    const owner = file === '_rels/.rels' ? '' : path.posix.join(base, path.posix.basename(file, '.rels'));
    if (owner) assert.ok(parts.has(owner), owner);
    const targets = new Map();
    for (const { attrs } of all(root, 'Relationship')) {
      const target = path.posix.join(base, attrs.Target);
      assert.notEqual(attrs.TargetMode, 'External');
      assert.ok(parts.has(target), `${file} references missing ${target}`);
      assert.ok(!targets.has(attrs.Id), 'relationship IDs must be unique');
      targets.set(attrs.Id, target);
    }
    links.set(owner, targets);
  }
  if (feedbackLinks) {
    assert.deepEqual([...links.get('').values()], ['ppt/presentation.xml', 'docProps/core.xml']);
    assert.equal(overrides.get('docProps/core.xml'), 'application/vnd.openxmlformats-package.core-properties+xml');
    const coreProps = parts.get('docProps/core.xml');
    assert.equal(coreProps.name, 'cp:coreProperties');
    assert.equal(all(coreProps, 'dc:creator')[0].text, 'Archify (https://archify.si)');
    assert.equal(all(coreProps, 'dc:description')[0].text, 'Generated by Archify (https://archify.si) · https://github.com/tt-a1i/archify');
  } else {
    assert.deepEqual([...links.get('').values()], ['ppt/presentation.xml']);
    assert.ok(!parts.has('docProps/core.xml'));
    assert.ok(!overrides.has('docProps/core.xml'));
  }
  const reachable = new Set();
  const follow = file => {
    if (reachable.has(file)) return;
    reachable.add(file);
    for (const target of links.get(file)?.values() || []) follow(target);
  };
  follow('');
  for (const file of overrides.keys()) assert.ok(reachable.has(file), `unreachable part ${file}`);
  for (const [file, root] of parts) {
    for (const node of all(root)) {
      if (node.attrs['r:id']) assert.ok(links.get(file)?.has(node.attrs['r:id']), `missing r:id in ${file}`);
    }
  }
  const presentation = parts.get('ppt/presentation.xml');
  const { cx, cy, type: slideSizeType } = all(presentation, 'p:sldSz')[0].attrs;
  assert.equal(cx * 9, cy * 16);
  assert.notEqual(slideSizeType, 'screen16x9', '13.333x7.5 widescreen slide size must not declare screen16x9');
  const presChildren = presentation.children.map(child => child.name);
  assert.ok(presChildren.indexOf('p:defaultTextStyle') > presChildren.indexOf('p:notesSz'), 'presentation.xml must include p:defaultTextStyle after p:notesSz');
  assert.equal(overrides.get('ppt/tableStyles.xml'), mime + 'tableStyles+xml');
  assert.equal(parts.get('ppt/tableStyles.xml')?.name, 'a:tblStyleLst');
  assert.ok([...links.get('ppt/presentation.xml').values()].includes('ppt/tableStyles.xml'), 'presentation must link tableStyles.xml');
  const ids = all(presentation, 'p:sldId');
  assert.equal(ids.length, count);
  assert.equal(new Set(ids.map(node => node.attrs.id)).size, count);
  const slideMaster = parts.get('ppt/slideMasters/slideMaster1.xml');
  const slideLayout = parts.get('ppt/slideLayouts/slideLayout1.xml');
  const notesMaster = parts.get('ppt/notesMasters/notesMaster1.xml');
  assert.equal(slideMaster.name, 'p:sldMaster');
  assert.equal(slideLayout.name, 'p:sldLayout');
  assert.equal(notesMaster.name, 'p:notesMaster');
  assert.deepEqual([...links.get('ppt/slideMasters/slideMaster1.xml').values()].filter(t => t.startsWith('ppt/theme/')), ['ppt/theme/theme1.xml']);
  assert.deepEqual([...links.get('ppt/notesMasters/notesMaster1.xml').values()].filter(t => t.startsWith('ppt/theme/')), ['ppt/theme/theme2.xml']);
  for (const themePath of ['ppt/theme/theme1.xml', 'ppt/theme/theme2.xml']) {
    const themePart = parts.get(themePath);
    assert.equal(themePart?.name, 'a:theme', themePath);
    assert.deepEqual(themePart.children.map(child => child.name), ['a:themeElements', 'a:objectDefaults', 'a:extraClrSchemeLst'], themePath);
  }
  const masterChildren = slideMaster.children.map(child => child.name);
  const txStylesIndex = masterChildren.indexOf('p:txStyles');
  assert.ok(txStylesIndex > masterChildren.indexOf('p:sldLayoutIdLst'), 'slideMaster1.xml must include p:txStyles after p:sldLayoutIdLst');
  assert.deepEqual(slideMaster.children[txStylesIndex].children.map(child => child.name), ['p:titleStyle', 'p:bodyStyle', 'p:otherStyle']);
  assertGroupTransform(slideMaster, 'slideMaster1.xml');
  assertMasterClrMapping(slideLayout, 'slideLayout1.xml');
  assertGroupTransform(slideLayout, 'slideLayout1.xml');
  assertGroupTransform(notesMaster, 'notesMaster1.xml');
  return ids.map(({ attrs }, i) => {
    const slidePath = `ppt/slides/slide${i + 1}.xml`;
    const notesPath = `ppt/notesSlides/notesSlide${i + 1}.xml`;
    assert.equal(links.get('ppt/presentation.xml').get(attrs['r:id']), slidePath);
    assert.equal(overrides.get(slidePath), mime + 'slide+xml');
    assert.equal(overrides.get(notesPath), mime + 'notesSlide+xml');
    assert.ok([...links.get(slidePath).values()].includes(notesPath));
    assert.ok([...links.get(notesPath).values()].includes(slidePath));
    const slide = parts.get(slidePath), notes = parts.get(notesPath);
    assert.equal(slide.name, 'p:sld');
    assert.equal(notes.name, 'p:notes');
    assertMasterClrMapping(slide, slidePath);
    assertGroupTransform(slide, slidePath);
    assertMasterClrMapping(notes, notesPath);
    assertGroupTransform(notes, notesPath);
    for (const tailEnd of all(slide, 'a:tailEnd')) {
      assert.ok(LINE_END_TYPES.has(tailEnd.attrs.type), `${slidePath} invalid a:tailEnd type "${tailEnd.attrs.type}"`);
      if (tailEnd.attrs.w !== undefined) assert.ok(LINE_END_SIZES.has(tailEnd.attrs.w), `${slidePath} invalid a:tailEnd w "${tailEnd.attrs.w}"`);
      if (tailEnd.attrs.len !== undefined) assert.ok(LINE_END_SIZES.has(tailEnd.attrs.len), `${slidePath} invalid a:tailEnd len "${tailEnd.attrs.len}"`);
    }
    const body = all(notes, 'p:sp').find(sp => all(sp, 'p:ph').some(ph => ph.attrs.type === 'body'));
    assert.ok(body, 'notes belong to the speaker notes placeholder');
    assert.equal(all(slide, 'p:pic').length, 0);
    const shapeIds = all(slide, 'p:cNvPr').map(n => n.attrs.id);
    assert.equal(shapeIds.length, new Set(shapeIds).size);
    const objects = all(slide, 'p:sp').map(sp => all(sp, 'p:cNvPr')[0].attrs.id);
    for (const link of [...all(slide, 'a:stCxn'), ...all(slide, 'a:endCxn')]) {
      assert.ok(objects.includes(link.attrs.id), 'connectors attach to an existing shape');
    }
    assert.ok(shapeFor(slide, `${i + 1} / ${count}`));
    for (const transform of all(slide, 'a:xfrm')) {
      const pos = all(transform, 'a:off')[0].attrs, size = all(transform, 'a:ext')[0].attrs;
      assert.ok(+pos.x >= 0 && +pos.y >= 0 && +size.cx >= 0 && +size.cy >= 0);
      assert.ok(+pos.x + +size.cx <= +cx && +pos.y + +size.cy <= +cy, 'slide objects fit the canvas');
    }
    return { slide, notes: texts(body), xml: files.get(slidePath) };
  });
}

test('each Story shot becomes a deterministic editable slide with full notes in every Viewer palette', () => {
  const { canonical, type, facts } = readStoryView(native);
  const main = prepareStageSvg({ view: { id: 'main', type }, rawSvg: canonical });
  const plan = compileBrief(brief, facts);
  plan.shots[1].annotations[0].excerpt = {
    path: 'jobs.ts', lines: [
      { number: 6, text: '// 佇列 🚀\u0007' },
      { number: 7, text: 'emit("<job>&");', emphasis: true },
    ],
  };
  const styles = loadViewerStyles();
  for (const preset of BAKE_PRESETS) for (const theme of BAKE_THEMES) {
    const options = { plan, parts: { main }, styles, theme, preset };
    const bytes = buildStoryPptx(options);
    assert.equal(sha256(bytes), sha256(buildStoryPptx(options)));
    const deck = checkDeck(bytes, plan.shots.length);
    const vars = resolveThemeVariables(styles.rules, { theme, preset });
    const expected = key => vars.get('--' + key).slice(1).toUpperCase();
    for (const [i, { slide, notes }] of deck.entries()) {
      assert.equal(color(all(slide, 'p:bg')[0]), expected('bg'), theme + ' ' + preset);
      assert.ok(shapeFor(slide, plan.shots[i].headline));
      assert.ok(shapeFor(slide, plan.shots[i].caption));
      assert.ok(notes.includes(plan.shots[i].caption));
      assert.ok(shapeFor(slide, 'AWS Region: us-west-2'));
      const https = shapeFor(slide, 'HTTPS');
      const points = Number(all(https, 'a:rPr')[0].attrs.sz) / 100;
      const available = Number(all(https, 'a:ext')[0].attrs.cx) / 12700;
      assert.ok(points >= 4 && points * 3.3 < available, 'HTTPS fits the native text box on a single line');
      for (const node of facts.nodes) {
        const card = shapeFor(slide, node.label);
        assert.ok(card, node.label);
        const { lIns, rIns, anchor } = all(card, 'a:bodyPr')[0].attrs;
        assert.ok(+lIns > 0 && lIns === rIns && anchor === 'ctr', node.label);
        assert.ok(all(card, 'a:pPr').every(p => p.attrs.algn === 'l'), node.label);
      }
      const lines = all(slide, 'p:cxnSp');
      assert.equal(lines.length, main.edges.reduce((n, edge) => n + edge.points.length - 1, 0));
      const arrows = all(slide, 'a:tailEnd');
      assert.equal(arrows.length, facts.edges.length, 'only one arrow per routed edge');
      assert.ok(arrows.every(end => end.attrs.type === 'triangle' && end.attrs.w === 'med' && end.attrs.len === 'med'));
      assert.ok(lines.every(line => all(line, 'a:prstGeom')[0]?.attrs.prst === 'line'));
    }
    const { slide, notes, xml } = deck[1];
    assert.ok(xml.includes('&lt;jobs&gt; &amp; &quot;events&quot;'));
    assert.ok(texts(slide).some(text => text.includes('emit("<job>&");')));
    assert.ok(notes.some(text => text.includes('佇列 🚀')), 'keep Unicode while stripping invalid XML controls');
    for (const point of brief.scenes[0].points) {
      assert.ok(notes.includes(point.text));
      assert.ok(notes.includes(point.caption));
    }
    const api = stroke(shapeFor(slide, 'API Server')), auth = stroke(shapeFor(slide, 'Auth Provider'));
    assert.equal(color(api), expected('backend-stroke'));
    assert.ok(+api.attrs.w > +auth.attrs.w, 'active nodes have stronger outlines');
    assert.notEqual(color(auth), color(stroke(shapeFor(deck[0].slide, 'Auth Provider'))));
    const connectors = all(slide, 'p:cxnSp').map(stroke);
    const strongest = Math.max(...connectors.map(line => +line.attrs.w));
    const active = connectors.filter(line => +line.attrs.w === strongest);
    assert.equal(active.filter(line => all(line, 'a:tailEnd').length).length, 2, 'both narrated edges stand out');
    assert.ok(active.every(line => color(line) === expected('arrow-emphasis')));
    const enqueue = all(slide, 'p:cxnSp').find(line => all(line, 'p:cNvPr')[0].attrs.name === 'Edge enqueue-job');
    const idOf = text => all(shapeFor(slide, text), 'p:cNvPr')[0].attrs.id;
    assert.deepEqual(all(enqueue, 'a:stCxn')[0].attrs, { id: idOf('API Server'), idx: '2' });
    assert.deepEqual(all(enqueue, 'a:endCxn')[0].attrs, { id: idOf('SQS'), idx: '0' });
  }
});

test('story pptx accepts a native HTML and brief, a compiled Story payload, and draft source maps', async () => {
  const cwd = scratch();
  const input = path.join(cwd, 'brief.json');
  fs.writeFileSync(input, JSON.stringify(brief));
  const result = run(['story', 'pptx', native, input, 'nested/story.pptx', '--theme', 'dark', '--preset', 'playbook', '--json'], { cwd });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const receipt = JSON.parse(result.stdout);
  const bytes = fs.readFileSync(receipt.output);
  assert.deepEqual(receipt, {
    ok: true, command: 'story', action: 'pptx', slides: 3, bytes: bytes.length, sha256: sha256(bytes),
    theme: 'dark', preset: 'playbook', output: path.resolve(fs.realpathSync(cwd), 'nested/story.pptx'),
  });
  const deck = checkDeck(bytes, 3);
  assert.ok(deck[1].notes.includes(brief.scenes[0].points[1].text));
  for (const flags of [['--preset', 'unknown'], ['--theme', 'both']]) {
    const invalid = await runFast(['story', 'pptx', native, input, receipt.output, ...flags, '--json'], { cwd });
    assert.equal(invalid.status, 1);
    assert.equal(JSON.parse(invalid.stdout).ok, false);
    assert.deepEqual(fs.readFileSync(receipt.output), bytes);
  }
  const { facts } = readStoryView(native);
  const plan = compileBrief(brief, facts);
  fs.writeFileSync(path.join(cwd, 'story.json'), JSON.stringify({ plan, facts }));
  fs.writeFileSync(path.join(cwd, 'brief.source.json'), JSON.stringify(facts));
  for (const file of ['story.json', 'brief.json']) {
    const exported = await runFast(['story', 'pptx', file, 'from-json.pptx'], { cwd });
    assert.equal(exported.status, 0, exported.stdout + exported.stderr);
    const slides = checkDeck(fs.readFileSync(exported.stdout.trim()), plan.shots.length);
    assert.ok(shapeFor(slides[1].slide, 'PostgreSQL'));
    assert.ok(slides[1].notes.includes(brief.scenes[0].points[0].text));
    // The source map has no positions. A direct line from Users to CloudFront
    // would run through the Auth Provider and obscure the HTTPS label.
    const box = text => {
      const shape = shapeFor(slides[1].slide, text);
      const { x, y } = all(shape, 'a:off')[0].attrs, { cx, cy } = all(shape, 'a:ext')[0].attrs;
      return { left: +x, top: +y, right: +x + +cx, bottom: +y + +cy };
    };
    const label = box('HTTPS'), card = box('Auth Provider');
    assert.ok(label.bottom <= card.top || label.top >= card.bottom || label.right <= card.left || label.left >= card.right);
  }
});

test('story pptx preserves the feedback opt-out through native HTML and draft source maps', async () => {
  const cwd = scratch();
  const source = new URL('../archify/examples/web-app.architecture.json', import.meta.url);
  const diagram = JSON.parse(fs.readFileSync(source, 'utf8'));
  diagram.meta.feedback_links = false;
  fs.writeFileSync(path.join(cwd, 'web.json'), JSON.stringify(diagram));
  const rendered = await runFast(['render', 'architecture', 'web.json', 'web.html'], { cwd });
  assert.equal(rendered.status, 0, rendered.stderr);
  const draft = await runFast(['story', 'draft', 'web.html', 'brief.json'], { cwd });
  assert.equal(draft.status, 0, draft.stderr);
  fs.writeFileSync(path.join(cwd, 'brief.json'), JSON.stringify(brief));
  for (const args of [['web.html', 'brief.json', 'native.pptx'], ['brief.json', 'draft.pptx']]) {
    const result = await runFast(['story', 'pptx', ...args], { cwd });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    checkDeck(fs.readFileSync(result.stdout.trim()), 3, { feedbackLinks: false });
  }
  const facts = JSON.parse(fs.readFileSync(path.join(cwd, 'brief.source.json'), 'utf8'));
  const plan = compileBrief(brief, facts);
  const fromDraft = sha256(fs.readFileSync(path.join(cwd, 'draft.pptx')));
  assert.equal(sha256(buildStoryPptx({ plan, facts })), fromDraft);
  assert.equal(sha256(buildStoryPptx({ plan, parts: { main: facts } })), fromDraft);
});

test('Story source callouts use the verified revision and stay within the cited range', async () => {
  const cwd = scratch(), repo = repositoryFixture();
  const rendered = await runFast(['render', 'architecture', repo.input, 'web.html', '--repo-root', repo.root], { cwd });
  assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
  fs.writeFileSync(path.join(repo.root, 'src/router.js'), 'uncommitted contents\n');
  const story = structuredClone(brief);
  const point = story.scenes[0].points[0];
  point.code = { node: repo.diagram.components[0].id, fromLine: 2, toLine: 2, emphasis: [2] };
  const save = () => fs.writeFileSync(path.join(cwd, 'story.json'), JSON.stringify(story));
  save();
  const args = ['story', 'pptx', 'web.html', 'story.json', 'story.pptx', '--json'];
  const missing = await runFast(args, { cwd });
  assert.equal(missing.status, 1);
  assert.equal(JSON.parse(missing.stdout).diagnostics[0].code, 'story/source-revision-unavailable');
  args.push('--repo-root', repo.root);
  const result = await runFast(args, { cwd });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const output = JSON.parse(result.stdout).output;
  const bytes = fs.readFileSync(output);
  const { slide, notes } = checkDeck(bytes, 3)[1];
  for (const text of [texts(slide), notes]) {
    assert.ok(text.includes('src/router.js'));
    assert.match(text.join(' '), /return input\.kind;/);
    assert.doesNotMatch(text.join(' '), /uncommitted contents|export function route/);
  }
  point.code.toLine = 4;
  save();
  const invalid = await runFast(args, { cwd });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /source range/);
  assert.deepEqual(fs.readFileSync(output), bytes);
});

test('waterfall span widths, durations, and parent guides survive as editable objects', () => {
  const input = fileURLToPath(new URL('../examples/waterfall-checkout-request-rendered.html', import.meta.url));
  const { canonical, type } = readStoryView(input);
  const main = prepareStageSvg({ view: { id: 'main', type }, rawSvg: canonical });
  const plan = { shots: [{ headline: 'Latency', caption: 'Authentication', edges: ['edge:1'] }] };
  const [{ slide }] = checkDeck(buildStoryPptx({ plan, parts: { main } }), 1);
  assert.ok(shapeFor(slide, 'Authenticate caller') && shapeFor(slide, '100 ms'));
  const width = id => {
    const bar = all(slide, 'p:sp').find(el => all(el, 'p:cNvPr')[0].attrs.name === 'Node ' + id);
    return +all(bar, 'a:ext')[0].attrs.cx;
  };
  assert.ok(Math.abs(width('request') / width('auth') - 12) < 0.01);
  assert.ok(all(slide, 'p:cxnSp').length > 0);
});

test('slide topology follows entrances, connections and removals across shots', () => {
  const { canonical, type } = readStoryView(native);
  const main = prepareStageSvg({ view: { id: 'main', type }, rawSvg: canonical });
  const plan = normalizeChoreographySpec({
    title: 'Dispatch', steps: [
      { duration: 3, title: 'Before', body: 'Queue only' },
      { duration: 3, title: 'During', body: 'Process jobs', enter: ['worker'], connect: ['queue~worker', 'api~queue'] },
      { duration: 3, title: 'After', body: 'Stop processing', fade: { nodes: ['worker'], edges: ['queue-to-worker', 'enqueue-job'], to: 0 } },
    ],
  }, { declaredViews: ['main'] });
  const deck = checkDeck(buildStoryPptx({ plan, parts: { main } }), 3);
  for (const [i, { slide }] of deck.entries()) {
    assert.equal(Boolean(shapeFor(slide, 'Worker')), i === 1);
    assert.equal(Boolean(shapeFor(slide, 'enqueue')), i === 1);
    assert.equal(all(slide, 'p:cNvPr').some(el => el.attrs.name === 'Edge queue-to-worker'), i === 1);
  }
});

function exampleSlides(name, family) {
  const file = family ? siteArtifact(`gallery/artifacts/${name}.${family}.html`)
    : fileURLToPath(new URL(`../examples/${name}-rendered.html`, import.meta.url));
  const { canonical, type, facts } = readStoryView(file);
  const main = prepareStageSvg({ view: { id: 'main', type }, rawSvg: canonical });
  const plan = { shots: [{ headline: 'Overview' }] };
  return [main, facts].map(part => checkDeck(buildStoryPptx({ plan, parts: { main: part } }), 1)[0].slide);
}

test('editable cards leave space for workflow captions and keep distinct lifecycle outcomes', () => {
  const [workflow] = exampleSlides('release-delivery', 'workflow');
  const checks = shapeFor(workflow, 'Blocking checks'), build = shapeFor(workflow, 'Build');
  const top = shape => Number(all(shape, 'a:off')[0].attrs.y);
  assert.ok(top(checks) + Number(all(checks, 'a:ext')[0].attrs.cy) <= top(build));

  const [lifecycle] = exampleSlides('agent-run', 'lifecycle');
  const tones = ['Reviewing', 'Failed', 'Completed'].map(label => color(stroke(shapeFor(lifecycle, label))));
  assert.equal(new Set(tones).size, 3);
});

test('editable ER rows and optional payment cardinality survive export', () => {
  for (const slide of exampleSlides('erd-orders')) {
    const customer = texts(shapeFor(slide, 'customer')).join(' ');
    assert.match(customer, /PK +id +bigint/);
    assert.match(customer, /display_name +varchar\(120\)/);
    for (const [end, value] of [['from', '0..*'], ['to', '1']]) {
      const marker = all(slide, 'p:sp').find(sp => all(sp, 'p:cNvPr')[0].attrs.name === 'Cardinality payment_order ' + end);
      assert.deepEqual(texts(marker), [value]);
    }
  }
});

test('class members survive and the reversed realization bus points to the interface', () => {
  const [nativeSlide, draft] = exampleSlides('class-payments');
  for (const slide of [nativeSlide, draft]) {
    const service = texts(shapeFor(slide, 'OrderService')).join(' ');
    assert.match(service, /gateway +PaymentGateway/);
    assert.match(service, /createOrder\(cart: *Cart\) +Order/);
    const triangle = all(slide, 'p:sp').find(sp => all(sp, 'p:cNvPr')[0].attrs.name === 'Relationship card_implements to');
    assert.equal(all(triangle, 'a:prstGeom')[0].attrs.prst, 'triangle');
    assert.equal(color(triangle), color(all(slide, 'p:bg')[0]));
    const segments = all(slide, 'p:cxnSp').filter(sp => all(sp, 'p:cNvPr')[0].attrs.name === 'Edge card_implements');
    assert.ok(segments.length && segments.every(sp => all(sp, 'a:prstDash').length));
    for (const edgeName of ['Edge uses_gateway', 'Edge creates_order']) {
      const depSegments = all(slide, 'p:cxnSp').filter(sp => all(sp, 'p:cNvPr')[0].attrs.name === edgeName);
      const depEnds = depSegments.flatMap(sp => all(sp, 'a:tailEnd'));
      assert.equal(depEnds.length, 1, `${edgeName} should have one open arrow`);
      assert.deepEqual(depEnds[0].attrs, { type: 'arrow', w: 'med', len: 'med' }, `${edgeName} must preserve open arrow`);
    }
    if (slide === draft) continue;
    const target = shapeFor(slide, 'PaymentGateway');
    const y = sp => +all(sp, 'a:off')[0].attrs.y;
    assert.ok(Math.abs(y(triangle) - y(target) - Number(all(target, 'a:ext')[0].attrs.cy)) <= 1);
  }
});

test('incident cards retain event times and the positioned timeline retains intermediate ticks', () => {
  const [nativeSlide, draft] = exampleSlides('timeline-payment-incident');
  for (const [label, time] of [['Deploy v2.4', '10:00'], ['Start rollback', '10:10']]) {
    assert.ok(texts(shapeFor(nativeSlide, label)).includes(time));
    assert.ok(texts(shapeFor(draft, label)).some(t => t.includes(time)));
  }
  assert.equal(texts(nativeSlide).filter(t => t === '10:15').length, 2);
});

test('choreography resolves views, timed focus, relabels, and only cited source lines', async () => {
  const cwd = scratch();
  fs.copyFileSync(native, path.join(cwd, 'web.html'));
  fs.copyFileSync(new URL('../examples/erd-orders-rendered.html', import.meta.url), path.join(cwd, 'orders.html'));
  const code = '  return html("<queue>&");';
  fs.writeFileSync(path.join(cwd, 'send.js'), 'not cited\n' + code + '\nother code\n');
  const spec = {
    schema_version: 1, title: 'Checkout', theme: 'dark', preset: 'sketch',
    views: [
      { id: 'web', type: 'architecture', input: 'web.html' },
      { id: 'seq', type: 'sequence', diagram: {
        schema_version: 1, diagram_type: 'sequence', meta: { title: 'Queue handoff', output: 'queue.html', feedback_links: false },
        participants: [{ id: 'api', label: 'Jobs API', type: 'backend' }, { id: 'queue', label: 'Job Queue', type: 'messagebus' }],
        messages: [
          { from: 'api', to: 'queue', y: 175, label: 'enqueue()' },
          { from: 'api', to: 'queue', y: 245, label: 'retry()', variant: 'dashed' },
        ],
      } },
      { id: 'schema', type: 'erd', input: 'orders.html' },
    ],
    focus: [{ view: 'web', at: 1, nodes: ['api'] }],
    steps: [
      { view: 'web', duration: 5, title: 'API', body: 'Start with the API.' },
      { view: 'seq', duration: 5, title: 'Dispatch <job>', body: 'Push "one" & wait.', trace: { edges: ['edge:1'] },
        detail: { nodes: ['queue'], path: 'send.js', title: 'Source', note: 'Only one line', lines: [2], highlight: [2] } },
      { view: 'schema', duration: 5, title: 'Records', body: 'Inspect the database.', focus: ['customer'] },
      { view: 'web', duration: 5, title: 'Back', body: 'The API has changed.', relabel: [{ node: 'api', label: 'New API' }] },
    ],
  };
  const input = path.join(cwd, 'choreography.json');
  fs.writeFileSync(input, JSON.stringify(spec));
  const args = ['story', 'pptx', 'choreography.json', 'deck.pptx', '--json'];
  const result = await runFast(args, { cwd });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.theme, 'dark');
  assert.equal(receipt.preset, 'sketch');
  const bytes = fs.readFileSync(receipt.output);
  assert.equal(receipt.sha256, sha256(bytes));
  assert.equal(receipt.slides, spec.steps.length);
  const deck = checkDeck(bytes, spec.steps.length, { feedbackLinks: false });
  for (const [i, item] of deck.entries()) {
    assert.ok(shapeFor(item.slide, spec.steps[i].title));
    assert.ok(item.notes.includes(spec.steps[i].body));
    assert.equal(texts(item.slide).some(text => text.includes(code)), i === 1);
    assert.doesNotMatch(item.xml + item.notes.join(' '), /not cited|other code/);
  }
  const [first, second, third, fourth] = deck.map(item => item.slide);
  assert.ok(+stroke(shapeFor(first, 'API Server')).attrs.w > +stroke(shapeFor(first, 'Worker')).attrs.w);
  assert.ok(shapeFor(second, 'Only one line') && deck[1].notes.includes('Only one line'));
  assert.ok(shapeFor(second, 'Job Queue') && shapeFor(second, 'enqueue()') && shapeFor(second, 'retry()'));
  const messages = all(second, 'p:cxnSp').filter(line => all(line, 'a:tailEnd').length);
  assert.equal(messages.length, 2, 'repeated messages between the same participants retain separate paths');
  assert.ok(+all(messages[0], 'a:off')[0].attrs.y < +all(messages[1], 'a:off')[0].attrs.y);
  assert.ok(+stroke(messages[0]).attrs.w < +stroke(messages[1]).attrs.w, 'only the retry is active');
  assert.equal(all(messages[1], 'a:prstDash')[0].attrs.val, 'dash');
  assert.ok(!shapeFor(second, 'PostgreSQL'));
  assert.equal(texts(third).filter(t => t === 'accounts').length, 1, 'an ERD domain owns one labeled frame');
  assert.ok(shapeFor(fourth, 'New API') && !shapeFor(fourth, 'API Server'));
  const repeated = await runFast(args, { cwd });
  assert.equal(repeated.status, 0, repeated.stdout);
  assert.equal(sha256(fs.readFileSync(receipt.output)), receipt.sha256);

  // Failed validation and output aliases must preserve the previous bytes.
  spec.steps[1].detail.lines = [42];
  fs.writeFileSync(input, JSON.stringify(spec));
  const invalid = await runFast(args, { cwd });
  assert.equal(invalid.status, 1);
  assert.equal(JSON.parse(invalid.stdout).diagnostics[0].code, 'story/source-line-out-of-range');
  assert.deepEqual(fs.readFileSync(receipt.output), bytes);
  spec.steps[1].detail = { ...spec.steps[1].detail, path: 'cited.pptx', lines: [1], highlight: [] };
  fs.writeFileSync(input, JSON.stringify(spec));
  const cited = path.join(cwd, 'cited.pptx');
  fs.writeFileSync(cited, code);
  const collision = await runFast(['story', 'pptx', input, cited, '--json'], { cwd });
  assert.equal(collision.status, 1);
  assert.match(JSON.parse(collision.stdout).diagnostics[0].code, /^output\//);
  assert.equal(fs.readFileSync(cited, 'utf8'), code);
  assert.ok(!fs.readdirSync(cwd).some(name => name.startsWith('.archify-story-')));
});

test('PowerPoint export retains a wrapped two-line card subtitle when single-line fit falls below 6pt', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-pptx-wrap-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const archPath = path.join(cwd, 'wide.architecture.json');
  const htmlPath = path.join(cwd, 'wide.html');
  const storyPath = path.join(cwd, 'story.json');
  const pptxPath = path.join(cwd, 'deck.pptx');
  fs.writeFileSync(archPath, JSON.stringify({
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Wide Sync', output: 'wide.html' },
    components: [
      { id: 'api', type: 'backend', label: 'API', sublabel: 'SYNC CHECKPOINT REPLICATION', pos: [50, 50], size: [128, 100] },
      { id: 'replica', type: 'database', label: 'Replica', sublabel: 'standby', pos: [970, 50], size: [128, 100] },
    ],
    connections: [{ id: 'sync', from: 'api', to: 'replica', label: 'WAL' }],
  }));
  assert.equal((await runFast(['render', 'architecture', archPath, htmlPath], { cwd })).status, 0);
  fs.writeFileSync(storyPath, JSON.stringify({
    schema_version: 1,
    views: [{ id: 'arch', type: 'architecture', input: 'wide.html' }],
    steps: [{ view: 'arch', duration: 4, title: 'Overview', body: 'Wide architecture with tall cards.' }],
  }));
  const exported = await runFast(['story', 'pptx', storyPath, pptxPath, '--json'], { cwd });
  assert.equal(exported.status, 0, exported.stdout + exported.stderr);
  const files = unzip(fs.readFileSync(pptxPath));
  const slideXml = files.get('ppt/slides/slide1.xml').toString('utf8');
  assert.match(slideXml, /SYNC CHECKPOINT REPLICATION/, 'wrapped card subtitle must remain in PowerPoint slide XML');
});

test('PowerPoint export keeps centered Sequence participant data-node-card labels centered', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-pptx-seq-card-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const seqPath = path.join(cwd, 'handshake.sequence.json');
  const htmlPath = path.join(cwd, 'handshake.html');
  const storyPath = path.join(cwd, 'story.json');
  const pptxPath = path.join(cwd, 'deck.pptx');
  fs.writeFileSync(seqPath, JSON.stringify({
    schema_version: 1,
    diagram_type: 'sequence',
    meta: { title: 'Sequence Card Alignment', output: 'handshake.html' },
    participants: [
      { id: 'client', type: 'frontend', label: 'Web App', sublabel: 'React UI' },
      { id: 'api', type: 'backend', label: 'API Gateway', sublabel: 'Auth & Routing' },
    ],
    messages: [{ id: 'req', from: 'client', to: 'api', y: 200, label: 'POST /sessions' }],
  }));
  assert.equal((await runFast(['render', 'sequence', seqPath, htmlPath], { cwd })).status, 0);
  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.match(html, /data-node-id="client"[^>]*data-node-card=""/);
  assert.match(html, /class="sigil-badge"/);
  fs.writeFileSync(storyPath, JSON.stringify({
    schema_version: 1,
    views: [{ id: 'seq', type: 'sequence', input: 'handshake.html' }],
    steps: [{ view: 'seq', duration: 4, title: 'Handshake', body: 'Centered Sequence participant cards.' }],
  }));
  const exported = await runFast(['story', 'pptx', storyPath, pptxPath, '--json'], { cwd });
  assert.equal(exported.status, 0, exported.stdout + exported.stderr);
  const slide = parse(unzip(fs.readFileSync(pptxPath)).get('ppt/slides/slide1.xml'));
  const clientShape = shapeFor(slide, 'Web App');
  assert.ok(clientShape, 'participant card shape must exist in slide XML');
  const alignments = all(clientShape, 'a:pPr').map(p => p.attrs.algn);
  assert.ok(alignments.length > 0 && alignments.every(algn => algn === 'ctr'), `expected centered Sequence card paragraphs, got ${JSON.stringify(alignments)}`);
});
