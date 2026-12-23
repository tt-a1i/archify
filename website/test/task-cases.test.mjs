import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { ChromeVisualBrowser, findChrome } from '../../archify/bin/visual-check.mjs';
import { taskCases } from '../src/data/task-cases.mjs';
import { canonicalUrl, sitePages } from '../src/data/site-urls.mjs';
import { selectedArtifacts, validateTaskCases } from '../scripts/publish-seo.mjs';
import { parseSitemap } from '../scripts/indexnow.mjs';

const website = fileURLToPath(new URL('../', import.meta.url));
const docs = fileURLToPath(new URL('../.public/', import.meta.url));
const cloudflare = process.env.ARCHIFY_SITE_TARGET === 'cloudflare';
const output = path.join(website, cloudflare ? 'dist-cloudflare' : 'dist');
const galleryManifest = JSON.parse(fs.readFileSync(path.join(docs, 'gallery/manifest.json'), 'utf8'));
const selected = selectedArtifacts(docs);
const nodes = node => [node, ...(node.childNodes || []).flatMap(nodes)];
const attr = (node, name) => node?.attrs?.find(item => item.name === name)?.value;
const text = node => node?.nodeName === '#text' ? node.value : (node?.childNodes || []).filter(child => !['script', 'style'].includes(child.tagName)).map(text).join('');
const clone = value => structuredClone(value);

function rejects(records, pattern, artifacts = selected, root = docs) {
  assert.throws(() => validateTaskCases(records, artifacts, { root }), pattern);
}

test('task-case publication accepts the real bilingual Gallery bindings', () => {
  assert.equal(taskCases.length, 3);
  assert.deepEqual(taskCases.map(item => item.slug), ['cache-miss-flow', 'event-stream-delivery', 'checkout-request-waterfall']);
  assert.equal(sitePages.filter(page => page.startsWith('cases/')).length, 21);
  validateTaskCases(clone(taskCases), clone(selected));
});

test('task-case publication rejects missing conclusions, boundaries, locales, and invalid metadata', () => {
  for (const field of ['shortAnswer', 'limits']) {
    const records = clone(taskCases);
    delete records[0].en[field];
    rejects(records, new RegExp(`requires.*${field === 'shortAnswer' ? 'conclusion' : 'boundaries'}`));
  }
  for (const lang of ['en', 'zh']) {
    let records = clone(taskCases);
    delete records[0][lang];
    rejects(records, new RegExp(`requires ${lang} metadata`));
    records = clone(taskCases);
    records[0][lang].description = lang === 'en' ? 'short'.repeat(40) : '短'.repeat(200);
    rejects(records, new RegExp(`description must be`));
    records = clone(taskCases);
    records[0][lang].description = lang === 'en' ? 'x'.repeat(134) : '短'.repeat(89);
    rejects(records, new RegExp(`description must be`));
    records = clone(taskCases);
    records[0][lang].title = 'x'.repeat(69);
    rejects(records, new RegExp(`title exceeds 68`));
  }
  const duplicate = clone(taskCases);
  duplicate[1].slug = duplicate[0].slug;
  duplicate[1].page = duplicate[0].page;
  rejects(duplicate, /Duplicate task case slug/);
  const overlap = clone(taskCases);
  overlap[0].slug = overlap[0].page = 'cases/mco-runtime';
  overlap[0].slug = 'mco-runtime';
  rejects(overlap, /must not overlap/);
});

test('task-case publication rejects unknown or unselected Gallery IDs and hash mismatches', () => {
  let records = clone(taskCases);
  records[0].galleryId = 'not-a-gallery-entry';
  rejects(records, /not in the Gallery manifest/);
  records = clone(taskCases);
  records[0].galleryId = 'cache-miss';
  rejects(records, /not a selected artifact/, selected.filter(item => item.entry.id !== 'cache-miss'));
  let artifacts = clone(selected);
  artifacts.find(item => item.entry.id === 'web-app').entry.artifactSha256 = '0'.repeat(64);
  rejects(clone(taskCases), /artifact hash mismatch/, artifacts);
  artifacts = clone(selected);
  artifacts.find(item => item.entry.id === 'web-app').entry.sourceSha256 = '0'.repeat(64);
  rejects(clone(taskCases), /source hash mismatch/, artifacts);
});

test('task-case publication rejects changed artifact and source bytes before metadata writes', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-task-case-proof-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(docs, 'gallery'), path.join(root, 'gallery'), { recursive: true });
  const artifact = path.join(root, 'gallery/artifacts/web-app.architecture.html');
  const source = path.join(root, 'gallery/sources/web-app.architecture.json');
  fs.appendFileSync(artifact, 'changed');
  rejects(clone(taskCases), /artifact proof hash mismatch/, selected, root);
  fs.copyFileSync(path.join(docs, 'gallery/artifacts/web-app.architecture.html'), artifact);
  fs.appendFileSync(source, 'changed');
  rejects(clone(taskCases), /source proof hash mismatch/, selected, root);
});

test('all six built task answers publish static content, reciprocal metadata, and discovery entries', () => {
  const sitemapUrls = parseSitemap(fs.readFileSync(path.join(output, 'sitemap.xml'), 'utf8'));
  assert.equal(sitemapUrls.length, 327);
  const llms = fs.readFileSync(path.join(output, 'llms-full.txt'), 'utf8');
  assert.ok(!llms.includes('[[TASK_CASE_ANSWERS]]'));
  assert.ok(!sitemapUrls.some(url => /p99.*(?:task|answer)/.test(url)));
  for (const item of taskCases) for (const lang of ['en', 'zh']) {
    const file = `${lang === 'zh' ? 'zh/' : ''}${item.page}.html`;
    const all = nodes(parse(fs.readFileSync(path.join(output, file), 'utf8')));
    const article = all.find(node => node.tagName === 'article');
    const copy = item[lang];
    const proof = galleryManifest.entries.find(entry => entry.id === item.galleryId);
    assert.equal(nodes(article).filter(node => node.tagName === 'h1').length, 1, file);
    assert.equal(text(nodes(article).find(node => node.tagName === 'h1')), copy.question);
    const visible = text(article);
    for (const value of [...copy.shortAnswer, ...copy.limits, ...copy.path.flatMap(step => step.paragraphs), copy.starterPrompt]) assert.ok(visible.includes(value), `${file}: missing authored answer text`);
    assert.ok(visible.includes(proof.artifactSha256.slice(0, 12)), `${file}: missing real artifact digest`);
    assert.ok(visible.includes(proof.sourceSha256.slice(0, 12)), `${file}: missing real source digest`);
    assert.ok(visible.includes(lang === 'zh' ? '原始导出 SHA-256' : 'Original export SHA-256'), `${file}: original export digest label`);
    assert.ok(visible.includes(lang === 'zh' ? '源 JSON SHA-256' : 'Source JSON SHA-256'), `${file}: source JSON digest label`);
    assert.ok(visible.includes(lang === 'zh'
      ? '成品摘要对应插入站点发布元信息块之前的原始独立导出文件；JSON 源输入按原字节提供。'
      : 'The artifact digest hashes the standalone export before the site publication metadata block is inserted; the JSON source is served byte-identical.'), `${file}: digest scope clarification`);
    const citation = nodes(article).find(node => node.tagName === 'code' && attr(node, 'id') === 'task-markdown-citation');
    const citationTitle = lang === 'zh' ? copy.question.replace(/[？?]$/, '') : copy.title.replace(/ — Archify$/, '');
    const citationNote = lang === 'zh' ? 'Archify 任务答案，附有经校验的源文件支撑图解。' : 'Archify task answer with a verified source-backed diagram.';
    assert.equal(text(citation), `[${citationTitle}](${canonicalUrl(item.page, lang)})\n\n${citationNote}`, `${file}: clean Markdown citation`);
    const citeButton = nodes(article).find(node => node.tagName === 'button' && attr(node, 'data-copy-markdown') !== undefined);
    assert.ok(citeButton, `${file}: Markdown copy button`);
    assert.equal(attr(citeButton, 'data-copy-markdown'), text(citation));
    assert.ok(!/[?&](utm_|gclid|fbclid)/i.test(text(citation)), `${file}: citation has no tracking parameters`);
    const links = nodes(article).filter(node => node.tagName === 'a').map(node => attr(node, 'href'));
    for (const href of [proof.artifact, proof.input, 'cases/explainer/p99-tail-latency.html', 'cases/explainer/tls-first-visit.html', 'cases/mco-runtime.html']) {
      let expectedHref = lang === 'zh' && href === 'cases/mco-runtime.html' ? `zh/${href}` : href;
      if (cloudflare && /^(?:zh\/)?cases\/[^/]+\.html$/.test(expectedHref)) expectedHref = expectedHref.replace(/\.html$/, '');
      assert.ok(links.includes(expectedHref), `${file}: missing ${expectedHref}`);
      assert.ok([expectedHref, `${expectedHref}.html`].some(candidate => fs.existsSync(path.join(output, candidate))), `${file}: link target missing ${expectedHref}`);
    }
    assert.equal(attr(all.find(node => node.tagName === 'link' && attr(node, 'rel') === 'canonical'), 'href'), canonicalUrl(item.page, lang));
    for (const [hreflang, alternateLang] of [['en', 'en'], ['zh-Hans', 'zh'], ['x-default', 'en']]) {
      assert.equal(attr(all.find(node => node.tagName === 'link' && attr(node, 'hreflang') === hreflang), 'href'), canonicalUrl(item.page, alternateLang));
    }
    assert.equal(attr(all.find(node => node.tagName === 'meta' && attr(node, 'property') === 'og:type'), 'content'), 'article');
    const schema = JSON.parse(text(all.find(node => attr(node, 'type') === 'application/ld+json')));
    const graph = schema['@graph'];
    assert.equal(graph.find(node => node['@type'] === 'TechArticle').url, canonicalUrl(item.page, lang));
    assert.deepEqual(graph.find(node => node['@type'] === 'BreadcrumbList').itemListElement.map(node => node.item), [canonicalUrl('index', lang), canonicalUrl(item.page, lang)]);
    assert.ok(sitemapUrls.includes(canonicalUrl(item.page, lang)), `${file}: absent from sitemap and IndexNow inventory`);
    assert.ok(llms.includes(canonicalUrl(item.page, lang)), `${file}: absent from llms-full.txt`);
  }
});

test('real Chrome: task answers stay static, responsive, anchored, and language-continuous', {
  skip: process.env.ARCHIFY_SITE_INTEGRATION === '1' ? false : 'Set ARCHIFY_SITE_INTEGRATION=1 and ARCHIFY_CHROME to run task-case browser evidence.',
  timeout: 180000,
}, async t => {
  const chrome = findChrome();
  assert.ok(chrome, 'The requested task-case gate requires usable Chrome.');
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
      response.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.svg') ? 'image/svg+xml' : 'text/html');
      response.end(fs.readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections?.();
    return new Promise(resolve => server.close(resolve));
  });
  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const evaluate = async expression => {
    const result = await browser.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session);
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const urlFor = lang => `http://127.0.0.1:${server.address().port}${mount}/${lang === 'zh' ? 'zh/' : ''}cases/cache-miss-flow${extensionless ? '' : '.html'}`;
  const navigate = async url => {
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    loaded.catch(() => {});
    await browser.cdp.send('Page.navigate', { url }, session);
    await loaded;
    await evaluate('document.fonts.ready');
  };
  const receipts = [];
  for (const width of [1440, 320]) for (const lang of ['en', 'zh']) {
    await browser.cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 768 }, session);
    await browser.cdp.send('Emulation.setScriptExecutionDisabled', { value: true }, session);
    await navigate(urlFor(lang));
    const staticState = await evaluate(`({ lang: document.documentElement.lang, h1: document.querySelectorAll('article h1').length, answer: [...document.querySelectorAll('#answer > p')].map(node => node.textContent.trim()).join(''), overflow: document.documentElement.scrollWidth - innerWidth, citation: document.getElementById('task-markdown-citation').textContent, citationVisible: document.querySelector('.markdown-citation').open && document.getElementById('task-markdown-citation').getBoundingClientRect().width > 0 })`);
    const expectedCitation = `[${lang === 'zh' ? taskCases[0].zh.question.replace(/[？?]$/, '') : taskCases[0].en.title.replace(/ — Archify$/, '')}](${canonicalUrl(taskCases[0].page, lang)})\n\n${lang === 'zh' ? 'Archify 任务答案，附有经校验的源文件支撑图解。' : 'Archify task answer with a verified source-backed diagram.'}`;
    assert.equal(staticState.citation, expectedCitation);
    assert.equal(staticState.citationVisible, true);
    assert.ok(!/[?&](utm_|gclid|fbclid)/i.test(staticState.citation));
    assert.equal(staticState.lang, lang === 'zh' ? 'zh-Hans' : 'en');
    assert.equal(staticState.h1, 1);
    assert.equal(staticState.answer, taskCases[0][lang].shortAnswer.join(''));
    assert.ok(staticState.overflow <= 0, `${lang}/${width}: horizontal overflow ${staticState.overflow}px`);
    await browser.cdp.send('Emulation.setScriptExecutionDisabled', { value: false }, session);
    await navigate(urlFor(lang));
    for (const [api, fallback] of [['success', 'false'], ['missing', 'true'], ['missing', 'false'], ['reject', 'true']]) {
      const receipt = await evaluate(`(async () => {
        const button = document.querySelector('[data-copy-markdown]');
        const status = document.getElementById(button.getAttribute('aria-describedby'));
        const expected = document.getElementById('task-markdown-citation').textContent;
        const writes = [], legacy = [];
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: ${JSON.stringify(api)} === 'missing' ? undefined : { writeText: async text => { writes.push(text); if (${JSON.stringify(api)} === 'reject') throw Error('denied'); } } });
        document.execCommand = command => { legacy.push({ command, text: document.activeElement.value }); return ${JSON.stringify(fallback)} === 'true'; };
        status.textContent = '';
        button.scrollIntoView({ block: 'center', behavior: 'instant' }); button.focus({ preventScroll: true });
        const before = { overflow: document.documentElement.scrollWidth - innerWidth, scroll: scrollY };
        button.click();
        for (let i = 0; !status.textContent && i < 30; i++) await new Promise(resolve => setTimeout(resolve, 10));
        return { expected, writes, legacy, status: status.textContent, focus: document.activeElement === button, overflow: document.documentElement.scrollWidth - innerWidth, scrollDelta: scrollY - before.scroll, areas: document.querySelectorAll('textarea').length };
      })()`);
      const ok = api === 'success' || fallback === 'true';
      assert.deepEqual(receipt.writes, api === 'missing' ? [] : [expectedCitation]);
      assert.deepEqual(receipt.legacy, api === 'success' ? [] : [{ command: 'copy', text: expectedCitation }]);
      assert.equal(receipt.status, lang === 'zh' ? (ok ? '已复制到剪贴板。' : '复制失败，请手动选择文本。') : (ok ? 'Copied to clipboard.' : 'Copy failed. Select the text manually.'));
      assert.equal(receipt.focus, true); assert.equal(receipt.areas, 0); assert.equal(receipt.scrollDelta, 0);
      assert.ok(receipt.overflow <= 0, `${lang}/${width}: copy feedback overflow ${receipt.overflow}px`);
      if (api === 'success') {
        const image = await browser.cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }, session);
        fs.writeFileSync(path.join(evidenceDir, `task-case-citation-${lang}-${width}.png`), Buffer.from(image.data, 'base64'));
      }
    }
    const toc = await evaluate(`[...document.querySelectorAll('.article-toc a')].map(link => ({ hash: link.hash, exists: !!document.getElementById(link.hash.slice(1)) }))`);
    assert.equal(toc.length, 6);
    assert.ok(toc.every(link => link.exists));
    await evaluate(`document.querySelector('.article-toc a[href$="#evidence"]').click()`);
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assert.equal(await evaluate('location.hash'), '#evidence');
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    loaded.catch(() => {});
    await evaluate(`document.querySelector('[data-language-switch]').click()`);
    await loaded;
    await evaluate('document.fonts.ready');
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const other = lang === 'zh' ? 'en' : 'zh';
    assert.equal(await evaluate('location.pathname'), new URL(urlFor(other)).pathname);
    assert.equal(await evaluate('document.documentElement.lang'), other === 'zh' ? 'zh-Hans' : 'en');
    assert.equal(await evaluate('location.hash'), '#evidence');
    assert.equal(await evaluate('document.querySelector("article h1").textContent.trim()'), taskCases[0][other].question);
    assert.ok(await evaluate(`document.querySelector('article').textContent.includes(${JSON.stringify(taskCases[0][other].shortAnswer[0])})`));
    assert.equal(await evaluate('document.querySelector(".article-toc").textContent.includes(' + JSON.stringify(other === 'zh' ? '先说结论' : 'Short answer') + ')'), true);
    assert.equal(await evaluate('document.querySelector(".nav-logo-path").textContent.trim()'), other === 'zh' ? '/ 任务答案' : '/ task answer');
    assert.equal(await evaluate('document.querySelector("[data-language-switch]").textContent.trim()'), other === 'zh' ? 'EN' : '中文');
    const screenshot = await browser.cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }, session);
    fs.writeFileSync(path.join(evidenceDir, `task-case-${other}-${width}.png`), Buffer.from(screenshot.data, 'base64'));
    receipts.push({ width, from: lang, toc, switchedTo: other, result: 'passed' });
  }
  fs.writeFileSync(path.join(evidenceDir, 'task-case-manifest.json'), JSON.stringify({ target: targetName, receipts }, null, 2));
});
