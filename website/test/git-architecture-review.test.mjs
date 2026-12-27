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

test('bilingual Git architecture review page compares all four tools against pinned PR evidence and enters sitemap', () => {
  const urls = parseSitemap(fs.readFileSync(path.join(output, 'sitemap.xml'), 'utf8'));
  const pinnedCommit = '8bcb443e82d1da97c78aa6d626ad6e18ec54120b';
  for (const lang of ['en', 'zh']) {
    const prefix = lang === 'zh' ? 'zh/' : '';
    const route = `${prefix}cases/git-architecture-review`;
    assert.ok(urls.includes(`https://archify.si/${route}`), `${lang}: sitemap includes ${route}`);
    const file = `${route}.html`;
    const documentUrl = new URL(`${route}${extension}`, origin);
    const all = nodes(parse(fs.readFileSync(path.join(output, file), 'utf8')));
    const base = new URL(attr(all.find(node => node.tagName === 'base'), 'href'), documentUrl);
    const article = all.find(node => node.tagName === 'article');
    assert.ok(article, file);
    assert.equal(nodes(article).filter(node => node.tagName === 'h1').length, 1);

    const visible = text(article);
    for (const term of ['Mermaid', 'draw.io', 'D2', 'Archify', 'TALA', '202', 'acquired: true', 'checkoutQueue.ts']) {
      assert.ok(visible.includes(term), `${lang}: missing ${term}`);
    }

    const matrix = nodes(article).filter(node => node.tagName === 'table')[1];
    assert.ok(matrix, `${lang}: comparison matrix table`);
    const matrixRows = nodes(matrix).filter(node => node.tagName === 'tr').slice(1);
    for (const row of matrixRows) {
      const cells = nodes(row).filter(node => node.tagName === 'td').map(cell => text(cell).trim());
      assert.equal(cells.length, 5, `${lang}: matrix row has 5 populated cells`);
      assert.ok(cells[4].length > 20, `${lang}: Archify cell is not truncated`);
    }
    for (const option of ['auto', 'compare', 'code-analysis', 'ts', 'py', 'java', 'kotlin']) {
      assert.ok(text(matrix).includes(option), `${lang}: matrix includes ${option}`);
    }

    const permalinks = nodes(article)
      .filter(node => node.tagName === 'a')
      .map(node => attr(node, 'href') || '')
      .filter(href => href.includes(`https://github.com/tt-a1i/pr-lens-demo/blob/${pinnedCommit}/`));
    assert.ok(permalinks.length >= 4, `${lang}: expected pinned source permalinks, got ${permalinks.length}`);

    const sectionIds = ['review-pr', 'matrix', 'tool-inputs', 'selection-rule', 'limits'];
    const toc = all.find(node => attr(node, 'class') === 'article-toc');
    const tocLinks = nodes(toc).filter(node => node.tagName === 'a');
    assert.deepEqual(tocLinks.map(link => new URL(attr(link, 'href'), base).hash.slice(1)), sectionIds);
    for (const link of tocLinks) {
      const id = decodeURIComponent(new URL(attr(link, 'href'), base).hash.slice(1));
      const anchor = nodes(article).find(node => attr(node, 'id') === id);
      assert.ok(anchor, `${lang}: missing TOC anchor ${id}`);
    }
  }
});
