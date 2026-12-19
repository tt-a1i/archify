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
  test(`${lang} compare page answers first, compares four tools, and links verified artifacts`, () => {
    const prefix = lang === 'zh' ? 'zh/' : '';
    const file = `${prefix}compare.html`;
    const documentUrl = new URL(`${prefix}compare${extension}`, origin);
    const all = nodes(parse(fs.readFileSync(path.join(output, file), 'utf8')));
    const title = text(all.find(node => node.tagName === 'title'));
    for (const term of lang === 'en' ? ['Mermaid'] : ['Mermaid', '架构图', 'draw.io', 'D2', 'ProcessOn']) {
      assert.ok(title.includes(term), `${lang}: compare title includes ${term}`);
    }
    if (lang === 'en') assert.match(title, /^Mermaid Alternatives for AI Coding Agents/);
    const base = new URL(attr(all.find(node => node.tagName === 'base'), 'href'), documentUrl);
    const article = all.find(node => node.tagName === 'article');
    assert.ok(article, file);
    assert.equal(nodes(article).filter(node => node.tagName === 'h1').length, 1);

    const visible = text(article);
    for (const tool of ['Mermaid', 'beautiful-mermaid', 'draw.io', 'Excalidraw', 'PlantUML', 'D2', 'LikeC4', 'Eraser.io']) assert.ok(visible.includes(tool), `${lang}: ${tool}`);
    if (lang === 'zh') assert.ok(visible.includes('ProcessOn'), 'zh: ProcessOn');
    assert.match(visible, lang === 'en' ? /short answer/i : /先说结论/);
    assert.match(visible, lang === 'en' ? /not a lossless converter|not a Mermaid parser/i : /不是无损转换/);
    assert.doesNotMatch(visible, /aggregateRating|reviewCount|ratingValue/);

    const [table, engineering] = nodes(article).filter(node => node.tagName === 'table');
    assert.ok(table, `${lang}: semantic comparison table`);
    const rows = nodes(table).filter(node => node.tagName === 'tr');
    assert.equal(rows.length, 9);
    const header = nodes(rows[0]).filter(node => node.tagName === 'th').map(node => text(node).trim());
    assert.equal(header.length, 5, `${lang}: four tools plus the dimension column`);
    for (const tool of ['Archify', 'Mermaid', 'Excalidraw', 'PlantUML / D2']) assert.ok(header.includes(tool), `${lang}: ${tool} column`);

    assert.ok(engineering, `${lang}: engineering decisions`);
    const tools = ['Mermaid', 'draw.io', 'D2', 'Archify'];
    if (lang === 'zh') tools.push('ProcessOn');
    assert.deepEqual(nodes(engineering).filter(node => node.tagName === 'th').slice(1).map(text), tools);
    const dimensions = nodes(engineering).filter(node => node.tagName === 'tr').slice(1);
    assert.equal(dimensions.length, 7);
    for (const row of dimensions) {
      assert.equal(nodes(row).filter(node => node.tagName === 'td' && text(node).trim()).length, tools.length + 1);
    }
    const prEvidenceRow = dimensions.find(row => /PR/.test(text(nodes(row).filter(node => node.tagName === 'td')[0])));
    assert.ok(prEvidenceRow, `${lang}: PR evidence row`);
    const prEvidenceCells = nodes(prEvidenceRow).filter(node => node.tagName === 'td').map(cell => text(cell).trim());
    for (const option of ['auto', 'compare', 'code-analysis', 'ts', 'py', 'java', 'kotlin']) {
      assert.ok(prEvidenceCells[4].includes(option), `${lang}: Archify PR cell includes ${option}`);
    }
    if (lang === 'zh') {
      assert.ok(prEvidenceCells[5].includes('版本快照'), 'zh: ProcessOn PR cell keeps its review guidance');
    }
    for (const term of ['Git diff', 'Dagre', 'ELK', 'TALA', 'CLI', 'GitHub README', 'PR']) {
      assert.ok(text(engineering).includes(term), `${lang}: ${term}`);
    }
    assert.doesNotMatch(text(engineering), /另装 TALA|separately installed TALA/i, `${lang}: TALA is bundled in D2 v0.9.0+`);
    const layoutAdvice = nodes(article).find(node => node.tagName === 'p' && text(node).includes('ELK'));
    assert.match(text(layoutAdvice), lang === 'en' ? /host version.*keep Mermaid/ : /宿主版本.*保留 Mermaid/);

    const ids = new Set(all.map(node => attr(node, 'id')).filter(Boolean));
    for (const id of ['answer', 'matrix', 'boundaries', 'workflows', 'limits']) assert.ok(ids.has(id), `${lang}: stable section ${id}`);
    const toc = all.find(node => attr(node, 'class') === 'article-toc');
    for (const link of nodes(toc).filter(node => node.tagName === 'a')) {
      const destination = new URL(attr(link, 'href'), base);
      assert.equal(destination.origin + destination.pathname, documentUrl.origin + documentUrl.pathname, 'TOC fragments stay on this page');
      const id = decodeURIComponent(destination.hash.slice(1));
      const anchor = nodes(article).find(node => attr(node, 'id') === id);
      assert.ok(anchor, `${lang}: TOC target ${id}`);
      const boundary = anchor.parentNode.tagName === 'p' ? anchor.parentNode : anchor;
      const siblings = boundary.parentNode.childNodes;
      const next = siblings.slice(siblings.indexOf(boundary) + 1).find(node => node.tagName);
      assert.equal(next?.tagName, 'h2', `${id}: anchor precedes its heading`);
      assert.equal(text(next), text(link), `${id}: TOC label matches the section`);
    }

    const articleLinks = nodes(article).filter(node => node.tagName === 'a');
    for (const skill of ['Diagram Design', 'drawio-skill', 'Fireworks Tech Graph']) {
      assert.ok(articleLinks.some(link => text(link).trim() === skill), `${lang}: linked agent skill ${skill}`);
    }
    const links = articleLinks.map(node => new URL(attr(node, 'href'), base));
    const migration = 'cases/mermaid-migration.workflow';
    for (const ext of ['html', 'json']) {
      const expected = new URL(`${migration}.${ext}`, origin);
      assert.ok(links.some(link => link.href === expected.href), `${lang}: missing ${expected.href}`);
    }
    const workflow = JSON.parse(fs.readFileSync(path.join(output, migration + '.json'), 'utf8'));
    const source = text(nodes(article).find(node => node.tagName === 'pre' && text(node).startsWith('flowchart LR')));
    const lines = source.split('\n').map(line => line.trim());
    assert.equal(workflow.nodes.length, 12);
    assert.equal(workflow.edges.length, 15);
    const decisions = workflow.nodes.filter(node => workflow.edges.filter(edge => edge.from === node.id).length > 1);
    assert.equal(decisions.length, 3);
    const branches = workflow.edges.filter(edge => decisions.some(node => node.id === edge.from));
    assert.equal(branches.filter(edge => edge.label).length, 8);
    for (const lane of workflow.lanes) {
      const start = lines.indexOf(`subgraph ${lane.label}`);
      assert.ok(start > 0, `${lang}: ${lane.label}`);
      const members = lines.slice(start + 1, lines.indexOf('end', start));
      const expected = workflow.nodes.filter(node => node.lane === lane.id).map(node =>
        decisions.includes(node) ? `${node.id}{${node.label}}` : `${node.id}[${node.label}]`);
      assert.deepEqual(members.sort(), expected.sort());
    }
    const edges = workflow.edges.map(({ from, to, label }) => `${from} -->${label ? `|${label}|` : ''} ${to}`);
    assert.deepEqual(lines.filter(line => line.includes('-->')).sort(), edges.sort());
    const required = [`agent-diagrams${extension}#mermaid-input`, `start${extension}?type=workflow&input=description`, `cases/mco-runtime${extension}`, 'cases/mco-runtime.architecture.html', 'cases/explainer/p99-tail-latency.html', 'cases/explainer/tls-first-visit.html', 'cases/explainer/first-rental.html', 'cases/life/leave-plan.workflow.html', 'cases/community/shanghai-citywalk.html'];
    for (const target of required) {
      const url = new URL(target, base);
      const suffix = url.pathname.slice(url.pathname.lastIndexOf('/') + 1) + url.search + url.hash;
      assert.ok(links.some(link => link.pathname.endsWith(suffix.split('?')[0].split('#')[0]) && link.search === url.search && link.hash === url.hash), `${lang}: missing workflow link ${target}`);
    }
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
    assert.equal(structured.url, `https://archify.si/${prefix}compare`);
    assert.equal(structured.inLanguage, lang === 'zh' ? 'zh-Hans' : 'en');

    const switcher = all.find(node => attr(node, 'data-language-switch') !== undefined);
    const switched = new URL(attr(switcher, 'href'), base);
    assert.equal(switched.pathname, new URL(`${lang === 'zh' ? '' : 'zh/'}compare${extension}`, origin).pathname);
  });
}

test('both compare routes are in the sitemap and IndexNow inventory', () => {
  const urls = parseSitemap(fs.readFileSync(path.join(output, 'sitemap.xml'), 'utf8'));
  for (const url of ['https://archify.si/compare', 'https://archify.si/zh/compare']) assert.ok(urls.includes(url));
});
