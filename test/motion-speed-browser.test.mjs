import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;

test('Live motion speed rescales every choreography and respects reader context', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME to run real-browser motion checks.',
}, async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-speed-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const evidence = process.env.ARCHIFY_MOTION_EVIDENCE;
  if (evidence) fs.mkdirSync(evidence, { recursive: true });

  const cases = {
    architecture: 'web-app.architecture.json', workflow: 'agent-tool-call.workflow.json',
    sequence: 'cache-miss-request.sequence.json', dataflow: 'product-analytics.dataflow.json',
    lifecycle: 'agent-run.lifecycle.json', timeline: 'payment-incident.timeline.json',
    waterfall: 'checkout-request.waterfall.json',
  };
  const files = {};
  function render(name, mode, example, edit = doc => doc) {
    const doc = edit(JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', example), 'utf8')));
    delete doc.meta.animation;
    const input = path.join(scratch, name + '.json');
    fs.writeFileSync(input, JSON.stringify(doc));
    files[name] = path.join(scratch, name + '.html');
    execFileSync(process.execPath, [path.join(skillRoot, `renderers/${mode}/render-${mode}.mjs`), input, files[name]]);
  }
  for (const [mode, example] of Object.entries(cases)) render(mode, mode, example);
  render('japanese', 'architecture', cases.architecture, doc => { doc.meta.locale = 'ja'; return doc; });
  files.recording = path.join(scratch, 'recording.html');
  fs.writeFileSync(files.recording, fs.readFileSync(files.architecture, 'utf8').replace('<html', '<html data-motion-render=""'));

  const browser = new ChromeVisualBrowser(chrome);
  t.after(async () => {
    if (browser.child.exitCode === null && browser.child.signalCode === null) {
      const exited = once(browser.child, 'exit', { signal: AbortSignal.timeout(5000) }).catch(() => {});
      await Promise.race([browser.cdp.send('Browser.close').catch(() => {}), exited]);
      await exited;
    }
    await browser.close();
  });
  await browser.sessionPromise;

  let session;
  let browserContextId;
  const send = (method, params = {}) => browser.cdp.send(method, params, session);
  async function run(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result?.value;
  }
  async function load(name, { width = 1440, reduced = false, live = true, speed = null, query = '', keepStorage = false } = {}) {
    if (!keepStorage) {
      if (browserContextId) await browser.cdp.send('Target.disposeBrowserContext', { browserContextId });
      ({ browserContextId } = await browser.cdp.send('Target.createBrowserContext', { disposeOnDetach: true }));
      const { targetId } = await browser.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
      ({ sessionId: session } = await browser.cdp.send('Target.attachToTarget', { targetId, flatten: true }));
      await send('Page.enable');
      await send('Runtime.enable');
      await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { try {
        if (${live}) localStorage.setItem('archify-motion', 'live');
        ${speed ? `localStorage.setItem('archify-motion-speed', '${speed}');` : ''}
      } catch (_) {} })();` });
    }
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
    await send('Emulation.setEmulatedMedia', { media: '', features: [
      { name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' },
    ] });
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    if (keepStorage) await send('Page.reload');
    else await send('Page.navigate', { url: pathToFileURL(files[name]).href + '?theme=dark' + query });
    await loaded;
    await run('document.fonts.ready');
  }
  const state = () => run(`(() => {
    const btn = document.getElementById('btn-motion-speed');
    const svg = document.querySelector('.diagram-container svg');
    const delays = Array.from(document.querySelectorAll('.ambient-edge-flow'))
      .map(e => parseFloat(e.style.getPropertyValue('--flow-delay')) || 0);
    return { hidden: btn.hidden, display: getComputedStyle(btn).display, text: btn.textContent,
      aria: btn.getAttribute('aria-label'), title: btn.title,
      cycle: parseFloat(svg.style.getPropertyValue('--flow-cycle')),
      chrome: parseFloat(document.documentElement.style.getPropertyValue('--flow-cycle-chrome')),
      delaySum: delays.reduce((a, b) => a + b, 0), flows: delays.length,
      stored: localStorage.getItem('archify-motion-speed') };
  })()`);
  const click = () => run(`document.getElementById('btn-motion-speed').click()`);
  async function screenshot(name) {
    if (!evidence) return;
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(evidence, name + '.png'), Buffer.from(shot.data, 'base64'));
  }
  const close = (a, b, label) => assert.ok(Math.abs(a - b) < 0.01 * Math.max(1, Math.abs(b)), `${label}: ${a} vs ${b}`);

  await t.test('every choreography scales cycle and start delays, and the control cycles 1x, 0.5x, 1.5x', async () => {
    for (const name of Object.keys(cases)) {
      await load(name);
      const base = await state();
      assert.equal(base.hidden, false, `${name}: control visible in Live`);
      assert.equal(base.text, '1×', name);
      assert.ok(base.flows > 0 && base.cycle > 0, `${name}: flows planned`);
      await click();
      const slow = await state();
      assert.equal(slow.text, '0.5×', name);
      close(slow.cycle, base.cycle * 2, `${name} cycle at 0.5x`);
      close(slow.chrome, base.chrome * 2, `${name} chrome cycle at 0.5x`);
      close(slow.delaySum, base.delaySum * 2, `${name} delays at 0.5x`);
      assert.equal(slow.stored, '0.5', name);
      const authored = await run(`(() => {
        const copy = Archify.motionGovernor.cloneAuthored(document.querySelector('.diagram-container svg'));
        const delays = Array.from(copy.querySelectorAll('.ambient-edge-flow')).map(e => parseFloat(e.style.getPropertyValue('--flow-delay')) || 0);
        return { cycle: parseFloat(copy.style.getPropertyValue('--flow-cycle')), delaySum: delays.reduce((a, b) => a + b, 0) };
      })()`);
      close(authored.cycle, base.cycle, `${name} export clone keeps authored cycle at 0.5x`);
      close(authored.delaySum, base.delaySum, `${name} export clone keeps authored delays at 0.5x`);
      close((await state()).cycle, base.cycle * 2, `${name} live timing restored after the clone`);
      await click();
      const fast = await state();
      assert.equal(fast.text, '1.5×', name);
      close(fast.cycle, base.cycle / 1.5, `${name} cycle at 1.5x`);
      close(fast.delaySum, base.delaySum / 1.5, `${name} delays at 1.5x`);
      await click();
      const again = await state();
      assert.equal(again.text, '1×', name);
      close(again.cycle, base.cycle, `${name} cycle back at 1x`);
      assert.equal(again.stored, null, `${name}: default is not persisted`);
    }
  });

  await t.test('speed persists, keeps geometry, and is hidden when Live is not active', async () => {
    await load('architecture');
    await click();
    assert.equal((await state()).stored, '0.5', 'a clicked speed is written to storage');
    await load('architecture', { speed: '0.5' });
    assert.equal((await state()).text, '0.5×', 'a stored speed is restored on load');
    const geometry = () => run(`Array.from(document.querySelectorAll('svg path[data-animate="edge"], svg [data-node-id]')).map(e => e.getBBox().x.toFixed(2) + e.getBBox().width.toFixed(2)).join()`);
    const before = await geometry();
    await click();
    assert.equal(await geometry(), before, 'speed change leaves geometry untouched');

    await run(`Archify.motionGovernor.pause()`);
    const still = await state();
    assert.equal(still.display, 'none', 'hidden when Still');
    await run(`Archify.motionGovernor.resume()`);
    assert.equal((await state()).hidden, false);

    await load('architecture', { live: false });
    assert.equal((await state()).display, 'none', 'hidden by default (Still)');
    await load('architecture', { reduced: true });
    assert.equal((await state()).display, 'none', 'hidden under reduced motion');
    await load('architecture', { query: '&embed=1' });
    assert.equal((await state()).display, 'none', 'hidden in embed mode');
  });

  await t.test('unreadable storage falls back to 1x', async () => {
    await load('architecture', { speed: '0.5abc' });
    assert.equal((await state()).text, '1×');
  });

  await t.test('recording renders keep authored timing', async () => {
    await load('architecture');
    const reference = await state();
    await load('recording', { speed: '0.5' });
    const recording = await state();
    assert.equal(recording.display, 'none');
    close(recording.cycle, reference.cycle, 'recording cycle');
    close(recording.delaySum, reference.delaySum, 'recording delays');
  });

  await t.test('label and tooltip follow the viewer locale, with an accessible name', async () => {
    await load('architecture');
    const english = await state();
    assert.match(english.aria, /Motion speed 1×/);
    assert.equal(english.title, english.aria);
    await load('japanese');
    const japanese = await state();
    assert.match(japanese.aria, /^アニメーション速度 1×/);
    assert.equal(japanese.title, japanese.aria);
  });

  await t.test('toolbar stays on one row at desktop and phone widths', async () => {
    for (const width of [1440, 390]) {
      await load('architecture', { width, speed: '1.5' });
      const fit = await run(`(() => {
        const tb = document.querySelector('.toolbar').getBoundingClientRect();
        const b = document.getElementById('btn-motion-speed').getBoundingClientRect();
        return { inside: b.left >= tb.left - 0.5 && b.right <= tb.right + 0.5, width: b.width };
      })()`);
      assert.ok(fit.inside && fit.width > 0, `${width}px: control inside the toolbar`);
      await screenshot(`motion-speed-${width}`);
    }
  });
});
