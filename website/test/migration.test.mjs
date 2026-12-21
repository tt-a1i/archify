import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { parse, parseFragment } from 'parse5';
import { CASES } from '../src/data/gallery-presentation.mjs';
import { PUBLISHED_CASES } from '../src/data/published-cases.mjs';
import { isPublicDocsPath } from '../scripts/stage-public.mjs';
import { artifactMetadata, caseMetadata, cleanDocumentDescriptionMeta, SEO_BLOCK_START, SEO_BLOCK_END, stripPublishedArtifactMetadata } from '../scripts/publish-seo.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const repoRoot = path.resolve(root, '..');
const docs = path.resolve(root, '../docs');
const dist = path.join(root, 'dist');
const pages = ['index.html', 'gallery.html', 'guide.html', 'start.html'];
const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');

function elements(node, tag) {
  return [ ...(node.tagName === tag ? [node] : []), ...(node.childNodes || []).flatMap(child => elements(child, tag)) ];
}
function attr(node, name) {
  return node?.attrs?.find(attribute => attribute.name === name)?.value;
}
function byId(node, id) {
  if (!node) return undefined;
  return [node, ...(node.childNodes || []).flatMap(child => byId(child, id)).filter(Boolean)]
    .find(candidate => attr(candidate, 'id') === id);
}

function semantic(node) {
  if (node.nodeName === '#comment') return null;
  if (node.nodeName === '#text') {
    const text = node.value.replace(/\s+/g, ' ').trim();
    return text || null;
  }
  const attrs = Object.fromEntries((node.attrs || []).map(a => [a.name, a.value]));
  if (node.tagName === 'script' && attrs.type === 'application/json') {
    return { tag: 'script', attrs, data: JSON.parse(node.childNodes.map(n => n.value || '').join('')) };
  }
  return { tag: node.tagName || node.nodeName, attrs, children: (node.childNodes || []).map(semantic).filter(Boolean) };
}

const requiredIds = {
  'gallery.html': ['gallery-manifest', 'proof-deployment-lifecycle'],
  'guide.html': ['filters', 'cards', 'scenario', 'result'],
  'start.html': ['start-data', 'agent-install-prompt', 'install-command', 'project-command', 'recipe-title', 'recipe-question', 'recipe-prompt', 'include-list', 'proof-link', 'proof-meta', 'copy-prompt', 'copy-starter', 'copy-status', 'agent-state'],
};

for (const page of pages) {
  test(`${page}: built Astro page preserves required anchors and resolved release tokens`, () => {
    const next = parse(read(dist, page));
    if (page === 'index.html') {
      const current = read(dist, page);
      const body = elements(next, 'body')[0];
      const stage = byId(body, 'hero-proof-stage');
      const frame = byId(body, 'hero-proof-frame');
      const open = byId(body, 'proof-open');
      const shortcuts = elements(body, 'div').filter(node => (attr(node, 'class') || '').split(/\s+/).includes('shortcut-box'));
      assert.ok(stage, 'homepage proof stage must remain present');
      assert.ok(frame, 'homepage proof iframe must remain present');
      assert.ok(open, 'homepage proof link must remain present');
      assert.equal(shortcuts.length, 1, 'homepage shortcut card must remain present');
      const base = elements(next, 'base');
      assert.equal(base.length, 1);
      assert.equal(attr(base[0], 'href'), './');
      const baseUri = new URL(attr(base[0], 'href'), 'https://tt-a1i.github.io/archify/index.html');
      assert.equal(new URL(attr(frame, 'src'), baseUri).href, 'https://tt-a1i.github.io/archify/gallery/artifacts/agent-tool-call.workflow.html?embed=1&theme=dark#focus=planner&reach=downstream');
      assert.equal(new URL(attr(open, 'href'), baseUri).href, 'https://tt-a1i.github.io/archify/gallery/artifacts/agent-tool-call.workflow.html?present=1#focus=planner&reach=downstream');
      const proofScript = elements(next, 'script').find(script => (script.childNodes || []).some(child => (child.value || '').includes("hash: '#lens=backend~database'")));
      assert.ok(proofScript, 'homepage proof configuration must remain present');
      const scriptText = proofScript.childNodes.map(child => child.value || '').join('');
      assert.match(scriptText, /hash: '#lens=backend~database'/);
      assert.match(scriptText, /hash: '#route=web~db'/);
      assert.match(scriptText, /embedHash: '#focus=web&reach=downstream'/);
      assert.match(scriptText, /proof\.embedHash \|\| proof\.hash/);
      assert.doesNotMatch(current, /play=1|#view=|Guided views|Play story/);
    } else {
      const ids = node => [attr(node, 'id'), ...(node.childNodes || []).flatMap(ids)].filter(Boolean);
      const nextIds = new Set(ids(elements(next, 'body')[0]));
      for (const id of requiredIds[page]) assert.ok(nextIds.has(id), `${page}: #${id} must remain`);
    }
    assert.ok(!read(dist, page).includes('[[ARCHIFY_VERSION]]'));
  });
}

test('homepage version labels and footer translations match the Skill package identity', () => {
  const generated = parse(read(dist, 'index.html'));
  const version = JSON.parse(read(path.resolve(root, '../archify'), 'package.json')).version;
  const { channel } = JSON.parse(read(path.resolve(root, '../archify'), 'skill-release.json'));
  const englishBadge = `${channel === 'development' ? 'Development' : 'Stable'} Agent Skill · see what's new`;
  const chineseBadge = `${channel === 'development' ? '开发版' : '稳定版'} Agent 技能 · 查看更新`;
  const spans = elements(generated, 'span');
  const badge = spans.find(node => attr(node, 'data-i18n') === 'hero-badge');
  assert.equal(semantic(badge).children.join(' '), englishBadge);
  const versionChip = spans.find(node => (attr(node, 'class') || '').split(/\s+/).includes('eyebrow-tag'));
  assert.equal(semantic(versionChip).children.join(' '), `v${version}`);
  const copyNode = byId(generated, 'site-copy');
  assert.ok(copyNode, 'built page must carry its shared translation dictionary');
  const copy = JSON.parse(copyNode.childNodes.map(child => child.value || '').join(''));
  assert.equal(copy.en['hero-badge'], englishBadge);
  assert.equal(copy.zh['hero-badge'], chineseBadge);
  const footer = [...elements(generated, 'span'), ...elements(generated, 'p')]
    .filter(node => attr(node, 'data-i18n') === 'footer-meta').map(semantic);
  assert.equal(footer.length, 1);
  assert.ok(footer[0].children.join(' ').includes(`v${version}`), 'footer must show current package version');
  assert.ok(copy.en['footer-meta'].includes(`v${version}`), 'English footer translation must show current version');
  assert.ok(copy.zh['footer-meta'].includes(`v${version}`), 'Chinese footer translation must show current version');
});

test('gallery.html cards, create links, engineering receipts, and community CTA match the gallery manifest', () => {
  const manifest = JSON.parse(read(root, '.public/gallery/manifest.json'));
  const dom = parse(read(dist, 'gallery.html'));
  const cards = elements(dom, 'article').filter((node) => (attr(node, 'class') || '').split(/\s+/).includes('showcase-card'));
  assert.equal(cards.length, manifest.entries.length);
  for (const entry of manifest.entries) {
    const card = cards.find((node) => attr(node, 'data-proof-id') === entry.id);
    assert.ok(card, `missing gallery card for ${entry.id}`);
    assert.equal(attr(card, 'data-type'), entry.type, `${entry.id}: card data-type`);
    const createLinks = elements(card, 'a').filter((node) => (attr(node, 'class') || '').split(/\s+/).includes('create-link'));
    assert.equal(createLinks.length, 1, `${entry.id}: exactly one create link`);
    assert.equal(attr(createLinks[0], 'href'), `start.html?type=${entry.type}&source=gallery`, `${entry.id}: create link href`);
    const receipts = elements(card, 'div').filter((node) => (attr(node, 'class') || '').split(/\s+/).includes('engineering-proof'));
    if (entry.engineeringProfile) {
      assert.equal(receipts.length, 1, `${entry.id}: engineering receipt missing`);
      const text = elements(receipts[0], 'strong').flatMap((n) => (n.childNodes || []).map((c) => c.value || '')).join('');
      assert.equal(text, `${entry.engineeringProfile.replaceAll('-', ' ').toUpperCase()} · PASS`);
    } else {
      assert.equal(receipts.length, 0, `${entry.id}: unexpected engineering receipt`);
    }
    const shaSpans = elements(card, 'span').filter((node) => attr(node, 'title') === entry.artifactSha256);
    assert.equal(shaSpans.length, 1, `${entry.id}: artifact sha256 receipt missing`);
  }
  const callout = elements(dom, 'div').find((node) => (attr(node, 'class') || '').split(/\s+/).includes('community-callout'));
  assert.ok(callout, 'community callout missing');
  const cta = elements(callout, 'a').find((node) => attr(node, 'href') === 'https://github.com/tt-a1i/archify/issues/new?template=showcase.yml');
  assert.ok(cta, 'community showcase issue link missing');
  assert.match(attr(cta, 'rel') || '', /\bnoopener\b/);
  assert.match(attr(cta, 'rel') || '', /\bnoreferrer\b/);
});

test('start.html embeds bilingual prompts and chooser controls for every gallery diagram type', () => {
  const manifest = JSON.parse(read(root, '.public/gallery/manifest.json'));
  const galleryTypes = [...new Set(manifest.entries.map((entry) => entry.type))];
  const dom = parse(read(dist, 'start.html'));
  const dataNode = byId(dom, 'start-data');
  assert.ok(dataNode, '#start-data script missing');
  const startData = JSON.parse(dataNode.childNodes.map((n) => n.value || '').join(''));
  const typeButtons = new Set(elements(dom, 'button').map((node) => attr(node, 'data-type')).filter(Boolean));
  for (const type of galleryTypes) {
    assert.ok(startData[type], `start-data missing gallery type ${type}`);
    assert.ok(typeButtons.has(type), `missing [data-type="${type}"] chooser button`);
    for (const lang of ['en', 'zh']) {
      assert.ok(startData[type][lang]?.descriptionPrompt?.trim(), `${type}.${lang}.descriptionPrompt missing`);
      assert.ok(startData[type][lang]?.repositoryPrompt?.trim(), `${type}.${lang}.repositoryPrompt missing`);
    }
  }
  const agentButtons = new Set(elements(dom, 'button').map((node) => attr(node, 'data-agent')).filter(Boolean));
  for (const agent of ['cursor', 'codex', 'claude-code', 'opencode', 'github-copilot', 'devin']) {
    assert.ok(agentButtons.has(agent), `missing [data-agent="${agent}"] chooser button`);
  }
  const inputButtons = new Set(elements(dom, 'button').map((node) => attr(node, 'data-input')).filter(Boolean));
  assert.deepEqual(inputButtons, new Set(['description', 'repository']));
});

test('index.html proof aperture keeps accessible tab wiring, sandbox constraints, and real keyboard switching', () => {
  const dom = parse(read(dist, 'index.html'));
  const hero = elements(dom, 'section').find((node) => attr(node, 'data-proof-aperture') === 'first-fold');
  assert.ok(hero, 'first-fold proof aperture section missing');
  const proofTabs = byId(dom, 'proof-tabs');
  assert.ok(proofTabs, '#proof-tabs tablist missing');
  const tabNodes = elements(proofTabs, 'button').filter((node) => attr(node, 'role') === 'tab');
  assert.ok(tabNodes.length >= 4, `expected proof tabs, found ${tabNodes.length}`);
  for (const tab of tabNodes) {
    assert.equal(attr(tab, 'aria-controls'), 'hero-proof-panel', 'proof tab must control #hero-proof-panel');
  }
  const proofFrameNode = byId(dom, 'hero-proof-frame');
  assert.equal(attr(proofFrameNode, 'loading'), 'eager', 'primary proof iframe must load eagerly');
  assert.equal(attr(proofFrameNode, 'sandbox'), 'allow-scripts allow-same-origin', 'primary proof iframe sandbox');
  const pageFrameNode = byId(dom, 'hero-page-frame');
  assert.equal(attr(pageFrameNode, 'sandbox'), 'allow-scripts allow-same-origin', 'explainer page iframe sandbox');

  const siteCopyText = byId(dom, 'site-copy').childNodes.map((n) => n.value || '').join('');
  const proofLabelsText = byId(dom, 'site-proof-labels').childNodes.map((n) => n.value || '').join('');
  const siteRouteText = byId(dom, 'site-route').childNodes.map((n) => n.value || '').join('');
  const artifactExt = JSON.parse(siteRouteText).cloudflare ? '' : '.html';

  // Execute the real index.js in a minimal in-memory DOM harness and assert
  // keyboard events move focus, update aria-selected, and swap proofFrame.src.
  class El {
    constructor(id = '', dataset = {}, textContent = '') {
      this.id = id;
      this.dataset = { ...dataset };
      this.textContent = textContent;
      this.innerHTML = '';
      this.hidden = false;
      this.tabIndex = 0;
      this.src = '';
      this.href = '';
      this.title = '';
      this.offsetWidth = 0;
      this.parentElement = { clientWidth: 1180 };
      this.attrs = {};
      this.listeners = {};
      this.classes = new Set();
      this.classList = {
        add: (c) => this.classes.add(c),
        remove: (c) => this.classes.delete(c),
        toggle: (c, force) => (force === undefined ? (this.classes.has(c) ? (this.classes.delete(c), false) : (this.classes.add(c), true)) : (force ? this.classes.add(c) : this.classes.delete(c), !!force)),
        contains: (c) => this.classes.has(c),
        replace: (a, b) => { this.classes.delete(a); this.classes.add(b); },
      };
      this.style = { setProperty() {} };
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k]; }
    removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
    dispatchKey(key) {
      let prevented = false;
      for (const fn of this.listeners.keydown || []) fn({ key, preventDefault() { prevented = true; } });
      return prevented;
    }
    focus() { focusedEl = this; }
    querySelector() { return new El(); }
    getBoundingClientRect() { return { top: 0, left: 0, height: 1000, width: 1200 }; }
    showModal() {}
    close() {}
    play() { return Promise.resolve(); }
    pause() {}
    load() {}
  }

  let focusedEl = null;
  const byIdMap = new Map();
  const getOrCreate = (id, text = '') => {
    if (!byIdMap.has(id)) byIdMap.set(id, new El(id, {}, text));
    return byIdMap.get(id);
  };
  getOrCreate('site-copy', siteCopyText);
  getOrCreate('site-proof-labels', proofLabelsText);
  getOrCreate('site-route', siteRouteText);
  const proofFrame = getOrCreate('hero-proof-frame');
  proofFrame.dataset.proof = 'signal';
  proofFrame.src = attr(proofFrameNode, 'src');

  const tabs = tabNodes.map((node) => {
    const el = new El(attr(node, 'id'), { proof: attr(node, 'data-proof'), mode: attr(node, 'data-mode') });
    el.hidden = attr(node, 'hidden') !== undefined;
    el.setAttribute('aria-selected', attr(node, 'aria-selected') || 'false');
    el.tabIndex = Number(attr(node, 'tabindex') || '-1');
    return el;
  });
  const mapTabs = tabs.filter((t) => t.dataset.mode === 'map');
  const mapRail = new El('map-rail');
  mapRail.querySelectorAll = () => [];
  const pageRail = new El('page-rail');
  pageRail.querySelectorAll = () => [];

  const document = {
    documentElement: new El('html'),
    getElementById: (id) => getOrCreate(id),
    querySelector(selector) {
      if (selector === '.beat-rail[data-mode="map"]') return mapRail;
      if (selector === '.beat-rail[data-mode="page"]') return pageRail;
      return new El(selector);
    },
    querySelectorAll(selector) {
      if (selector === '.spec-card') return tabs;
      if (selector === '.spec-card:not([hidden])') return tabs.filter((t) => !t.hidden);
      return [];
    },
  };
  document.documentElement.setAttribute('data-theme', 'dark');

  const window = {
    innerHeight: 900,
    scrollY: 0,
    addEventListener() {},
    matchMedia: () => ({ matches: true }),
    scrollTo() {},
  };

  vm.runInNewContext(read(path.join(root, 'src/scripts'), 'index.js'), {
    window,
    document,
    innerHeight: 900,
    ArchifySiteLanguage: { read: () => 'en', write: (l) => l },
    ArchifyClipboard: { copy: async () => true },
    requestAnimationFrame() {},
    setTimeout() {},
    performance: { now: () => 0 },
    console,
  });

  const expectedSrc = {
    signal: `gallery/artifacts/agent-tool-call.workflow${artifactExt}?embed=1&theme=dark#focus=planner&reach=downstream`,
    blueprint: `gallery/artifacts/production-deployment.architecture${artifactExt}?embed=1&theme=dark#lens=backend~database`,
    classic: `gallery/artifacts/cache-miss.sequence${artifactExt}?embed=1&theme=dark#focus=web&reach=downstream`,
    leave: `cases/life/leave-plan.workflow${artifactExt}?embed=1&theme=dark#focus=spring&reach=downstream`,
  };

  assert.equal(mapTabs[0].dataset.proof, 'signal');
  assert.equal(mapTabs[0].dispatchKey('ArrowRight'), true);
  assert.equal(focusedEl, mapTabs[1], 'ArrowRight must focus next proof tab');
  assert.equal(mapTabs[1].getAttribute('aria-selected'), 'true');
  assert.equal(mapTabs[0].getAttribute('aria-selected'), 'false');
  assert.equal(proofFrame.src, expectedSrc[mapTabs[1].dataset.proof], 'ArrowRight must update #hero-proof-frame src');

  assert.equal(mapTabs[1].dispatchKey('End'), true);
  assert.equal(focusedEl, mapTabs.at(-1), 'End must focus last proof tab');
  assert.equal(mapTabs.at(-1).getAttribute('aria-selected'), 'true');
  assert.equal(proofFrame.src, expectedSrc[mapTabs.at(-1).dataset.proof], 'End must update #hero-proof-frame src');

  assert.equal(mapTabs.at(-1).dispatchKey('ArrowLeft'), true);
  assert.equal(focusedEl, mapTabs.at(-2), 'ArrowLeft must focus previous proof tab');
  assert.equal(mapTabs.at(-2).getAttribute('aria-selected'), 'true');
  assert.equal(proofFrame.src, expectedSrc[mapTabs.at(-2).dataset.proof], 'ArrowLeft must update #hero-proof-frame src');

  assert.equal(mapTabs.at(-2).dispatchKey('Home'), true);
  assert.equal(focusedEl, mapTabs[0], 'Home must focus first proof tab');
  assert.equal(mapTabs[0].getAttribute('aria-selected'), 'true');
  assert.equal(proofFrame.src, expectedSrc[mapTabs[0].dataset.proof], 'Home must update #hero-proof-frame src');
});

test('guide search preserves recipe IDs and matches whitespace-separated signals against built guide.html data', () => {
  const dom = parse(read(dist, 'guide.html'));
  const guideDataNode = byId(dom, 'guide-data');
  assert.ok(guideDataNode, '#guide-data missing from built guide.html');
  const embeddedRecipes = JSON.parse(guideDataNode.childNodes.map((n) => n.value || '').join(''));
  assert.ok(embeddedRecipes.length > 0, 'built guide.html must embed recipes');
  const source = read(path.join(root, 'src/scripts'), 'guide.js');
  const functions = source.slice(source.indexOf('function normalize('), source.indexOf('function recommendation('));
  const context = vm.createContext({ recipes: embeddedRecipes });
  vm.runInContext(functions, context);
  for (const recipe of embeddedRecipes) {
    for (const query of [recipe.id, recipe.id.replaceAll('-', '  \n\t')]) {
      const winner = context.rank(query)[0];
      assert.equal(winner.recipe.id, recipe.id, query);
      assert.equal(winner.score, 100, 'exact ID match');
    }
  }
  assert.equal(context.normalize('  Ｓystem_STATE\t\n status  '), 'system state status');
  for (const recipe of embeddedRecipes) {
    for (const [signal] of recipe.signals.filter(([signal]) => signal.includes(' '))) {
      const spaced = signal.replaceAll(' ', '  \n\t');
      const scores = query => JSON.stringify(context.rank(query).map(({ recipe, score }) => [recipe.id, score]));
      assert.equal(scores(spaced), scores(signal), signal);
    }
  }
});

test('all existing non-page public URLs retain exact bytes outside the declared artifact metadata block', () => {
  const manifest = JSON.parse(read(root, '.public/gallery/manifest.json'));
  const selected = new Map(CASES.map(presentation => {
    const entry = manifest.entries.find(item => item.id === presentation.id);
    assert.ok(entry, presentation.id);
    return [entry.artifact, { entry, metadata: artifactMetadata(entry, presentation, { target: 'github' }), isCase: false }];
  }));
  for (const entry of PUBLISHED_CASES) selected.set(entry.artifact, { entry, metadata: caseMetadata(entry, { target: 'github' }), isCase: true });
  function publishedBytes(file) {
    const bytes = fs.readFileSync(path.join(dist, file));
    const proof = selected.get(file.replaceAll(path.sep, '/'));
    if (!proof) return bytes;
    const html = bytes.toString('utf8');
    assert.equal(html.split(SEO_BLOCK_START).length, 2, `${file}: one metadata start marker`);
    assert.equal(html.split(SEO_BLOCK_END).length, 2, `${file}: one metadata end marker`);
    const start = html.indexOf(SEO_BLOCK_START), end = html.indexOf(SEO_BLOCK_END) + SEO_BLOCK_END.length;
    assert.ok(start > html.indexOf('<head>') && end < html.indexOf('</head>'), `${file}: metadata belongs only in head`);
    const block = html.slice(start, end) + '\n';
    assert.equal(block, proof.metadata, `${file}: exact publication metadata`);
    const metadataNodes = (parseFragment(block).childNodes || []).filter(node => node.tagName);
    assert.deepEqual(metadataNodes.map(node => node.tagName), ['meta', 'link', 'meta', 'meta', 'meta', 'meta', 'meta', 'meta', ...(proof.entry.documentDescription ? [] : ['meta']), ...(proof.isCase ? ['meta', 'meta', 'meta'] : []), 'script']);
    assert.equal(attr(metadataNodes[0], 'name'), 'robots', `${file}: github mirror robots directive`);
    assert.equal(attr(metadataNodes[0], 'content'), 'noindex, follow', `${file}: github mirror robots directive value`);
    const structured = metadataNodes.at(-1);
    assert.equal(attr(structured, 'type'), 'application/ld+json', `${file}: no executable script permitted`);
    assert.equal(structured.attrs.length, 1);
    const data = JSON.parse(structured.childNodes.map(node => node.value || '').join(''));
    assert.equal(data['@type'], 'CreativeWork');
    assert.equal(data['@context'], 'https://schema.org');
    if (proof.entry.input === null) {
      assert.equal(Object.hasOwn(data, 'isBasedOn'), false, file);
    } else {
      assert.equal(data.isBasedOn, `https://archify.si/${proof.entry.input}`);
    }
    return Buffer.from(stripPublishedArtifactMetadata(html), 'utf8');
  }
  for (const file of ['gallery/manifest.json', ...manifest.entries.map(entry => entry.input)]) {
    assert.deepEqual(fs.readFileSync(path.join(dist, file)), fs.readFileSync(path.join(root, '.public', file)), file);
  }
  for (const file of selected.keys()) {
    const raw = fs.readFileSync(path.join(root, '.public', file));
    assert.deepEqual(publishedBytes(file), selected.get(file).entry.documentDescription
      ? Buffer.from(cleanDocumentDescriptionMeta(raw.toString())) : raw, file);
  }
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'docs/'], {
    cwd: path.resolve(root, '..'), encoding: 'utf8',
  });
  for (const source of tracked.split('\0').filter(Boolean)) {
    const file = source.slice('docs/'.length);
    if (!fs.existsSync(path.join(docs, file)) && (selected.has(file) || file.startsWith('gallery/'))) continue;
    if (pages.includes(file)) continue; // Astro renders these URLs from its own sources.
    if (file.endsWith('.architecture.evidence.json')) assert.equal(isPublicDocsPath(file), false, file);
    if (isPublicDocsPath(file)) {
      const expectedRaw = fs.readFileSync(path.join(docs, file));
      const proof = selected.get(file.replaceAll(path.sep, '/'));
      const expected = proof?.entry.documentDescription ? Buffer.from(cleanDocumentDescriptionMeta(expectedRaw.toString('utf8')), 'utf8') : expectedRaw;
      assert.deepEqual(publishedBytes(file), expected, file);
    } else assert.equal(fs.existsSync(path.join(dist, file)), false, file);
  }
  assert.deepEqual(fs.readFileSync(path.join(dist, 'llms.txt')), fs.readFileSync(path.join(repoRoot, 'llms.txt')), 'llms.txt');
});

test('every generated Astro asset and public link referenced by any built page exists under the Pages base', () => {
  const astroPages = [];
  const walk = (dir, prefix = '') => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (rel === 'gallery/artifacts' || rel === 'cases/community' || rel === 'cases/explainer' || rel === 'cases/life' || rel === '_astro' || rel === 'assets') continue;
        walk(path.join(dir, entry.name), rel);
      } else if (entry.name.endsWith('.html')) {
        if (/^cases\/[^/]+\.(?:architecture|workflow|sequence|dataflow|lifecycle|erd|class|tree|timeline|waterfall|visual-check)\.html$/.test(rel)) continue;
        astroPages.push(rel);
      }
    }
  };
  walk(dist);
  assert.ok(astroPages.length >= 20, `expected built Astro pages, found ${astroPages.length}`);
  for (const page of astroPages) {
    for (const match of read(dist, page).matchAll(/(?:href|src)="(\/archify\/[^"?#]+)"/g)) {
      const relative = match[1].slice('/archify/'.length) || 'index.html';
      assert.ok(fs.statSync(path.join(dist, relative)).isFile(), `${page} -> ${match[1]}`);
    }
  }
});
