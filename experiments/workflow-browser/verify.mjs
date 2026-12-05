import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = path.resolve('dist');
for (const name of fs.readdirSync(path.join(root, 'assets')).filter(name => name.endsWith('.js'))) {
  const bundle = fs.readFileSync(path.join(root, 'assets', name), 'utf8');
  assert.doesNotMatch(bundle, /__vite-browser-external|\bprocess\s*\.|\bBuffer\s*\.|\brequire\s*\(|\beval\s*\(|\bnew\s+Function\s*\(|\bfetch\s*\(/);
}
const output = path.resolve('../../out/workflow-browser');
fs.mkdirSync(output, { recursive: true });
const server = http.createServer((req, res) => {
  const file = path.resolve(root, `.${new URL(req.url, 'http://localhost').pathname}`);
  if (!file.startsWith(root + path.sep) && file !== root) {
    res.writeHead(403).end();
    return;
  }
  const actual = file === root ? path.join(root, 'index.html') : file;
  try {
    const content = fs.readFileSync(actual);
    const ext = path.extname(actual);
    res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' })[ext] || 'application/octet-stream');
    res.end(content);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.ARCHIFY_CHROME || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(file => fs.existsSync(file));
if (!executablePath) throw new Error('Set ARCHIFY_CHROME to a Chrome, Chromium or Edge executable');
let browser;
try {
  browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = request.url();
    if (!url.startsWith(origin) && !url.startsWith('blob:')) requests.push(url);
  });
  await page.addInitScript(() => {
    globalThis.cspViolations = [];
    document.addEventListener('securitypolicyviolation', event => globalThis.cspViolations.push(event.violatedDirective));
  });
  await page.goto(origin);
  try {
    await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Valid.'));
  } catch (error) {
    console.error({
      errors,
      status: await page.locator('#status').textContent(),
      diagnostics: await page.locator('#diagnostics').textContent(),
      csp: await page.evaluate(() => globalThis.cspViolations),
    });
    await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true });
    throw error;
  }
  const original = await page.locator('#source').inputValue();
  const valid = JSON.parse(original);
  await page.screenshot({ path: path.join(output, 'valid.png'), fullPage: true });
  await context.setOffline(true);
  async function edit(value, ok) {
    await page.locator('#source').fill(typeof value === 'string' ? value : JSON.stringify(value));
    try {
      await page.waitForFunction(
        expected => document.querySelector('#status').textContent.startsWith(expected),
        ok ? 'Valid.' : 'Invalid',
      );
    } catch (error) {
      console.error({
        nodes: value?.nodes?.length,
        status: await page.locator('#status').textContent(),
        diagnostics: await page.locator('#diagnostics').textContent(),
      });
      throw error;
    }
    if (ok) assert.equal(await page.locator('#preview').evaluate(img => img.complete && img.naturalWidth > 0), true);
    else assert.equal(await page.locator('#preview').getAttribute('src'), null);
  }
  await edit('{', false);
  assert.match(await page.locator('#diagnostics').textContent(), /json\/syntax/);
  const invalid = structuredClone(valid);
  invalid.edges[0].to = 'missing';
  await edit(invalid, false);
  assert.match(await page.locator('#diagnostics').textContent(), /workflow\//);
  await page.screenshot({ path: path.join(output, 'invalid.png'), fullPage: true });
  await edit(valid, true);
  assert.equal(await page.locator('#diagnostics').textContent(), '[]');
  for (const locale of [42, true, {}, []]) {
    const input = structuredClone(valid);
    input.meta.locale = locale;
    input.meta.translations = { 'diagram.description.workflow': 'Authored description' };
    await edit(input, false);
    assert.match(await page.locator('#diagnostics').textContent(), /schema\/type/);
    assert.doesNotMatch(await page.locator('#diagnostics').textContent(), /internal\/unclassified/);
  }
  await edit(valid, true);
  const hostile = structuredClone(valid);
  hostile.meta.title = '</title><script>globalThis.__pwned=1</script><image href="https://example.invalid/probe"/>';
  hostile.nodes[0].label = '<&\"\'>';
  await edit(hostile, true);
  assert.equal(await page.evaluate(() => globalThis.__pwned), undefined);
  const timings = [];
  for (const size of [3, 20, 100]) {
    const workflow = structuredClone(valid);
    workflow.lanes = Array.from({ length: Math.ceil(size / 6) }, (_, i) => ({ id: `lane${i}`, label: `Lane ${i + 1}` }));
    workflow.nodes = Array.from({ length: size }, (_, i) => ({ id: `n${i}`, lane: `lane${Math.floor(i / 6)}`, col: i % 6, type: 'backend', label: `Step ${i + 1}` }));
    workflow.edges = Array.from({ length: size - 1 }, (_, i) => ({ id: `e${i}`, from: `n${i}`, to: `n${i + 1}` })).filter((_, i) => i % 6 !== 5);
    const samples = [];
    for (let i = 0; i < 5; i++) {
      workflow.meta.title = `Size ${size}, sample ${i}`;
      await edit(workflow, true);
      samples.push(await page.locator('#status').evaluate(el => ({
        compileMs: +el.dataset.compileMs,
        displayMs: +el.dataset.displayMs,
        editMs: +el.dataset.editMs,
      })));
    }
    timings.push({ nodes: size, edges: workflow.edges.length, lanes: workflow.lanes.length, samples });
  }
  await edit(valid, true);
  await page.screenshot({ path: path.join(output, 'recovered.png'), fullPage: true });
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  const cspViolations = await page.evaluate(() => globalThis.cspViolations);
  assert.deepEqual(cspViolations, []);
  const report = { os: `${os.platform()} ${os.release()} ${os.arch()}`, browser: await browser.version(), executablePath,
    offline: true, roundTrip: 'valid → JSON syntax error → semantic error → valid', errors, requests, cspViolations, timings };
  fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
