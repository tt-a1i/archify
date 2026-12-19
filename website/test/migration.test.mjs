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
import { SCENARIO_RECIPES } from '../../archify/recipes/scenarios.mjs';
import { isPublicDocsPath } from '../scripts/stage-public.mjs';
import { artifactMetadata, caseMetadata, SEO_BLOCK_START, SEO_BLOCK_END, stripPublishedArtifactMetadata } from '../scripts/publish-seo.mjs';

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

test('guide search preserves recipe IDs and matches whitespace-separated signals', () => {
  const source = read(path.join(root, 'src/scripts'), 'guide.js');
  const functions = source.slice(source.indexOf('function normalize('), source.indexOf('function recommendation('));
  const context = vm.createContext({ recipes: SCENARIO_RECIPES });
  vm.runInContext(functions, context);
  for (const recipe of SCENARIO_RECIPES) {
    for (const query of [recipe.id, recipe.id.replaceAll('-', '  \n\t')]) {
      const winner = context.rank(query)[0];
      assert.equal(winner.recipe.id, recipe.id, query);
      assert.equal(winner.score, 100, 'exact ID match');
    }
  }
  assert.equal(context.normalize('  Ｓystem_STATE\t\n status  '), 'system state status');
  for (const recipe of SCENARIO_RECIPES) {
    for (const [signal] of recipe.signals.filter(([signal]) => signal.includes(' '))) {
      const spaced = signal.replaceAll(' ', '  \n\t');
      const scores = query => JSON.stringify(context.rank(query).map(({ recipe, score }) => [recipe.id, score]));
      assert.equal(scores(spaced), scores(signal), signal);
    }
  }
});

test('start page privacy metrics match the measurement contract with all 7 events and no network calls', () => {
  const script = read(path.join(root, 'src/scripts'), 'start.js');
  const contract = read(repoRoot, 'docs/artifact-install-v2-measurement.md');
  const events = [
    'start_view',
    'starter_copy',
    'global_install_copy',
    'project_install_copy',
    'agent_install_prompt_copy',
    'prompt_copy',
    'proof_open',
  ];
  for (const step of events) {
    assert.ok(script.includes(`'${step}'`), `start.js missing event ${step}`);
    assert.ok(contract.includes(`\`${step}\``), `measurement doc missing event ${step}`);
  }
  assert.match(script, /archify\.start\.events\.v1/);
  assert.match(script, /ArchifyStartMetrics/);
  assert.doesNotMatch(script, /\bfetch\s*\(|sendBeacon|XMLHttpRequest/);
  assert.match(contract, /No network request/);
  assert.match(contract, /First-diagram success is not observable from this static page/);
});

test('all existing non-page public URLs retain exact bytes outside the declared artifact metadata block', () => {
  const manifest = JSON.parse(read(docs, 'gallery/manifest.json'));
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
    assert.deepEqual(metadataNodes.map(node => node.tagName), ['meta', 'link', 'meta', 'meta', 'meta', 'meta', ...(proof.entry.documentDescription ? [] : ['meta']), ...(proof.isCase ? ['meta', 'meta', 'meta'] : []), 'script']);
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
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'docs/'], {
    cwd: path.resolve(root, '..'), encoding: 'utf8',
  });
  for (const source of tracked.split('\0').filter(Boolean)) {
    const file = source.slice('docs/'.length);
    if (pages.includes(file)) continue; // Astro renders these URLs from its own sources.
    if (isPublicDocsPath(file)) assert.deepEqual(publishedBytes(file), fs.readFileSync(path.join(docs, file)), file);
    else assert.equal(fs.existsSync(path.join(dist, file)), false, file);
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
