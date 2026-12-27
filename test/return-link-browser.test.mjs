import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skill = path.join(root, 'archify');
const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;

// Each port is its own origin, so one directory can play the linking site,
// the diagram host and an unrelated site.
async function serve(t, directory) {
  const server = http.createServer((request, response) => {
    const file = path.join(directory, path.basename(new URL(request.url, 'http://127.0.0.1').pathname));
    if (!fs.existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  // Chrome keeps spare connections open, and close() alone waits for them.
  t.after(() => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }));
  return `http://127.0.0.1:${server.address().port}`;
}

test('meta.return goes back to the linking site, otherwise navigates to href, and joins toolbar navigation', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME to run real-browser return control checks.',
  timeout: 120_000,
}, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-return-browser-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const [home, host, elsewhere] = [await serve(t, directory), await serve(t, directory), await serve(t, directory)];
  fs.writeFileSync(path.join(directory, 'start.html'), `<!doctype html><a id="open" href="${host}/diagram.html">Open</a>`);
  const spec = JSON.parse(fs.readFileSync(path.join(skill, 'examples/web-app.architecture.json'), 'utf8'));
  spec.meta.return = { href: `${home}/start.html` };
  const input = path.join(directory, 'diagram.json');
  fs.writeFileSync(input, JSON.stringify(spec));
  execFileSync(process.execPath, [path.join(skill, 'bin/archify.mjs'), 'render', 'architecture', input, path.join(directory, 'diagram.html')]);

  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session);
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result.value;
  };
  // A back navigation may restore from the back/forward cache without a load
  // event, so wait for the committed history entry instead.
  const settle = async (action, url) => {
    await action();
    for (let attempt = 0; attempt < 100; attempt++) {
      // The page detaches briefly while a navigation commits.
      try {
        const history = await send('Page.getNavigationHistory');
        if (history.entries[history.currentIndex].url === url && await evaluate('document.readyState') === 'complete') return history;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail(`did not reach ${url}`);
  };
  const open = url => settle(() => send('Page.navigate', { url }), url);
  const follow = () => settle(() => evaluate("document.getElementById('open').click()"), `${host}/diagram.html`);
  const close = () => settle(() => evaluate("document.getElementById('btn-return').click()"), `${home}/start.html`);
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

  // Came from href's origin: history back keeps the linking page and its forward entry.
  await send('Page.resetNavigationHistory');
  await open(`${home}/start.html`);
  await follow();
  assert.equal(await evaluate('document.referrer'), `${home}/`);
  let history = await close();
  assert.equal(history.currentIndex, history.entries.length - 2, 'came from href origin: went back');

  // Direct visit and an unrelated referrer both navigate to href as a new entry.
  for (const setup of [() => open(`${host}/diagram.html`), async () => { await open(`${elsewhere}/start.html`); await follow(); }]) {
    await send('Page.resetNavigationHistory');
    await setup();
    history = await close();
    assert.equal(history.currentIndex, history.entries.length - 1, 'other referrer: navigated to href');
  }

  for (const width of [1440, 640, 360]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
    await open(`${host}/diagram.html`);
    const state = await evaluate(`(() => {
      const key = value => new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true });
      const id = () => document.activeElement.id;
      document.getElementById('btn-theme').focus();
      document.activeElement.dispatchEvent(key('End')); const end = id();
      document.getElementById('btn-export').focus();
      document.activeElement.dispatchEvent(key('ArrowRight')); const next = id();
      document.activeElement.dispatchEvent(key('ArrowRight')); const wrapped = id();
      const offscreen = [...document.querySelectorAll('.toolbar button')]
        .filter(button => button.getClientRects().length && !button.closest('[role="menu"]'))
        .filter(button => { const r = button.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth; })
        .map(button => button.id);
      return { end, next, wrapped, offscreen };
    })()`);
    assert.equal(state.end, 'btn-return', `${width}: End selects the close control`);
    assert.equal(state.next, 'btn-return', `${width}: ArrowRight moves from Export to the close control`);
    assert.equal(state.wrapped, 'btn-theme', `${width}: ArrowRight wraps to the first control`);
    assert.deepEqual(state.offscreen, [], `${width}: toolbar wraps inside the viewport`);
  }

  // Comparison snapshots and hosted readers show the page in a srcdoc frame,
  // where closing could only navigate the frame.
  await open(`${host}/start.html`);
  const framed = await evaluate(`(async () => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'width:1200px;height:600px';
    const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
    frame.srcdoc = await (await fetch('diagram.html')).text();
    document.body.append(frame);
    await loaded;
    const button = frame.contentDocument.getElementById('btn-return');
    return { present: Boolean(button), hidden: button?.hidden, visible: Boolean(button?.getClientRects().length) };
  })()`);
  assert.deepEqual(framed, { present: true, hidden: true, visible: false }, 'framed page hides the close control');
});
