import { sitePages } from '../src/data/site-urls.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from 'parse5';

const nodes = node => [node, ...(node.childNodes || []).flatMap(nodes)];
const attr = (node, name) => node.attrs?.find(item => item.name === name)?.value;
const hasClass = (node, name) => (attr(node, 'class') || '').split(/\s+/).includes(name);
const pages = sitePages;
const cloudflare = process.env.ARCHIFY_SITE_TARGET === 'cloudflare';
const output = new URL(cloudflare ? '../dist-cloudflare/' : '../dist/', import.meta.url);
const origin = cloudflare ? 'https://archify.si/' : 'https://tt-a1i.github.io/archify/';
const extension = cloudflare ? '' : '.html';

test('all built pages expose one shared top navigation and the correct current page', () => {
  for (const lang of ['en', 'zh']) for (const page of pages) {
    const file = page === 'index' ? (lang === 'zh' ? 'zh.html' : 'index.html') : `${lang === 'zh' ? 'zh/' : ''}${page}.html`;
    const hrefFor = target => `${origin}${lang === 'zh' ? 'zh/' : ''}${target}${extension}`;
    const dom = parse(fs.readFileSync(new URL(file, output), 'utf8'));
    const bases = nodes(dom).filter(node => node.tagName === 'base');
    assert.equal(bases.length, 1, file);
    assert.equal(attr(bases[0], 'href'), '../'.repeat(file.split('/').length - 1) || './', file);
    const baseUri = new URL(attr(bases[0], 'href'), new URL(cloudflare ? file.replace(/\.html$/, '').replace(/^index$/, '') : file, origin));
    const resolvedHref = node => new URL(attr(node, 'href'), baseUri).href;
    const nav = nodes(dom).find(node => node.tagName === 'nav' && hasClass(node, 'site-nav'));
    assert.ok(nav, page);
    const links = nodes(nav).filter(node => node.tagName === 'a' && hasClass(node, 'nav-link'));
    assert.deepEqual(links.map(resolvedHref), [
      ...['guide', 'gallery', 'start', 'community', 'contributors'].map(hrefFor), 'https://github.com/tt-a1i/archify',
    ], page);
    assert.deepEqual(links.filter(node => attr(node, 'aria-current') === 'page').map(resolvedHref),
      ['index', 'cases', 'agent-diagrams', 'compare', 'benchmark', 'mermaid-alternative', 'mermaid-editor', 'drawio-alternative', 'excalidraw-alternative', 'diagram-design-alternative', 'd2-alternative', 'plantuml-alternative', 'c4-diagram-alternative', 'ai-flowchart-generator', 'ai-er-diagram-generator', 'eraser-alternative', 'lucidchart-alternative', 'ai-uml-diagram-generator', 'codebase-architecture-diagram', 'cursor-diagrams', 'architecture-diagram-examples', 'ai-sequence-diagram', 'claude-code-codex-diagrams', 'offline-edit-excalidraw-pptx', 'pr-diff-ci-drift', 'local-offline-private-codebase'].includes(page) || page.startsWith('cases/') ? [] : [hrefFor(page)], page);
    const community = links.find(node => resolvedHref(node) === hrefFor('community'));
    if (page === 'index' || page === 'guide') {
      assert.equal(attr(community, 'data-i18n'), page === 'index' ? 'nav-community' : 'navCommunity', page);
    } else {
      assert.equal(attr(community, 'data-en'), 'Community', page);
      assert.equal(attr(community, 'data-zh'), '社区包', page);
    }
    if (page === 'index') {
      const install = nodes(nav).find(node => hasClass(node, 'nav-cta'));
      const destination = new URL(resolvedHref(install));
      assert.equal(destination.href, `${origin}${lang === 'zh' ? `zh${extension}` : ''}#quickstart`, 'homepage installation opens the quick start');
    }
    const row = nodes(nav).find(node => hasClass(node, 'nav-links'));
    assert.equal(nodes(row).filter(node => node.tagName === 'a').length, 6, page);
  }
});

test('the homepage retains its footer catalog link alongside the top entry', () => {
  const dom = parse(fs.readFileSync(new URL('index.html', output), 'utf8'));
  const footer = nodes(dom).find(node => node.tagName === 'footer');
  const base = nodes(dom).filter(node => node.tagName === 'base');
  assert.equal(base.length, 1);
  assert.equal(attr(base[0], 'href'), './');
  const baseUri = new URL(attr(base[0], 'href'), new URL(cloudflare ? '' : 'index.html', origin));
  assert.ok(nodes(footer).some(node => node.tagName === 'a' && new URL(attr(node, 'href'), baseUri).href === `${origin}community${extension}`));
});

test('built pages localize navigation aria-labels and default to the light theme-color', () => {
  for (const lang of ['en', 'zh']) for (const page of pages) {
    const file = page === 'index' ? (lang === 'zh' ? 'zh.html' : 'index.html') : `${lang === 'zh' ? 'zh/' : ''}${page}.html`;
    const all = nodes(parse(fs.readFileSync(new URL(file, output), 'utf8')));
    const nav = all.find(node => node.tagName === 'nav' && hasClass(node, 'site-nav'));
    assert.equal(attr(nav, 'aria-label'), lang === 'zh' ? '主导航' : 'Primary navigation', file);
    const toggle = nodes(nav).find(node => hasClass(node, 'btn-theme'));
    assert.equal(attr(toggle, 'aria-label'), lang === 'zh' ? '切换到深色主题' : 'Switch to dark theme', file);
    const logo = attr(nodes(nav).find(node => hasClass(node, 'nav-logo')), 'aria-label');
    if (page !== 'index') assert.match(logo, lang === 'zh' ? /^(返回 )?Archify (首页|项目主页)$/ : /Archify (home|project page)$/, file);
    if (page !== 'contributors') { // contributors uses ContributorLayout
      const meta = all.find(node => node.tagName === 'meta' && attr(node, 'name') === 'theme-color');
      assert.equal(attr(meta, 'content'), '#f5f6f3', file);
    }
  }
});

test('mermaid editor aria-labels come from the localized copy', () => {
  const source = fs.readFileSync(new URL('../src/scripts/mermaid-editor-client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /'aria-label': ['"`]/);
  for (const label of ['编辑器工具栏', '缩小', '放大', '缩放控制', '起始示例']) assert.ok(source.includes(`'${label}'`), label);
});


test('both localized homepages link to the existing architecture source case', () => {
  for (const lang of ['en', 'zh']) {
    const file = lang === 'zh' ? 'zh.html' : 'index.html';
    const dom = parse(fs.readFileSync(new URL(file, output), 'utf8'));
    const baseUri = new URL(attr(nodes(dom).find(node => node.tagName === 'base'), 'href'), new URL(file, origin));
    const expected = `${origin}${lang === 'zh' ? 'zh/' : ''}cases/mco-runtime${extension}`;
    const link = nodes(dom).find(node => node.tagName === 'a' && hasClass(node, 'type-more') &&
      new URL(attr(node, 'href'), baseUri).href === expected);
    assert.ok(link, `${lang}: architecture panel offers the localized source case`);
    assert.ok(nodes(link).some(node => node.nodeName === '#text' && node.value.trim()), 'case entry has readable link text');
    assert.ok(fs.existsSync(new URL(`${lang === 'zh' ? 'zh/' : ''}cases/mco-runtime.html`, output)), 'case destination is built');
  }
});
