import { sitePages } from '../src/data/site-urls.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse, parseFragment } from 'parse5';
import { SEO_BLOCK_START, SEO_BLOCK_END, stripPublishedArtifactMetadata, cleanDocumentDescriptionMeta, artifactMetadata, caseMetadata, contributorPaths } from '../scripts/publish-seo.mjs';
import { CASES } from '../src/data/gallery-presentation.mjs';
import { PUBLISHED_CASES } from '../src/data/published-cases.mjs';
import { parseSitemap } from '../scripts/indexnow.mjs';

const cloudflare = process.env.ARCHIFY_SITE_TARGET === 'cloudflare';
const target = cloudflare ? 'cloudflare' : 'github';
const output = new URL(cloudflare ? '../dist-cloudflare/' : '../dist/', import.meta.url);
const nodes = node => [node, ...(node.childNodes || []).flatMap(nodes)];
const attr = (node, name) => node?.attrs?.find(item => item.name === name)?.value;
const pages = sitePages;

test('deployment publishes only the declared case metadata while retaining every original artifact and source byte', () => {
  assert.deepEqual(fs.readdirSync(new URL('cases/', output)).filter(file => file.endsWith('.evidence.json')), []);
  for (const entry of PUBLISHED_CASES) {
    const html = fs.readFileSync(new URL(entry.artifact, output), 'utf8');
    assert.equal(html.split(SEO_BLOCK_START).length, 2);
    assert.equal(html.split(SEO_BLOCK_END).length, 2);
    const start = html.indexOf(SEO_BLOCK_START), end = html.indexOf(SEO_BLOCK_END) + SEO_BLOCK_END.length;
    assert.ok(start > html.indexOf('<head>') && end < html.indexOf('</head>'));
    assert.equal(html.slice(start, end) + '\n', caseMetadata(entry, { target }), entry.artifact);
    const all = nodes(parse(html));
    const robots = all.filter(node => node.tagName === 'meta' && attr(node, 'name') === 'robots');
    assert.deepEqual(robots.map(node => attr(node, 'content')), cloudflare ? [] : ['noindex, follow'], entry.artifact);
    const canonical = all.filter(node => attr(node, 'rel') === 'canonical');
    assert.deepEqual(canonical.map(node => attr(node, 'href')), [`https://archify.si/${entry.artifact.replace(/\.html$/, '')}`], entry.artifact);
    assert.equal(attr(all.find(node => node.tagName === 'html'), 'lang'), entry.lang);
    const original = fs.readFileSync(new URL(`../.public/${entry.artifact}`, import.meta.url), 'utf8');
    const expected = entry.documentDescription ? cleanDocumentDescriptionMeta(original) : original;
    assert.deepEqual(Buffer.from(stripPublishedArtifactMetadata(html)), Buffer.from(expected));
    if (entry.input !== null) {
      assert.deepEqual(fs.readFileSync(new URL(entry.input, output)), fs.readFileSync(new URL(`../../docs/${entry.input}`, import.meta.url)));
    }
  }
});

test('deployment sitemap lists the clean CityWalk canonical URL once', () => {
  const urls = parseSitemap(fs.readFileSync(new URL('sitemap.xml', output), 'utf8'));
  assert.equal(urls.filter(url => url === 'https://archify.si/cases/community/shanghai-citywalk').length, 1);
});

test('built deployment uses host-compatible generated assets and canonical metadata in both languages', () => {
  for (const lang of ['en', 'zh']) for (const page of pages) {
    const file = page === 'index' ? `${lang === 'zh' ? 'zh' : 'index'}.html` : `${lang === 'zh' ? 'zh/' : ''}${page}.html`;
    const dom = parse(fs.readFileSync(new URL(file, output), 'utf8'));
    const all = nodes(dom);
    const canonicalUrl = `https://archify.si/${page === 'index' ? (lang === 'zh' ? 'zh' : '') : `${lang === 'zh' ? 'zh/' : ''}${page}`}`;
    const bases = all.filter(node => node.tagName === 'base');
    assert.equal(bases.length, 1, file);
    assert.equal(attr(bases[0], 'href'), '../'.repeat(file.split('/').length - 1) || './', file);
    const documentUrl = cloudflare ? canonicalUrl : `https://tt-a1i.github.io/archify/${file}`;
    const baseUri = new URL(attr(bases[0], 'href'), documentUrl);
    const nav = all.find(node => node.tagName === 'nav' && attr(node, 'class') === 'site-nav');
    const navLinks = nodes(nav).filter(node => node.tagName === 'a' && (attr(node, 'class') || '').split(/\s+/).includes('nav-link'));
    assert.deepEqual(navLinks.map(node => new URL(attr(node, 'href'), baseUri).href), [
      ...['guide', 'gallery', 'start', 'community', 'contributors'].map(target => `${cloudflare ? 'https://archify.si/' : 'https://tt-a1i.github.io/archify/'}${lang === 'zh' ? 'zh/' : ''}${target}${cloudflare ? '' : '.html'}`),
      'https://github.com/tt-a1i/archify',
    ], `${file}: routes resolved against the actual document base`);
    const canonical = all.filter(node => node.tagName === 'link' && attr(node, 'rel') === 'canonical');
    assert.equal(canonical.length, 1, file);
    assert.equal(attr(canonical[0], 'href'), canonicalUrl, file);
    const robots = all.filter(node => node.tagName === 'meta' && attr(node, 'name') === 'robots');
    assert.deepEqual(robots.map(node => attr(node, 'content')), cloudflare ? [] : ['noindex, follow'], file);
    const alternates = all.filter(node => node.tagName === 'link' && attr(node, 'rel') === 'alternate');
    assert.deepEqual(alternates.map(node => [attr(node, 'hreflang'), attr(node, 'href')]), [
      ['en', `https://archify.si/${page === 'index' ? '' : page}`],
      ['zh-Hans', `https://archify.si/${page === 'index' ? 'zh' : `zh/${page}`}`],
      ['x-default', `https://archify.si/${page === 'index' ? '' : page}`],
    ], file);
    const generatedAssets = all.flatMap(node => ['src', 'href'].map(name => attr(node, name))).filter(value => value?.includes('/_astro/'));
    for (const asset of generatedAssets) {
      assert.ok(asset.startsWith(cloudflare ? '/_astro/' : '/archify/_astro/'), asset);
      const relative = asset.replace(cloudflare ? /^\// : /^\/archify\//, '').split(/[?#]/)[0];
      assert.ok(fs.statSync(new URL(relative, output)).isFile(), asset);
    }
    for (const property of ['og:url', 'og:image']) {
      const meta = all.filter(node => attr(node, 'property') === property);
      assert.equal(meta.length, 1, `${file}: ${property}`);
      assert.equal(attr(meta[0], 'content'), property === 'og:url' ? canonicalUrl : 'https://archify.si/assets/archify-social-preview.png');
    }
  }
});

test('deployment preserves standalone proof outside its exact metadata block and updater bytes; only Cloudflare gets a 404', () => {
  const file = 'gallery/artifacts/agent-tool-call.workflow.html';
  const published = fs.readFileSync(new URL(file, output), 'utf8');
  assert.equal(published.split(SEO_BLOCK_START).length, 2);
  assert.equal(published.split(SEO_BLOCK_END).length, 2);
  const start = published.indexOf(SEO_BLOCK_START), end = published.indexOf(SEO_BLOCK_END) + SEO_BLOCK_END.length;
  assert.ok(start > published.indexOf('<head>') && end < published.indexOf('</head>'));
  const entry = JSON.parse(fs.readFileSync(new URL('../.public/gallery/manifest.json', import.meta.url), 'utf8')).entries.find(entry => entry.artifact === file);
  const presentation = CASES.find(item => item.id === entry.id);
  const block = published.slice(start, end) + '\n';
  assert.equal(block, artifactMetadata(entry, presentation, { target }));
  const metadataNodes = nodes(parseFragment(block)).filter(node => node.tagName);
  assert.deepEqual(metadataNodes.map(node => node.tagName), [...(cloudflare ? [] : ['meta']), 'link', 'meta', 'meta', 'meta', 'meta', 'meta', 'meta', 'meta', 'script']);
  const structured = metadataNodes.at(-1);
  assert.equal(attr(structured, 'type'), 'application/ld+json');
  assert.equal(structured.attrs.length, 1);
  assert.equal(JSON.parse(structured.childNodes.map(node => node.value || '').join(''))['@type'], 'CreativeWork');
  assert.deepEqual(Buffer.from(stripPublishedArtifactMetadata(published)), fs.readFileSync(new URL(`../.public/${file}`, import.meta.url)));
  assert.deepEqual(
    fs.readFileSync(new URL('skill-updates/archify/stable.json', output)),
    fs.readFileSync(new URL('../../docs/skill-updates/archify/stable.json', import.meta.url)),
    'skill-updates/archify/stable.json',
  );
  assert.deepEqual(
    fs.readFileSync(new URL('llms.txt', output)),
    fs.readFileSync(new URL('../../llms.txt', import.meta.url)),
    'llms.txt',
  );
  assert.equal(fs.existsSync(new URL('404.html', output)), cloudflare);
  if (cloudflare) {
    const dom = parse(fs.readFileSync(new URL('404.html', output), 'utf8'));
    assert.ok(nodes(dom).some(node => node.tagName === 'a' && attr(node, 'href') === '/'));
  }
});

test('contributor pages follow target indexing policy and visual-check receipt bytes stay untouched', () => {
  for (const route of contributorPaths()) {
    const file = `${route.slice(1)}.html`;
    const head = nodes(parse(fs.readFileSync(new URL(file, output), 'utf8')).childNodes.find(n => n.tagName === 'html'));
    const robots = head.filter(node => node.tagName === 'meta' && attr(node, 'name') === 'robots');
    assert.deepEqual(robots.map(node => attr(node, 'content')), cloudflare ? [] : ['noindex, follow'], file);
  }
  const visualCheck = 'cases/astron-agent-runtime.architecture.visual-check.html';
  assert.deepEqual(
    fs.readFileSync(new URL(visualCheck, output)),
    fs.readFileSync(new URL(`../../docs/${visualCheck}`, import.meta.url)),
    'visual-check contact sheet keeps exact receipt bytes',
  );
});
