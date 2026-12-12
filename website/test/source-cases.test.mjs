import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { ChromeVisualBrowser, findChrome } from '../../archify/bin/visual-check.mjs';
import { sourceCases, githubPermalink } from '../src/data/source-cases.mjs';
import { canonicalUrl } from '../src/data/site-urls.mjs';
import { validateSourceCases } from '../scripts/publish-seo.mjs';
import { parseSitemap } from '../scripts/indexnow.mjs';

const website = fileURLToPath(new URL('../', import.meta.url));
const docs = fileURLToPath(new URL('../../docs/', import.meta.url));
const cloudflare = process.env.ARCHIFY_SITE_TARGET === 'cloudflare';
const output = path.join(website, cloudflare ? 'dist-cloudflare' : 'dist');
const clone = value => structuredClone(value);
const nodes = node => [node, ...(node.childNodes || []).flatMap(nodes)];
const attr = (node, name) => node?.attrs?.find(item => item.name === name)?.value;
const text = node => node?.nodeName === '#text' ? node.value : ['script', 'style'].includes(node?.tagName) ? '' : (node?.childNodes || []).map(text).join('');

function rejects(records, pattern, root = docs) {
  assert.throws(() => validateSourceCases(records, { root }), pattern);
}

test('source-case publication accepts all real bilingual fixed-commit bindings', () => {
  assert.deepEqual(sourceCases.map(item => item.slug), ['astron-agent-runtime', 'cobra-genman', 'dify-plugin-sandbox', 'browser-use-repl-guard', 'cline-plugin-hook-sandbox', 'opencode-permission-policy-auth', 'mcp-ts-sdk-http-auth-session', 'langgraph-pregel-interrupt-checkpoint', 'codex-approval-guardian-sandbox', 'n8n-task-runner-broker-sandbox', 'open-webui-tool-approval-monty-sandbox', 'gemini-cli-policy-trust-sandbox', 'ollama-host-proxy-scheduler-runner']);
  assert.deepEqual(sourceCases.map(item => item.repository.revision), [
    'a77c92a9dcd15dc55f5c2b19f778e643cb2e41f1',
    'e392f3204db0445f1f4ad47448b04d8c8ad04c2a',
    '8394eb190b16544e0d6c8b005fd18d7f07a00e71',
    '30dffbb9285e7bd8d2c81698d8a4712d5953ada5',
    'fa6a3452b84b64cf6b04c59aebdb42f1386c540a',
    '7d1900c27b1e838970d1c8360990ef7bde981236',
    'afbf9de8303246c7af7a60fa5baa5c85fe6e20db',
    '07eb85e580a8cb5611dd9a87672a84a9bb6cb39d',
    'd482f280f0745401787cd694aebd154403e5f3a2',
    'b43661df0f4748a57b8c3a41fa6b4a649dbccb4d',
    'f8e9e6cef585b4bb83029d717ac4bef47ddb2a28',
    '35ffa2f5c33482848418bda71b8e3585b93d2d6b',
    '41f5fe100f885aee7cf57b4b88292525d1e1739a',
  ]);
  assert.deepEqual(sourceCases.map(item => item.en.evidence.length), [11, 7, 7, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6]);
  validateSourceCases(clone(sourceCases));
});

test('source-case publication rejects invalid identities, locales, metadata, and evidence', () => {
  let records = clone(sourceCases);
  records[0].slug = records[0].page = 'cases/cache-miss-flow';
  records[0].slug = 'cache-miss-flow';
  rejects(records, /Duplicate or overlapping source case slug/);

  records = clone(sourceCases);
  records[0].repository.url = 'https://example.com/iflytek/astron-agent';
  rejects(records, /requires a GitHub repository/);
  records = clone(sourceCases);
  records[0].repository.revision = 'a77c92a';
  rejects(records, /fixed 40-character commit SHA/);
  records = clone(sourceCases);
  records[0].artifact = 'cases/other.architecture.html';
  rejects(records, /artifact must match slug/);

  for (const lang of ['en', 'zh']) {
    records = clone(sourceCases);
    delete records[0][lang];
    rejects(records, new RegExp(`requires ${lang} metadata`));
    records = clone(sourceCases);
    delete records[0][lang].shortAnswer;
    rejects(records, /requires a 2–3 paragraph.*conclusion/);
    records = clone(sourceCases);
    delete records[0][lang].boundaries;
    rejects(records, /requires complete.*boundaries/);
    records = clone(sourceCases);
    delete records[0][lang].limits;
    rejects(records, /requires.*evidence boundaries/);
    records = clone(sourceCases);
    records[0][lang].title = 'x'.repeat(69);
    rejects(records, /title exceeds 68/);
    records = clone(sourceCases);
    records[0][lang].description = lang === 'en' ? 'x'.repeat(134) : '短'.repeat(89);
    rejects(records, /description must be/);
  }

  records = clone(sourceCases);
  records[0].en.evidence[0].sources[0].path = '../outside.go';
  rejects(records, /invalid evidence path/);
  records = clone(sourceCases);
  records[0].en.evidence[0].sources[0].line = 0;
  rejects(records, /positive line/);
  records = clone(sourceCases);
  records[0].en.boundaries[0].sources[0].endLine = records[0].en.boundaries[0].sources[0].line - 1;
  rejects(records, /invalid line range/);
});

test('source-case publication fails closed for missing, empty, or revision-mismatched artifacts', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-source-case-proof-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const item = clone(sourceCases[1]);
  fs.mkdirSync(path.join(root, 'cases'), { recursive: true });
  for (const file of [item.artifact, item.input]) fs.copyFileSync(path.join(docs, file), path.join(root, file));

  fs.rmSync(path.join(root, item.artifact));
  rejects([item], /artifact is missing or empty/, root);
  fs.copyFileSync(path.join(docs, item.artifact), path.join(root, item.artifact));
  fs.writeFileSync(path.join(root, item.input), '');
  rejects([item], /artifact is missing or empty/, root);
  fs.copyFileSync(path.join(docs, item.input), path.join(root, item.input));
  const source = JSON.parse(fs.readFileSync(path.join(root, item.input), 'utf8'));
  source.meta.repository.revision = '0'.repeat(40);
  fs.writeFileSync(path.join(root, item.input), JSON.stringify(source));
  rejects([item], /JSON revision mismatch/, root);
});

test('all built source articles publish static evidence, reciprocal metadata, and discovery entries', () => {
  const sitemapUrls = parseSitemap(fs.readFileSync(path.join(output, 'sitemap.xml'), 'utf8'));
  const llms = fs.readFileSync(path.join(output, 'llms-full.txt'), 'utf8');
  assert.equal(sitemapUrls.length, 294);
  assert.doesNotMatch(llms, /\[\[SOURCE_CASE_ARTICLES\]\]/);
  for (const item of sourceCases) for (const lang of ['en', 'zh']) {
    const file = `${lang === 'zh' ? 'zh/' : ''}${item.page}.html`;
    const all = nodes(parse(fs.readFileSync(path.join(output, file), 'utf8')));
    const article = all.find(node => node.tagName === 'article');
    const copy = item[lang];
    assert.equal(nodes(article).filter(node => node.tagName === 'h1').length, 1, file);
    assert.equal(text(nodes(article).find(node => node.tagName === 'h1')), copy.question, file);
    const visible = text(article);
    for (const value of [
      ...copy.shortAnswer,
      ...copy.evidence.flatMap(row => [row.summary, ...row.sources.map(source => `${source.path}#L${source.line}${source.endLine && source.endLine !== source.line ? `-L${source.endLine}` : ''}`)]),
      ...copy.boundaries.flatMap(boundary => [boundary.heading, ...boundary.paragraphs]),
      ...copy.path.flatMap(step => [step.heading, ...step.paragraphs]),
      ...copy.limits,
      copy.starterPrompt,
      item.repository.revision,
    ]) assert.ok(visible.includes(value), `${file}: missing authored source evidence: ${value}`);
    const rows = nodes(article).filter(node => node.tagName === 'tr' && node.parentNode?.tagName === 'tbody');
    assert.equal(rows.length, copy.evidence.length, `${file}: complete evidence table`);
    const hrefs = nodes(article).filter(node => node.tagName === 'a').map(node => attr(node, 'href'));
    const pageHref = page => `${lang === 'zh' ? 'zh/' : ''}${page}${cloudflare ? '' : '.html'}`;
    const start = `${pageHref('start')}?type=${item.diagramType}&input=repository`;
    const sectionLinks = id => nodes(nodes(article).find(node => attr(node, 'id') === id))
      .filter(node => node.tagName === 'a').map(node => attr(node, 'href'));
    assert.deepEqual(sectionLinks('answer'), [item.artifact, `${pageHref(item.page)}#evidence`, start]);
    assert.ok(sectionLinks('reuse').includes(start));
    const related = sectionLinks('related');
    assert.equal(related.length, 5);
    assert.equal(sourceCases.filter(other => other !== item && related.includes(pageHref(other.page))).length, 2);
    assert.ok(['cases/mco-runtime', 'cases/cache-miss-flow'].some(page => related.includes(pageHref(page))));
    assert.ok(['repository-evidence', 'pr-diff'].some(id => related.includes(`${pageHref('agent-diagrams')}#${id}`)));
    assert.ok(related.includes(pageHref('compare')));
    for (const evidence of [...copy.evidence, ...copy.boundaries].flatMap(row => row.sources)) {
      assert.ok(hrefs.includes(githubPermalink(item.repository, evidence)), `${file}: missing exact permalink`);
    }
    const citation = nodes(article).find(node => node.tagName === 'code' && attr(node, 'id') === 'source-markdown-citation');
    const citationTitle = lang === 'zh' ? copy.question.replace(/[？?]$/, '') : copy.title.replace(/ — Archify$/, '');
    const note = lang === 'zh' ? 'Archify 独立静态源码专题，结论仅限固定提交。' : 'Archify independent static source analysis, limited to the pinned commit.';
    const expectedCitation = `[${citationTitle}](${canonicalUrl(item.page, lang)})\n\n${note}`;
    assert.equal(text(citation), expectedCitation, `${file}: clean Markdown citation`);
    const citeButton = nodes(article).find(node => node.tagName === 'button' && attr(node, 'data-copy-markdown') !== undefined);
    assert.equal(attr(citeButton, 'data-copy-markdown'), expectedCitation);
    assert.doesNotMatch(expectedCitation, /[?&](utm_|gclid|fbclid)/i);
    assert.equal(attr(all.find(node => node.tagName === 'link' && attr(node, 'rel') === 'canonical'), 'href'), canonicalUrl(item.page, lang));
    for (const [hreflang, alternateLang] of [['en', 'en'], ['zh-Hans', 'zh'], ['x-default', 'en']]) {
      assert.equal(attr(all.find(node => node.tagName === 'link' && attr(node, 'hreflang') === hreflang), 'href'), canonicalUrl(item.page, alternateLang), file);
    }
    assert.equal(attr(all.find(node => node.tagName === 'meta' && attr(node, 'property') === 'og:type'), 'content'), 'article');
    const schemaScript = all.find(node => node.tagName === 'script' && attr(node, 'type') === 'application/ld+json');
    const schema = JSON.parse((schemaScript?.childNodes || []).map(child => child.value || '').join(''));
    const graph = schema['@graph'];
    assert.equal(graph.find(node => node['@type'] === 'TechArticle').url, canonicalUrl(item.page, lang));
    assert.deepEqual(graph.find(node => node['@type'] === 'BreadcrumbList').itemListElement.map(node => node.item), [canonicalUrl('index', lang), canonicalUrl(item.page, lang)]);
    assert.ok(sitemapUrls.includes(canonicalUrl(item.page, lang)), `${file}: absent from sitemap and IndexNow inventory`);
    assert.ok(llms.includes(canonicalUrl(item.page, lang)), `${file}: absent from llms-full.txt`);
  }
  for (const item of sourceCases) assert.ok(llms.includes(`${item.repository.name} @ ${item.repository.revision}`));
});

test('real Chrome: source articles stay static, responsive, selectable, and language-continuous', {
  skip: process.env.ARCHIFY_SITE_INTEGRATION === '1' ? false : 'Set ARCHIFY_SITE_INTEGRATION=1 and ARCHIFY_CHROME to run source-case browser evidence.',
  timeout: 240000,
}, async t => {
  const chrome = findChrome();
  assert.ok(chrome, 'The requested source-case gate requires usable Chrome.');
  const root = path.resolve(process.env.ARCHIFY_SITE_ROOT || output);
  const mount = process.env.ARCHIFY_SITE_BASE ?? (cloudflare ? '' : '/archify');
  const extensionless = !mount;
  const targetName = extensionless ? 'cloudflare' : 'github';
  const evidenceDir = path.join(website, '.browser-evidence', targetName);
  fs.mkdirSync(evidenceDir, { recursive: true });
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (mount && !url.pathname.startsWith(`${mount}/`)) return response.writeHead(404).end();
    let relative = url.pathname.slice(mount.length).replace(/^\/+/, '') || 'index.html';
    if (!path.extname(relative) && fs.existsSync(path.join(root, `${relative}.html`))) relative += '.html';
    const file = path.resolve(root, relative);
    if (!file.startsWith(`${root}${path.sep}`)) return response.writeHead(403).end();
    try {
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
      response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      response.end(fs.readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const evaluate = async expression => {
    const result = await browser.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session);
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const urlFor = (item, lang) => `http://127.0.0.1:${server.address().port}${mount}/${lang === 'zh' ? 'zh/' : ''}${item.page}${extensionless ? '' : '.html'}`;
  const loadedAction = async action => {
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    loaded.catch(() => {});
    await action();
    await loaded;
    await evaluate('document.fonts.ready');
  };
  const navigate = url => loadedAction(() => browser.cdp.send('Page.navigate', { url }, session));
  const receipts = [];
  await browser.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, session);
  for (const item of sourceCases) for (const width of [1440, 320]) for (const lang of ['en', 'zh']) {
    await browser.cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 768 }, session);
    await navigate(urlFor(item, lang));
    await browser.cdp.send('Emulation.setScriptExecutionDisabled', { value: true }, session);
    await loadedAction(() => browser.cdp.send('Page.reload', { ignoreCache: true }, session));
    const expectedCitation = `[${lang === 'zh' ? item[lang].question.replace(/[？?]$/, '') : item[lang].title.replace(/ — Archify$/, '')}](${canonicalUrl(item.page, lang)})\n\n${lang === 'zh' ? 'Archify 独立静态源码专题，结论仅限固定提交。' : 'Archify independent static source analysis, limited to the pinned commit.'}`;
    const staticState = await evaluate(`(() => {
      const citation = document.getElementById('source-markdown-citation');
      const range = document.createRange(); range.selectNodeContents(citation);
      const toc = [...document.querySelectorAll('.article-toc a')];
      return {
        lang: document.documentElement.lang,
        h1: document.querySelectorAll('article h1').length,
        answer: [...document.querySelectorAll('#answer > p')].map(node => node.textContent.trim()).join(''),
        rows: document.querySelectorAll('.source-evidence tbody tr').length,
        citation: citation.textContent,
        citationVisible: document.querySelector('.markdown-citation').open && citation.getBoundingClientRect().width > 0,
        citationSelectable: range.getClientRects().length > 0 && getComputedStyle(citation).userSelect !== 'none',
        toc: toc.map(link => ({ hash: link.hash, exists: !!document.getElementById(link.hash.slice(1)) })),
        overflow: document.documentElement.scrollWidth - innerWidth,
        nav: document.querySelector('.nav-logo-path').textContent.trim(),
      };
    })()`);
    assert.equal(staticState.lang, lang === 'zh' ? 'zh-Hans' : 'en');
    assert.equal(staticState.h1, 1);
    assert.equal(staticState.answer, item[lang].shortAnswer.join(''));
    assert.equal(staticState.rows, item[lang].evidence.length);
    assert.equal(staticState.citation, expectedCitation);
    assert.equal(staticState.citationVisible, true);
    assert.equal(staticState.citationSelectable, true);
    assert.equal(staticState.toc.length, 7);
    assert.ok(staticState.toc.every(link => link.exists));
    assert.ok(staticState.overflow <= 0, `${item.slug}/${lang}/${width}: horizontal overflow ${staticState.overflow}px`);
    assert.equal(staticState.nav, lang === 'zh' ? '/ 源码专题' : '/ source case');

    await browser.cdp.send('Emulation.setScriptExecutionDisabled', { value: false }, session);
    await navigate(urlFor(item, lang));
    for (const [api, fallback] of [['success', 'false'], ['missing', 'true'], ['missing', 'false'], ['reject', 'true']]) {
      const receipt = await evaluate(`(async () => {
        const button = document.querySelector('[data-copy-markdown]');
        const status = document.getElementById(button.getAttribute('aria-describedby'));
        const expected = document.getElementById('source-markdown-citation').textContent;
        const writes = [], legacy = [];
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: ${JSON.stringify(api)} === 'missing' ? undefined : { writeText: async text => { writes.push(text); if (${JSON.stringify(api)} === 'reject') throw Error('denied'); } } });
        document.execCommand = command => { legacy.push({ command, text: document.activeElement.value }); return ${JSON.stringify(fallback)} === 'true'; };
        status.textContent = '';
        button.scrollIntoView({ block: 'center', behavior: 'instant' }); button.focus({ preventScroll: true });
        button.click();
        for (let i = 0; !status.textContent && i < 30; i++) await new Promise(resolve => setTimeout(resolve, 10));
        return { expected, writes, legacy, status: status.textContent, focus: document.activeElement === button, overflow: document.documentElement.scrollWidth - innerWidth, areas: document.querySelectorAll('textarea').length };
      })()`);
      const ok = api === 'success' || fallback === 'true';
      assert.deepEqual(receipt.writes, api === 'missing' ? [] : [expectedCitation]);
      assert.deepEqual(receipt.legacy, api === 'success' ? [] : [{ command: 'copy', text: expectedCitation }]);
      assert.equal(receipt.status, lang === 'zh' ? (ok ? '已复制到剪贴板。' : '复制失败，请手动选择文本。') : (ok ? 'Copied to clipboard.' : 'Copy failed. Select the text manually.'));
      assert.equal(receipt.focus, true);
      assert.equal(receipt.areas, 0);
      assert.ok(receipt.overflow <= 0, `${item.slug}/${lang}/${width}: copy feedback overflow ${receipt.overflow}px`);
    }
    await evaluate(`document.querySelector('.article-toc a[href$="#evidence"]').click()`);
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assert.equal(await evaluate('location.hash'), '#evidence');
    const other = lang === 'zh' ? 'en' : 'zh';
    await loadedAction(() => evaluate(`document.querySelector('[data-language-switch]').click()`));
    assert.equal(await evaluate('location.pathname'), new URL(urlFor(item, other)).pathname);
    assert.equal(await evaluate('document.documentElement.lang'), other === 'zh' ? 'zh-Hans' : 'en');
    assert.equal(await evaluate('location.hash'), '#evidence');
    assert.equal(await evaluate('document.querySelector("article h1").textContent.trim()'), item[other].question);
    assert.equal(await evaluate('document.querySelector(".nav-logo-path").textContent.trim()'), other === 'zh' ? '/ 源码专题' : '/ source case');
    const image = await browser.cdp.send('Page.captureScreenshot', { format: 'png' }, session);
    fs.writeFileSync(path.join(evidenceDir, `source-case-${item.slug}-${other}-${width}.png`), Buffer.from(image.data, 'base64'));
    receipts.push({ slug: item.slug, width, from: lang, switchedTo: other, result: 'passed' });
  }
  fs.writeFileSync(path.join(evidenceDir, 'source-case-manifest.json'), JSON.stringify({ target: targetName, receipts }, null, 2));
});
