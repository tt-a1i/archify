import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseFragment } from 'parse5';
import { validateSchema } from '../../archify/renderers/shared/validator.mjs';
import { CASES } from '../src/data/gallery-presentation.mjs';
import { PUBLISHED_CASES } from '../src/data/published-cases.mjs';
import { canonicalPath, canonicalUrl, sitePages } from '../src/data/site-urls.mjs';
import { contributorPaths, publishSeo, selectedArtifacts, caseMetadata, cleanDocumentDescriptionMeta, SOCIAL_IMAGE, SEO_BLOCK_START, SEO_BLOCK_END, SEO_NAV_START, SEO_NAV_END, stripPublishedArtifactMetadata } from '../scripts/publish-seo.mjs';

const docs = fileURLToPath(new URL('../.public/', import.meta.url));

test('published cases and Gallery sources use valid native diagram schemas', () => {
  // Only declared inputs are diagrams. The same directories also contain evidence receipts.
  const inputs = [
    ...PUBLISHED_CASES.map(entry => entry.input).filter(input => input?.endsWith('.json')),
    ...CASES.map(entry => `gallery/sources/${entry.input}`),
  ];
  for (const input of inputs) {
    assert.doesNotThrow(() => {
      const source = JSON.parse(fs.readFileSync(path.join(docs, input), 'utf8'));
      validateSchema(source.diagram_type, source);
    }, input);
  }
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-search-'));
  fs.cpSync(path.join(docs, 'gallery'), path.join(root, 'gallery'), { recursive: true });
  fs.cpSync(path.join(docs, 'cases'), path.join(root, 'cases'), { recursive: true });
  for (const page of sitePages) for (const lang of ['en', 'zh']) {
    const route = canonicalPath(page, lang).slice(1);
    const file = !route || route.endsWith('/') ? `${route}index.html` : `${route}.html`;
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), `<html><head><link rel="canonical" href="${canonicalUrl(page, lang)}"></head></html>`);
  }
  for (const route of contributorPaths()) {
    fs.mkdirSync(path.dirname(path.join(root, `${route}.html`)), { recursive: true });
    fs.writeFileSync(path.join(root, `${route}.html`), `<html><head><link rel="canonical" href="https://archify.si${route}"></head></html>`);
  }
  return root;
}

for (const name of ['cloudflare', 'github']) test(`${name}: published discovery metadata retains proof bytes and advertises only real canonical HTML`, () => {
  const root = fixture();
  try {
    const urls = publishSeo(root, { name });
    const contributors = contributorPaths();
    const indexableContributors = contributors.filter(route => !/^\/(?:zh\/)?c\//.test(route));
    const cardRoutes = contributors.filter(route => /^\/(?:zh\/)?c\//.test(route));
    assert.equal(indexableContributors.length, 2, 'keep /contributors and /zh/contributors in sitemap');
    assert.equal(urls.length, sitePages.length * 2 + CASES.length + PUBLISHED_CASES.length + indexableContributors.length);
    assert.equal(urls.length - indexableContributors.length, 145, '102 localized pages, 16 gallery artifacts and 27 standalone cases');
    for (const route of indexableContributors) assert.ok(urls.includes(`https://archify.si${route}`), route);
    for (const route of cardRoutes) assert.ok(!urls.includes(`https://archify.si${route}`), `${route} excluded from sitemap`);
    assert.equal(new Set(urls).size, urls.length);
    for (const page of sitePages) for (const lang of ['en', 'zh']) assert.ok(urls.includes(canonicalUrl(page, lang)));
    const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
    assert.doesNotMatch(sitemap, /priority|changefreq|\.json|\.html|tt-a1i\.github/);
    assert.equal((sitemap.match(/<loc>/g) || []).length, urls.length);
    assert.equal((sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g) || []).length, urls.length, 'every sitemap URL has <lastmod>');
    assert.doesNotMatch(sitemap, /\/(?:zh\/)?c\//);
    assert.match(sitemap, /<loc>https:\/\/archify\.si\/contributors<\/loc><lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
    assert.match(sitemap, /<loc>https:\/\/archify\.si\/zh\/contributors<\/loc><lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
    assert.match(sitemap, /<loc>https:\/\/archify\.si\/cases\/mco-runtime<\/loc><lastmod>2026-11-21<\/lastmod>/);
    for (const { entry, presentation } of selectedArtifacts(root)) {
      const original = fs.readFileSync(path.join(docs, entry.artifact), 'utf8');
      const published = fs.readFileSync(path.join(root, entry.artifact), 'utf8');
      assert.equal(stripPublishedArtifactMetadata(published), original, `${entry.id}: all renderer bytes preserved`);
      const url = `https://archify.si/${entry.artifact.replace(/\.html$/, '')}`;
      assert.ok(published.includes(`rel="canonical" href="${url}"`));
      const robotsTags = nodes(parse(published)).filter(node => node.tagName === 'meta' && attr(node, 'name') === 'robots');
      if (name === 'github') {
        assert.deepEqual(robotsTags.map(node => attr(node, 'content')), ['noindex, follow'], `${entry.id}: github mirror must emit noindex, follow`);
      } else {
        assert.equal(robotsTags.length, 0, `${entry.id}: cloudflare canonical artifact must stay indexable`);
      }
      const structured = JSON.parse(published.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
      assert.equal(structured.description, presentation.descriptionEn);
      assert.equal(structured.isBasedOn, `https://archify.si/${entry.input}`);
      assert.deepEqual(structured.isPartOf, { '@id': 'https://archify.si/#website' });
      assert.ok(published.includes(SEO_NAV_START) && published.includes(SEO_NAV_END), `${entry.id}: back-link nav injected`);
      assert.ok(published.includes('href="https://archify.si/"') && published.includes('href="https://archify.si/gallery"'), `${entry.id}: gallery back-links`);
      assert.deepEqual(fs.readFileSync(path.join(root, entry.input)), fs.readFileSync(path.join(docs, entry.input)));
    }
    for (const entry of PUBLISHED_CASES) {
      const original = fs.readFileSync(path.join(docs, entry.artifact), 'utf8');
      const expectedOriginal = entry.documentDescription ? cleanDocumentDescriptionMeta(original) : original;
      const published = fs.readFileSync(path.join(root, entry.artifact), 'utf8');
      assert.deepEqual(Buffer.from(stripPublishedArtifactMetadata(published)), Buffer.from(expectedOriginal), `${entry.artifact}: exact original bytes outside the metadata and nav blocks`);
      if (entry.input !== null) {
        assert.deepEqual(fs.readFileSync(path.join(root, entry.input)), fs.readFileSync(path.join(docs, entry.input)), `${entry.input}: unchanged source bytes`);
      }
      if (entry.input?.endsWith('.json')) {
        const source = JSON.parse(fs.readFileSync(path.join(docs, entry.input), 'utf8'));
        assert.equal(entry.title, source.meta.title);
        assert.equal(entry.lang, source.meta.locale || 'en');
      }
      if (entry.render === 'architecture') {
        const snapshot = JSON.parse(fs.readFileSync(new URL('../../docs/' + entry.input.replace(/\.json$/, '.evidence.json'), import.meta.url)));
        const payload = published.match(/<script id="archify-source-evidence-data" type="application\/json">(.*?)<\/script>/);
        assert.deepEqual(JSON.parse(payload[1]), snapshot.evidence, entry.artifact);
      }
      assertCaseMetadata(published, entry, name);
      assert.ok(urls.includes(`https://archify.si/${entry.artifact.replace(/\.html$/, '')}`));
    }
    const casesOnce = PUBLISHED_CASES.map(entry => fs.readFileSync(path.join(root, entry.artifact)));
    const once = fs.readFileSync(path.join(root, `gallery/artifacts/${CASES[0].output}`), 'utf8');
    publishSeo(root, { name });
    assert.equal(fs.readFileSync(path.join(root, `gallery/artifacts/${CASES[0].output}`), 'utf8'), once, 'repeat build is idempotent');
    for (const [index, entry] of PUBLISHED_CASES.entries()) assert.deepEqual(fs.readFileSync(path.join(root, entry.artifact)), casesOnce[index], `${entry.artifact}: repeat publication is idempotent`);
    const robots = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
    assert.equal(robots, 'User-agent: *\nAllow: /\nDisallow: /panels/\nDisallow: /answer/\nDisallow: /answer$\nDisallow: /meta/\nDisallow: /meta$\nDisallow: /sources/\nDisallow: /cdn-cgi/\n\nSitemap: https://archify.si/sitemap.xml\n');
    const disallowRules = [...robots.matchAll(/^Disallow:\s*(\S+)/gm)].map(match => match[1]);
    const isBlocked = urlPath => disallowRules.some(rule => (rule.endsWith('$') ? urlPath === rule.slice(0, -1) : urlPath.startsWith(rule)));
    for (const blocked of ['/panels/1/blocks/0', '/answer', '/answer/reasons/0', '/meta', '/meta/title', '/sources/rfc8446']) {
      assert.equal(isBlocked(blocked), true, `expected robots.txt to block ${blocked}`);
    }
    for (const allowed of ['/gallery/sources/agent-run.lifecycle.json', '/cases/explainer/first-rental']) {
      assert.equal(isBlocked(allowed), false, `expected robots.txt to keep ${allowed} crawlable`);
    }
    assert.equal(fs.existsSync(path.join(root, '_headers')), name === 'cloudflare');
    if (name === 'cloudflare') {
      const headers = fs.readFileSync(path.join(root, '_headers'), 'utf8');
      assert.match(headers, /\/\*\.json\n  X-Robots-Tag: noindex\n\/\*\.archify\.md\n  X-Robots-Tag: noindex/);
      const effectiveHeaders = requestPath => {
        const rules = [];
        let current = null;
        for (const raw of headers.split('\n')) {
          if (!raw.trim()) continue;
          if (!/^\s/.test(raw)) {
            current = { pattern: raw.trim(), directives: [] };
            rules.push(current);
          } else if (current) {
            current.directives.push(raw.trim());
          }
        }
        const matchPattern = (pattern, pathname) => {
          const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
          return new RegExp(`^${escaped}$`).test(pathname);
        };
        const out = new Map();
        for (const rule of rules) {
          if (!matchPattern(rule.pattern, requestPath)) continue;
          for (const directive of rule.directives) {
            if (directive.startsWith('! ')) {
              out.delete(directive.slice(2).trim().toLowerCase());
            } else {
              const colon = directive.indexOf(':');
              const key = directive.slice(0, colon).trim().toLowerCase();
              const value = directive.slice(colon + 1).trim();
              out.set(key, [...(out.get(key) ?? []), value]);
            }
          }
        }
        return out;
      };
      const expectedCache = [
        ['/', ['public, max-age=0, s-maxage=3600, stale-while-revalidate=86400']],
        ['/index.html', ['public, max-age=0, s-maxage=3600, stale-while-revalidate=86400']],
        ['/sitemap.xml', ['public, max-age=0, s-maxage=3600, stale-while-revalidate=86400']],
        ['/_astro/app.js', ['public, max-age=31536000, immutable']],
        ['/fonts/fonts.css', ['public, max-age=604800, stale-while-revalidate=86400']],
        ['/assets/archify-social-preview.png', ['public, max-age=86400, stale-while-revalidate=604800']],
        ['/skill-updates/archify/stable.json', ['public, max-age=0, s-maxage=300, stale-while-revalidate=600']],
        ['/gallery/sources/foo.json', ['public, max-age=0, s-maxage=3600, stale-while-revalidate=86400']],
        ['/cases/foo.archify.md', ['public, max-age=0, s-maxage=3600, stale-while-revalidate=86400']],
      ];
      for (const [requestPath, cacheValues] of expectedCache) {
        const merged = effectiveHeaders(requestPath);
        assert.deepEqual(merged.get('cache-control'), cacheValues, `${requestPath}: effective Cache-Control must not inherit duplicates`);
        assert.deepEqual(merged.get('x-frame-options'), ['SAMEORIGIN'], `${requestPath}: X-Frame-Options`);
        assert.deepEqual(merged.get('x-content-type-options'), ['nosniff'], `${requestPath}: X-Content-Type-Options`);
        assert.deepEqual(merged.get('referrer-policy'), ['strict-origin-when-cross-origin'], `${requestPath}: Referrer-Policy`);
        assert.deepEqual(merged.get('strict-transport-security'), ['max-age=31536000; includeSubDomains'], `${requestPath}: HSTS`);
        assert.deepEqual(merged.get('permissions-policy'), ['camera=(), microphone=(), geolocation=(), payment=(), usb=()'], `${requestPath}: Permissions-Policy`);
      }
      for (const noindexPath of ['/skill-updates/archify/stable.json', '/gallery/sources/foo.json', '/cases/foo.archify.md']) {
        assert.deepEqual(effectiveHeaders(noindexPath).get('x-robots-tag'), ['noindex'], `${noindexPath}: X-Robots-Tag`);
      }
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

const nodes = node => [node, ...(node.childNodes || []).flatMap(nodes)];
const attr = (node, name) => node?.attrs?.find(item => item.name === name)?.value;
const text = node => (node.childNodes || []).map(child => child.value || '').join('');

function assertCaseMetadata(html, entry, target = 'cloudflare') {
  const all = nodes(parse(html));
  const head = nodes(all.find(node => node.tagName === 'head'));
  const url = `https://archify.si/${entry.artifact.replace(/\.html$/, '')}`;
  const canonical = all.filter(node => node.tagName === 'link' && attr(node, 'rel') === 'canonical');
  assert.equal(canonical.length, 1);
  assert.ok(head.includes(canonical[0]));
  assert.equal(attr(canonical[0], 'href'), url);
  const robots = head.filter(node => node.tagName === 'meta' && attr(node, 'name') === 'robots');
  if (target === 'github') {
    assert.deepEqual(robots.map(node => attr(node, 'content')), ['noindex, follow'], `${entry.artifact}: github mirror must emit noindex, follow`);
  } else {
    assert.equal(robots.length, 0, `${entry.artifact}: cloudflare canonical case must stay indexable`);
  }
  assert.equal(attr(all.find(node => node.tagName === 'html'), 'lang'), entry.lang);
  const original = nodes(parse(fs.readFileSync(path.join(docs, entry.artifact), 'utf8')));
  assert.equal(text(head.find(node => node.tagName === 'title')), text(original.find(node => node.tagName === 'title')), 'original document title is preserved');
  assert.equal(html.split(SEO_BLOCK_START).length, 2);
  assert.equal(html.split(SEO_BLOCK_END).length, 2);
  const start = html.indexOf(SEO_BLOCK_START), end = html.indexOf(SEO_BLOCK_END) + SEO_BLOCK_END.length;
  assert.ok(start > html.indexOf('<head>') && end < html.indexOf('</head>'));
  const block = html.slice(start, end) + '\n';
  assert.equal(block, caseMetadata(entry, { target }));
  const metadata = nodes(parseFragment(block)).filter(node => node.tagName);
  const expectedTags = [
    ...(target === 'github' ? ['meta'] : []),
    'link', 'meta', 'meta', 'meta', 'meta', 'meta', 'meta', 'meta', 'meta', 'meta',
    ...(entry.documentDescription ? [] : ['meta']),
    'script',
  ];
  assert.deepEqual(metadata.map(node => node.tagName), expectedTags);
  assert.deepEqual(metadata.at(-1).attrs, [{ name: 'type', value: 'application/ld+json' }], 'the only inserted script is non-executable structured data');
  const meta = key => metadata.find(node => attr(node, 'name') === key || attr(node, 'property') === key);
  for (const key of ['og:description', 'twitter:description']) assert.equal(attr(meta(key), 'content'), entry.description);
  for (const key of ['og:image', 'twitter:image']) assert.equal(attr(meta(key), 'content'), SOCIAL_IMAGE);
  if (entry.documentDescription) {
    assert.equal(meta('description'), undefined, 'publication metadata must not duplicate the document description');
    const descriptions = head.filter(node => node.tagName === 'meta' && attr(node, 'name') === 'description');
    assert.equal(descriptions.length, 1, 'the artifact keeps exactly one document description');
    const descriptionText = attr(descriptions[0], 'content') || '';
    assert.ok(descriptionText.length >= 20, `${entry.artifact}: description text must not be emptied`);
    assert.doesNotMatch(descriptionText, /\*\*|`/, `${entry.artifact}: raw Markdown stripped from meta description`);
  } else {
    assert.equal(attr(meta('description'), 'content'), entry.description);
  }
  for (const key of ['og:title', 'twitter:title']) assert.equal(attr(meta(key), 'content'), entry.title);
  assert.equal(attr(meta('og:type'), 'content'), 'article');
  assert.equal(attr(meta('og:url'), 'content'), url);
  assert.equal(attr(meta('twitter:card'), 'content'), 'summary_large_image');
  assert.deepEqual(JSON.parse(text(metadata.at(-1))), {
    '@context': 'https://schema.org', '@type': 'CreativeWork', name: entry.title, description: entry.description,
    url, ...(entry.input === null ? {} : { isBasedOn: `https://archify.si/${entry.input}` }), inLanguage: entry.lang,
    isPartOf: { '@id': 'https://archify.si/#website' },
  });
  assert.doesNotMatch(block, /hreflang/, 'no invented translation');
  assert.ok(html.includes(SEO_NAV_START) && html.includes('href="https://archify.si/"') && html.includes('href="https://archify.si/cases"'), `${entry.artifact}: back-link nav injected`);
}

test('case discovery copy keeps the source-backed and illustrative boundaries explicit', () => {
  const byPath = file => PUBLISHED_CASES.find(entry => entry.artifact === file);
  assert.match(byPath('cases/life/leave-plan.workflow.html').description, /示例计划.*不代表真实日历或公司的休假政策/);
  assert.match(byPath('cases/life/renting.sequence.html').description, /金额和流程仅为示例/);
  assert.match(byPath('cases/life/monthly-money.dataflow.html').description, /Amounts are illustrative/);
  const mco = byPath('cases/mco-runtime.architecture.html');
  const source = JSON.parse(fs.readFileSync(path.join(docs, mco.input), 'utf8'));
  assert.ok(mco.description.includes(source.meta.repository.revision.slice(0, 7)));
  assert.match(mco.description, /authored source-backed diagram, not an execution trace/);
});

test('case metadata escapes HTML and JSON while retaining literal replacement tokens', () => {
  const root = fixture();
  const entry = PUBLISHED_CASES[0];
  const original = { title: entry.title, description: entry.description };
  try {
    entry.title = 'Price $& with $` and $\' and $$ <offer> "quoted"';
    entry.description = 'Text </script><script>alert("not executable")</script> & <meta name="extra">';
    publishSeo(root, { name: 'github' });
    assertCaseMetadata(fs.readFileSync(path.join(root, entry.artifact), 'utf8'), entry, 'github');
  } finally {
    Object.assign(entry, original);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('publication rejects every missing selected case artifact or declared source before writing metadata', () => {
  const root = fixture();
  try {
    const gallery = path.join(root, `gallery/artifacts/${CASES[0].output}`);
    const original = fs.readFileSync(gallery);
    for (const entry of PUBLISHED_CASES) for (const file of [entry.artifact, entry.input].filter(file => file !== null)) {
      fs.rmSync(path.join(root, file));
      assert.throws(() => publishSeo(root, { name: 'cloudflare' }), /Missing published case/);
      assert.deepEqual(fs.readFileSync(gallery), original, 'missing inventory must not partially publish gallery metadata');
      fs.copyFileSync(path.join(docs, file), path.join(root, file));
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('publication fails closed for missing localized pages or changed proof artifacts/sources', () => {
  const root = fixture();
  try {
    fs.rmSync(path.join(root, 'zh/guide.html'));
    assert.throws(() => publishSeo(root, { name: 'cloudflare' }), /Missing indexable page/);
    fs.writeFileSync(path.join(root, 'zh/guide.html'), '<html></html>');
    const first = CASES[0];
    fs.appendFileSync(path.join(root, `gallery/artifacts/${first.output}`), 'changed');
    assert.throws(() => publishSeo(root, { name: 'cloudflare' }), /Artifact proof hash mismatch/);
    fs.copyFileSync(path.join(docs, `gallery/artifacts/${first.output}`), path.join(root, `gallery/artifacts/${first.output}`));
    fs.appendFileSync(path.join(root, `gallery/sources/${first.input}`), 'changed');
    assert.throws(() => publishSeo(root, { name: 'cloudflare' }), /Source proof hash mismatch/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
