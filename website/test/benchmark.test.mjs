import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { parseSitemap } from '../scripts/indexnow.mjs';

const website = fileURLToPath(new URL('../', import.meta.url));
const cloudflare = process.env.ARCHIFY_SITE_TARGET === 'cloudflare';
const output = path.join(website, cloudflare ? 'dist-cloudflare' : 'dist');
const origin = cloudflare ? 'https://archify.si/' : 'https://tt-a1i.github.io/archify/';
const extension = cloudflare ? '' : '.html';
const nodes = node => [node, ...(node.childNodes || []).flatMap(nodes)];
const attr = (node, name) => node?.attrs?.find(item => item.name === name)?.value;
const text = node => node?.nodeName === '#text' ? node.value : (node?.childNodes || []).map(text).join('');

for (const lang of ['en', 'zh']) {
  test(`${lang} benchmark page exposes verified replay metrics, honest trade-offs, capability table, and CLI commands`, () => {
    const prefix = lang === 'zh' ? 'zh/' : '';
    const file = `${prefix}benchmark.html`;
    const documentUrl = new URL(`${prefix}benchmark${extension}`, origin);
    const all = nodes(parse(fs.readFileSync(path.join(output, file), 'utf8')));
    const base = new URL(attr(all.find(node => node.tagName === 'base'), 'href'), documentUrl);
    const article = all.find(node => node.tagName === 'article');
    assert.ok(article, file);
    assert.equal(nodes(article).filter(node => node.tagName === 'h1').length, 1);

    const visible = text(article);
    for (const fact of [
      '9045d28304f325409b5170198633bb653fc203b9',
      '50e924bcff4a9c89feb831b3ba94539e9cd84f72',
      '34 / 41',
      '319.85',
      '331.97',
      '10,431.5',
      '9,486.9',
      '19,841.7',
      '19,456.2',
      '405.2',
      '338.6',
      '551.3',
      '510.3',
      'shortEndpointSegmentCount',
      'minSegmentPx',
      'mermaid-migration.workflow.json',
      'rag-pipeline.architecture.json',
      'agent-tool-call.workflow.json',
      'web-app-auto.architecture.json',
      'checkout-platform.head.architecture.json',
      'incident-response.workflow.json',
      'release-delivery.workflow.json',
      'viewportHeightIssues',
      'routesOverSuggestedBends',
      'routesOverSuggestedStretch',
      '570.17',
      '1936.75',
      '99.02',
      '13.42',
      '543.95',
      '113/113',
      '129',
      '11.4.2',
      'v0.6.9',
      '2.43.0',
      '1.2025.0',
      'f014257c4',
      'topology-ordered-edges-no-lifelines',
    ]) {
      assert.ok(visible.includes(fact), `${lang}: missing verified fact ${fact}`);
    }
    assert.doesNotMatch(visible, /aggregateRating|reviewCount|ratingValue/);
    assert.doesNotMatch(fs.readFileSync(path.join(output, file), 'utf8'), /https:\/\/tt-a1i\.github\.io/);

    const tables = nodes(article).filter(node => node.tagName === 'table');
    assert.ok(tables.length >= 7, `${lang}: expected replay and capability tables`);
    const capabilityTable = tables[tables.length - 1];
    const capHeaders = nodes(nodes(capabilityTable).filter(node => node.tagName === 'tr')[0]).filter(node => node.tagName === 'th');
    assert.equal(capHeaders.length, 6, `${lang}: capability table has 6 columns`);
    for (const row of nodes(capabilityTable).filter(node => node.tagName === 'tr').slice(1)) {
      const cells = nodes(row).filter(node => node.tagName === 'td').map(cell => text(cell).trim());
      assert.equal(cells.length, 6, `${lang}: capability row has 6 populated cells (no truncated pipe)`);
      for (const cell of cells) assert.ok(cell.length > 0, `${lang}: non-empty capability cell`);
    }
    for (const option of ['auto', 'compare', 'code-analysis', 'ts', 'py', 'java', 'kotlin', 'preview-base-url', 'archify story pptx', 'pr attach']) {
      assert.ok(text(capabilityTable).includes(option), `${lang}: capability table includes ${option}`);
    }

    const sectionIds = ['cross-tool-5', 'summary', 'corpus-41', 'mermaid-migration', 'tradeoffs', 'capabilities', 'reproduce'];
    const toc = all.find(node => attr(node, 'class') === 'article-toc');
    const tocLinks = nodes(toc).filter(node => node.tagName === 'a');
    assert.deepEqual(tocLinks.map(link => new URL(attr(link, 'href'), base).hash.slice(1)), sectionIds);
    for (const link of tocLinks) {
      const destination = new URL(attr(link, 'href'), base);
      assert.equal(destination.origin + destination.pathname, documentUrl.origin + documentUrl.pathname, 'TOC fragments stay on this page');
      const id = decodeURIComponent(destination.hash.slice(1));
      const anchor = nodes(article).find(node => attr(node, 'id') === id);
      assert.ok(anchor, `${lang}: TOC target ${id}`);
      const boundary = anchor.parentNode.tagName === 'p' ? anchor.parentNode : anchor;
      const siblings = boundary.parentNode.childNodes;
      const next = siblings.slice(siblings.indexOf(boundary) + 1).find(node => node.tagName);
      assert.equal(next?.tagName, 'h2', `${id}: anchor precedes its heading`);
      assert.equal(text(next), text(link), `${id}: TOC label matches heading`);
    }

    const codeBlocks = nodes(article).filter(node => node.tagName === 'pre').map(text).join('\n');
    assert.ok(codeBlocks.includes('docker build -f benchmarks/cross-tool/Dockerfile'), `${lang}: reproducible 5-tool docker command`);
    assert.ok(codeBlocks.includes('node scripts/replay-corpus.mjs'), `${lang}: reproducible replay command`);
    assert.ok(codeBlocks.includes('--corpus docs/cases/mermaid-migration.workflow.json'), `${lang}: separate mermaid-migration replay command`);

    const links = nodes(article).filter(node => node.tagName === 'a').map(node => new URL(attr(node, 'href'), base));
    for (const url of links) {
      if (url.origin !== new URL(origin).origin) continue;
      const relative = decodeURIComponent(url.pathname).replace(new RegExp(`^/${cloudflare ? '' : 'archify/'}`), '');
      const target = path.resolve(output, relative || 'index.html');
      assert.ok(target.startsWith(`${output}${path.sep}`), `${lang}: link escapes output ${url.href}`);
      const candidates = [target, `${target}.html`, path.join(target, 'index.html')];
      assert.ok(candidates.some(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()), `${lang}: dead internal link ${url.href}`);
    }

    const schema = JSON.parse(text(all.find(node => node.tagName === 'script' && attr(node, 'type') === 'application/ld+json')));
    const structured = schema['@graph'].find(item => item['@type'] === 'TechArticle');
    assert.equal(structured.url, `https://archify.si/${prefix}benchmark`);
    assert.equal(structured.inLanguage, lang === 'zh' ? 'zh-Hans' : 'en');
    assert.ok(schema['@graph'].some(item => item['@type'] === 'BreadcrumbList'));

    const switcher = all.find(node => attr(node, 'data-language-switch') !== undefined);
    const switched = new URL(attr(switcher, 'href'), base);
    assert.equal(switched.pathname, new URL(`${lang === 'zh' ? '' : 'zh/'}benchmark${extension}`, origin).pathname);
  });
}

test('both benchmark routes are in the sitemap and linked from compare and agent-diagrams', () => {
  const urls = parseSitemap(fs.readFileSync(path.join(output, 'sitemap.xml'), 'utf8'));
  for (const url of ['https://archify.si/benchmark', 'https://archify.si/zh/benchmark']) {
    assert.ok(urls.includes(url), `sitemap includes ${url}`);
  }
  for (const lang of ['en', 'zh']) {
    const prefix = lang === 'zh' ? 'zh/' : '';
    const expected = `${prefix}benchmark${extension}`;
    for (const page of ['compare', 'agent-diagrams']) {
      const html = fs.readFileSync(path.join(output, `${prefix}${page}.html`), 'utf8');
      assert.ok(html.includes(`href="${expected}"`), `${prefix}${page} links to ${expected}`);
    }
  }
});
